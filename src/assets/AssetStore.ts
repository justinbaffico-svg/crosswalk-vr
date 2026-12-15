import * as THREE from 'three';
import type {
  CloudPrefabDef,
  CompiledScene,
  MaterialDef,
  MaterialsManifest,
  MeshesManifest,
  SceneIndexEntry,
} from '../types';

const BASE = './game-data/';

/**
 * Loads and caches everything under ./game-data/: the packed mesh buffer, the manifests,
 * per-scene JSON and textures. Geometries and materials are shared between scenes, so
 * callers must never dispose what this store hands out (use `dispose()` on the store instead).
 */
export class AssetStore {
  private meshBin: ArrayBuffer | null = null;
  private meshes: MeshesManifest = {};
  private materialDefs: MaterialsManifest = {};
  private cloudPrefabs: CloudPrefabDef[] = [];
  private sceneIndex: SceneIndexEntry[] = [];

  private corePromise: Promise<void> | null = null;
  private readonly geometryCache = new Map<string, THREE.BufferGeometry>();
  private readonly materialCache = new Map<string, THREE.Material>();
  private readonly materialReady = new Map<string, Promise<void>>();
  private readonly textures: THREE.Texture[] = [];
  private readonly scenePromises = new Map<number, Promise<CompiledScene>>();
  private readonly textureLoader = new THREE.TextureLoader();
  private readonly warned = new Set<string>();
  private fallbackMaterial: THREE.Material | null = null;

  // ---------------------------------------------------------------- core loading

  loadCore(onProgress?: (p: number) => void): Promise<void> {
    if (!this.corePromise) {
      this.corePromise = this.doLoadCore(onProgress).catch((err) => {
        this.corePromise = null; // allow retry
        throw err;
      });
    } else if (onProgress) {
      onProgress(1);
    }
    return this.corePromise;
  }

  private async doLoadCore(onProgress?: (p: number) => void): Promise<void> {
    const report = (p: number) => onProgress?.(Math.max(0, Math.min(1, p)));
    report(0);

    // meshes.bin dominates the download (~2 MB): give it 80% of the progress bar.
    const jsonWeights = [0.05, 0.05, 0.05, 0.05];
    let jsonDone = 0;
    let binFraction = 0;
    const emit = () => report(binFraction * 0.8 + jsonDone);

    const tickJson = <T>(p: Promise<T>, weight: number): Promise<T> =>
      p.then((v) => {
        jsonDone += weight;
        emit();
        return v;
      });

    const [bin, meshes, materials, clouds, index] = await Promise.all([
      this.fetchBinary(`${BASE}meshes.bin`, (f) => {
        binFraction = f;
        emit();
      }),
      tickJson(this.fetchJson<MeshesManifest>(`${BASE}meshes.json`), jsonWeights[0]),
      tickJson(this.fetchJson<MaterialsManifest>(`${BASE}materials.json`), jsonWeights[1]),
      tickJson(this.fetchJson<CloudPrefabDef[]>(`${BASE}clouds.json`), jsonWeights[2]),
      tickJson(this.fetchJson<SceneIndexEntry[]>(`${BASE}scenes_index.json`), jsonWeights[3]),
    ]);

    this.meshBin = bin;
    this.meshes = meshes;
    this.materialDefs = materials;
    this.cloudPrefabs = clouds;
    this.sceneIndex = index;
    report(1);
  }

