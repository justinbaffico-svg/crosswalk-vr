import * as THREE from 'three';
import { AssetStore } from '../assets/AssetStore';
import { AudioManager } from '../audio/AudioManager';
import { HeadTracker } from '../controls/HeadTracker';
import { CardboardRenderer } from '../render/CardboardRenderer';
import { HudOverlay } from '../ui/HudOverlay';
import { ProgressStore } from './ProgressStore';
import { SceneRuntime } from './SceneRuntime';
import type {
  AppScreen,
  AudioSettings,
  CompiledScene,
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

  // Level 5 fail/slow-mo state
  private failed = false;
  private failTimer = 0;
  private failBanner: string | null = null;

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
      onToggleGyro: () => {
        void this.handleToggleGyro();
      },
      onRecenter: () => {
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
      onReplayRun: () => {
        this.startRun(this.lastRunMode, this.lastRunMode === 'skill' ? this.lastRunSkill : undefined);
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
      setVr: (on: boolean) => {
        this.renderer.setVrEnabled(on);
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
    if (this.runtime) {
      this.runtime.dispose();
      this.runtime = null;
    }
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

  private startRun(mode: PlayMode, skill?: number): void {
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
      this.handleActionTrigger();
    } else if (e.code === 'KeyR') {
      e.preventDefault();
      this.headTracker.recenter();
      this.showFeedback('View recentered', 'info', 1.2);
    } else if (e.code === 'KeyV') {
      e.preventDefault();
      this.renderer.setVrEnabled(!this.renderer.isVrEnabled());
      this.syncHud();
    } else if (e.code === 'KeyL' && this.headTracker.getMode() === 'mouse') {
      e.preventDefault();
      this.headTracker.togglePointerLock();
    }
  }

  private handleActionTrigger(): void {
    if (this.screen !== 'playing' || this.paused || this.scenarioFinished || this.failed || !this.runtime) {
      return;
    }

    this.audio.unlock();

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

  private awardCredit(message: string): void {
    this.passedCount += 1;
    const total = this.queue.length || 1;
    this.progressPercent = Math.min(100, Math.round((this.passedCount / total) * 100));
    this.audio.playSuccess();
    this.showFeedback(message, 'success', 2.0);
    // Live-save progress improvements in skill mode just like keepScore.updateScore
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

    if (this.runtime) {
      if (this.screen === 'playing') {
        this.updateGameplay(rawDt);
      } else {
        // Live animated menu city backdrop!
        this.runtime.update(rawDt);
        this.audio.updateCarAudio(this.runtime.getCarAudioStates(), this.camera.position, false);
      }

      this.renderer.render(this.runtime.scene, this.camera);
    }

    this.syncHud();
  };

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
          // Credit already awarded on crosswalk selection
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
    const meta = SKILL_META[this.currentSkill] ?? { title: '', hint: '', label: '' };
    return {
      screen: this.screen,
      mode: this.mode,
      skill: this.currentSkill,
      variant: this.currentVariant,
      stepIndex: Math.min(this.queue.length || 1, this.queueCursor + 1),
      stepTotal: this.queue.length || 5,
      objectiveTitle: meta.title,
      objectiveHint: meta.hint,
      progressPercent: this.progressPercent,
      saved: this.progress.loadProgress(),
      vrEnabled: this.renderer.isVrEnabled(),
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
    this.runtime?.dispose();
    this.headTracker.dispose();
    this.audio.dispose();
    this.renderer.dispose();
    this.assets.dispose();
  }
}
