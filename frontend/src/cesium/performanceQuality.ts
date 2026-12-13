import type { GraphicsQualityProfile, QualityPresetConfig } from './atmosphereEngine';

/** Hysteresis prevents a slow tile upload or GC pause from changing quality. */
export class PerformanceQualityController {
  private samples: number[] = [];
  private lastDecision = 0;
  private recoveryWindows = 0;
  private level = 0;

  reset() { this.samples = []; this.level = 0; this.lastDecision = 0; this.recoveryWindows = 0; }

  sample(now: number, frameMs: number, moving: boolean): number {
    if (!Number.isFinite(frameMs) || frameMs <= 0 || frameMs > 500 || document.hidden) return this.level;
    this.samples.push(frameMs);
    if (now - this.lastDecision < 4000 || this.samples.length < 24) return this.level;
    const sorted = this.samples.sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    this.samples = []; this.lastDecision = now;
    if (median > (moving ? 30 : 35)) {
      this.level = Math.min(3, this.level + 1); this.recoveryWindows = 0;
    } else if (median < 21) {
      if (++this.recoveryWindows >= 3) { this.level = Math.max(0, this.level - 1); this.recoveryWindows = 0; }
    } else this.recoveryWindows = 0;
    return this.level;
  }

  apply(preset: QualityPresetConfig, level: number, moving: boolean): QualityPresetConfig {
    const pressure = Math.max(level, moving ? 1 : 0);
    // Keep framebuffer resolutionScale stable so Cesium does not reallocate GPU render targets mid-motion.
    return {
      ...preset,
      msaaSamples: pressure > 0 ? 1 : preset.msaaSamples,
      maximumScreenSpaceError: preset.maximumScreenSpaceError + pressure * 0.45,
      cloudViewSteps: preset.enableVolumetricClouds ? Math.max(6, Math.round(preset.cloudViewSteps * (1 - pressure * 0.18))) : 0,
      cloudLightSteps: preset.enableVolumetricClouds ? Math.max(1, preset.cloudLightSteps - Math.ceil(pressure / 2)) : 0,
    };
  }
}

export function readQualityPreference(): GraphicsQualityProfile {
  try {
    const value = localStorage.getItem('worldos.graphicsQuality');
    if (['ultra', 'high', 'medium', 'low', 'off'].includes(value || '')) return value as GraphicsQualityProfile;
  } catch { /* Storage may be unavailable. */ }
  return 'medium';
}
