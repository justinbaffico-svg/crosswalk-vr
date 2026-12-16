import * as THREE from 'three';
import type { AssetStore } from '../assets/AssetStore';
import type { CarAudioDef, CarDef, CompiledScene } from '../types';

const BLOCK_LEN = 46; // meters per city block (32m sidewalk + 14m cross-street)
const ROAD_WIDTH = 14;
const ROAD_CENTER_OFFSET = 39; // cross-street center relative to block start (-Z)
const CURB_OFFSET = ROAD_CENTER_OFFSET - ROAD_WIDTH / 2 - 0.8; // 31.2m into block
const SPOT_OFFSET = CURB_OFFSET - 10.5; // 20.7m into block: "Find the Crosswalk" decision spot
const FAR_CURB_OFFSET = ROAD_CENTER_OFFSET + ROAD_WIDTH / 2 + 1.2; // 47.2m (onto next block's sidewalk)

const BUILDING_CATALOG: Array<{ mesh: string; mat: string; halfX: number }> = [
  { mesh: 'B2.obj', mat: 'Texture_B2', halfX: 8.0 },
  { mesh: 'Building_03_B3.obj', mat: 'Texture_B3', halfX: 7.6 },
  { mesh: 'B4.obj', mat: 'Texture_B4', halfX: 6.2 },
  { mesh: 'B5.obj', mat: 'Texture_B5', halfX: 5.8 },
  { mesh: 'B6.obj', mat: 'Texture_B6', halfX: 5.2 },
  { mesh: 'B7.obj', mat: 'Texture_B7', halfX: 5.2 },
  { mesh: 'B12.obj', mat: 'Texture_B12', halfX: 5.6 },
  { mesh: 'B14.obj', mat: 'Texture_B14', halfX: 5.6 },
  { mesh: 'B16.obj', mat: 'Texture_B16', halfX: 5.4 },
  { mesh: 'B18.obj', mat: 'Texture_B18', halfX: 6.2 },
];

interface TrafficCar {
  group: THREE.Group;
  laneZ: number;
  dir: 1 | -1; // +1 = left-to-right (+X), -1 = right-to-left (-X)
  speed: number;
  boxCenter: THREE.Vector3;
  boxHalf: THREE.Vector3;
  audio: CarAudioDef | null;
}

interface CityBlock {
  index: number;
  startZ: number; // block spans [startZ, startZ - BLOCK_LEN]
  curbZ: number;
  farCurbZ: number;
  roadCenterZ: number;
  group: THREE.Group;
  crosswalkHitTarget: THREE.Mesh;
  buttonSphere: THREE.Mesh;
  buttonHitTargets: THREE.Object3D[];
  buttonMat: THREE.MeshStandardMaterial;
  crossLightMeshes: THREE.Mesh[];
  traffic: TrafficCar[];
}

interface CreeperUnit {
  group: THREE.Group;
  legs: THREE.Mesh[];
  materials: THREE.MeshStandardMaterial[];
  xOffset: number;
  zOffset: number;
  phaseOffset: number;
}

interface ExplosionCube {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
}

function makePixelTexture(
  size: number,
  painter: (ctx: CanvasRenderingContext2D, size: number) => void,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  painter(ctx, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

const CREEPER_GREENS = ['#4ba83c', '#63c74d', '#3a8c2e', '#7fe066', '#2e7324', '#55b844'];

function createCreeperSkinTexture(seed = 1): THREE.CanvasTexture {
  return makePixelTexture(16, (ctx, size) => {
    let s = seed * 9301 + 49297;
    const rand = () => {
      s = (s * 16807) % 2147483647;
      return s / 2147483647;
    };
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        ctx.fillStyle = CREEPER_GREENS[Math.floor(rand() * CREEPER_GREENS.length)];
        ctx.fillRect(x, y, 1, 1);
      }
    }
  });
}

function createCreeperFaceTexture(): THREE.CanvasTexture {
  // Iconic 8x8 Minecraft Creeper face scaled cleanly to 16x16
  return makePixelTexture(16, (ctx) => {
    let s = 1337;
    const rand = () => {
      s = (s * 16807) % 2147483647;
      return s / 2147483647;
    };
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        ctx.fillStyle = CREEPER_GREENS[Math.floor(rand() * CREEPER_GREENS.length)];
        ctx.fillRect(x, y, 1, 1);
      }
    }
    const px = (gx: number, gy: number, w: number, h: number, col = '#111611') => {
      ctx.fillStyle = col;
      ctx.fillRect(gx * 2, gy * 2, w * 2, h * 2);
    };
    // Eyes
    px(1, 2, 2, 2);
    px(5, 2, 2, 2);
    // Nose bridge
    px(3, 4, 2, 2);
    // Mouth frown
    px(2, 5, 4, 2);
    px(2, 7, 1, 1);
    px(5, 7, 1, 1);
  });
}

