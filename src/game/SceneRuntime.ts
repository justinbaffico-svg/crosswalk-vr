import * as THREE from 'three';
import type { AssetStore } from '../assets/AssetStore';
import type {
  CarAudioDef,
  CarDef,
  CheckZoneDef,
  CompiledScene,
  CrossButtonDef,
  CrosswalkDef,
  StaticInstanceBatch,
} from '../types';

export type CheckZoneName = 'left1' | 'right' | 'left2';

const SKY_COLOR = '#62b8f5';
const DEFAULT_RAY_DIST = 150;
const MIN_COLLIDER_THICKNESS = 0.25;
const CLOUD_BASE_SPEED = 3; // units/s, drifting toward -Z (Unity +Z)
const CAR_TURN_RATE = 10; // 1/s smoothing of heading at path corners
const MAX_STEP = 0.1; // clamp dt so a stalled tab does not teleport cars

const CLOUD_MESH = /^Cloud_\d+\.obj$/;
const LIGHT_ON = 'T_CrossLight_On';
const LIGHT_OFF = 'T_CrossLight_Off';

const _m4 = new THREE.Matrix4();
const _t = new THREE.Matrix4();
const _v = new THREE.Vector3();
const _ndc = new THREE.Vector2(0, 0);
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();

interface CarRuntime {
  def: CarDef;
  root: THREE.Group;
  points: THREE.Vector3[];
  pos: THREE.Vector3; // === root.position
  next: number; // index of the waypoint being driven toward
  dir: 1 | -1;
  heading: THREE.Vector3; // unit travel direction on the XZ plane
  yaw: number;
  center: THREE.Vector3; // collision box in car-local space
  half: THREE.Vector3;
}

interface CrossLightRuntime {
  mesh: THREE.Mesh;
  group: 1 | 2;
  onMaterial: THREE.Material | THREE.Material[];
  offMaterial: THREE.Material | THREE.Material[];
}

interface CloudBatch {
  mesh: THREE.InstancedMesh;
  positions: THREE.Vector3[];
  quats: THREE.Quaternion[];
  scales: THREE.Vector3[];
  speeds: number[];
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Builds a CompiledScene into a THREE.Scene and animates the moving parts (traffic, clouds,
 * crosswalk lights). Geometries and materials come from the shared AssetStore and are never
 * disposed here.
 *
 * Car orientation: in the exported data a car's nose points toward its local -Z (Unity +Z
 * forward becomes Three.js -Z forward). `Object3D.lookAt` aims +Z, so yaw is set directly:
 * `yaw = atan2(-dx, -dz)` turns local -Z onto the travel direction (dx, dz).
 */
export class SceneRuntime {
  readonly scene = new THREE.Scene();
  readonly root = new THREE.Group();
  /** Camera far plane needed to see the whole sky dome (radius ~330) and distant clouds. */
  readonly suggestedFar = 1500;

  private readonly cars: CarRuntime[] = [];
  private readonly crossLights: CrossLightRuntime[] = [];
  private readonly cloudBatches: CloudBatch[] = [];
  private readonly crosswalkColliders: THREE.Mesh[] = [];
  private readonly buttonColliders: THREE.Mesh[] = [];
  private readonly zoneColliders = new Map<CheckZoneName, THREE.Mesh[]>();
  private readonly carAudioStates: Array<{ pos: THREE.Vector3; audio: CarAudioDef | null }> = [];

  private readonly lights: THREE.Light[] = [];
  private readonly ownedGeometries: THREE.BufferGeometry[] = [];
  private readonly ownedMaterials: THREE.Material[] = [];
  private readonly instanced: THREE.InstancedMesh[] = [];
  private readonly raycaster = new THREE.Raycaster();
  private cloudSpawnZ = 344;
  private disposed = false;

  constructor(
    private readonly assets: AssetStore,
    readonly data: CompiledScene,
  ) {
    this.scene.background = new THREE.Color(SKY_COLOR);
    this.scene.add(this.root);

    this.buildLights();
    this.buildStatic();
    this.buildClouds();
    this.buildCars();
    this.buildCrossLights();
    this.buildColliders();
  }

