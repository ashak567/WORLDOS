/**
 * Volumetric WGS84 cloud shell raymarching + depth-aware atmospheric lighting pass for CesiumJS.
 *
 * Technical approach informed by the MIT-licensed Cesium Volumetric Cloud Lab
 * (Copyright (c) 2026 Tatsuya Ogawa) and Three.js / three-geospatial Beer optical depth references.
 * Rendered as a reduced-resolution volume with a full-resolution composite.
 * Cloud morphology is illustrative; the EUMETSAT overview and mask are observed data.
 */
import {
  Cartesian3,
  Ellipsoid,
  PostProcessStage,
  PostProcessStageComposite,
  PostProcessStageSampleMode,
  Viewer,
} from 'cesium';

const CLOUD_VOLUME_FRAGMENT = /* glsl */ `
uniform sampler2D colorTexture;
uniform sampler2D depthTexture;
uniform sampler2D u_eumetsatMask;

uniform vec3 u_invEarthRadii;
uniform vec3 u_invInnerRadii;
uniform vec3 u_invOuterRadii;
uniform float u_meanEarthRadius;
uniform float u_baseAltitude;
uniform float u_thickness;
uniform float u_coverage;
uniform float u_density;
uniform float u_cloudScale;
uniform float u_windOffset;
uniform float u_time;
uniform float u_altitudeFade;
uniform float u_cameraAlt;
uniform int u_stepCount;
uniform int u_lightSteps;
uniform vec3 u_cameraPosition;
uniform vec3 u_cameraDirection;
uniform vec3 u_cameraRight;
uniform vec3 u_cameraUp;

in vec2 v_textureCoordinates;

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float valueNoise(vec3 p) {
  vec3 cell = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);

  float n000 = hash31(cell);
  float n100 = hash31(cell + vec3(1.0, 0.0, 0.0));
  float n010 = hash31(cell + vec3(0.0, 1.0, 0.0));
  float n110 = hash31(cell + vec3(1.0, 1.0, 0.0));
  float n001 = hash31(cell + vec3(0.0, 0.0, 1.0));
  float n101 = hash31(cell + vec3(1.0, 0.0, 1.0));
  float n011 = hash31(cell + vec3(0.0, 1.0, 1.0));
  float n111 = hash31(cell + vec3(1.0, 1.0, 1.0));

  float nx00 = mix(n000, n100, f.x);
  float nx10 = mix(n010, n110, f.x);
  float nx01 = mix(n001, n101, f.x);
  float nx11 = mix(n011, n111, f.x);
  return mix(mix(nx00, nx10, f.y), mix(nx01, nx11, f.y), f.z);
}

float cloudFbm(vec3 p, float evo) {
  float a = valueNoise(p + vec3(0.08, -0.05, 0.07) * evo);
  float b = valueNoise(p * 2.07 + vec3(13.1, 7.7, 19.3) + vec3(-0.14, 0.11, 0.09) * evo);
  float c = valueNoise(p * 4.19 + vec3(3.8, 29.2, 11.7) + vec3(0.21, 0.16, -0.19) * evo);
  return a * 0.56 + b * 0.30 + c * 0.14;
}

float cloudFbmShadow(vec3 p, float evo) {
  float a = valueNoise(p + vec3(0.08, -0.05, 0.07) * evo);
  float b = valueNoise(p * 2.07 + vec3(13.1, 7.7, 19.3) + vec3(-0.14, 0.11, 0.09) * evo);
  return a * 0.65 + b * 0.35;
}

float approxAltitude(vec3 worldPos) {
  return (length(worldPos * u_invEarthRadii) - 1.0) * u_meanEarthRadius;
}

float sampleSynopticMask(vec3 scaledNormal) {
  float lonRad = atan(scaledNormal.y, scaledNormal.x);
  float latRad = asin(clamp(scaledNormal.z, -1.0, 1.0));
  vec2 uv = vec2(fract(lonRad / (2.0 * czm_pi) + 0.5), clamp(latRad / czm_pi + 0.5, 0.01, 0.99));
  return texture(u_eumetsatMask, uv).r;
}

float sampleCloudDensity(vec3 worldPos) {
  float hNorm = (approxAltitude(worldPos) - u_baseAltitude) / u_thickness;
  if (hNorm <= 0.0 || hNorm >= 1.0) return 0.0;

  vec3 scaledNormal = normalize(worldPos * u_invEarthRadii);
  vec3 east = vec3(-scaledNormal.y, scaledNormal.x, 0.0);
  float eLen = length(east);
  east = eLen > 0.0001 ? east / eLen : vec3(0.0, 1.0, 0.0);
  vec3 north = normalize(cross(scaledNormal, east));
  vec3 windDir = normalize(east * 0.85 + north * 0.52);

  float evo = u_time * 0.035;
  vec3 macroDomain = scaledNormal * (u_cloudScale * 0.18) + windDir * (u_windOffset * 0.4);
  vec3 domain = scaledNormal * u_cloudScale + windDir * u_windOffset;

  float weather = smoothstep(0.28, 0.72, valueNoise(macroDomain + vec3(17.0, 31.0, 11.0)));
  float satMask = sampleSynopticMask(scaledNormal);
  float combinedWeather = mix(weather, max(weather * 0.55, satMask), 0.50);

  // Lower cumulus/stratocumulus + wispy cirrus upper canopy shaping
  float localBottom = mix(0.03, 0.16, 1.0 - combinedWeather);
  float localTop = mix(0.58, 0.98, smoothstep(0.18, 0.82, combinedWeather));
  if (hNorm <= localBottom || hNorm >= localTop) return 0.0;

  float shapedH = (hNorm - localBottom) / max(localTop - localBottom, 0.001);
  float vertEnv = smoothstep(0.0, 0.14, shapedH) * (1.0 - smoothstep(0.68, 1.0, shapedH));

  float rawNoise = cloudFbm(domain + scaledNormal * (hNorm * 3.4), evo);
  float noiseVal = smoothstep(0.30, 0.70, rawNoise);
  float localCov = clamp(u_coverage * mix(0.75, 1.40, satMask), 0.25, 0.92);
  float thresh = mix(0.62, 0.28, localCov);
  float body = smoothstep(thresh, thresh + 0.22, noiseVal);
  float detailErode = valueNoise(domain * 5.6 + 29.0);
  body = clamp(body - (1.0 - detailErode) * 0.18 * (1.0 - body), 0.0, 1.0);
  return body * vertEnv * u_density;
}

float sampleLightDensity(vec3 worldPos) {
  float hNorm = (approxAltitude(worldPos) - u_baseAltitude) / u_thickness;
  if (hNorm <= 0.05 || hNorm >= 0.96) return 0.0;
  vec3 scaledNormal = normalize(worldPos * u_invEarthRadii);
  vec3 east = vec3(-scaledNormal.y, scaledNormal.x, 0.0);
  float eLen = length(east);
  east = eLen > 0.0001 ? east / eLen : vec3(0.0, 1.0, 0.0);
  vec3 north = normalize(cross(scaledNormal, east));
  vec3 windDir = normalize(east * 0.85 + north * 0.52);
  float evo = u_time * 0.035;
  vec3 domain = scaledNormal * u_cloudScale + windDir * u_windOffset;
  float rawNoise = cloudFbmShadow(domain + scaledNormal * (hNorm * 3.4), evo);
  float vertEnv = smoothstep(0.05, 0.22, hNorm) * (1.0 - smoothstep(0.65, 0.96, hNorm));
  return smoothstep(0.42, 0.72, rawNoise) * vertEnv * u_density;
}

vec2 intersectEllipsoid(vec3 ro, vec3 rd, vec3 invR) {
  vec3 o = ro * invR;
  vec3 sd = rd * invR;
  float sc = length(sd);
  if (sc <= 1.0e-12) return vec2(1.0, -1.0);
  vec3 d = sd / sc;
  float b = 2.0 * dot(o, d);
  float c = dot(o, o) - 1.0;
  float disc = b * b - 4.0 * c;
  if (disc < 0.0) return vec2(1.0, -1.0);
  float r = sqrt(disc);
  return vec2((-b - r) * 0.5, (-b + r) * 0.5) / sc;
}

bool nearestShellSegment(vec3 ro, vec3 rd, out float t0, out float t1) {
  vec2 outerHit = intersectEllipsoid(ro, rd, u_invOuterRadii);
  if (outerHit.y <= 0.0 || outerHit.x > outerHit.y) return false;
  t0 = max(outerHit.x, 0.0);
  t1 = outerHit.y;

  vec2 innerHit = intersectEllipsoid(ro, rd, u_invInnerRadii);
  bool hasInner = innerHit.y >= innerHit.x && innerHit.y > 0.0;
  bool insideInner = length(ro * u_invInnerRadii) < 1.0;
  if (insideInner && hasInner) {
    t0 = max(t0, innerHit.y);
  } else if (hasInner && innerHit.x > t0 && innerHit.x < t1) {
    t1 = innerHit.x;
  }
  return t1 > t0;
}

float henyeyGreenstein(float cosTheta, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (4.0 * czm_pi * pow(max(1.0 + g2 - 2.0 * g * cosTheta, 0.001), 1.5));
}

void main() {
  if (u_altitudeFade <= 0.005 || u_stepCount <= 0) {
    out_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  vec2 ndc = v_textureCoordinates * 2.0 - 1.0;
  vec4 eyeRay4 = czm_inverseProjection * vec4(ndc, 0.0, 1.0);
  vec3 eyeRay = normalize(eyeRay4.xyz / eyeRay4.w);
  vec3 rayDir = normalize(
    u_cameraRight * eyeRay.x +
    u_cameraUp * eyeRay.y -
    u_cameraDirection * eyeRay.z
  );

  float rawDepth = texture(depthTexture, v_textureCoordinates).r;
  float sceneDist = 1.0e12;
  if (rawDepth < 0.9999999) {
    vec2 winCoord = czm_viewport.xy + v_textureCoordinates * czm_viewport.zw;
    vec4 sceneEye4 = czm_windowToEyeCoordinates(winCoord, rawDepth);
    vec3 sceneEye = sceneEye4.xyz / sceneEye4.w;
    vec3 sceneWorld = u_cameraPosition +
      u_cameraRight * sceneEye.x +
      u_cameraUp * sceneEye.y -
      u_cameraDirection * sceneEye.z;
    sceneDist = max(dot(sceneWorld - u_cameraPosition, rayDir), 0.0);
  }

  float t0;
  float t1;
  if (!nearestShellSegment(u_cameraPosition, rayDir, t0, t1)) {
    out_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  t1 = min(t1, sceneDist);
  // Missing terrain depth must not expose the far-side cloud shell through Earth.
  vec2 earthHit = intersectEllipsoid(u_cameraPosition, rayDir, u_invEarthRadii);
  if (earthHit.x > 0.0 && earthHit.y >= earthHit.x) t1 = min(t1, earthHit.x);
  if (t1 <= t0) {
    out_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  float maxMarchDist = mix(46000.0, 96000.0, smoothstep(800.0, 40000.0, u_cameraAlt));
  float segLen = min(t1 - t0, maxMarchDist);
  if (segLen <= 10.0) {
    out_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  int rayStepCount = clamp(u_stepCount, 4, 32);
  float fSteps = float(rayStepCount);
  vec3 sunDir = normalize(czm_sunDirectionWC);

  float cosVL = dot(-rayDir, sunDir);
  float silver = clamp(henyeyGreenstein(cosVL, 0.56) * 3.0, 0.0, 0.65);

  float transmittance = 1.0;
  vec3 radiance = vec3(0.0);

  for (int i = 0; i < 32; i++) {
    if (i >= rayStepCount || transmittance < 0.04) break;
    float r0 = float(i) / fSteps;
    float r1 = (float(i) + 1.0) / fSteps;
    float w0 = (exp2(r0 * 2.4) - 1.0) / 4.278;
    float w1 = (exp2(r1 * 2.4) - 1.0) / 4.278;
    float stepLen = segLen * (w1 - w0);
    float distAlong = t0 + segLen * mix(w0, w1, 0.5);
    vec3 pos = u_cameraPosition + rayDir * distAlong;
    float dens = sampleCloudDensity(pos);
    if (dens > 0.002) {
      float optDepth = 0.0;
      float lSteps = float(max(u_lightSteps, 1));
      float lLen = min(u_thickness * 1.25, 7000.0) / lSteps;
      for (int li = 0; li < 4; li++) {
        if (li >= u_lightSteps) break;
        if (optDepth > 3.5) break;
        vec3 lp = pos + sunDir * ((float(li) + 0.5) * lLen);
        optDepth += sampleLightDensity(lp) * lLen * 0.00042;
      }
      float sunTrans = exp(-optDepth * 1.12);
      float altNorm = clamp((approxAltitude(pos) - u_baseAltitude) / u_thickness, 0.0, 1.0);
      vec3 surfN = normalize(pos * u_invEarthRadii);
      float dayDot = dot(surfN, sunDir);
      float dayVis = smoothstep(-0.10, 0.14, dayDot);
      float sunsetTint = smoothstep(-0.06, 0.06, dayDot) * (1.0 - smoothstep(0.06, 0.24, dayDot));

      vec3 sunCol = mix(vec3(0.98, 0.96, 0.92), vec3(1.04, 0.68, 0.42), sunsetTint) * dayVis;
      vec3 skyAmb = mix(vec3(0.14, 0.18, 0.28), vec3(0.48, 0.64, 0.84), dayVis) * mix(0.42, 0.66, altNorm);
      vec3 lighting = skyAmb + sunCol * (sunTrans * (0.60 + silver));

      // Gently melt far horizon clouds into atmospheric haze to avoid abrupt cutoff lines.
      float distFade = 1.0 - smoothstep(maxMarchDist * 0.55, maxMarchDist, distAlong);
      float extStep = dens * stepLen * 0.00054 * u_altitudeFade * distFade;
      float alpha = 1.0 - exp(-extStep);
      radiance += transmittance * alpha * lighting;
      transmittance *= 1.0 - alpha;
    }
  }

  float effectiveTrans = clamp(mix(1.0, transmittance, u_altitudeFade), 0.0, 1.0);
  vec3 softRadiance = (radiance * u_altitudeFade) / (1.0 + radiance * 0.25);
  // Cloud radiance and transmittance only. Composite over full-resolution Earth later.
  out_FragColor = vec4(softRadiance, effectiveTrans);
}
`;