function buildCreeperMesh(
  skinTex: THREE.CanvasTexture,
  faceTex: THREE.CanvasTexture,
  xOffset: number,
  zOffset: number,
  phaseOffset: number,
): CreeperUnit {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({
    map: skinTex,
    roughness: 0.85,
    metalness: 0.0,
  });
  const faceMat = new THREE.MeshStandardMaterial({
    map: faceTex,
    roughness: 0.8,
    metalness: 0.0,
  });
  // Box faces: +X, -X, +Y, -Y, +Z (back), -Z (front facing player toward -Z!)
  const headMats = [bodyMat, bodyMat, bodyMat, bodyMat, bodyMat, faceMat];

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.92, 0.92), headMats);
  head.position.set(0, 2.28, 0);
  group.add(head);

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.86, 1.32, 0.52), bodyMat);
  torso.position.set(0, 1.18, 0);
  group.add(torso);

  const legGeo = new THREE.BoxGeometry(0.4, 0.64, 0.42);
  legGeo.translate(0, -0.32, 0); // pivot at hip
  const legPositions: Array<[number, number, number]> = [
    [-0.24, 0.62, -0.3],
    [0.24, 0.62, -0.3],
    [-0.24, 0.62, 0.3],
    [0.24, 0.62, 0.3],
  ];
  const legs = legPositions.map(([lx, ly, lz]) => {
    const leg = new THREE.Mesh(legGeo, bodyMat);
    leg.position.set(lx, ly, lz);
    group.add(leg);
    return leg;
  });

  return {
    group,
    legs,
    materials: [bodyMat, faceMat],
    xOffset,
    zOffset,
    phaseOffset,
  };
}

function buildCreeperCar(skinTex: THREE.CanvasTexture, faceTex: THREE.CanvasTexture): THREE.Group {
  const car = new THREE.Group();
  const skinMat = new THREE.MeshStandardMaterial({ map: skinTex, roughness: 0.45, metalness: 0.1 });
  const faceMat = new THREE.MeshStandardMaterial({
    map: faceTex,
    emissive: new THREE.Color(0x164a12),
    emissiveIntensity: 0.45,
    roughness: 0.4,
  });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x181c18, roughness: 0.7 });
  const glowEyeMat = new THREE.MeshBasicMaterial({ color: 0xb4ff38, toneMapped: false });

  // Car nose points along local -Z!
  const chassisMats = [skinMat, skinMat, skinMat, skinMat, skinMat, faceMat];
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.35, 1.05, 4.4), chassisMats);
  chassis.position.set(0, 0.92, 0);
  car.add(chassis);

  // Cabin with Creeper face windshield!
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.95, 2.1), chassisMats);
  cabin.position.set(0, 1.85, 0.35);
  car.add(cabin);

  // Mini Creeper driver head poking out the roof!
  const driver = new THREE.Mesh(
    new THREE.BoxGeometry(0.85, 0.85, 0.85),
    [skinMat, skinMat, skinMat, skinMat, skinMat, faceMat],
  );
  driver.position.set(0, 2.72, 0.25);
  car.add(driver);

  // Glowing green headlights on -Z grille
  for (const sx of [-0.75, 0.75]) {
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.28, 0.12), glowEyeMat);
    lamp.position.set(sx, 0.92, -2.23);
    car.add(lamp);
  }

  // 4 chunky voxel wheels
  const wheelGeo = new THREE.BoxGeometry(0.42, 0.76, 0.76);
  for (const [wx, wz] of [
    [-1.2, -1.35],
    [1.2, -1.35],
    [-1.2, 1.35],
    [1.2, 1.35],
  ]) {
    const wheel = new THREE.Mesh(wheelGeo, darkMat);
    wheel.position.set(wx, 0.4, wz);
    car.add(wheel);
  }

  return car;
}

export class CreeperEscapeRuntime {
  public readonly scene = new THREE.Scene();
  public readonly suggestedFar = 1500;

