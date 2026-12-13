import { Cartesian3, HeadingPitchRoll, Math as CesiumMath, Model, SceneTransforms, ShadowMode, Transforms, Viewer } from 'cesium';
import type { AircraftState } from '../api';
import { ACCEPTED_AIRCRAFT_ASSETS, AircraftAsset, AircraftLodTier, exactAircraftAsset } from './assetRegistry';
import type { GraphicsQualityProfile } from '../cesium/atmosphereEngine';

type Tracked = {
  state: AircraftState;
  position: Cartesian3;
  billboard: { show: boolean; position: Cartesian3 };
  heading: number;
  asset: AircraftAsset;
};

type Loaded = {
  model: Model;
  tier: AircraftLodTier;
  url: string;
  item: Tracked;
};

/** Select an LOD tier using camera range and device profile while keeping global billboards beyond range. */
export function selectAircraftLodTier(
  distanceMeters: number,
  quality: GraphicsQualityProfile,
  mobile: boolean,
  currentTier?: AircraftLodTier | null,
): AircraftLodTier | null {
  if (quality === 'off') return null;
  const memory = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory : undefined;
  const constrained = mobile || quality === 'low' || (memory !== undefined && memory <= 4);

  const maxDist = constrained ? 8_000 : quality === 'medium' ? 14_000 : 18_000;
  if (distanceMeters > maxDist) return null;

  if (constrained) {
    // Budget mobile / low profiles cap at Medium/Far LODs and skip heavy close-up textures
    if (currentTier === 'medium' && distanceMeters < 2_200) return 'medium';
    if (currentTier === 'far' && distanceMeters > 1_500) return 'far';
    return distanceMeters < 1_800 ? 'medium' : 'far';
  }

  const closeLimit = quality === 'ultra' ? 1_300 : quality === 'high' ? 1_000 : 650;
  const medLimit = quality === 'medium' ? 4_200 : 5_200;

  if (currentTier === 'close') {
    if (distanceMeters <= closeLimit * 1.25) return 'close';
    if (distanceMeters <= medLimit) return 'medium';
    return 'far';
  }
  if (currentTier === 'medium') {
    if (distanceMeters < closeLimit * 0.85) return 'close';
    if (distanceMeters <= medLimit * 1.15) return 'medium';
    return 'far';
  }
  if (currentTier === 'far') {
    if (distanceMeters < closeLimit * 0.85) return 'close';
    if (distanceMeters < medLimit * 0.85) return 'medium';
    return 'far';
  }

  if (distanceMeters < closeLimit) return 'close';
  if (distanceMeters < medLimit) return 'medium';
  return 'far';
}

export function resolveLodUrl(asset: AircraftAsset, tier: AircraftLodTier): string {
  return asset.lods?.[tier] || asset.url;
}

/** A capped, on-demand 3D LOD cache layered cleanly on top of persistent global GPU billboards. */
export class AircraftModelLayer {
  private readonly loaded = new Map<string, Loaded>();
  private readonly pending = new Map<string, string>();
  private tracked = new Map<string, Tracked>();
  private desired = new Map<string, AircraftLodTier>();
  private generation = 0;
  private lastScan = 0;
  private disposed = false;
  private visible = true;

  constructor(private readonly viewer: Viewer) {}

  sync(
    items: Iterable<{
      id: string;
      state: AircraftState;
      position: Cartesian3;
      billboard: { show: boolean; position: Cartesian3 };
      heading: number;
    }>,
    quality: GraphicsQualityProfile,
    mobile: boolean,
  ): void {
    const next = new Map<string, Tracked>();
    for (const item of items) {
      const asset = exactAircraftAsset(item.state.attributes, item.state.truth_class);
      if (asset) next.set(item.id, { ...item, asset });
    }
    this.tracked = next;
    this.update(true, performance.now(), quality, mobile);
  }

  update(force = false, now = performance.now(), quality: GraphicsQualityProfile = 'medium', mobile = false): void {
    if (this.disposed || this.viewer.isDestroyed()) return;

    // 1. Always keep loaded active models locked 1:1 onto dead-reckoned positions each frame
    for (const [id, entry] of this.loaded) {
      const tracked = this.tracked.get(id);
      if (tracked) {
        tracked.position = tracked.billboard.position;
        entry.item = tracked;
        entry.model.id = { _worldosType: 'aircraft', _worldosData: tracked.state };
        entry.model.modelMatrix = this.matrix(tracked);
        if (this.visible) {
          tracked.billboard.show = !entry.model.ready;
        }
      }
    }

    // 2. Throttle frustum culling & LOD selection sweeps to ~650ms unless forced
    if (!force && now - this.lastScan < 650) return;
    this.lastScan = now;

    const camera = this.viewer.camera;
    const scene = this.viewer.scene;
    const memory = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory : undefined;
    const cap = !this.visible || quality === 'off'
      ? 0
      : mobile || (memory !== undefined && memory <= 4)
        ? 2
        : quality === 'low'
          ? 3
          : quality === 'ultra'
            ? 12
            : quality === 'high'
              ? 8
              : 6;

    if (cap === 0 || camera.positionCartographic.height > 32_000) {
      this.desired.clear();
      for (const id of [...this.loaded.keys()]) this.remove(id);
      return;
    }

    for (const item of this.tracked.values()) item.position = item.billboard.position;

    const candidates: Array<{ id: string; item: Tracked; tier: AircraftLodTier; distSq: number }> = [];
    for (const [id, item] of this.tracked.entries()) {
      const dist = Cartesian3.distance(camera.positionWC, item.position);
      const existing = this.loaded.get(id);
      const tier = selectAircraftLodTier(dist, quality, mobile, existing?.tier);
      if (!tier) continue;
      const pixel = SceneTransforms.worldToWindowCoordinates(scene, item.position);
      if (!pixel || pixel.x < -120 || pixel.y < -120 || pixel.x > scene.canvas.clientWidth + 120 || pixel.y > scene.canvas.clientHeight + 120) {
        continue;
      }
      candidates.push({ id, item, tier, distSq: dist * dist });
    }

    candidates.sort((a, b) => a.distSq - b.distSq);
    const selected = candidates.slice(0, cap);

    const nextDesired = new Map<string, AircraftLodTier>();
    for (const c of selected) nextDesired.set(c.id, c.tier);
    this.desired = nextDesired;

    for (const [id, entry] of [...this.loaded.entries()]) {
      const targetTier = nextDesired.get(id);
      const tracked = this.tracked.get(id);
      if (!targetTier || !tracked || tracked.asset !== entry.item.asset) {
        this.remove(id);
      }
    }

    for (const { id, item, tier } of selected) {
      const targetUrl = resolveLodUrl(item.asset, tier);
      const entry = this.loaded.get(id);
      const isTargetAlreadyLoaded = entry && entry.url === targetUrl;
      if (!isTargetAlreadyLoaded && this.pending.get(id) !== targetUrl) {
        void this.load(id, item, tier, targetUrl);
      }
    }
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    for (const { model, item } of this.loaded.values()) {
      model.show = visible;
      item.billboard.show = visible && !model.ready;
    }
  }