const CLOUD_COMPOSITE_FRAGMENT = /* glsl */ `
uniform sampler2D colorTexture;
uniform sampler2D depthTexture;
uniform sampler2D cloudTexture;
in vec2 v_textureCoordinates;
void main() {
  vec4 scene = texture(colorTexture, v_textureCoordinates);
  // Smooth depth-aware bilinear composite so mountains & city horizons stay crisp without stair-steps.
  vec2 size = vec2(textureSize(cloudTexture, 0));
  vec2 grid = v_textureCoordinates * size - 0.5;
  vec2 base = floor(grid), f = fract(grid);
  float centerDepth = texture(depthTexture, v_textureCoordinates).r;
  vec4 cloud = vec4(0.0);
  float total = 0.0;
  for (int y = 0; y < 2; y++) {
    for (int x = 0; x < 2; x++) {
      vec2 uv = clamp((base + vec2(float(x), float(y)) + 0.5) / size, vec2(0.001), vec2(0.999));
      float d = texture(depthTexture, uv).r;
      float bW = (x == 0 ? 1.0 - f.x : f.x) * (y == 0 ? 1.0 - f.y : f.y);
      float edgeW = exp(-abs(d - centerDepth) * 140.0);
      float w = max(bW * mix(0.18, 1.0, edgeW), bW * 0.08 + 1.0e-4);
      cloud += texture(cloudTexture, uv) * w;
      total += w;
    }
  }
  cloud /= max(total, 1.0e-4);
  out_FragColor = vec4(cloud.rgb + scene.rgb * cloud.a, scene.a);
}
`;