  // ------------------------------------------------------------------ build

  private buildLights(): void {
    // Three.js (non-legacy) lights need a factor of PI to match Unity's look at the same intensity.
    const ambient = new THREE.AmbientLight(0xffffff, 0.35 * Math.PI);
    const hemi = new THREE.HemisphereLight(0xdff0ff, 0xb5ab98, 0.3 * Math.PI);
    this.root.add(ambient, hemi);
    this.lights.push(ambient, hemi);

    for (const def of this.data.lights) {
      if (def.type !== 1) continue; // only directional lights are used by the original scenes
      const light = new THREE.DirectionalLight(
        new THREE.Color().setRGB(def.color[0], def.color[1], def.color[2], THREE.SRGBColorSpace),
        def.intensity * 0.9 * Math.PI,
      );
      // `dir` is the direction the light travels; sit on the opposite side, aiming at the origin.
      light.position.set(-def.dir[0], -def.dir[1], -def.dir[2]).normalize().multiplyScalar(200);
      light.target.position.set(0, 0, 0);
      this.root.add(light, light.target);
      this.lights.push(light);
    }
  }

  private makeMesh(meshKey: string, matKeys: string[]): THREE.Mesh {
    const geometry = this.assets.getGeometry(meshKey);
    return new THREE.Mesh(geometry, this.assets.getMaterials(matKeys));
  }

  private buildStatic(): void {
    for (const batch of this.data.staticInstances) {
      if (CLOUD_MESH.test(batch.mesh)) continue; // handled (and animated) in buildClouds()
      this.addStaticBatch(batch);
    }
  }

  private addStaticBatch(batch: StaticInstanceBatch): void {
    const geometry = this.assets.getGeometry(batch.mesh);
    const material = this.assets.getMaterials(batch.materials);
    const isSky = batch.mesh === 'Skydome.obj';

    // Mirrored (negative-determinant) transforms flip winding, which InstancedMesh cannot
    // handle per instance, so those few go in as individual meshes.
    const regular: number[][] = [];
    const mirrored: number[][] = [];
    for (const arr of batch.matrices) {
      _m4.fromArray(arr);
      (_m4.determinant() < 0 ? mirrored : regular).push(arr);
    }

    for (const arr of mirrored) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.matrixAutoUpdate = false;
      mesh.matrix.fromArray(arr);
      mesh.matrixWorldNeedsUpdate = true;
      this.root.add(mesh);
    }