  private readonly assets: AssetStore;
  private readonly carTemplates: CarDef[];
  private readonly blocks: CityBlock[] = [];
  private readonly creepers: CreeperUnit[] = [];
  private readonly clouds: Array<{ mesh: THREE.Object3D; speed: number }> = [];
  private readonly skyDome: THREE.Object3D;
  private readonly creeperCar: THREE.Group;
  private readonly explosionCubes: ExplosionCube[] = [];
  private readonly ownedDisposables: Array<{ dispose(): void }> = [];
  private readonly raycaster = new THREE.Raycaster();
  private readonly centerNdc = new THREE.Vector2(0, 0);

  private readonly skinTex: THREE.CanvasTexture;
  private readonly faceTex: THREE.CanvasTexture;
  private readonly crossLightOnMat: THREE.Material;
  private readonly crossLightOffMat: THREE.Material;
  private readonly sidewalkMat: THREE.Material;
  private readonly roadMat: THREE.Material;
  private readonly crossingMat: THREE.Material;
  private readonly grassMat: THREE.MeshStandardMaterial;
  private readonly curbMat: THREE.MeshStandardMaterial;
  private readonly poleMat: THREE.MeshStandardMaterial;
  private readonly boxMat: THREE.MeshStandardMaterial;

  // Creeper pack & ambush state
  public creeperPackZ = 30; // starts comfortable 34m behind player on Block 0 (player starts at z = -4)
  private creeperWalkTime = 0;
  private creeperCarActive = false;
  private creeperCarDir: 1 | -1 = 1;
  private creeperCarSpeed = 30;
  private creeperCarLaneZ = 0;

  // Reusable math objects
  private readonly tmpBoxMin = new THREE.Vector3();
  private readonly tmpBoxMax = new THREE.Vector3();
  private readonly tmpLocal = new THREE.Vector3();
  private readonly tmpInvMat = new THREE.Matrix4();