export interface VolumetricCloudUpdateParams {
  enabled: boolean;
  cameraAltMeters: number;
  viewSteps: number;
  lightSteps: number;
  coverage?: number;
  windOffset?: number;
}

export interface VolumetricCloudController {
  composite: PostProcessStageComposite;
  textureScale: number;
  update: (params: VolumetricCloudUpdateParams) => void;
  setEumetsatMaskFromCanvas: (canvas: HTMLCanvasElement) => void;
  destroy: () => void;
}

function buildFallbackMaskDataUrl(): string {
  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 2;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = 'rgb(145, 145, 145)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  return canvas.toDataURL('image/png');
}

export function createVolumetricCloudStage(
  viewer: Viewer,
  textureScale = 0.4,
): VolumetricCloudController | null {
  try {
    const context = (viewer.scene as any).context;
    if (!context?.webgl2) {
      return null;
    }

    const ellipsoid = Ellipsoid.WGS84;
    const invEarth = new Cartesian3(
      1 / ellipsoid.radii.x,
      1 / ellipsoid.radii.y,
      1 / ellipsoid.radii.z,
    );
    const meanRadius = (ellipsoid.radii.x + ellipsoid.radii.y + ellipsoid.radii.z) / 3;
    const baseAltitude = 1600;
    const thickness = 6800;
    const invInner = new Cartesian3(
      1 / (ellipsoid.radii.x + baseAltitude),
      1 / (ellipsoid.radii.y + baseAltitude),
      1 / (ellipsoid.radii.z + baseAltitude),
    );
    const invOuter = new Cartesian3(
      1 / (ellipsoid.radii.x + baseAltitude + thickness),
      1 / (ellipsoid.radii.y + baseAltitude + thickness),
      1 / (ellipsoid.radii.z + baseAltitude + thickness),
    );

    let activeFade = 0;
    let cameraAlt = 12_000_000;
    let stepCount = 18;
    let lightSteps = 2;
    let coverage = 0.48;
    let windOffset = 0;
    const startMs = performance.now();

    const stage = new PostProcessStage({
      name: 'worldos_cloud_volume',
      fragmentShader: CLOUD_VOLUME_FRAGMENT,
      textureScale: Math.max(0.2, Math.min(1.0, Number.isFinite(textureScale) ? textureScale : 0.35)),
      sampleMode: PostProcessStageSampleMode.LINEAR,
      uniforms: {
        u_eumetsatMask: buildFallbackMaskDataUrl(),
        u_invEarthRadii: invEarth,
        u_invInnerRadii: invInner,
        u_invOuterRadii: invOuter,
        u_meanEarthRadius: meanRadius,
        u_baseAltitude: baseAltitude,
        u_thickness: thickness,
        u_coverage: () => coverage,
        u_density: 1.0,
        u_cloudScale: 240.0,
        u_windOffset: () => windOffset,
        u_time: () => (performance.now() - startMs) * 0.001,
        u_altitudeFade: () => activeFade,
        u_cameraAlt: () => cameraAlt,
        u_stepCount: () => stepCount,
        u_lightSteps: () => lightSteps,
        u_cameraPosition: () => viewer.camera.positionWC,
        u_cameraDirection: () => viewer.camera.directionWC,
        u_cameraRight: () => viewer.camera.rightWC,
        u_cameraUp: () => viewer.camera.upWC,
      },
    });
    const compose = new PostProcessStage({
      name: 'worldos_cloud_composite',
      fragmentShader: CLOUD_COMPOSITE_FRAGMENT,
      uniforms: { cloudTexture: stage.name },
      sampleMode: PostProcessStageSampleMode.LINEAR,
    });
    const composite = new PostProcessStageComposite({
      name: 'worldos_volumetric_clouds', stages: [stage, compose], inputPreviousStageTexture: false,
    });
    composite.enabled = false;
    viewer.scene.postProcessStages.add(composite);

    return {
      composite,
      textureScale: stage.textureScale,
      update: (params: VolumetricCloudUpdateParams) => {
        if (!params.enabled || params.viewSteps <= 0) {
          activeFade = 0;
          composite.enabled = false;
          return;
        }
        // Cross-fade smoothly into regional/lower atmosphere (< 480 km altitude)
        const fade =
          params.cameraAltMeters >= 480_000
            ? 0
            : params.cameraAltMeters <= 120_000
            ? 1
            : 1 - (params.cameraAltMeters - 120_000) / 360_000;
        activeFade = fade;
        cameraAlt = params.cameraAltMeters;
        stepCount = Math.max(0, Math.min(32, Math.round(params.viewSteps)));
        lightSteps = Math.max(0, Math.min(4, Math.round(params.lightSteps)));
        if (typeof params.coverage === 'number') coverage = params.coverage;
        if (typeof params.windOffset === 'number') windOffset = params.windOffset;
        composite.enabled = fade > 0.005;
      },
      setEumetsatMaskFromCanvas: (canvas: HTMLCanvasElement) => {
        try {
          if (viewer.isDestroyed()) return;
          stage.uniforms.u_eumetsatMask = canvas.toDataURL('image/png');
          viewer.scene.requestRender();
        } catch {
          // Keep existing fallback mask if data URI export fails
        }
      },
      destroy: () => {
        if (!viewer.isDestroyed()) {
          try {
            viewer.scene.postProcessStages.remove(composite);
          } catch {}
        }
      },
    };
  } catch (err) {
    console.warn('Volumetric clouds stage skipped (WebGL fallback):', err);
    return null;
  }
}