  private matrix(item: Tracked) {
    return Transforms.headingPitchRollToFixedFrame(
      item.position,
      new HeadingPitchRoll(CesiumMath.toRadians(item.heading + item.asset.headingOffsetDegrees), 0, 0),
    );
  }

  private async load(id: string, item: Tracked, tier: AircraftLodTier, url: string): Promise<void> {
    this.pending.set(id, url);
    const generation = this.generation;
    try {
      const model = await Model.fromGltfAsync({
        url,
        modelMatrix: this.matrix(item),
        scale: item.asset.scale,
        minimumPixelSize: 0,
        maximumScale: item.asset.scale,
        shadows: ShadowMode.DISABLED,
        id: { _worldosType: 'aircraft', _worldosData: item.state },
        credit: `${item.asset.license} · ${item.asset.attribution ?? item.asset.sourceUrl}`,
        showCreditsOnScreen: true,
      });

      const currentDesired = this.desired.get(id);
      const currentTracked = this.tracked.get(id);
      const expectedUrl = currentDesired && currentTracked ? resolveLodUrl(currentTracked.asset, currentDesired) : null;
      if (
        this.disposed ||
        generation !== this.generation ||
        !currentDesired ||
        expectedUrl !== url ||
        currentTracked?.asset !== item.asset ||
        this.viewer.isDestroyed()
      ) {
        model.destroy();
        return;
      }

      // Add new LOD cleanly and swap out older LOD only once ready to eliminate pop-to-billboard flashes
      const finalizeSwap = () => {
        if (this.disposed || this.viewer.isDestroyed()) return;
        const liveDesired = this.desired.get(id);
        const liveTracked = this.tracked.get(id);
        const liveExpectedUrl = liveDesired && liveTracked ? resolveLodUrl(liveTracked.asset, liveDesired) : null;
        if (generation !== this.generation || !liveTracked || liveExpectedUrl !== url) {
          this.viewer.scene.primitives.remove(model);
          return;
        }
        const prev = this.loaded.get(id);
        if (prev && prev.model !== model) {
          this.viewer.scene.primitives.remove(prev.model);
        }
        model.show = this.visible;
        model.modelMatrix = this.matrix(liveTracked);
        this.loaded.set(id, { model, tier, url, item: liveTracked });
        if (this.visible) liveTracked.billboard.show = false;
        this.viewer.scene.requestRender();
      };

      model.errorEvent.addEventListener((error: unknown) => {
        console.warn('WORLDOS aircraft model render failed', id, url, error);
        if (!this.viewer.isDestroyed()) this.viewer.scene.primitives.remove(model);
        if (this.loaded.get(id)?.model === model) this.remove(id);
      });

      this.viewer.scene.primitives.add(model);
      if (model.ready) {
        finalizeSwap();
      } else {
        // Keep previous LOD (or billboard if first load) visible until readyEvent fires
        model.show = false;
        model.readyEvent.addEventListener(finalizeSwap);
      }
      this.viewer.scene.requestRender();
    } catch (error) {
      // A failed asset leaves the verified observation and its billboard intact.
      console.warn('WORLDOS aircraft model load failed', id, url, error);
    } finally {
      if (this.pending.get(id) === url) this.pending.delete(id);
    }
  }

  private remove(id: string): void {
    const entry = this.loaded.get(id);
    if (!entry) return;
    entry.item.billboard.show = true;
    if (!this.viewer.isDestroyed()) this.viewer.scene.primitives.remove(entry.model);
    this.loaded.delete(id);
  }

  dispose(): void {
    this.disposed = true;
    this.generation++;
    this.pending.clear();
    this.desired.clear();
    for (const id of [...this.loaded.keys()]) this.remove(id);
    this.tracked.clear();
  }
}

/** Enable the on-demand 3D aircraft layer only when at least one QA-approved asset exists. */
export const hasAcceptedAircraftModels = Object.keys(ACCEPTED_AIRCRAFT_ASSETS).length > 0;
