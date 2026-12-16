import * as THREE from 'three';
import { AssetStore } from '../assets/AssetStore';
import { AudioManager } from '../audio/AudioManager';
import { HeadTracker } from '../controls/HeadTracker';
import { CardboardRenderer } from '../render/CardboardRenderer';
import { HudOverlay } from '../ui/HudOverlay';
import { CreeperEscapeRuntime } from './CreeperEscapeRuntime';
import { ProgressStore } from './ProgressStore';
import { SceneRuntime } from './SceneRuntime';
import type {
  AppScreen,
  AudioSettings,
  CompiledScene,
  CreeperHudState,
  HudCallbacks,
  HudState,
  Level4ScanState,
  PlayMode,
} from '../types';

const WALK_SPEED = 6.0; // Unity 0.1 units/frame @ 60fps = 6.0 units/s
const LEVEL3_INTERVAL = 5.0; // seconds per signal phase
const LEVEL4_WINDOW = 3.0; // seconds to complete Left -> Right -> Left
const ADVANCE_DELAY = 1.6; // seconds after scoring before loading next scenario
const FAIL_RESET_DELAY = 2.8; // real seconds before retrying Level 5
const CREEPER_FAIL_DELAY = 2.5; // real seconds before showing Creeper Escape run summary

const SKILL_META: Record<number, { title: string; hint: string; label: string }> = {
  1: {
    title: 'Find Crosswalk',
    hint: 'Look at the crosswalk, then click / tap or press Space',
    label: 'Level 1: Find the Crosswalks',
  },
  2: {
    title: 'Press Button',
    hint: 'Aim at the crosswalk button, then click / tap or press Space',
    label: 'Level 2: Press Cross Button',
  },
  3: {
    title: 'Wait For Cross Light',
    hint: 'Wait for the WALK signal to light up, then click / tap to cross',
    label: 'Level 3: "Ok to Cross" Light',
  },
  4: {
    title: 'Look Left, Right, & Left',
    hint: 'Turn your view Left → Right → Left within 3 seconds',
    label: 'Level 4: Look Left, Right, Left',
  },
  5: {
    title: 'Avoid Cars',
    hint: 'Check both ways for a safe gap, then click / tap to cross',
    label: 'Level 5: Avoid Traffic',
  },
};

