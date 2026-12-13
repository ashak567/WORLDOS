import { Cartesian3, HeadingPitchRoll, Math as CesiumMath, Model, SceneTransforms, ShadowMode, Transforms, Viewer } from 'cesium';
import type { AircraftState } from '../api';
import { ACCEPTED_AIRCRAFT_ASSETS, AircraftAsset, exactAircraftAsset } from './assetRegistry';
import type { GraphicsQualityProfile } from '../cesium/atmosphereEngine';

type Tracked = { state: AircraftState; position: Cartesian3; billboard: { show: boolean; position: Cartesian3 }; heading: number; asset: AircraftAsset };
type Loaded = { model: Model; item: Tracked };

/** A small near-camera cache. The billboard collection remains the global LOD. */
export class AircraftModelLayer {
  private readonly loaded = new Map<string, Loaded>();
  private readonly pending = new Set<string>();
  private tracked = new Map<string, Tracked>();
  private desired = new Set<string>();
  private generation = 0;
  private lastUpdate = 0;
  private disposed = false;
  private visible = true;

  constructor(private readonly viewer: Viewer) {}

  sync(items: Iterable<{ id: string; state: AircraftState; position: Cartesian3; billboard: { show: boolean; position: Cartesian3 }; heading: number }>, quality: GraphicsQualityProfile, mobile: boolean): void {
    const next = new Map<string, Tracked>();
    for (const item of items) {
      const asset = exactAircraftAsset(item.state.attributes);
      if (asset) next.set(item.id, { ...item, asset });
    }
    this.tracked = next;
    this.update(true, performance.now(), quality, mobile);
  }

  update(force = false, now = performance.now(), quality: GraphicsQualityProfile = 'medium', mobile = false): void {
    if (this.disposed || this.viewer.isDestroyed()) return;
    if (!force && now - this.lastUpdate < 750) return;
    this.lastUpdate = now;
    const camera = this.viewer.camera;
    const scene = this.viewer.scene;
    const memory = (navigator as Navigator & {deviceMemory?: number}).deviceMemory;
    const cap = !this.visible || quality === 'off' ? 0 : mobile || (memory !== undefined && memory <= 4) ? 1 : quality === 'low' ? 2 : quality === 'ultra' ? 16 : quality === 'high' ? 12 : 6;
    for (const item of this.tracked.values()) item.position = item.billboard.position;
    const eligible = [...this.tracked.entries()].filter(([, item]) => {
      const meters = Cartesian3.distance(camera.positionWC, item.position);
      if (meters > 60_000 || camera.positionCartographic.height > 85_000) return false;
      const pixel = SceneTransforms.worldToWindowCoordinates(scene, item.position);
      return !!pixel && pixel.x >= -100 && pixel.y >= -100 && pixel.x <= scene.canvas.clientWidth + 100 && pixel.y <= scene.canvas.clientHeight + 100;
    }).sort((a, b) => Cartesian3.distanceSquared(camera.positionWC, a[1].position) - Cartesian3.distanceSquared(camera.positionWC, b[1].position)).slice(0, cap);
    const desired = new Set(eligible.map(([id]) => id));
    this.desired = desired;
    for (const [id, entry] of this.loaded) {
      if (!desired.has(id) || this.tracked.get(id)?.asset !== entry.item.asset) this.remove(id);
    }
    for (const [id, item] of eligible) {
      const entry = this.loaded.get(id);
      if (entry) {
        entry.item = item;
        entry.model.id = { _worldosType: 'aircraft', _worldosData: item.state };
        entry.model.modelMatrix = this.matrix(item);
        item.billboard.show = !entry.model.ready;
      } else if (!this.pending.has(id)) {
        void this.load(id, item);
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
    return Transforms.headingPitchRollToFixedFrame(item.position, new HeadingPitchRoll(CesiumMath.toRadians(item.heading + item.asset.headingOffsetDegrees), 0, 0));
  }

  private async load(id: string, item: Tracked): Promise<void> {
    this.pending.add(id);
    const generation = this.generation;
    try {
      const model = await Model.fromGltfAsync({
        url: item.asset.url, modelMatrix: this.matrix(item), scale: item.asset.scale,
        minimumPixelSize: 0, maximumScale: item.asset.scale, shadows: ShadowMode.DISABLED,
        id: { _worldosType: 'aircraft', _worldosData: item.state },
        credit: `${item.asset.license} · ${item.asset.sourceUrl}`,
        showCreditsOnScreen: true,
      });
      if (this.disposed || generation !== this.generation || !this.desired.has(id) || this.tracked.get(id)?.asset !== item.asset || this.viewer.isDestroyed()) {
        model.destroy();
        return;
      }
      this.viewer.scene.primitives.add(model);
      this.loaded.set(id, { model, item });
      model.readyEvent.addEventListener(() => {
        if (this.loaded.get(id)?.model === model && this.visible) this.loaded.get(id)!.item.billboard.show = false;
      });
      model.errorEvent.addEventListener((error: unknown) => {
        console.warn('WORLDOS aircraft model render failed', id, error);
        if (this.loaded.get(id)?.model === model) this.remove(id);
      });
      item.billboard.show = !model.ready;
      this.viewer.scene.requestRender();
    } catch (error) {
      // A failed asset leaves the verified observation and its billboard intact.
      console.warn('WORLDOS aircraft model load failed', id, error);
    } finally {
      this.pending.delete(id);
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
    for (const id of this.loaded.keys()) this.remove(id);
    this.tracked.clear();
  }
}

/** Avoid even constructing a layer when no artwork has passed QA. */
export const hasAcceptedAircraftModels = Object.keys(ACCEPTED_AIRCRAFT_ASSETS).length > 0;
