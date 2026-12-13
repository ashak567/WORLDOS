import { CustomDataSource, Entity, Viewer } from 'cesium';

/** Independent, persistent collections. Polls retain the Entity object used by picking. */
export class EntityLayers {
  private sources = new Map<string, CustomDataSource>();

  sync(viewer: Viewer, name: string, show: boolean, build: (add: (id: string, options: Entity.ConstructorOptions) => Entity) => void) {
    let source = this.sources.get(name);
    if (!source) {
      source = new CustomDataSource(`worldos-${name}`);
      this.sources.set(name, source);
      void viewer.dataSources.add(source);
    }
    source.show = show;
    const collection = source.entities;
    const seen = new Set<string>();
    collection.suspendEvents();
    try {
      build((id, options) => {
        seen.add(id);
        let entity = collection.getById(id);
        if (!entity) return collection.add({ ...options, id });
        // Assign through Cesium's public property setters, keeping identity and selection.
        const replacement = new Entity({ ...options, id });
        for (const key of replacement.propertyNames) {
          if (key !== 'id') (entity as any)[key] = (replacement as any)[key];
        }
        entity.name = replacement.name;
        return entity;
      });
      for (const entity of [...collection.values]) {
        if (!seen.has(entity.id)) collection.remove(entity);
      }
    } finally {
      collection.resumeEvents();
    }
    viewer.scene.requestRender();
  }

  setShow(show: boolean) { for (const source of this.sources.values()) source.show = show; }
  clear() { this.sources.clear(); }
}