function shuffle<T>(arr: T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export class GameController {
  private readonly assets = new AssetStore();
  private readonly audio = new AudioManager();
  private readonly progress = new ProgressStore();
  private readonly renderer: CardboardRenderer;
  private readonly headTracker: HeadTracker;
  private readonly hud: HudOverlay;
  private readonly camera: THREE.PerspectiveCamera;

  private runtime: SceneRuntime | null = null;
  private creeperRuntime: CreeperEscapeRuntime | null = null;
  private rafId = 0;
  private lastTime = 0;
  private disposed = false;

  // High-level app state
  private screen: AppScreen = 'loading';
  private mode: PlayMode | null = null;
  private currentSkill = 0;
  private currentVariant = 0;
  private queue: number[] = [];
  private queueCursor = 0;
  private passedCount = 0;
  private progressPercent = 0;
  private lastRunSkill = 1;
  private lastRunMode: PlayMode = 'skill';
  private paused = false;
  private optionsOpen = false;
  private hudMinimal = false;
  private sceneTransitionToken = 0;

  // Per-scenario runtime state
  private playerPos = new THREE.Vector3();
  private eyeHeight = 1.0;
  private walking = false;
  private scenarioFinished = false;
  private advanceTimer = 0;

  // Level 3 signal state
  private lightWalkActive = false;
  private lightTimer = 0;

  // Level 4 timed head scan state
  private level4Scan: Level4ScanState | null = null;

  // Level 5 & Creeper Escape fail/slow-mo state
  private failed = false;
  private failTimer = 0;
  private failBanner: string | null = null;

  // Creeper Escape state
  private creeperState: CreeperHudState | null = null;
  private creeperActiveBlock = 0;
  private creeperFoundCrosswalk = false;
  private creeperRunBob = 0;
  private creeperPauseTimer = 0;
  private creeperHissCooldown = 0;
  private creeperGlanceYaw = 0;
  private creeperGlanceTarget = 0;
  private creeperGlanceHold = 0;
  private creeperAmbushReason: 'light' | 'look' | null = null;
  private readonly glanceQuat = new THREE.Quaternion();
  private readonly yAxis = new THREE.Vector3(0, 1, 0);

  // Feedback toast & reticle hover
  private feedbackBanner: { text: string; kind: 'success' | 'warn' | 'info' } | null = null;
  private feedbackTimer = 0;
  private reticleHover = false;
  private reticleLabel = '';
  private summary: HudState['summary'] = null;

  private audioSettings: AudioSettings;
  private onKeyDownBound: (e: KeyboardEvent) => void;
  private onResizeBound: () => void;

  constructor(canvasHost: HTMLElement, hudRoot: HTMLElement) {
    this.renderer = new CardboardRenderer(canvasHost);
    this.camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 1500);
    this.audioSettings = this.progress.loadAudioSettings();
    this.audio.setSettings(this.audioSettings);

    this.headTracker = new HeadTracker(this.renderer.getDomElement(), {
      onTap: () => this.handleActionTrigger(),
      onPointerLockChange: () => this.syncHud(),
    });
    this.headTracker.setEnabled(false);

    const callbacks: HudCallbacks = {
      onStartClicked: () => {
        this.audio.unlock();
        this.audio.playMenuMusic();
        this.screen = 'mode_select';
        this.optionsOpen = false;
        this.syncHud();
      },
      onSelectSafetyTraining: () => {
        this.audio.unlock();
        this.screen = 'skill_select';
        this.syncHud();
      },
      onSelectArcade: () => {
        this.audio.unlock();
        this.startRun('arcade');
      },
      onSelectExam: () => {
        this.audio.unlock();
        this.startRun('exam');
      },
      onSelectCreeperEscape: () => {
        this.audio.unlock();
        void this.startCreeperEscape();
      },
      onSelectSkill: (skill) => {
        this.audio.unlock();
        this.startRun('skill', skill);
      },
      onBackToMain: () => {
        this.screen = 'main_menu';
        this.syncHud();
      },
      onBackToModeSelect: () => {
        this.screen = 'mode_select';
        this.syncHud();
      },
      onToggleVr: () => {
        this.renderer.setVrEnabled(!this.renderer.isVrEnabled());
        this.syncHud();
      },
      onToggleHudMinimal: () => {
        this.hudMinimal = !this.hudMinimal;
        this.syncHud();
      },
      onToggleGyro: () => {
        void this.handleToggleGyro();
      },
      onRecenter: () => {
        this.creeperGlanceYaw = 0;
        this.creeperGlanceTarget = 0;
        this.headTracker.recenter();
        this.showFeedback('View recentered', 'info', 1.2);
      },
      onTogglePause: () => {
        if (this.screen !== 'playing') return;
        this.paused = !this.paused;
        if (this.paused && this.headTracker.isPointerLocked()) {
          this.headTracker.togglePointerLock();
        }
        this.headTracker.setEnabled(!this.paused);
        this.syncHud();
      },
      onResume: () => {
        this.paused = false;
        this.optionsOpen = false;
        if (this.screen === 'playing') {
          this.headTracker.setEnabled(true);
        }
        this.syncHud();
      },
      onQuitToMenu: () => {
        void this.returnToMenu('mode_select');
      },
      onToggleOptions: (open) => {
        this.optionsOpen = open !== undefined ? open : !this.optionsOpen;
        this.syncHud();
      },
      onAudioChange: (partial) => {
        this.audioSettings = { ...this.audioSettings, ...partial };
        this.progress.saveAudioSettings(this.audioSettings);
        this.audio.setSettings(this.audioSettings);
        this.syncHud();
      },
      onActionTrigger: () => this.handleActionTrigger(),
      onCreeperGlance: (dir) => this.handleCreeperGlance(dir),
      onReplayRun: () => {
        if (this.lastRunMode === 'creeper') {
          void this.startCreeperEscape();
        } else {
          this.startRun(this.lastRunMode, this.lastRunMode === 'skill' ? this.lastRunSkill : undefined);
        }
      },
      onResetProgress: () => {
        this.progress.resetProgress();
        this.showFeedback('Saved progress cleared', 'info', 1.6);
        this.syncHud();
      },
    };

    this.hud = new HudOverlay(hudRoot, callbacks);

    this.onKeyDownBound = (e: KeyboardEvent) => this.handleKeyDown(e);
    this.onResizeBound = () => this.renderer.resize();
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('resize', this.onResizeBound);

    // Expose lightweight debug/QA handle for browser testing
    (window as unknown as Record<string, unknown>).__crosswalkVR = {
      getState: () => this.buildHudState(),
      loadScenario: (buildIndex: number) => this.debugLoadScenario(buildIndex),
      startCreeperEscape: () => this.startCreeperEscape(),
      creeperGlance: (dir: 'left' | 'right') => this.handleCreeperGlance(dir),
      creeperWarpToCurb: () => {
        if (this.creeperRuntime && this.creeperState) {
          this.creeperFoundCrosswalk = true;
          this.creeperState.phase = 'auto_walk';
          this.playerPos.z = this.creeperRuntime.getCurbZ(this.creeperActiveBlock) + 0.1;
        }
      },
      creeperSetWalkLight: () => {
        if (this.creeperRuntime && this.creeperState) {
          this.creeperState.buttonPressed = true;
          this.creeperState.walkLightOn = true;
          this.creeperState.lightCountdown = 0;
          this.creeperRuntime.setBlockButtonPressed(this.creeperActiveBlock, true);
          this.creeperRuntime.setBlockWalkLight(this.creeperActiveBlock, true);
          this.syncHud();
        }
      },
      setVr: (on: boolean) => {
        this.renderer.setVrEnabled(on);
        this.syncHud();
      },
      setHudMinimal: (on: boolean) => {
        this.hudMinimal = on;
        this.syncHud();
      },
      setLookOffset: (yawDeg: number, pitchDeg: number) => {
        const yawRad = THREE.MathUtils.degToRad(yawDeg);
        const pitchRad = THREE.MathUtils.degToRad(pitchDeg);
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitchRad, yawRad, 0, 'YXZ'));
        if (this.runtime) {
          const [qx, qy, qz, qw] = this.runtime.data.camera.rot;
          const base = new THREE.Quaternion(qx, qy, qz, qw);
          this.headTracker.setBaseOrientation(base.multiply(q));
        } else if (this.creeperRuntime) {
          this.headTracker.setBaseOrientation(q);
        }
      },
      triggerAction: () => this.handleActionTrigger(),
    };
  }

  async start(): Promise<void> {
    this.syncHud();
    this.hud.setLoadingProgress(5, 'Loading 3D meshes & textures…');

    try {
      await this.assets.loadCore((p) => {
        const pct = Math.round(5 + p * 80);
        this.hud.setLoadingProgress(pct, p < 0.7 ? 'Loading 3D meshes…' : 'Loading textures & scenes…');
      });

      this.hud.setLoadingProgress(90, 'Loading city intersection…');
      await this.loadMenuBackdrop();
      this.hud.setLoadingProgress(100, 'Ready!');

      this.screen = 'main_menu';
      this.syncHud();

      this.lastTime = performance.now();
      this.loop(this.lastTime);
    } catch (err) {
      console.error('Crosswalk VR boot failed:', err);
      this.hud.setLoadingProgress(100, 'Failed to load game assets. Check console.');
    }
  }

  private clearActiveRuntimes(): void {
    if (this.runtime) {
      this.runtime.dispose();
      this.runtime = null;
    }
    if (this.creeperRuntime) {
      this.creeperRuntime.dispose();
      this.creeperRuntime = null;
    }
    this.creeperState = null;
    this.creeperFoundCrosswalk = false;
    this.creeperGlanceYaw = 0;
    this.creeperGlanceTarget = 0;
    this.creeperGlanceHold = 0;
    this.creeperAmbushReason = null;
  }

  private async loadMenuBackdrop(): Promise<void> {
    const token = ++this.sceneTransitionToken;
    const compiled = await this.assets.loadScene(0);
    if (this.disposed || token !== this.sceneTransitionToken) return;

    this.mountCompiledScene(compiled);
    this.headTracker.setEnabled(false);
    this.audio.stopCarAudio();
    this.preloadSceneCarAudio(compiled);
  }

  private mountCompiledScene(compiled: CompiledScene): void {
    this.clearActiveRuntimes();
    this.runtime = new SceneRuntime(this.assets, compiled);
    this.camera.fov = compiled.camera.fov || 60;
    this.camera.near = 0.1;
    this.camera.far = Math.max(1500, this.runtime.suggestedFar);
    this.camera.updateProjectionMatrix();

    const [px, py, pz] = compiled.player.start;
    this.playerPos.set(px, py, pz);
    this.eyeHeight = compiled.player.eyeHeight;

    const [cx, cy, cz] = compiled.camera.pos;
    this.camera.position.set(cx, cy, cz);

    const [qx, qy, qz, qw] = compiled.camera.rot;
    const baseQuat = new THREE.Quaternion(qx, qy, qz, qw);
    this.camera.quaternion.copy(baseQuat);
    this.headTracker.setBaseOrientation(baseQuat);
  }

  private preloadSceneCarAudio(compiled: CompiledScene): void {
    const files = compiled.cars
      .map((c) => c.audio?.file)
      .filter((f): f is string => Boolean(f));
    if (files.length > 0) {
      this.audio.preloadCarAudio(files);
    }
  }

  private startRun(mode: 'skill' | 'arcade' | 'exam', skill?: number): void {
    this.mode = mode;
    this.lastRunMode = mode;
    if (mode === 'skill') {
      const s = skill ?? 1;
      this.lastRunSkill = s;
      const baseIdx = 3 + (s - 1) * 5;
      this.queue = [baseIdx, baseIdx + 1, baseIdx + 2, baseIdx + 3, baseIdx + 4];
    } else if (mode === 'arcade') {
      const all = Array.from({ length: 25 }, (_, i) => i + 3);
      this.queue = shuffle(all);
    } else {
      this.queue = Array.from({ length: 25 }, (_, i) => i + 3);
    }

    this.queueCursor = 0;
    this.passedCount = 0;
    this.progressPercent = 0;
    this.summary = null;
    this.paused = false;
    this.optionsOpen = false;
    this.audio.stopMenuMusic(500);

    void this.loadCurrentQueueScenario();
  }

  private async startCreeperEscape(): Promise<void> {
    const token = ++this.sceneTransitionToken;
    const menuScene = await this.assets.loadScene(0);
    if (this.disposed || token !== this.sceneTransitionToken) return;

    this.clearActiveRuntimes();
    this.mode = 'creeper';
    this.lastRunMode = 'creeper';
    this.currentSkill = 0;
    this.currentVariant = 0;
    this.summary = null;
    this.paused = false;
    this.optionsOpen = false;
    this.failed = false;
    this.failTimer = 0;
    this.failBanner = null;
    this.feedbackBanner = null;
    this.feedbackTimer = 0;
    this.level4Scan = null;
    this.reticleHover = false;
    this.reticleLabel = '';

    this.audio.stopMenuMusic(400);
    this.audio.stopCarAudio();
    this.preloadSceneCarAudio(menuScene);

    this.creeperRuntime = new CreeperEscapeRuntime(this.assets, menuScene);
    this.camera.fov = 66;
    this.camera.near = 0.1;
    this.camera.far = this.creeperRuntime.suggestedFar;
    this.camera.updateProjectionMatrix();

    this.playerPos.set(0, 0.25, -4);
    this.eyeHeight = 1.75;
    this.camera.position.set(0, 2.0, -4);
    const forward = new THREE.Quaternion();
    this.camera.quaternion.copy(forward);
    this.headTracker.setBaseOrientation(forward);
    this.headTracker.setEnabled(true);

    this.creeperActiveBlock = 0;
    this.creeperFoundCrosswalk = false;
    this.creeperRunBob = 0;
    this.creeperPauseTimer = 0;
    this.creeperHissCooldown = 0;
    this.creeperGlanceYaw = 0;
    this.creeperGlanceTarget = 0;
    this.creeperGlanceHold = 0;
    this.creeperAmbushReason = null;

    this.creeperState = {
      phase: 'auto_walk',
      intersectionsCleared: 0,
      bestIntersections: this.progress.loadProgress().creeperBest,
      creeperDistance: 34,
      creeperDanger: 0.05,
      buttonPressed: false,
      walkLightOn: false,
      lightCountdown: 0,
      lookStage: 'none',
      canCrossNow: false,
      failReason: null,
    };

    this.screen = 'playing';
    this.showFeedback('Warmup Block: Creepers are far behind — learn the crosswalk rhythm!', 'info', 2.6);
    this.syncHud();
  }

  private async debugLoadScenario(buildIndex: number): Promise<void> {
    this.mode = 'skill';
    this.queue = [buildIndex];
    this.queueCursor = 0;
    this.passedCount = 0;
    this.progressPercent = 0;
    this.paused = false;
    this.optionsOpen = false;
    this.audio.stopMenuMusic(100);
    await this.loadCurrentQueueScenario();
  }

  private async loadCurrentQueueScenario(): Promise<void> {
    const buildIndex = this.queue[this.queueCursor];
    if (buildIndex === undefined) {
      await this.finishRun();
      return;
    }

    const token = ++this.sceneTransitionToken;
    const compiled = await this.assets.loadScene(buildIndex);
    if (this.disposed || token !== this.sceneTransitionToken) return;

    this.mountCompiledScene(compiled);
    this.preloadSceneCarAudio(compiled);
    this.audio.stopCarAudio();

    this.screen = 'playing';
    this.currentSkill = compiled.skill;
    this.currentVariant = compiled.variant;
    this.walking = false;
    this.scenarioFinished = false;
    this.advanceTimer = 0;
    this.failed = false;
    this.failTimer = 0;
    this.failBanner = null;
    this.reticleHover = false;
    this.reticleLabel = '';
    this.feedbackBanner = null;
    this.feedbackTimer = 0;

    // Level 3 signal reset (group1 lit, group2/player light OFF for first 5s)
    this.lightWalkActive = false;
    this.lightTimer = 0;
    if (this.currentSkill === 3) {
      this.runtime?.setCrossLightPhase(false);
    }

    // Level 4 timed scan reset
    if (this.currentSkill === 4) {
      this.level4Scan = {
        stage: 'left1',
        timeRemaining: 0,
        maxTime: LEVEL4_WINDOW,
        active: false,
      };
    } else {
      this.level4Scan = null;
    }

    this.headTracker.setEnabled(true);
    this.syncHud();

    // Prefetch the next scenario in the queue quietly
    const nextBuildIdx = this.queue[this.queueCursor + 1];
    if (nextBuildIdx !== undefined) {
      void this.assets.loadScene(nextBuildIdx).catch(() => {});
    }
  }

  private async returnToMenu(targetScreen: 'main_menu' | 'mode_select' | 'skill_select'): Promise<void> {
    this.paused = false;
    this.optionsOpen = false;
    this.failBanner = null;
    this.feedbackBanner = null;
    this.level4Scan = null;
    if (this.headTracker.isPointerLocked()) {
      this.headTracker.togglePointerLock();
    }
    this.audio.stopCarAudio();
    await this.loadMenuBackdrop();
    this.screen = targetScreen;
    this.audio.playMenuMusic();
    this.syncHud();
  }

  private async finishRun(): Promise<void> {
    const totalCount = this.queue.length || 1;
    const scorePercent = Math.min(100, Math.round((this.passedCount / totalCount) * 100));
    let isNewBest = false;
    let title = 'Training Complete';

    if (this.mode === 'skill') {
      isNewBest = this.progress.saveSkillScore(this.lastRunSkill, scorePercent);
      title = SKILL_META[this.lastRunSkill]?.label ?? 'Skill Complete';
    } else if (this.mode === 'arcade') {
      isNewBest = this.progress.saveModeScore('arcade', scorePercent);
      title = 'Arcade Mode Complete';
    } else if (this.mode === 'exam') {
      isNewBest = this.progress.saveModeScore('exam', scorePercent);
      title = 'Full Exam Complete';
    }

    this.summary = {
      title,
      scorePercent,
      passedCount: this.passedCount,
      totalCount,
      isNewBest,
    };

    this.paused = false;
    this.optionsOpen = false;
    this.failBanner = null;
    this.level4Scan = null;
    if (this.headTracker.isPointerLocked()) {
      this.headTracker.togglePointerLock();
    }
    this.audio.stopCarAudio();
    await this.loadMenuBackdrop();
    this.screen = 'run_summary';
    this.audio.playMenuMusic();
    this.syncHud();
  }

  private async finishCreeperRun(): Promise<void> {
    const cleared = this.creeperState?.intersectionsCleared ?? 0;
    const reason = this.creeperState?.failReason;
    const isNewBest = this.progress.saveCreeperBest(cleared);
    const best = this.progress.loadProgress().creeperBest;

    let subtitle = `Cleared ${cleared} intersection${cleared === 1 ? '' : 's'} · Best: ${best}`;
    if (reason === 'creeper_car') {
      subtitle = `Hit by a Creeper Car! · Best: ${best}`;
    } else if (reason === 'creeper') {
      subtitle = `Caught by a Creeper! · Best: ${best}`;
    } else if (reason === 'car') {
      subtitle = `Stepped into oncoming traffic! · Best: ${best}`;
    }

    this.summary = {
      title: 'Creeper Escape',
      scorePercent: Math.min(100, cleared * 20),
      passedCount: cleared,
      totalCount: Math.max(cleared, best, 1),
      isNewBest,
      scoreLabel: `${cleared} Cleared`,
      subtitle,
    };

    this.paused = false;
    this.optionsOpen = false;
    this.failBanner = null;
    if (this.headTracker.isPointerLocked()) {
      this.headTracker.togglePointerLock();
    }
    this.audio.stopCarAudio();
    await this.loadMenuBackdrop();
    this.screen = 'run_summary';
    this.audio.playMenuMusic();
    this.syncHud();
  }

  private async handleToggleGyro(): Promise<void> {
    if (this.headTracker.getMode() === 'gyro') {
      this.headTracker.disableGyro();
      this.showFeedback('Switched to Mouse / Drag look', 'info', 1.4);
      this.syncHud();
      return;
    }

    const ok = await this.headTracker.enableGyro();
    if (ok) {
      this.headTracker.recenter();
      this.showFeedback('Gyroscope look enabled!', 'success', 1.6);
    } else {
      this.showFeedback('No gyroscope sensor detected — drag or use Arrow keys to look', 'warn', 2.4);
    }
    this.syncHud();
  }

  private handleCreeperGlance(dir: 'left' | 'right'): void {
    if (this.mode !== 'creeper' || !this.creeperState || this.paused || this.failed) return;
    this.audio.unlock();
    // Positive yaw = left, negative yaw = right
    this.creeperGlanceTarget = dir === 'left' ? THREE.MathUtils.degToRad(56) : THREE.MathUtils.degToRad(-56);
    this.creeperGlanceHold = 0.52;

    if (this.creeperState.phase === 'at_curb') {
      this.advanceCreeperLook(dir);
    }
  }

  private advanceCreeperLook(dir: 'left' | 'right'): void {
    const cs = this.creeperState;
    if (!cs || cs.lookStage === 'done') return;
    if (cs.lookStage === 'none' && dir === 'left') {
      cs.lookStage = 'left1';
      this.audio.playButtonClick();
    } else if (cs.lookStage === 'left1' && dir === 'right') {
      cs.lookStage = 'right';
      this.audio.playButtonClick();
    } else if (cs.lookStage === 'right' && dir === 'left') {
      cs.lookStage = 'done';
      this.audio.playButtonClick();
      this.showFeedback('Looked Left → Right → Left! ✓', 'success', 1.6);
    }
    cs.canCrossNow = cs.buttonPressed && cs.walkLightOn && cs.lookStage === 'done';
    this.syncHud();
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.code === 'Escape') {
      if (this.screen === 'playing') {
        e.preventDefault();
        this.paused = !this.paused;
        this.headTracker.setEnabled(!this.paused);
        this.syncHud();
      } else if (this.optionsOpen) {
        e.preventDefault();
        this.optionsOpen = false;
        this.syncHud();
      }
      return;
    }

    if (this.screen !== 'playing' || this.paused) return;

    if (e.code === 'Space' || e.code === 'Enter') {
      e.preventDefault();
      if (!e.repeat) this.handleActionTrigger();
    } else if (e.code === 'KeyR') {
      e.preventDefault();
      this.creeperGlanceYaw = 0;
      this.creeperGlanceTarget = 0;
      this.headTracker.recenter();
      this.showFeedback('View recentered', 'info', 1.2);
    } else if (e.code === 'KeyV') {
      e.preventDefault();
      this.renderer.setVrEnabled(!this.renderer.isVrEnabled());
      this.syncHud();
    } else if (e.code === 'KeyH') {
      e.preventDefault();
      this.hudMinimal = !this.hudMinimal;
      this.syncHud();
    } else if (e.code === 'KeyL' && this.headTracker.getMode() === 'mouse') {
      e.preventDefault();
      this.headTracker.togglePointerLock();
    }
  }

  private handleActionTrigger(): void {
    if (this.screen !== 'playing' || this.paused || this.scenarioFinished || this.failed) {
      return;
    }

    this.audio.unlock();

    if (this.mode === 'creeper') {
      this.handleCreeperAction();
      return;
    }

    if (!this.runtime) return;

    switch (this.currentSkill) {
      case 1: {
        // Level 1: Must aim center reticle at crosswalk, then press to score & cross
        if (this.walking) return;
        if (this.runtime.raycastCrosswalk(this.camera, 100)) {
          this.awardCredit('Crosswalk found! Walking across…');
          this.walking = true;
          if (!this.runtime.data.player.target) {
            this.queueAdvance();
          }
        } else {
          this.showFeedback('Look down at the white crosswalk stripes first!', 'warn', 1.8);
        }
        break;
      }
      case 2: {
        // Level 2: Must aim center reticle at crosswalk button & press
        if (this.runtime.raycastCrossButton(this.camera, 100)) {
          this.awardCredit('Crosswalk button pressed!');
          this.queueAdvance();
        } else {
          this.showFeedback('Aim the center ring at the crosswalk push button!', 'warn', 1.8);
        }
        break;
      }
      case 3: {
        // Level 3: Wait for cross light, then tap to walk (locks light phase)
        if (this.walking) return;
        this.walking = true;
        if (this.lightWalkActive) {
          this.showFeedback('Crossing on WALK signal…', 'info', 1.5);
        } else {
          this.showFeedback('Crossing while light is OFF…', 'warn', 1.5);
        }
        break;
      }
      case 4: {
        // Level 4 uses pure head-tracking (Left -> Right -> Left), no tap required
        this.showFeedback('No button needed — turn your view Left → Right → Left!', 'info', 1.8);
        break;
      }
      case 5: {
        // Level 5: Tap to commit to crossing through traffic
        if (this.walking) return;
        this.walking = true;
        this.showFeedback('Crossing street…', 'info', 1.2);
        break;
      }
    }
  }

  private handleCreeperAction(): void {
    const cr = this.creeperRuntime;
    const cs = this.creeperState;
    if (!cr || !cs) return;

    if (cs.phase === 'auto_walk' || cs.phase === 'crossing') {
      return;
    }

    // Decision spot before the curb: Find the Crosswalk!
    if (cs.phase === 'find_crosswalk') {
      if (cr.raycastActiveCrosswalk(this.camera, this.creeperActiveBlock)) {
        this.creeperFoundCrosswalk = true;
        cs.phase = 'auto_walk';
        this.audio.playButtonClick();
        this.showFeedback('Crosswalk spotted! Walking to the curb…', 'success', 1.4);
        this.syncHud();
      } else {
        this.showFeedback('Look at the white crosswalk stripes ahead, then click / tap!', 'warn', 1.8);
      }
      return;
    }

    if (cs.phase !== 'at_curb') return;

    // Step 1: Press the crosswalk button!
    if (!cs.buttonPressed) {
      cs.buttonPressed = true;
      // Progressive WALK light wait: quick 1.7s warmup on Intersection 1, gradually up to 2.7s under rush hour!
      cs.lightCountdown = Math.min(2.7, 1.7 + cs.intersectionsCleared * 0.18);
      cr.setBlockButtonPressed(this.creeperActiveBlock, true);
      this.audio.playButtonClick();
      this.showFeedback('Button pressed! Wait for WALK & look Left → Right → Left!', 'info', 2.0);
      this.syncHud();
      return;
    }

    // Step 4: Attempt to cross the intersection!
    cs.phase = 'crossing';
    this.creeperGlanceTarget = 0;

    if (!cs.walkLightOn || cs.lookStage !== 'done') {
      // Skipped safety steps -> CREEPER CAR AMBUSH!!
      this.creeperAmbushReason = !cs.walkLightOn ? 'light' : 'look';
      const fromLeft = cs.lookStage === 'none' || cs.lookStage === 'right';
      cr.launchCreeperCarAmbush(this.playerPos.z, fromLeft);
      // Glance slightly toward the ambush side so the player sees the grinning Creeper Car coming!
      this.creeperGlanceTarget = fromLeft ? THREE.MathUtils.degToRad(30) : THREE.MathUtils.degToRad(-30);
      this.creeperGlanceHold = 1.2;
      this.audio.playCreeperCarHonk();
      this.showFeedback(
        !cs.walkLightOn ? 'Uh oh — you crossed on DON’T WALK!' : 'Watch out — you didn’t look Left, Right, Left!',
        'warn',
        1.8,
      );
    } else {
      this.showFeedback('Crossing safely — dodge traffic!', 'info', 1.3);
    }
    this.syncHud();
  }

  private awardCredit(message: string): void {
    this.passedCount += 1;
    const total = this.queue.length || 1;
    this.progressPercent = Math.min(100, Math.round((this.passedCount / total) * 100));
    this.audio.playSuccess();
    this.showFeedback(message, 'success', 2.0);
    if (this.mode === 'skill') {
      this.progress.saveSkillScore(this.lastRunSkill, this.progressPercent);
    }
    this.syncHud();
  }

  private queueAdvance(): void {
    this.scenarioFinished = true;
    this.advanceTimer = ADVANCE_DELAY;
  }

  private showFeedback(text: string, kind: 'success' | 'warn' | 'info', duration = 1.8): void {
    this.feedbackBanner = { text, kind };
    this.feedbackTimer = duration;
    this.syncHud();
  }

  private loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const rawDt = Math.min(0.1, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    if (this.mode === 'creeper' && this.creeperRuntime && this.screen === 'playing') {
      this.updateCreeperEscape(rawDt);
      this.renderer.render(this.creeperRuntime.scene, this.camera);
    } else if (this.runtime) {
      if (this.screen === 'playing') {
        this.updateGameplay(rawDt);
      } else {
        this.runtime.update(rawDt);
        this.audio.updateCarAudio(this.runtime.getCarAudioStates(), this.camera.position, false);
      }
      this.renderer.render(this.runtime.scene, this.camera);
    }

    this.syncHud();
  };

  private updateCreeperEscape(rawDt: number): void {
    const cr = this.creeperRuntime;
    const cs = this.creeperState;
    if (!cr || !cs) return;

    if (this.feedbackTimer > 0) {
      this.feedbackTimer -= rawDt;
      if (this.feedbackTimer <= 0) this.feedbackBanner = null;
    }

    if (this.paused) {
      this.audio.updateCarAudio(cr.getTrafficAudioStates(this.creeperActiveBlock), this.camera.position, true);
      return;
    }

    // Handle slow-mo fail beat before transitioning to run summary
    if (this.failed) {
      cr.update(rawDt, this.playerPos.z, 0, 0.04);
      this.audio.updateCarAudio(cr.getTrafficAudioStates(this.creeperActiveBlock), this.camera.position, true);
      this.failTimer -= rawDt;
      if (this.failTimer <= 0) {
        this.failed = false;
        void this.finishCreeperRun();
      }
      return;
    }

    // Smooth quick-glance camera yaw interpolation (so L-R-L works with buttons OR mouse/gyro!)
    if (this.creeperGlanceHold > 0) {
      this.creeperGlanceHold -= rawDt;
      if (this.creeperGlanceHold <= 0) {
        this.creeperGlanceTarget = 0;
      }
    }
    const lerpRate = Math.min(1, rawDt * 12);
    this.creeperGlanceYaw += (this.creeperGlanceTarget - this.creeperGlanceYaw) * lerpRate;

    // Update HeadTracker then apply quick-glance yaw offset
    this.headTracker.update(rawDt, this.camera);
    if (Math.abs(this.creeperGlanceYaw) > 0.0005) {
      this.glanceQuat.setFromAxisAngle(this.yAxis, this.creeperGlanceYaw);
      this.camera.quaternion.premultiply(this.glanceQuat);
    }

    // Also allow real mouse/gyro look to check off Left -> Right -> Left naturally!
    if (cs.phase === 'at_curb' && cs.lookStage !== 'done') {
      const totalYaw = this.headTracker.getYawPitch().yaw + this.creeperGlanceYaw;
      if (totalYaw > 0.44) {
        this.advanceCreeperLook('left');
      } else if (totalYaw < -0.44) {
        this.advanceCreeperLook('right');
      }
    }

    // Reticle highlight when aiming at the crosswalk or the yellow button pole
    if (cs.phase === 'find_crosswalk') {
      const hitCw = cr.raycastActiveCrosswalk(this.camera, this.creeperActiveBlock);
      this.reticleHover = hitCw;
      this.reticleLabel = hitCw ? 'Crosswalk — Click / Tap' : '';
    } else if (cs.phase === 'at_curb' && !cs.buttonPressed) {
      const hitBtn = cr.raycastActiveButton(this.camera, this.creeperActiveBlock);
      this.reticleHover = hitBtn;
      this.reticleLabel = hitBtn ? 'Press Crosswalk Button' : '';
    } else {
      this.reticleHover = false;
      this.reticleLabel = '';
    }

    // Auto-walk along sidewalk to the next decision point (zero manual character movement!)
    const spotZ = cr.getDecisionSpotZ(this.creeperActiveBlock);
    const curbZ = cr.getCurbZ(this.creeperActiveBlock);
    const farCurbZ = cr.getFarCurbZ(this.creeperActiveBlock);

    if (cs.phase === 'auto_walk') {
      const autoWalkSpd = 10.2;
      this.playerPos.z -= autoWalkSpd * rawDt;
      this.creeperRunBob += rawDt * 12;

      if (!this.creeperFoundCrosswalk && this.playerPos.z <= spotZ) {
        this.playerPos.z = spotZ;
        cs.phase = 'find_crosswalk';
        this.showFeedback('Find the crosswalk ahead & click / tap to walk to the curb!', 'info', 2.4);
      } else if (this.creeperFoundCrosswalk && this.playerPos.z <= curbZ) {
        this.playerPos.z = curbZ;
        cs.phase = 'at_curb';
        cs.buttonPressed = false;
        cs.walkLightOn = false;
        cs.lightCountdown = 0;
        cs.lookStage = 'none';
        cs.canCrossNow = false;
        this.showFeedback('At the curb! Press Button → Wait for WALK → Look L·R·L!', 'info', 2.4);
      }
    } else if (cs.phase === 'find_crosswalk') {
      this.creeperRunBob = 0;
    } else if (cs.phase === 'at_curb') {
      this.creeperRunBob = 0;
      if (cs.buttonPressed && !cs.walkLightOn) {
        cs.lightCountdown = Math.max(0, cs.lightCountdown - rawDt);
        if (cs.lightCountdown <= 0) {
          cs.walkLightOn = true;
          cr.setBlockWalkLight(this.creeperActiveBlock, true);
          this.audio.playButtonClick();
          cs.canCrossNow = cs.lookStage === 'done';
          this.showFeedback(
            cs.canCrossNow
              ? 'WALK light is ON! Cross when traffic is clear!'
              : 'WALK light ON — finish Look Left → Right → Left!',
            'success',
            2.0,
          );
        }
      }
      cs.canCrossNow = cs.buttonPressed && cs.walkLightOn && cs.lookStage === 'done';
    } else if (cs.phase === 'crossing') {
      const crossSpd = 10.0;
      this.playerPos.z -= crossSpd * rawDt;
      this.creeperRunBob += rawDt * 13;

      // Check Creeper Car ambush collision first!
      if (cr.checkCreeperCarCollision(this.playerPos)) {
        this.triggerCreeperFail(
          'creeper_car',
          this.creeperAmbushReason === 'light'
            ? 'Hit by a Creeper Car! Wait for the WALK light!'
            : 'Hit by a Creeper Car! Always look Left, Right, Left!',
        );
        return;
      }

      // Check regular oncoming traffic collision (let Creeper Car deliver the punchline when ambushing!)
      if (!cr.isCreeperCarActive() && cr.checkTrafficCollision(this.playerPos, this.creeperActiveBlock, 1.1)) {
        this.triggerCreeperFail('car', 'Stepped in front of vehicle!');
        return;
      }

      // Safely reached the far sidewalk!
      if (this.playerPos.z <= farCurbZ) {
        this.playerPos.z = farCurbZ;
        cs.intersectionsCleared += 1;
        this.progress.saveCreeperBest(cs.intersectionsCleared);
        cs.bestIntersections = this.progress.loadProgress().creeperBest;
        this.progressPercent = Math.min(100, cs.intersectionsCleared * 20);
        this.audio.playSuccess();

        this.creeperActiveBlock += 1;
        cr.ensureBlocksAround(this.creeperActiveBlock);
        // Generous breathing room early on, tightening progressively as difficulty climbs!
        this.creeperPauseTimer = Math.max(1.05, 2.3 - cs.intersectionsCleared * 0.18);
        // Keep Creepers within visible chase range (farther early, closer in rush hour!)
        const maxLag = Math.max(20, 32 - cs.intersectionsCleared * 1.6);
        if (cr.creeperPackZ - this.playerPos.z > maxLag) {
          cr.creeperPackZ = this.playerPos.z + maxLag;
        }

        this.creeperFoundCrosswalk = false;
        cs.phase = 'auto_walk';
        cs.buttonPressed = false;
        cs.walkLightOn = false;
        cs.lightCountdown = 0;
        cs.lookStage = 'none';
        cs.canCrossNow = false;
        this.creeperAmbushReason = null;
        this.showFeedback(`Intersection #${cs.intersectionsCleared} cleared! Walking down the sidewalk…`, 'success', 2.0);
      }
    }

    // Update camera height with gentle walking bob only while moving
    const moving = cs.phase === 'auto_walk' || cs.phase === 'crossing';
    const bob = moving ? Math.abs(Math.sin(this.creeperRunBob)) * 0.08 : 0;
    this.camera.position.set(this.playerPos.x, this.playerPos.y + this.eyeHeight + bob, this.playerPos.z);

    // Progressive Creeper pace: slow 1.65 u/s warmup on Block 0, smoothly escalating each intersection!
    if (this.creeperPauseTimer > 0) this.creeperPauseTimer = Math.max(0, this.creeperPauseTimer - rawDt);
    const cleared = cs.intersectionsCleared;
    const baseCreeperSpd =
      cleared === 0
        ? 1.65
        : cleared === 1
          ? 2.05
          : cleared === 2
            ? 2.45
            : Math.min(4.35, 2.45 + (cleared - 2) * 0.28);
    const effectiveCreeperSpd =
      this.creeperPauseTimer > 0
        ? baseCreeperSpd * 0.2
        : cs.phase === 'crossing'
          ? baseCreeperSpd * 0.5
          : baseCreeperSpd;

    cr.update(rawDt, this.playerPos.z, effectiveCreeperSpd, 1.0);
    this.audio.updateCarAudio(cr.getTrafficAudioStates(this.creeperActiveBlock), this.camera.position, false);

    // Creeper distance, danger meter, hiss warning, and explosion catch!
    const dist = Math.max(0, cr.creeperPackZ - this.playerPos.z);
    cs.creeperDistance = dist;
    cs.creeperDanger = Math.max(0, Math.min(1, 1 - (dist - 1.8) / 28));

    if (this.creeperHissCooldown > 0) this.creeperHissCooldown -= rawDt;
    if (dist < 9.5 && this.creeperHissCooldown <= 0) {
      this.audio.playCreeperHiss(0.8, cs.creeperDanger);
      this.creeperHissCooldown = 1.65;
    }

    if (dist <= 1.75) {
      cr.triggerCreeperExplosion(new THREE.Vector3(0, 1.4, this.playerPos.z + 1.4));
      this.audio.playCreeperExplosion();
      this.triggerCreeperFail('creeper', 'BOOM! Caught by a Creeper!');
    }
  }

  private triggerCreeperFail(reason: 'creeper' | 'creeper_car' | 'car', banner: string): void {
    this.failed = true;
    this.failTimer = CREEPER_FAIL_DELAY;
    this.failBanner = banner;
    if (this.creeperState) {
      this.creeperState.phase = 'failed';
      this.creeperState.failReason = reason;
    }
    if (reason === 'car') {
      this.audio.playFailTone();
    } else if (reason === 'creeper_car') {
      this.audio.playFailTone();
    }
    this.syncHud();
  }

  private updateGameplay(rawDt: number): void {
    const runtime = this.runtime;
    if (!runtime) return;

    if (this.feedbackTimer > 0) {
      this.feedbackTimer -= rawDt;
      if (this.feedbackTimer <= 0) {
        this.feedbackBanner = null;
      }
    }

    if (this.paused) {
      this.audio.updateCarAudio(runtime.getCarAudioStates(), this.camera.position, true);
      return;
    }

    // Slow-motion time scale during Level 5 car collision fail!
    const timeScale = this.failed ? 0.02 : 1.0;
    const simDt = rawDt * timeScale;

    // Update world (cars & clouds)
    runtime.update(simDt);

    // Update camera head-tracking
    this.headTracker.update(rawDt, this.camera);

    // Handle Level 5 fail countdown & automatic retry
    if (this.failed) {
      this.audio.updateCarAudio(runtime.getCarAudioStates(), this.camera.position, true);
      this.failTimer -= rawDt;
      if (this.failTimer <= 0) {
        void this.loadCurrentQueueScenario();
      }
      return;
    }

    // Update spatial vehicle audio
    this.audio.updateCarAudio(runtime.getCarAudioStates(), this.camera.position, false);

    // Handle scheduled advancement to next scenario
    if (this.scenarioFinished) {
      this.advanceTimer -= rawDt;
      if (this.advanceTimer <= 0) {
        this.scenarioFinished = false;
        this.queueCursor += 1;
        void this.loadCurrentQueueScenario();
      }
      return;
    }

    // Reticle hover feedback for interactive aim skills
    if (this.currentSkill === 1 && !this.walking) {
      const hit = runtime.raycastCrosswalk(this.camera, 100);
      this.reticleHover = hit;
      this.reticleLabel = hit ? 'Crosswalk — Click / Tap' : '';
    } else if (this.currentSkill === 2) {
      const hit = runtime.raycastCrossButton(this.camera, 100);
      this.reticleHover = hit;
      this.reticleLabel = hit ? 'Press Button — Click / Tap' : '';
    } else if (this.currentSkill === 4) {
      this.reticleHover = this.level4Scan?.active ?? false;
      this.reticleLabel = '';
    } else {
      this.reticleHover = false;
      this.reticleLabel = '';
    }

    // Level 3: Toggle crossing lights every 5 seconds until walking begins
    if (this.currentSkill === 3 && !this.walking) {
      this.lightTimer += rawDt;
      if (this.lightTimer >= LEVEL3_INTERVAL) {
        this.lightTimer -= LEVEL3_INTERVAL;
        this.lightWalkActive = !this.lightWalkActive;
        runtime.setCrossLightPhase(this.lightWalkActive);
      }
    }

    // Level 4: Continuous timed Left -> Right -> Left head scan
    if (this.currentSkill === 4 && this.level4Scan && this.level4Scan.stage !== 'done') {
      const scan = this.level4Scan;
      if (scan.stage === 'left1') {
        if (runtime.raycastCheckZone(this.camera, 'left1', 200)) {
          scan.stage = 'right';
          scan.active = true;
          scan.timeRemaining = LEVEL4_WINDOW;
        }
      } else {
        scan.timeRemaining = Math.max(0, scan.timeRemaining - rawDt);
        if (scan.stage === 'right' && runtime.raycastCheckZone(this.camera, 'right', 200)) {
          scan.stage = 'left2';
        } else if (scan.stage === 'left2' && runtime.raycastCheckZone(this.camera, 'left2', 200)) {
          scan.stage = 'done';
          scan.active = false;
          this.awardCredit('Left → Right → Left complete!');
          this.queueAdvance();
        } else if (scan.timeRemaining <= 0) {
          scan.stage = 'left1';
          scan.active = false;
          scan.timeRemaining = 0;
          this.showFeedback('Time expired — look Left → Right → Left within 3s!', 'warn', 2.0);
        }
      }
    }

    // Walking along Player Path (Levels 1, 3, 5)
    if (this.walking && runtime.data.player.target) {
      const [tx, ty, tz] = runtime.data.player.target;
      const target = new THREE.Vector3(tx, ty, tz);
      const toTarget = target.clone().sub(this.playerPos);
      const dist = toTarget.length();
      const step = WALK_SPEED * simDt;

      if (dist <= Math.max(step, 1.0)) {
        this.playerPos.copy(target);
        this.camera.position.set(this.playerPos.x, this.playerPos.y + this.eyeHeight, this.playerPos.z);
        this.walking = false;

        if (this.currentSkill === 1) {
          this.queueAdvance();
        } else if (this.currentSkill === 3) {
          if (this.lightWalkActive) {
            this.awardCredit('Crossed safely on WALK signal!');
          } else {
            this.showFeedback('Crossed while light was OFF — no credit!', 'warn', 1.8);
          }
          this.queueAdvance();
        } else if (this.currentSkill === 5) {
          this.awardCredit('Crossed safely through traffic!');
          this.queueAdvance();
        }
      } else {
        toTarget.normalize().multiplyScalar(step);
        this.playerPos.add(toTarget);
        this.camera.position.set(this.playerPos.x, this.playerPos.y + this.eyeHeight, this.playerPos.z);

        // Level 5: Vehicle proximity collision check!
        if (this.currentSkill === 5) {
          const hit = runtime.checkCarCollision(this.playerPos, runtime.data.player.radius);
          if (hit) {
            this.failed = true;
            this.walking = false;
            this.failTimer = FAIL_RESET_DELAY;
            this.failBanner = 'Stepped in front of vehicle!';
            this.audio.playFailTone();
          }
        }
      }
    }
  }

  private buildHudState(): HudState {
    const isCreeper = this.mode === 'creeper' && this.creeperState !== null;
    let objectiveTitle = '';
    let objectiveHint = '';
    if (isCreeper && this.creeperState) {
      const c = this.creeperState.intersectionsCleared;
      const tier = c === 0 ? 'Warmup' : c <= 2 ? 'Steady' : c <= 4 ? 'Busy' : 'Rush Hour!';
      objectiveTitle = `Creeper Escape · ${tier}`;
      if (this.creeperState.phase === 'auto_walk') {
        objectiveHint = 'Auto-walking along the sidewalk — use Mouse / WASD / Gyro to look around!';
      } else if (this.creeperState.phase === 'find_crosswalk') {
        objectiveHint = 'Aim at the crosswalk ahead and click / tap to walk to the curb!';
      } else if (!this.creeperState.buttonPressed) {
        objectiveHint = 'Press the crosswalk button (Click / Space) before the Creepers catch up!';
      } else if (!this.creeperState.walkLightOn || this.creeperState.lookStage !== 'done') {
        objectiveHint = 'Wait for WALK & look Left → Right → Left (Mouse / WASD / buttons) — skip it and face the Creeper Car!';
      } else {
        objectiveHint = 'All clear! Time a gap in traffic & click / Space to cross!';
      }
    } else {
      const meta = SKILL_META[this.currentSkill] ?? { title: '', hint: '', label: '' };
      objectiveTitle = meta.title;
      objectiveHint = meta.hint;
    }

    return {
      screen: this.screen,
      mode: this.mode,
      skill: this.currentSkill,
      variant: this.currentVariant,
      stepIndex: Math.min(this.queue.length || 1, this.queueCursor + 1),
      stepTotal: this.queue.length || 5,
      objectiveTitle,
      objectiveHint,
      progressPercent: this.progressPercent,
      saved: this.progress.loadProgress(),
      vrEnabled: this.renderer.isVrEnabled(),
      hudMinimal: this.hudMinimal,
      lookMode: this.headTracker.getMode(),
      gyroSupported: this.headTracker.isGyroSupported(),
      gyroNeedsPermission: this.headTracker.needsGyroPermission(),
      pointerLocked: this.headTracker.isPointerLocked(),
      paused: this.paused,
      optionsOpen: this.optionsOpen,
      reticleHover: this.reticleHover,
      reticleLabel: this.reticleLabel,
      crossLightWalk: this.currentSkill === 3 ? this.lightWalkActive : null,
      level4Scan: this.level4Scan ? { ...this.level4Scan } : null,
      creeper: this.creeperState ? { ...this.creeperState } : null,
      failBanner: this.failBanner,
      feedbackBanner: this.feedbackBanner,
      summary: this.summary,
      audio: { ...this.audioSettings },
    };
  }

  private syncHud(): void {
    this.hud.update(this.buildHudState());
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('resize', this.onResizeBound);
    this.clearActiveRuntimes();
    this.headTracker.dispose();
    this.audio.dispose();
    this.renderer.dispose();
    this.assets.dispose();
  }
}