  constructor(assets: AssetStore, menuTemplateScene: CompiledScene) {
    this.assets = assets;
    this.carTemplates = menuTemplateScene.cars.filter((c) => c.parts.length > 0);

    this.scene.background = new THREE.Color('#62b8f5');
    this.scene.fog = new THREE.Fog('#9bd8ff', 110, 260);

    // Bright sunny Crosswalk VR lighting
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.85));
    this.scene.add(new THREE.HemisphereLight(0xcbe8ff, 0x7da46b, 0.9));
    const sun = new THREE.DirectionalLight(0xfff4d6, 1.45);
    sun.position.set(45, 90, 55);
    this.scene.add(sun);

    this.skinTex = createCreeperSkinTexture(7);
    this.faceTex = createCreeperFaceTexture();
    this.ownedDisposables.push(this.skinTex, this.faceTex);

    this.crossLightOnMat = assets.getMaterial('T_CrossLight_On');
    this.crossLightOffMat = assets.getMaterial('T_CrossLight_Off');
    this.sidewalkMat = assets.getMaterial('Sidewalk');
    this.roadMat = assets.getMaterial('Street');
    this.crossingMat = assets.getMaterial('Crossing');

    this.grassMat = new THREE.MeshStandardMaterial({ color: 0x9ef0a6, roughness: 0.9 });
    this.curbMat = new THREE.MeshStandardMaterial({ color: 0xd9d2c2, roughness: 0.85 });
    this.poleMat = new THREE.MeshStandardMaterial({ color: 0x322b42, roughness: 0.65 });
    this.boxMat = new THREE.MeshStandardMaterial({ color: 0xf1f3f5, roughness: 0.5 });
    this.ownedDisposables.push(this.grassMat, this.curbMat, this.poleMat, this.boxMat);

    // Sky dome follows player Z so horizon never runs out!
    const skyGeo = assets.getGeometry('Skydome.obj');
    const skyMat = assets.getMaterial('SimpleSky');
    this.skyDome = new THREE.Mesh(skyGeo, skyMat);
    this.skyDome.scale.set(10, 10, 10);
    this.scene.add(this.skyDome);

    // Drifting voxel clouds
    this.spawnClouds();

    // 3 slow-moving Minecraft Creepers chasing behind player
    const offsets: Array<[number, number, number]> = [
      [0.0, 0.0, 0.0],
      [-1.55, 2.7, 1.4],
      [1.55, 4.9, 2.8],
    ];
    for (const [ox, oz, ph] of offsets) {
      const c = buildCreeperMesh(this.skinTex, this.faceTex, ox, oz, ph);
      c.group.position.set(ox, 0.25, this.creeperPackZ + oz);
      this.scene.add(c.group);
      this.creepers.push(c);
    }

    // Hidden Creeper Car ambush vehicle
    this.creeperCar = buildCreeperCar(this.skinTex, this.faceTex);
    this.creeperCar.visible = false;
    this.scene.add(this.creeperCar);

    // Initial city blocks: -1 (behind start) through 3 (ahead)
    for (let i = -1; i <= 3; i++) {
      this.spawnBlock(i);
    }
  }

  private spawnClouds(): void {
    const prefabs = this.assets.getCloudPrefabs();
    if (prefabs.length === 0) return;
    for (let i = 0; i < 24; i++) {
      const p = prefabs[i % prefabs.length];
      const geo = this.assets.getGeometry(p.mesh);
      const mats = this.assets.getMaterials(p.materials);
      const m = new THREE.Mesh(geo, mats);
      const sc = 1.6 + (i % 4) * 0.45;
      m.scale.set(p.scale[0] * sc, p.scale[1] * sc, p.scale[2] * sc);
      m.position.set(
        ((i * 37) % 160) - 80,
        48 + (i % 5) * 5.0,
        -((i * 23) % 240) + 40,
      );
      this.scene.add(m);
      this.clouds.push({ mesh: m, speed: 2.2 + (i % 3) * 0.8 });
    }
  }

  private createClonedTileMat(baseMat: THREE.Material, rx: number, ry: number): THREE.Material {
    const cloned = baseMat.clone();
    const std = cloned as THREE.MeshStandardMaterial;
    if (std.map) {
      const tex = std.map.clone();
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(rx, ry);
      tex.needsUpdate = true;
      std.map = tex;
      this.ownedDisposables.push(tex);
    }
    this.ownedDisposables.push(cloned);
    return cloned;
  }

  private spawnBlock(blockIndex: number): void {
    const startZ = -blockIndex * BLOCK_LEN;
    const curbZ = startZ - CURB_OFFSET;
    const farCurbZ = startZ - FAR_CURB_OFFSET;
    const roadCenterZ = startZ - ROAD_CENTER_OFFSET;
    const group = new THREE.Group();

    // 1. Ground grass plane under the whole block
    const grassGeo = new THREE.PlaneGeometry(240, BLOCK_LEN + 2);
    grassGeo.rotateX(-Math.PI / 2);
    const grass = new THREE.Mesh(grassGeo, this.grassMat);
    grass.position.set(0, -0.02, startZ - BLOCK_LEN / 2);
    group.add(grass);
    this.ownedDisposables.push(grassGeo);

    // 2. Elevated central sidewalk promenade (32m long)
    const walkLen = BLOCK_LEN - ROAD_WIDTH;
    const swMat = this.createClonedTileMat(this.sidewalkMat, 3, 12);
    const swGeo = new THREE.BoxGeometry(8.2, 0.28, walkLen);
    const sw = new THREE.Mesh(swGeo, swMat);
    sw.position.set(0, 0.12, startZ - walkLen / 2);
    group.add(sw);
    this.ownedDisposables.push(swGeo);

    // Side curbs along the sidewalk
    const curbGeo = new THREE.BoxGeometry(0.45, 0.34, walkLen);
    for (const sx of [-4.2, 4.2]) {
      const c = new THREE.Mesh(curbGeo, this.curbMat);
      c.position.set(sx, 0.15, startZ - walkLen / 2);
      group.add(c);
    }
    this.ownedDisposables.push(curbGeo);

    // 3. Cross-street road (14m wide, 220m long left-to-right!)
    const rdMat = this.createClonedTileMat(this.roadMat, 22, 1);
    const rdGeo = new THREE.PlaneGeometry(220, ROAD_WIDTH);
    rdGeo.rotateX(-Math.PI / 2);
    const road = new THREE.Mesh(rdGeo, rdMat);
    road.position.set(0, 0.02, roadCenterZ);
    group.add(road);
    this.ownedDisposables.push(rdGeo);

    // Dashed yellow/white lane divider
    const dashGeo = new THREE.PlaneGeometry(3.2, 0.22);
    dashGeo.rotateX(-Math.PI / 2);
    const dashMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    this.ownedDisposables.push(dashGeo, dashMat);
    for (let dx = -90; dx <= 90; dx += 8) {
      if (Math.abs(dx) < 5.5) continue;
      const dash = new THREE.Mesh(dashGeo, dashMat);
      dash.position.set(dx, 0.035, roadCenterZ);
      group.add(dash);
    }

    // 4. Zebra crosswalk stripes right across the center + generous raycast hit target!
    const cwGeo = new THREE.PlaneGeometry(6.8, ROAD_WIDTH - 0.8);
    cwGeo.rotateX(-Math.PI / 2);
    const cw = new THREE.Mesh(cwGeo, this.crossingMat);
    cw.position.set(0, 0.04, roadCenterZ);
    group.add(cw);
    this.ownedDisposables.push(cwGeo);

    const cwHitGeo = new THREE.BoxGeometry(8.5, 2.8, ROAD_WIDTH + 3.0);
    const cwHitMat = new THREE.MeshBasicMaterial({ visible: false });
    const crosswalkHitTarget = new THREE.Mesh(cwHitGeo, cwHitMat);
    crosswalkHitTarget.position.set(0, 1.3, roadCenterZ);
    group.add(crosswalkHitTarget);
    this.ownedDisposables.push(cwHitGeo, cwHitMat);

    // 5. Real Crosswalk VR buildings lining both sides of the sidewalk block!
    const seedBase = Math.abs(blockIndex * 17 + 5);
    const sideZSlots = [startZ - 8.5, startZ - 23.0];
    for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
      const side = sideIdx === 0 ? -1 : 1;
      for (let s = 0; s < sideZSlots.length; s++) {
        const entry = BUILDING_CATALOG[(seedBase + sideIdx * 3 + s * 5) % BUILDING_CATALOG.length];
        const bGeo = this.assets.getGeometry(entry.mesh);
        const bMat = this.assets.getMaterial(entry.mat);
        const bMesh = new THREE.Mesh(bGeo, bMat);
        bMesh.scale.set(80, 80, 80);
        bMesh.position.set(side * (7.4 + entry.halfX), 0, sideZSlots[s]);
        bMesh.rotation.y = side === -1 ? Math.PI / 2 : -Math.PI / 2;
        group.add(bMesh);
      }
      // Extra distant buildings along the cross-street left & right so looking Left/Right looks like a real city!
      for (const farX of [30, 52]) {
        const entry = BUILDING_CATALOG[(seedBase + farX + sideIdx) % BUILDING_CATALOG.length];
        const bGeo = this.assets.getGeometry(entry.mesh);
        const bMat = this.assets.getMaterial(entry.mat);
        const bMesh = new THREE.Mesh(bGeo, bMat);
        bMesh.scale.set(80, 80, 80);
        bMesh.position.set(side * farX, 0, startZ - 16);
        group.add(bMesh);
      }
    }

    // 6. Push-button pole on right side of the curb
    const poleGeo = new THREE.CylinderGeometry(0.12, 0.14, 3.2, 8);
    const pole = new THREE.Mesh(poleGeo, this.poleMat);
    pole.position.set(2.5, 1.6, curbZ - 0.5);
    group.add(pole);

    const housingGeo = new THREE.BoxGeometry(0.55, 0.72, 0.42);
    const housing = new THREE.Mesh(housingGeo, this.boxMat);
    housing.position.set(2.5, 1.65, curbZ - 0.35);
    group.add(housing);

    const buttonMat = new THREE.MeshStandardMaterial({
      color: 0xffd500,
      emissive: 0x665000,
      emissiveIntensity: 0.45,
      roughness: 0.35,
    });
    const btnGeo = new THREE.SphereGeometry(0.22, 12, 12);
    const buttonSphere = new THREE.Mesh(btnGeo, buttonMat);
    buttonSphere.position.set(2.5, 1.65, curbZ - 0.1);
    group.add(buttonSphere);
    this.ownedDisposables.push(poleGeo, housingGeo, btnGeo, buttonMat);

    // 7. Two real Box001.obj Crosswalk Signal Poles on the far curb facing the player!
    const crossLightMeshes: THREE.Mesh[] = [];
    const lightGeo = this.assets.getGeometry('Box001.obj');
    for (const lx of [-3.3, 3.3]) {
      const lm = new THREE.Mesh(lightGeo, this.crossLightOffMat);
      lm.scale.set(1.0, 1.4, 1.0);
      lm.position.set(lx, 0.05, roadCenterZ - ROAD_WIDTH / 2 - 0.8);
      lm.rotation.y = Math.PI; // face +Z back toward the player!
      group.add(lm);
      crossLightMeshes.push(lm);
    }

    // 8. Progressive cross-street traffic (only on blockIndex >= 0!)
    // Block 0 = gentle warmup (1 lane, slow spaced cars); ramps smoothly into 2-lane rush hour!
    const traffic: TrafficCar[] = [];
    if (blockIndex >= 0 && this.carTemplates.length > 0) {
      const ROAD_SURFACE_Y = 0.03;
      const laneConfigs: Array<{ laneZ: number; dir: 1 | -1; count: number; baseSpeed: number }> =
        blockIndex === 0
          ? [
              // Warmup intersection: single calm lane with generous crossing gaps
              { laneZ: roadCenterZ - 3.2, dir: 1, count: 2, baseSpeed: 10.5 },
            ]
          : blockIndex === 1
            ? [
                { laneZ: roadCenterZ + 3.2, dir: -1, count: 2, baseSpeed: 11.5 },
                { laneZ: roadCenterZ - 3.2, dir: 1, count: 2, baseSpeed: 12.8 },
              ]
            : blockIndex === 2
              ? [
                  { laneZ: roadCenterZ + 3.2, dir: -1, count: 2, baseSpeed: 13.5 },
                  { laneZ: roadCenterZ - 3.2, dir: 1, count: 2, baseSpeed: 14.8 },
                ]
              : [
                  {
                    laneZ: roadCenterZ + 3.2,
                    dir: -1,
                    count: blockIndex >= 4 ? 3 : 2,
                    baseSpeed: Math.min(21.5, 14.5 + (blockIndex - 2) * 1.25),
                  },
                  {
                    laneZ: roadCenterZ - 3.2,
                    dir: 1,
                    count: blockIndex >= 3 ? 3 : 2,
                    baseSpeed: Math.min(22.5, 15.5 + (blockIndex - 2) * 1.3),
                  },
                ];

      let carSeq = blockIndex * 5;
      for (const lane of laneConfigs) {
        for (let c = 0; c < lane.count; c++) {
          const tpl = this.carTemplates[(carSeq++) % this.carTemplates.length];
          const carGroup = this.instantiateVehicle(tpl);
          const spacing = 170 / lane.count;
          const startX = -85 + c * spacing + ((blockIndex * 19 + c * 23) % 18);
          // Align exact bottom of each vehicle's mesh (tires) flush onto the asphalt surface!
          const minY = tpl.boxCenter[1] - tpl.boxHalf[1];
          const groundY = ROAD_SURFACE_Y - minY;
          carGroup.position.set(startX, groundY, lane.laneZ);
          // Vehicle nose is local -Z -> rotation.y = -PI/2 points -Z toward +X; +PI/2 points -Z toward -X!
          carGroup.rotation.y = lane.dir === 1 ? -Math.PI / 2 : Math.PI / 2;
          group.add(carGroup);
          traffic.push({
            group: carGroup,
            laneZ: lane.laneZ,
            dir: lane.dir,
            speed: lane.baseSpeed + (c % 2) * 1.6,
            boxCenter: new THREE.Vector3(...tpl.boxCenter),
            boxHalf: new THREE.Vector3(...tpl.boxHalf),
            audio: tpl.audio,
          });
        }
      }
    }

    this.scene.add(group);
    this.blocks.push({
      index: blockIndex,
      startZ,
      curbZ,
      farCurbZ,
      roadCenterZ,
      group,
      crosswalkHitTarget,
      buttonSphere,
      buttonHitTargets: [housing, buttonSphere],
      buttonMat,
      crossLightMeshes,
      traffic,
    });
  }

  private instantiateVehicle(tpl: CarDef): THREE.Group {
    const g = new THREE.Group();
    const m = new THREE.Matrix4();
    for (const part of tpl.parts) {
      const geo = this.assets.getGeometry(part.mesh);
      const mats = this.assets.getMaterials(part.materials);
      const mesh = new THREE.Mesh(geo, mats);
      m.fromArray(part.matrix);
      mesh.applyMatrix4(m);
      g.add(mesh);
    }
    return g;
  }

  public getBlock(blockIndex: number): CityBlock | undefined {
    return this.blocks.find((b) => b.index === blockIndex);
  }

  public ensureBlocksAround(activeBlockIndex: number): void {
    const maxWanted = activeBlockIndex + 3;
    const minWanted = activeBlockIndex - 2;
    const existing = new Set(this.blocks.map((b) => b.index));
    for (let idx = minWanted; idx <= maxWanted; idx++) {
      if (!existing.has(idx)) this.spawnBlock(idx);
    }
    for (let i = this.blocks.length - 1; i >= 0; i--) {
      if (this.blocks[i].index < minWanted) {
        this.scene.remove(this.blocks[i].group);
        this.blocks.splice(i, 1);
      }
    }
  }

  public getDecisionSpotZ(blockIndex: number): number {
    return -blockIndex * BLOCK_LEN - SPOT_OFFSET;
  }

  public getCurbZ(blockIndex: number): number {
    return -blockIndex * BLOCK_LEN - CURB_OFFSET;
  }

  public getFarCurbZ(blockIndex: number): number {
    return -blockIndex * BLOCK_LEN - FAR_CURB_OFFSET;
  }

  public raycastActiveCrosswalk(camera: THREE.Camera, blockIndex: number): boolean {
    const b = this.getBlock(blockIndex);
    if (!b) return false;
    this.raycaster.setFromCamera(this.centerNdc, camera);
    this.raycaster.far = 45;
    return this.raycaster.intersectObject(b.crosswalkHitTarget, false).length > 0;
  }

  public setBlockButtonPressed(blockIndex: number, pressed: boolean): void {
    const b = this.getBlock(blockIndex);
    if (!b) return;
    if (pressed) {
      b.buttonMat.color.setHex(0x36ff84);
      b.buttonMat.emissive.setHex(0x0f7a38);
      b.buttonMat.emissiveIntensity = 0.8;
    } else {
      b.buttonMat.color.setHex(0xffd500);
      b.buttonMat.emissive.setHex(0x665000);
      b.buttonMat.emissiveIntensity = 0.45;
    }
  }

  public setBlockWalkLight(blockIndex: number, walkOn: boolean): void {
    const b = this.getBlock(blockIndex);
    if (!b) return;
    const mat = walkOn ? this.crossLightOnMat : this.crossLightOffMat;
    for (const m of b.crossLightMeshes) m.material = mat;
  }

  public raycastActiveButton(camera: THREE.Camera, blockIndex: number): boolean {
    const b = this.getBlock(blockIndex);
    if (!b) return false;
    this.raycaster.setFromCamera(this.centerNdc, camera);
    this.raycaster.far = 16;
    return this.raycaster.intersectObjects(b.buttonHitTargets, false).length > 0;
  }

  /** Launches the hilarious green Creeper Car ambush from the blind spot! */
  public launchCreeperCarAmbush(playerZ: number, fromLeft: boolean): void {
    this.creeperCarActive = true;
    this.creeperCarDir = fromLeft ? 1 : -1;
    this.creeperCarLaneZ = playerZ - 3.4;
    this.creeperCar.position.set(fromLeft ? -16 : 16, 0.05, this.creeperCarLaneZ);
    this.creeperCar.rotation.y = this.creeperCarDir === 1 ? -Math.PI / 2 : Math.PI / 2;
    this.creeperCar.visible = true;
  }

  public isCreeperCarActive(): boolean {
    return this.creeperCarActive;
  }

  /** Spawn classic blocky green/white pixel explosion when a Creeper catches you! */
  public triggerCreeperExplosion(origin: THREE.Vector3): void {
    const geo = new THREE.BoxGeometry(0.45, 0.45, 0.45);
    this.ownedDisposables.push(geo);
    const colors = [0x58d646, 0x9bff6e, 0xffffff, 0x265e1e];
    for (let i = 0; i < 28; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: colors[i % colors.length],
        toneMapped: false,
      });
      this.ownedDisposables.push(mat);
      const cube = new THREE.Mesh(geo, mat);
      cube.position.copy(origin);
      const angle = Math.random() * Math.PI * 2;
      const spd = 4 + Math.random() * 11;
      const vel = new THREE.Vector3(Math.cos(angle) * spd, 4 + Math.random() * 9, Math.sin(angle) * spd);
      const rotVel = new THREE.Vector3(Math.random() * 8, Math.random() * 8, Math.random() * 8);
      this.scene.add(cube);
      this.explosionCubes.push({ mesh: cube, vel, rotVel });
    }
    // Hide the lead Creeper that detonated
    if (this.creepers[0]) this.creepers[0].group.visible = false;
  }

  public update(dt: number, playerZ: number, creeperSpeed: number, timeScale = 1.0): void {
    const simDt = dt * timeScale;

    // Keep skydome centered on player Z
    this.skyDome.position.set(0, -1, playerZ);

    // Drift clouds gently alongside player
    for (const c of this.clouds) {
      c.mesh.position.x += c.speed * simDt;
      if (c.mesh.position.x > 95) c.mesh.position.x = -95;
      if (c.mesh.position.z > playerZ + 70) c.mesh.position.z -= 240;
    }

    // Move cross-street traffic on every active block
    for (const b of this.blocks) {
      for (const car of b.traffic) {
        car.group.position.x += car.dir * car.speed * simDt;
        if (car.dir === 1 && car.group.position.x > 85) car.group.position.x = -85;
        if (car.dir === -1 && car.group.position.x < -85) car.group.position.x = 85;
      }
    }

    // Move Creeper Car ambush if active!
    if (this.creeperCarActive) {
      this.creeperCar.position.x += this.creeperCarDir * this.creeperCarSpeed * simDt;
    }

    // Advance the slow-moving Creeper pack toward player (-Z)
    this.creeperPackZ -= creeperSpeed * simDt;
    this.creeperWalkTime += simDt * creeperSpeed * 2.2;
    const distToPlayer = Math.max(0, this.creeperPackZ - playerZ);
    const danger = Math.max(0, Math.min(1, 1 - (distToPlayer - 2) / 10));
    const flash = danger > 0.15 ? (Math.sin(performance.now() * 0.022) * 0.5 + 0.5) * danger : 0;

    for (let i = 0; i < this.creepers.length; i++) {
      const c = this.creepers[i];
      if (!c.group.visible) continue;
      const cz = this.creeperPackZ + c.zOffset;
      const stride = Math.sin(this.creeperWalkTime + c.phaseOffset);
      c.group.position.set(c.xOffset, 0.25 + Math.abs(stride) * 0.08, cz);
      // Waddling Creeper legs
      c.legs[0].rotation.x = stride * 0.55;
      c.legs[3].rotation.x = stride * 0.55;
      c.legs[1].rotation.x = -stride * 0.55;
      c.legs[2].rotation.x = -stride * 0.55;

      // Classic Creeper swell + white fuse flash on lead Creeper when dangerously close!
      if (i === 0) {
        const swell = 1 + flash * 0.16;
        c.group.scale.set(swell, 1 + flash * 0.06, swell);
        for (const m of c.materials) {
          m.emissive.setHex(0xffffff);
          m.emissiveIntensity = flash * 0.85;
        }
      }
    }

    // Animate explosion cubes if detonated
    for (const ex of this.explosionCubes) {
      ex.vel.y -= 18 * dt;
      ex.mesh.position.addScaledVector(ex.vel, dt);
      ex.mesh.rotation.x += ex.rotVel.x * dt;
      ex.mesh.rotation.y += ex.rotVel.y * dt;
      if (ex.mesh.position.y < 0.25) {
        ex.mesh.position.y = 0.25;
        ex.vel.y *= -0.35;
      }
    }
  }

  /** Check collision against normal traffic cars on the active intersection. */
  public checkTrafficCollision(playerPos: THREE.Vector3, activeBlockIndex: number, radius = 1.15): boolean {
    const b = this.getBlock(activeBlockIndex);
    if (!b) return false;
    for (const car of b.traffic) {
      car.group.updateMatrixWorld();
      this.tmpInvMat.copy(car.group.matrixWorld).invert();
      this.tmpLocal.copy(playerPos).applyMatrix4(this.tmpInvMat);
      this.tmpBoxMin.copy(car.boxCenter).sub(car.boxHalf);
      this.tmpBoxMax.copy(car.boxCenter).add(car.boxHalf);

      const cx = Math.max(this.tmpBoxMin.x, Math.min(this.tmpLocal.x, this.tmpBoxMax.x));
      const cy = Math.max(this.tmpBoxMin.y, Math.min(this.tmpLocal.y, this.tmpBoxMax.y));
      const cz = Math.max(this.tmpBoxMin.z, Math.min(this.tmpLocal.z, this.tmpBoxMax.z));
      const dx = this.tmpLocal.x - cx;
      const dy = this.tmpLocal.y - cy;
      const dz = this.tmpLocal.z - cz;
      if (dx * dx + dy * dy + dz * dz <= radius * radius) {
        return true;
      }
    }
    return false;
  }

  /** Check collision against the ambush Creeper Car! */
  public checkCreeperCarCollision(playerPos: THREE.Vector3): boolean {
    if (!this.creeperCarActive) return false;
    const dx = Math.abs(this.creeperCar.position.x - playerPos.x);
    const dz = Math.abs(this.creeperCar.position.z - playerPos.z);
    return dx < 2.6 && dz < 2.4;
  }

  public getTrafficAudioStates(activeBlockIndex: number): Array<{ pos: THREE.Vector3; audio: CarAudioDef | null }> {
    const b = this.getBlock(activeBlockIndex);
    if (!b) return [];
    return b.traffic.map((c) => ({ pos: c.group.position, audio: c.audio }));
  }

  public dispose(): void {
    for (const d of this.ownedDisposables) {
      d.dispose();
    }
    this.ownedDisposables.length = 0;
  }
}
