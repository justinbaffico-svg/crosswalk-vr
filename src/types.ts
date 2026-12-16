export interface MeshGroup {
  start: number;
  count: number;
  materialIndex: number;
}

export interface MeshMeta {
  pos: [number, number]; // [byteOffset, floatCount]
  nrm: [number, number];
  uv: [number, number];
  idx: [number, number, 16 | 32]; // [byteOffset, indexCount, bits]
  groups: MeshGroup[];
  bounds: [[number, number, number], [number, number, number]];
}

export type MeshesManifest = Record<string, MeshMeta>;

export interface MaterialDef {
  unlit: boolean;
  color: [number, number, number];
  opacity: number;
  emissive: [number, number, number];
  map: string | null;
  tiling: [number, number];
  offset: [number, number];
  transparent: boolean;
  alphaTest: number;
  roughness: number;
  metalness: number;
  doubleSide: boolean;
}

export type MaterialsManifest = Record<string, MaterialDef>;

export interface CloudPrefabDef {
  name: string;
  mesh: string;
  materials: string[];
  scale: [number, number, number];
}

export interface SceneIndexEntry {
  buildIndex: number;
  scene: string;
  skill: number; // 0 = menu, 1..5 = skills
  variant: number; // 0 = menu, 1..5 = variant
  file: string;
}

export interface StaticInstanceBatch {
  mesh: string;
  materials: string[];
  matrices: number[][]; // each 16 floats column-major
}

export interface CarPartDef {
  mesh: string;
  materials: string[];
  matrix: number[]; // 16 floats column-major relative to unrotated vehicle root
}

export interface CarAudioDef {
  file: string;
  volume: number;
  maxDist: number;
}

export interface CarPathDef {
  points: [number, number, number][];
  pathType: number; // 0=linear, 1=loop
  movingTo: number;
  direction: number;
}

export interface CarDef {
  name: string;
  speed: number;
  path: CarPathDef;
  parts: CarPartDef[];
  boxCenter: [number, number, number];
  boxHalf: [number, number, number];
  audio: CarAudioDef | null;
}

export interface CrosswalkDef {
  name: string;
  matrix: number[];
  center: [number, number, number];
  size: [number, number, number];
}

export interface CrossButtonDef {
  name: string;
  matrix: number[];
  shape: 'box' | 'sphere';
  center: [number, number, number];
  size: [number, number, number];
  radius: number;
}

export interface CrossLightDef {
  name: string;
  group: 1 | 2;
  mesh: string;
  materials: string[];
  matrix: number[];
}

export interface CheckZoneDef {
  name: string; // 'left1' | 'right' | 'left2'
  matrix: number[];
  center: [number, number, number];
  size: [number, number, number];
}

export interface LightDef {
  type: number;
  color: [number, number, number];
  intensity: number;
  dir: [number, number, number];
}

export interface CompiledScene {
  scene: string;
  buildIndex: number;
  skill: number;
  variant: number;
  camera: {
    pos: [number, number, number];
    rot: [number, number, number, number]; // xyzw RH quaternion
    fov: number;
  };
  player: {
    start: [number, number, number];
    eyeHeight: number;
    target: [number, number, number] | null;
    radius: number;
  };
  lights: LightDef[];
  cloudSpawner: [number, number, number] | null;
  staticInstances: StaticInstanceBatch[];
  cars: CarDef[];
  crosswalks: CrosswalkDef[];
  crossButtons: CrossButtonDef[];
  crossLights: CrossLightDef[];
  checkZones: CheckZoneDef[];
}

export type AppScreen =
  | 'loading'
  | 'main_menu'
  | 'mode_select'
  | 'skill_select'
  | 'playing'
  | 'run_summary';

export type PlayMode = 'skill' | 'arcade' | 'exam' | 'creeper';

export type LookMode = 'mouse' | 'gyro';

export interface SavedProgress {
  skills: [number, number, number, number, number]; // 0..100 per skill 1..5
  arcade: number; // 0..100
  exam: number; // 0..100
  creeperBest: number; // max intersections cleared in Creeper Escape
}

export interface CreeperHudState {
  phase: 'auto_walk' | 'find_crosswalk' | 'at_curb' | 'crossing' | 'failed';
  intersectionsCleared: number;
  bestIntersections: number;
  creeperDistance: number; // meters behind player
  creeperDanger: number; // 0..1 (1 = right behind you!)
  buttonPressed: boolean;
  walkLightOn: boolean;
  lightCountdown: number; // seconds until WALK after pressing button (0 if ready/unpressed)
  lookStage: 'none' | 'left1' | 'right' | 'done';
  canCrossNow: boolean; // all steps complete!
  failReason: 'creeper' | 'creeper_car' | 'car' | null;
}

export interface AudioSettings {
  musicVolume: number; // 0..1
  sfxVolume: number; // 0..1
  muted: boolean;
}

export interface Level4ScanState {
  stage: 'left1' | 'right' | 'left2' | 'done';
  timeRemaining: number; // seconds remaining in 3s window (0 when not started)
  maxTime: number; // 3.0
  active: boolean;
}

export interface HudState {
  screen: AppScreen;
  mode: PlayMode | null;
  skill: number; // 1..5
  variant: number; // 1..5
  stepIndex: number; // 1-based within current run
  stepTotal: number; // 5 for skill, 25 for arcade/exam
  objectiveTitle: string;
  objectiveHint: string;
  progressPercent: number; // 0..100
  saved: SavedProgress;
  vrEnabled: boolean;
  hudMinimal: boolean; // hide HUD panels for clean immersive gyro/VR play
  lookMode: LookMode;
  gyroSupported: boolean;
  gyroNeedsPermission: boolean;
  pointerLocked: boolean;
  paused: boolean;
  optionsOpen: boolean;
  reticleHover: boolean;
  reticleLabel: string;
  crossLightWalk: boolean | null; // Level 3 live indicator
  level4Scan: Level4ScanState | null;
  creeper: CreeperHudState | null;
  failBanner: string | null; // Level 5 "Stepped in front of vehicle"
  feedbackBanner: { text: string; kind: 'success' | 'warn' | 'info' } | null;
  summary: {
    title: string;
    scorePercent: number;
    passedCount: number;
    totalCount: number;
    isNewBest: boolean;
    scoreLabel?: string; // optional override e.g. "7 Intersections"
    subtitle?: string;
  } | null;
  audio: AudioSettings;
}

export interface HudCallbacks {
  onStartClicked: () => void;
  onSelectSafetyTraining: () => void;
  onSelectArcade: () => void;
  onSelectExam: () => void;
  onSelectCreeperEscape: () => void;
  onSelectSkill: (skill: number) => void;
  onBackToMain: () => void;
  onBackToModeSelect: () => void;
  onToggleVr: () => void;
  onToggleHudMinimal: () => void;
  onToggleGyro: () => void;
  onRecenter: () => void;
  onTogglePause: () => void;
  onResume: () => void;
  onQuitToMenu: () => void;
  onToggleOptions: (open?: boolean) => void;
  onAudioChange: (partial: Partial<AudioSettings>) => void;
  onActionTrigger: () => void;
  onCreeperGlance: (dir: 'left' | 'right') => void;
  onReplayRun: () => void;
  onResetProgress: () => void;
}