  private async fetchJson<T>(url: string): Promise<T> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Failed to load ${url}: ${res.status} ${res.statusText}`);
    return (await res.json()) as T;
  }

  private async fetchBinary(url: string, onFraction?: (f: number) => void): Promise<ArrayBuffer> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Failed to load ${url}: ${res.status} ${res.statusText}`);
    const total = Number(res.headers.get('content-length')) || 0;
    if (!res.body || !total) {
      const buf = await res.arrayBuffer();
      onFraction?.(1);
      return buf;
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      onFraction?.(Math.min(1, received / total));
    }
    const out = new Uint8Array(received);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    onFraction?.(1);
    return out.buffer;
  }

  // ---------------------------------------------------------------- scenes

  getSceneIndex(): SceneIndexEntry[] {
    return this.sceneIndex;
  }

  getCloudPrefabs(): CloudPrefabDef[] {
    return this.cloudPrefabs;
  }

  /** Fetches (and caches) a compiled scene, and kicks off + awaits every texture it needs. */
  loadScene(buildIndex: number): Promise<CompiledScene> {
    let p = this.scenePromises.get(buildIndex);
    if (!p) {
      p = this.doLoadScene(buildIndex).catch((err) => {
        this.scenePromises.delete(buildIndex);
        throw err;
      });
      this.scenePromises.set(buildIndex, p);
    }
    return p;
  }

  private async doLoadScene(buildIndex: number): Promise<CompiledScene> {
    if (!this.corePromise) throw new Error('AssetStore.loadCore() must be called before loadScene()');
    await this.corePromise;
    const entry = this.sceneIndex.find((e) => e.buildIndex === buildIndex);
    if (!entry) throw new Error(`Unknown scene buildIndex ${buildIndex}`);
    const scene = await this.fetchJson<CompiledScene>(`${BASE}scenes/${entry.file}`);

    // Pre-warm every material (and so every texture) the scene will ask for.
    const keys = new Set<string>();
    for (const b of scene.staticInstances) b.materials.forEach((k) => keys.add(k));
    for (const c of scene.cars) for (const p of c.parts) p.materials.forEach((k) => keys.add(k));
    for (const l of scene.crossLights) l.materials.forEach((k) => keys.add(k));
    if (scene.crossLights.length) {
      keys.add('T_CrossLight_On');
      keys.add('T_CrossLight_Off');
    }
    for (const c of this.cloudPrefabs) c.materials.forEach((k) => keys.add(k));
    await Promise.all([...keys].map((k) => (this.getMaterial(k), this.materialReady.get(k))));
    return scene;
  }

  // ---------------------------------------------------------------- geometry

  getGeometry(meshKey: string): THREE.BufferGeometry {
    const cached = this.geometryCache.get(meshKey);
    if (cached) return cached;

    const bin = this.meshBin;
    const meta = this.meshes[meshKey];
    if (!bin) throw new Error('AssetStore.loadCore() must finish before getGeometry()');
    if (!meta) throw new Error(`Unknown mesh "${meshKey}"`);

    const f32 = (range: [number, number]) =>
      new Float32Array(bin.slice(range[0], range[0] + range[1] * 4));

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(f32(meta.pos), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(f32(meta.nrm), 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(f32(meta.uv), 2));

    const [idxOffset, idxCount, bits] = meta.idx;
    const indices =
      bits === 16
        ? new Uint16Array(bin.slice(idxOffset, idxOffset + idxCount * 2))
        : new Uint32Array(bin.slice(idxOffset, idxOffset + idxCount * 4));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));

    for (const g of meta.groups) geometry.addGroup(g.start, g.count, g.materialIndex);

    geometry.boundingBox = new THREE.Box3(
      new THREE.Vector3(...meta.bounds[0]),
      new THREE.Vector3(...meta.bounds[1]),
    );
    geometry.computeBoundingSphere();

    this.geometryCache.set(meshKey, geometry);
    return geometry;
  }

  // ---------------------------------------------------------------- materials

  getMaterial(matKey: string): THREE.Material {
    const cached = this.materialCache.get(matKey);
    if (cached) return cached;

    const def = this.materialDefs[matKey];
    if (!def) {
      if (!this.warned.has(matKey)) {
        this.warned.add(matKey);
        console.warn(`[AssetStore] Unknown material "${matKey}", using fallback`);
      }
      return this.getFallbackMaterial();
    }

    const material = this.buildMaterial(matKey, def);
    this.materialCache.set(matKey, material);
    return material;
  }

  /** One material, or an array when a multi-submesh geometry needs per-group materials. */
  getMaterials(matKeys: string[]): THREE.Material | THREE.Material[] {
    if (matKeys.length === 1) return this.getMaterial(matKeys[0]);
    return matKeys.map((k) => this.getMaterial(k));
  }

  private getFallbackMaterial(): THREE.Material {
    if (!this.fallbackMaterial) {
      this.fallbackMaterial = new THREE.MeshStandardMaterial({ color: 0xff00ff });
    }
    return this.fallbackMaterial;
  }

  private buildMaterial(key: string, def: MaterialDef): THREE.Material {
    const color = new THREE.Color().setRGB(def.color[0], def.color[1], def.color[2], THREE.SRGBColorSpace);
    const side = def.doubleSide ? THREE.DoubleSide : THREE.FrontSide;
    const hasOpacity = def.transparent || def.opacity < 1;
    // Fully invisible helper materials (Unity "transparent" with alpha 0) are not drawn at all.
    const invisible = def.transparent && def.opacity <= 0;
    // Cut-out foliage: use an alpha test as well so overlapping leaves don't need sorting.
    const alphaTest = def.alphaTest > 0 ? def.alphaTest : def.transparent && def.map && def.opacity > 0 ? 0.35 : 0;

    let map: THREE.Texture | null = null;
    let ready: Promise<void> = Promise.resolve();
    if (def.map) {
      const url = `${BASE}textures/${def.map}`;
      let resolveReady!: () => void;
      ready = new Promise<void>((resolve) => {
        resolveReady = resolve;
      });
      const tex = this.textureLoader.load(url, () => resolveReady(), undefined, () => {
        console.warn(`[AssetStore] Failed to load texture ${url}`);
        resolveReady();
      });
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(def.tiling[0], def.tiling[1]);
      tex.offset.set(def.offset[0], def.offset[1]);
      tex.anisotropy = 4;
      this.textures.push(tex);
      map = tex;
    }
    this.materialReady.set(key, ready);

    let material: THREE.MeshBasicMaterial | THREE.MeshStandardMaterial;
    if (def.unlit) {
      material = new THREE.MeshBasicMaterial({ color, map, side });
      // Unlit materials are authored as final display colours; keep them out of ACES so the
      // buildings and sky stay bright and saturated like the original.
      material.toneMapped = false;
    } else {
      const std = new THREE.MeshStandardMaterial({
        color,
        map,
        side,
        roughness: def.roughness,
        metalness: def.metalness,
      });
      if (def.emissive.some((v) => v > 0)) {
        std.emissive = new THREE.Color().setRGB(def.emissive[0], def.emissive[1], def.emissive[2], THREE.SRGBColorSpace);
      }
      material = std;
    }

    material.name = key;
    material.transparent = hasOpacity;
    material.opacity = def.opacity;
    material.alphaTest = alphaTest;
    if (hasOpacity && alphaTest > 0) material.depthWrite = true;
    else if (hasOpacity) material.depthWrite = false;
    if (invisible) material.visible = false;
    return material;
  }

  /** Frees GPU resources for everything this store created. Only call on app teardown. */
  dispose(): void {
    for (const g of this.geometryCache.values()) g.dispose();
    for (const m of this.materialCache.values()) m.dispose();
    for (const t of this.textures) t.dispose();
    this.fallbackMaterial?.dispose();
    this.geometryCache.clear();
    this.materialCache.clear();
    this.materialReady.clear();
    this.scenePromises.clear();
    this.textures.length = 0;
  }
}