    if (regular.length === 1) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.matrixAutoUpdate = false;
      mesh.matrix.fromArray(regular[0]);
      mesh.matrixWorldNeedsUpdate = true;
      if (isSky) {
        mesh.frustumCulled = false;
        mesh.renderOrder = -10;
      }
      this.root.add(mesh);
    } else if (regular.length > 1) {
      const inst = new THREE.InstancedMesh(geometry, material, regular.length);
      for (let i = 0; i < regular.length; i++) inst.setMatrixAt(i, _m4.fromArray(regular[i]));
      inst.instanceMatrix.needsUpdate = true;
      inst.matrixAutoUpdate = false;
      inst.computeBoundingSphere();
      this.root.add(inst);
      this.instanced.push(inst);
    }
  }

  private buildClouds(): void {
    const staticClouds = this.data.staticInstances.filter((b) => CLOUD_MESH.test(b.mesh));
    this.cloudSpawnZ = this.data.cloudSpawner ? this.data.cloudSpawner[2] : 344;

    // The compiled scenes already contain the pre-placed clouds; make those drift.
    let batches: Array<{ mesh: string; materials: string[]; matrices: number[][] }> = staticClouds;

    // Fallback: no baked clouds but a spawner exists, so scatter clouds from the prefab list.
    if (batches.length === 0 && this.data.cloudSpawner) {
      const rand = mulberry32(this.data.buildIndex * 7919 + 13);
      const prefabs = this.assets.getCloudPrefabs();
      const byPrefab = prefabs.map((p) => ({ mesh: p.mesh, materials: p.materials, matrices: [] as number[][] }));
      const count = 36;
      for (let i = 0; i < count && byPrefab.length; i++) {
        const idx = Math.floor(rand() * prefabs.length);
        const sc = prefabs[idx].scale;
        _m4.compose(
          _p.set((rand() - 0.5) * 500, this.data.cloudSpawner[1] + rand() * 2, (rand() * 2 - 1) * this.cloudSpawnZ),
          _q.identity(),
          _s.set(sc[0], sc[1], sc[2]),
        );
        byPrefab[idx].matrices.push(_m4.toArray());
      }
      batches = byPrefab.filter((b) => b.matrices.length > 0);
    }

    let n = 0;
    for (const batch of batches) {
      const geometry = this.assets.getGeometry(batch.mesh);
      const material = this.assets.getMaterials(batch.materials);
      const count = batch.matrices.length;
      const mesh = new THREE.InstancedMesh(geometry, material, count);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false; // instances move; skip the stale bounding sphere
      mesh.matrixAutoUpdate = false;

      const cb: CloudBatch = { mesh, positions: [], quats: [], scales: [], speeds: [] };
      for (let i = 0; i < count; i++) {
        _m4.fromArray(batch.matrices[i]);
        const pos = new THREE.Vector3();
        const quat = new THREE.Quaternion();
        const scale = new THREE.Vector3();
        _m4.decompose(pos, quat, scale);
        cb.positions.push(pos);
        cb.quats.push(quat);
        cb.scales.push(scale);
        cb.speeds.push(CLOUD_BASE_SPEED * (0.75 + 0.5 * (((n++ * 37) % 17) / 16)));
        mesh.setMatrixAt(i, _m4);
      }
      mesh.instanceMatrix.needsUpdate = true;
      this.root.add(mesh);
      this.instanced.push(mesh);
      this.cloudBatches.push(cb);
    }
  }

  private buildCars(): void {
    for (const def of this.data.cars) {
      const pts = def.path.points.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
      if (pts.length === 0) continue;

      const root = new THREE.Group();
      root.name = def.name;
      for (const part of def.parts) {
        const mesh = this.makeMesh(part.mesh, part.materials);
        mesh.matrixAutoUpdate = false;
        mesh.matrix.fromArray(part.matrix);
        mesh.matrixWorldNeedsUpdate = true;
        root.add(mesh);
      }

      const n = pts.length;
      const dir: 1 | -1 = def.path.direction < 0 ? -1 : 1;
      // Cars are saved on different waypoints of the same loop; start just behind that waypoint.
      const targetIdx = ((def.path.movingTo % n) + n) % n;
      let startIdx = targetIdx;
      let next = targetIdx;
      if (n > 1) {
        startIdx = (((targetIdx - dir) % n) + n) % n;
        next = targetIdx;
      }

      const car: CarRuntime = {
        def,
        root,
        points: pts,
        pos: root.position,
        next,
        dir,
        heading: new THREE.Vector3(0, 0, -1),
        yaw: 0,
        center: new THREE.Vector3(...def.boxCenter),
        half: new THREE.Vector3(...def.boxHalf),
      };
      root.position.copy(pts[startIdx]);
      if (n > 1) {
        // Skip zero-length segments so the first heading is valid.
        for (let guard = 0; guard < n && root.position.distanceToSquared(pts[car.next]) < 1e-8; guard++) {
          this.pickNext(car);
        }
        _v.subVectors(pts[car.next], root.position);
        _v.y = 0;
        if (_v.lengthSq() > 1e-10) car.heading.copy(_v.normalize());
      }
      car.yaw = Math.atan2(-car.heading.x, -car.heading.z);
      root.rotation.y = car.yaw;

      this.root.add(root);
      this.cars.push(car);
      this.carAudioStates.push({ pos: car.pos, audio: def.audio });
    }
  }

  private buildCrossLights(): void {
    const flip = (keys: string[], on: boolean) =>
      keys.map((k) => (k === LIGHT_ON || k === LIGHT_OFF ? (on ? LIGHT_ON : LIGHT_OFF) : k));
    for (const def of this.data.crossLights) {
      const geometry = this.assets.getGeometry(def.mesh);
      const offMat = this.assets.getMaterials(flip(def.materials, false));
      const onMat = this.assets.getMaterials(flip(def.materials, true));
      const mesh = new THREE.Mesh(geometry, offMat);
      mesh.name = def.name;
      mesh.matrixAutoUpdate = false;
      mesh.matrix.fromArray(def.matrix);
      mesh.matrixWorldNeedsUpdate = true;
      this.root.add(mesh);
      this.crossLights.push({ mesh, group: def.group, onMaterial: onMat, offMaterial: offMat });
    }
  }

  private makeCollider(
    geometry: THREE.BufferGeometry,
    matrix: number[],
    center: [number, number, number],
  ): THREE.Mesh {
    const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, visible: false });
    this.ownedGeometries.push(geometry);
    this.ownedMaterials.push(material);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.matrixAutoUpdate = false;
    mesh.matrix.fromArray(matrix).multiply(_t.makeTranslation(center[0], center[1], center[2]));
    mesh.matrixWorld.copy(mesh.matrix); // not part of the scene graph: keep world matrix current by hand
    mesh.matrixWorldNeedsUpdate = false;
    return mesh;
  }

  private box(size: [number, number, number]): THREE.BoxGeometry {
    return new THREE.BoxGeometry(
      Math.max(size[0], MIN_COLLIDER_THICKNESS),
      Math.max(size[1], MIN_COLLIDER_THICKNESS),
      Math.max(size[2], MIN_COLLIDER_THICKNESS),
    );
  }

  private buildColliders(): void {
    for (const d of this.data.crosswalks as CrosswalkDef[]) {
      this.crosswalkColliders.push(this.makeCollider(this.box(d.size), d.matrix, d.center));
    }
    for (const d of this.data.crossButtons as CrossButtonDef[]) {
      const geometry =
        d.shape === 'sphere' ? new THREE.SphereGeometry(Math.max(d.radius, 0.05), 16, 12) : this.box(d.size);
      this.buttonColliders.push(this.makeCollider(geometry, d.matrix, d.center));
    }
    for (const d of this.data.checkZones as CheckZoneDef[]) {
      const name = d.name as CheckZoneName;
      const list = this.zoneColliders.get(name) ?? [];
      list.push(this.makeCollider(this.box(d.size), d.matrix, d.center));
      this.zoneColliders.set(name, list);
    }
  }

  // ------------------------------------------------------------------ per-frame

  update(dt: number): void {
    if (this.disposed) return;
    const step = Math.min(Math.max(dt, 0), MAX_STEP);
    if (step <= 0) return;
    for (const car of this.cars) this.advanceCar(car, step);
    this.driftClouds(step);
  }

  private pickNext(car: CarRuntime): void {
    const n = car.points.length;
    if (n <= 1) return;
    if (car.def.path.pathType === 1) {
      car.next = (((car.next + car.dir) % n) + n) % n; // loop
    } else {
      // linear: ping-pong between the end points
      if (car.next + car.dir > n - 1 || car.next + car.dir < 0) car.dir = car.dir === 1 ? -1 : 1;
      car.next += car.dir;
    }
  }

  private advanceCar(car: CarRuntime, dt: number): void {
    if (car.points.length > 1) {
      let remaining = Math.max(0, car.def.speed) * dt;
      for (let guard = 0; remaining > 1e-6 && guard < 16; guard++) {
        const target = car.points[car.next];
        _v.subVectors(target, car.pos);
        const dist = _v.length();
        if (dist <= remaining) {
          car.pos.copy(target);
          remaining -= dist;
          this.pickNext(car);
        } else {
          _v.multiplyScalar(1 / dist);
          car.pos.addScaledVector(_v, remaining);
          if (Math.hypot(_v.x, _v.z) > 1e-6) car.heading.set(_v.x, 0, _v.z).normalize();
          remaining = 0;
        }
      }
    }

    const targetYaw = Math.atan2(-car.heading.x, -car.heading.z);
    let diff = targetYaw - car.yaw;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    car.yaw += diff * (1 - Math.exp(-CAR_TURN_RATE * dt));
    car.root.rotation.y = car.yaw;
  }

  private driftClouds(dt: number): void {
    const endZ = -this.cloudSpawnZ - 60;
    const startZ = this.cloudSpawnZ + 20;
    const span = startZ - endZ;
    for (const cb of this.cloudBatches) {
      for (let i = 0; i < cb.positions.length; i++) {
        const p = cb.positions[i];
        p.z -= cb.speeds[i] * dt;
        if (p.z < endZ) p.z += span;
        _m4.compose(p, cb.quats[i], cb.scales[i]);
        cb.mesh.setMatrixAt(i, _m4);
      }
      cb.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  // ------------------------------------------------------------------ cross lights

  /** walkActive = true: group 2 shows "On" (walk), group 1 "Off". walkActive = false: reversed. */
  setCrossLightPhase(walkActive: boolean): void {
    for (const l of this.crossLights) {
      const on = l.group === 2 ? walkActive : !walkActive;
      l.mesh.material = on ? l.onMaterial : l.offMaterial;
    }
  }

  // ------------------------------------------------------------------ raycasts (screen center)

  private rayHits(camera: THREE.Camera, targets: THREE.Object3D[], maxDist: number): boolean {
    if (targets.length === 0) return false;
    camera.updateMatrixWorld();
    this.raycaster.setFromCamera(_ndc, camera);
    this.raycaster.near = 0;
    this.raycaster.far = maxDist;
    return this.raycaster.intersectObjects(targets, false).length > 0;
  }

  raycastCrosswalk(camera: THREE.Camera, maxDist: number = DEFAULT_RAY_DIST): boolean {
    return this.rayHits(camera, this.crosswalkColliders, maxDist);
  }

  raycastCrossButton(camera: THREE.Camera, maxDist: number = DEFAULT_RAY_DIST): boolean {
    return this.rayHits(camera, this.buttonColliders, maxDist);
  }

  raycastCheckZone(camera: THREE.Camera, zoneName: CheckZoneName, maxDist: number = DEFAULT_RAY_DIST): boolean {
    return this.rayHits(camera, this.zoneColliders.get(zoneName) ?? [], maxDist);
  }

  // ------------------------------------------------------------------ cars: collision + audio

  /** Sphere vs oriented car box, evaluated in each car's local frame. */
  checkCarCollision(playerPos: THREE.Vector3, playerRadius: number): boolean {
    const r2 = playerRadius * playerRadius;
    for (const car of this.cars) {
      const dx = playerPos.x - car.pos.x;
      const dy = playerPos.y - car.pos.y;
      const dz = playerPos.z - car.pos.z;
      const c = Math.cos(car.yaw);
      const s = Math.sin(car.yaw);
      // inverse of rotation about +Y by `yaw`
      const lx = c * dx - s * dz;
      const lz = s * dx + c * dz;
      const px = Math.min(Math.max(lx, car.center.x - car.half.x), car.center.x + car.half.x);
      const py = Math.min(Math.max(dy, car.center.y - car.half.y), car.center.y + car.half.y);
      const pz = Math.min(Math.max(lz, car.center.z - car.half.z), car.center.z + car.half.z);
      const ex = lx - px;
      const ey = dy - py;
      const ez = lz - pz;
      if (ex * ex + ey * ey + ez * ez <= r2) return true;
    }
    return false;
  }

  /** Live view: `pos` vectors are the cars' actual positions, so read them within the frame. */
  getCarAudioStates(): Array<{ pos: THREE.Vector3; audio: CarAudioDef | null }> {
    return this.carAudioStates;
  }

  // ------------------------------------------------------------------ teardown

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.remove(this.root);
    for (const inst of this.instanced) inst.dispose(); // frees instance buffers only
    for (const l of this.lights) l.dispose?.();
    for (const g of this.ownedGeometries) g.dispose();
    for (const m of this.ownedMaterials) m.dispose();
    this.root.clear();
    this.cars.length = 0;
    this.carAudioStates.length = 0;
    this.crossLights.length = 0;
    this.cloudBatches.length = 0;
    this.crosswalkColliders.length = 0;
    this.buttonColliders.length = 0;
    this.zoneColliders.clear();
    this.instanced.length = 0;
    this.scene.background = null;
  }
}
