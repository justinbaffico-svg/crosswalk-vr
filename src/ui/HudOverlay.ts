import type { AppScreen, HudCallbacks, HudState } from '../types';
import { getAverageSkillPercent } from '../game/ProgressStore';

const skills = [
  'Find the Crosswalks', 'Press Cross Button', '"Ok to Cross" Light',
  'Look Left, Right, Left', 'Avoid Traffic',
];

const eye = `
  <div class="eye">
    <div class="vr-hud vr-top" hidden>
      <div class="vr-row"><strong class="vr-obj"></strong><b class="vr-step"></b></div>
      <div class="meter"><div class="vr-prog"></div></div>
    </div>
    <div class="ring"></div>
    <span class="target"></span>
    <div class="vr-hud vr-bottom" hidden>
      <span class="vr-status"></span>
    </div>
    <div class="vr-fail" hidden>
      <strong>!</strong>
      <b class="vr-fail-text"></b>
    </div>
  </div>`;

const icon = (path: string) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;

const template = `
  <div id="screens">
    <section id="loading" class="screen">
      <h1>Crosswalk VR</h1>
      <div class="meter"><div id="loaded"></div></div>
      <div id="load-label" role="status">Loading…</div>
    </section>
    <section id="main_menu" class="screen" hidden>
      <aside>Original Unity VR App (2017) • Rebuilt for Web</aside>
      <button id="options" class="tool">
        ${icon('M3 6h4m4 0h10M3 12h10m4 0h4M3 18h4m4 0h10M7 4h4v4H7zM13 10h4v4h-4zM7 16h4v4H7z')}
        Options
      </button>
      <h1>Crosswalk VR</h1>
      <button id="start" class="white">Start</button>
      <p>*This app is for training purposes only. Always cross the street with adult supervision.**</p>
    </section>
    <section id="mode_select" class="screen" aria-label="Choose a mode" hidden>
      <div class="modes">
        <button id="training"><span class="mode-label">Safety Training</span><span class="badge" id="average"></span></button>
        <button id="arcade" title="25 scenarios in random order"><span class="mode-label">Arcade Mode</span><span class="badge" id="arcade-score"></span></button>
        <button id="exam" title="25 scenarios in sequence"><span class="mode-label">Full Exam</span><span class="badge" id="exam-score"></span></button>
        <button id="creeper" class="creeper-btn" title="Outrun Creepers across city intersections!"><span class="mode-label">Creeper Escape</span><span class="badge" id="creeper-score"></span></button>
        <button id="main-back" class="white"><span class="mode-label">Back</span></button>
      </div>
    </section>
    <section id="skill_select" class="screen" aria-label="Choose a level" hidden>
      <div class="levels">
        ${skills.map((name, i) => `<button id="level-${i}">
          <span>Level ${i + 1}</span><span>${name}</span><small id="score-${i}"></small>
        </button>`).join('')}
      </div>
      <button id="mode-back" class="white">Back</button>
    </section>
    <section id="playing" class="screen" hidden>
      <div id="gaze">${eye}${eye}</div>
      <div id="vr-bar" hidden>
        <button id="vr-exit" class="tool tool-mini">Exit VR</button>
        <button id="vr-hud-toggle" class="tool tool-mini">HUD</button>
        <button id="vr-recenter" class="tool tool-mini">Recenter</button>
      </div>
      <button id="hud-restore" class="tool tool-mini" hidden title="Show HUD (H)">Show HUD</button>
      <header id="play-header">
        <div class="objective">
          <strong id="objective"></strong><b id="step"></b>
          <span id="hint"></span>
          <div class="meter"><div id="progress"></div></div>
        </div>
        <nav aria-label="Game controls">
          <button id="gyro" class="tool"><span id="look"></span></button>
          <button id="vr" class="tool">
            ${icon('M2 6h20v12h-6l-3-4h-2l-3 4H2zM6 11h2m8 0h2')}
            <span id="vr-label"></span>
          </button>
          <button id="hud-toggle" class="tool" title="Hide HUD for clean gyro view (H)">
            ${icon('M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12zm10-2.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z')}
            <span>Hide HUD</span>
          </button>
          <button id="recenter" class="tool" aria-label="Recenter" title="Recenter">
            ${icon('M12 2v5m0 10v5M2 12h5m10 0h5M12 4a8 8 0 1 0 .01 0')}
            <span>Recenter</span>
          </button>
          <button id="pause" class="tool" aria-label="Pause" title="Pause">
            ${icon('M8 5v14m8-14v14')}<span>Pause</span>
          </button>
        </nav>
      </header>
      <div id="toast" role="status" hidden></div>
      <div id="signal" hidden>Watch the crossing signal</div>
      <div id="scan" hidden>
        <div><b id="left1">Left</b> → <b id="right">Right</b> → <b id="left2">Left</b>
          <span id="seconds"></span>
        </div>
        <div class="meter"><div id="timer"></div></div>
      </div>
      <div id="creeper-hud" hidden>
        <div class="creeper-bar">
          <span id="creeper-blocks">0</span>
          <div class="creeper-meter"><div id="creeper-danger-bar"></div></div>
          <span id="creeper-dist">34m</span>
          <div class="creeper-steps">
            <span id="cs-btn" class="creeper-step">Btn</span>
            <span id="cs-light" class="creeper-step">Walk</span>
            <span id="cs-look" class="creeper-step">L·R·L</span>
            <span id="cs-cross" class="creeper-step">Go</span>
          </div>
        </div>
        <div class="creeper-controls">
          <button id="creeper-left" class="creeper-glance">◀ Left</button>
          <button id="creeper-act" class="creeper-action">Auto-Walk</button>
          <button id="creeper-right" class="creeper-glance">Right ▶</button>
        </div>
      </div>
      <button class="tool" id="act">Tap / Space to Act</button>
      <div id="failure" role="alert" hidden>
        <strong>!</strong><b id="fail-text"></b><span id="fail-sub">Resetting...</span>
      </div>
    </section>
    <section id="run_summary" class="screen shade" hidden>
      <div class="panel summary">
        <h2 id="summary-title"></h2>
        <strong id="best">NEW BEST!</strong>
        <div id="total"></div><div id="passed"></div>
        <button id="replay" class="primary">Play Again</button>
        <button id="menu">Back to Menu</button>
      </div>
    </section>
  </div>
  <div id="settings" class="shade" role="dialog" aria-modal="true" aria-labelledby="settings-title" hidden>
    <div class="panel">
      <h2 id="settings-title"></h2>
      ${['Music', 'SFX'].map(name => `<label>${name} Volume
        <input id="${name}" type="range" min="0" max="100">
        <output id="${name}-value" for="${name}"></output>
      </label>`).join('')}
      <label>Mute <input id="mute" type="checkbox"></label>
      <button id="reset">Reset Saved Progress</button>
      <button id="resume" class="primary">Resume</button>
      <button id="quit">Quit to Menu</button>
      <button id="close" class="primary">Done</button>
    </div>
  </div>`;

function show(node: HTMLElement, visible: boolean) {
  if (node.hidden === visible) node.hidden = !visible;
}

function label(node: HTMLElement, value: string) {
  if (node.textContent !== value) node.textContent = value;
}

function fill(node: HTMLElement, percent: number) {
  const width = Math.max(0, Math.min(100, percent)).toFixed(2) + '%';
  if (node.style.width !== width) node.style.width = width;
}

function setClass(node: HTMLElement, cls: string) {
  if (node.className !== cls) node.className = cls;
}

export class HudOverlay {
  private readonly nodes: Record<string, HTMLElement> = {};
  private readonly targets: NodeListOf<HTMLElement>;
  private readonly vrTops: NodeListOf<HTMLElement>;
  private readonly vrObjs: NodeListOf<HTMLElement>;
  private readonly vrSteps: NodeListOf<HTMLElement>;
  private readonly vrProgs: NodeListOf<HTMLElement>;
  private readonly vrBottoms: NodeListOf<HTMLElement>;
  private readonly vrStatuses: NodeListOf<HTMLElement>;
  private readonly vrFails: NodeListOf<HTMLElement>;
  private readonly vrFailTexts: NodeListOf<HTMLElement>;
  private screen: AppScreen = 'loading';
  private previousFocus: HTMLElement | null = null;

  constructor(root: HTMLElement, callbacks: HudCallbacks) {
    root.innerHTML = template;
    const el = this.nodes;
    for (const node of root.querySelectorAll<HTMLElement>('[id]')) el[node.id] = node;
    this.targets = root.querySelectorAll('.target');
    this.vrTops = root.querySelectorAll('.vr-top');
    this.vrObjs = root.querySelectorAll('.vr-obj');
    this.vrSteps = root.querySelectorAll('.vr-step');
    this.vrProgs = root.querySelectorAll('.vr-prog');
    this.vrBottoms = root.querySelectorAll('.vr-bottom');
    this.vrStatuses = root.querySelectorAll('.vr-status');
    this.vrFails = root.querySelectorAll('.vr-fail');
    this.vrFailTexts = root.querySelectorAll('.vr-fail-text');

    // Only interactive surfaces receive pointer events during play.
    for (const type of ['click', 'dblclick', 'pointerdown', 'pointerup', 'mousedown', 'mouseup',
      'touchstart', 'touchend', 'touchmove']) {
      root.addEventListener(type, event => event.stopPropagation());
    }
    root.addEventListener('keydown', event => {
      if (event.key !== 'Escape') event.stopPropagation();
    });

    const actions: Record<string, () => void> = {
      start: callbacks.onStartClicked,
      options: () => callbacks.onToggleOptions(true),
      close: () => callbacks.onToggleOptions(false),
      training: callbacks.onSelectSafetyTraining,
      arcade: callbacks.onSelectArcade,
      exam: callbacks.onSelectExam,
      creeper: callbacks.onSelectCreeperEscape,
      'main-back': callbacks.onBackToMain,
      'mode-back': callbacks.onBackToModeSelect,
      gyro: callbacks.onToggleGyro,
      vr: callbacks.onToggleVr,
      'vr-exit': callbacks.onToggleVr,
      'vr-hud-toggle': callbacks.onToggleHudMinimal,
      'vr-recenter': callbacks.onRecenter,
      'hud-toggle': callbacks.onToggleHudMinimal,
      'hud-restore': callbacks.onToggleHudMinimal,
      recenter: callbacks.onRecenter,
      pause: callbacks.onTogglePause,
      act: callbacks.onActionTrigger,
      'creeper-left': () => callbacks.onCreeperGlance('left'),
      'creeper-right': () => callbacks.onCreeperGlance('right'),
      'creeper-act': callbacks.onActionTrigger,
      resume: callbacks.onResume,
      menu: callbacks.onQuitToMenu,
      quit: callbacks.onQuitToMenu,
      reset: callbacks.onResetProgress,
      replay: callbacks.onReplayRun,
    };
    skills.forEach((_, i) => {
      actions['level-' + i] = () => callbacks.onSelectSkill(i + 1);
    });
    for (const [id, action] of Object.entries(actions)) {
      el[id].addEventListener('click', event => {
        if (event.detail > 0) el[id].blur();
        action();
      });
    }

    for (const [id, field] of [['Music', 'musicVolume'], ['SFX', 'sfxVolume']] as const) {
      const slider = el[id] as HTMLInputElement;
      slider.oninput = () => callbacks.onAudioChange({ [field]: slider.valueAsNumber / 100 });
    }
    const mute = el.mute as HTMLInputElement;
    mute.onchange = () => callbacks.onAudioChange({ muted: mute.checked });
  }

  setLoadingProgress(percent: number, message = 'Loading…') {
    fill(this.nodes.loaded, percent);
    label(this.nodes['load-label'], message);
  }

  update(state: HudState) {
    const el = this.nodes;
    if (this.screen !== state.screen) {
      show(el[this.screen], false);
      this.screen = state.screen;
      show(el[this.screen], true);
    }
    const { saved, summary } = state;
    switch (this.screen) {
      case 'mode_select':
        label(el.average, getAverageSkillPercent(saved) + '%');
        label(el['arcade-score'], saved.arcade ? saved.arcade + '%' : '');
        label(el['exam-score'], saved.exam ? saved.exam + '%' : '');
        label(el['creeper-score'], saved.creeperBest ? `${saved.creeperBest}★` : 'NEW');
        break;
      case 'skill_select':
        saved.skills.forEach((value, i) => {
          label(el['score-' + i], value + '%');
          el['level-' + i].classList.toggle('mastered', value >= 80);
        });
        break;
      case 'playing':
        this.updatePlay(state);
        break;
      case 'run_summary':
        if (summary) {
          label(el['summary-title'], summary.title);
          label(el.total, summary.scoreLabel ?? (summary.scorePercent + '%'));
          label(el.passed, summary.subtitle ?? `${summary.passedCount} / ${summary.totalCount} scenarios passed`);
          show(el.best, summary.isNewBest);
        }
        break;
    }
    this.updateSettings(state);
  }

  private updateSettings({ screen, paused, optionsOpen, audio }: HudState) {
    const el = this.nodes;
    const inPause = screen === 'playing' && paused;
    const open = inPause || optionsOpen;
    if (open === el.settings.hidden) {
      show(el.settings, open);
      if (open) this.previousFocus = document.activeElement as HTMLElement | null;
      el.screens.inert = open;
      if (open) el.Music.focus();
      else this.previousFocus?.focus();
    }
    if (!open) return;
    label(el['settings-title'], inPause ? 'Paused' : 'Options');
    show(el.resume, inPause);
    show(el.quit, inPause);
    show(el.close, !inPause);
    for (const [id, value] of [['Music', audio.musicVolume], ['SFX', audio.sfxVolume]] as const) {
      const input = el[id] as HTMLInputElement;
      const percent = String(Math.round(value * 100));
      if (input.value !== percent) input.value = percent;
      label(el[id + '-value'], percent + '%');
    }
    const mute = el.mute as HTMLInputElement;
    if (mute.checked !== audio.muted) mute.checked = audio.muted;
  }

  private buildStereoStatusLine(state: HudState): string {
    const { level4Scan: scan, creeper, feedbackBanner } = state;
    if (creeper) {
      const d = `${Math.max(0, Math.round(creeper.creeperDistance))}m`;
      const step =
        creeper.phase === 'auto_walk'
          ? 'Walking to crosswalk…'
          : creeper.phase === 'find_crosswalk'
            ? 'Aim at crosswalk & tap'
            : creeper.phase === 'crossing'
              ? 'Crossing!'
              : !creeper.buttonPressed
                ? 'Press button (Tap)'
                : !creeper.walkLightOn
                  ? `Wait for WALK (${creeper.lightCountdown.toFixed(1)}s)`
                  : creeper.lookStage !== 'done'
                    ? creeper.lookStage === 'none'
                      ? 'Look LEFT → Right → Left'
                      : creeper.lookStage === 'left1'
                        ? 'Look RIGHT → Left'
                        : 'Look LEFT again!'
                    : 'ALL CLEAR — Tap to Cross!';
      return `Creepers ${d} · ${step}`;
    }
    if (scan) {
      const rem = scan.active ? Math.max(0, scan.timeRemaining) : scan.maxTime;
      const tag =
        scan.stage === 'done'
          ? 'L → R → L ✓'
          : scan.stage === 'left1'
            ? 'Look LEFT → Right → Left'
            : scan.stage === 'right'
              ? `Look RIGHT → Left (${rem.toFixed(1)}s)`
              : `Look LEFT again (${rem.toFixed(1)}s)`;
      return tag;
    }
    if (state.skill === 3 && state.crossLightWalk !== null) {
      return state.crossLightWalk ? 'WALK light ON — Tap to cross!' : 'Watch the crossing signal';
    }
    return feedbackBanner ? feedbackBanner.text : '';
  }

  private updatePlay(state: HudState) {
    const el = this.nodes;
    const { vrEnabled, hudMinimal, reticleHover, level4Scan: scan, creeper, feedbackBanner, failBanner } = state;
    const isCreeper = !!creeper;
    const showMonoHud = !vrEnabled && !hudMinimal;

    el.playing.classList.toggle('creeper-mode', isCreeper);
    el.playing.classList.toggle('minimal-hud', hudMinimal);

    const stepLabel = isCreeper ? `Cleared ${creeper.intersectionsCleared}` : `${state.stepIndex} / ${state.stepTotal}`;
    label(el.objective, state.objectiveTitle);
    label(el.hint, state.objectiveHint);
    label(el.step, stepLabel);
    fill(el.progress, state.progressPercent);

    // Top bar & minimal HUD restore button
    show(el['play-header'], showMonoHud);
    show(el['hud-restore'], !vrEnabled && hudMinimal);
    show(el['vr-bar'], vrEnabled);
    label(el['vr-hud-toggle'], hudMinimal ? 'Show HUD' : 'Hide HUD');

    const gyro = state.lookMode === 'gyro';
    const canEnable = state.gyroSupported || state.gyroNeedsPermission;
    label(el.look, gyro ? 'Gyro ON' : canEnable ? 'Enable Gyro' : 'Mouse Look');
    el.gyro.toggleAttribute('disabled', !gyro && !canEnable);
    for (const [button, active] of [[el.gyro, gyro], [el.vr, vrEnabled]] as const) {
      if (button.getAttribute('aria-pressed') !== String(active)) {
        button.setAttribute('aria-pressed', String(active));
      }
    }
    label(el['vr-label'], vrEnabled ? 'VR: Cardboard' : 'VR: OFF');

    // Gaze reticle & synchronized split-view Cardboard Stereo HUD!
    el.gaze.classList.toggle('stereo', vrEnabled);
    el.gaze.classList.toggle('hover', reticleHover && !failBanner);
    for (const target of this.targets) label(target, reticleHover && !failBanner ? state.reticleLabel : '');

    const showVrPanels = vrEnabled && !hudMinimal && !failBanner;
    const vrStatusText = vrEnabled ? this.buildStereoStatusLine(state) : '';
    for (const node of this.vrTops) show(node, showVrPanels);
    for (const node of this.vrObjs) label(node, state.objectiveTitle);
    for (const node of this.vrSteps) label(node, stepLabel);
    for (const node of this.vrProgs) fill(node, state.progressPercent);
    for (const node of this.vrBottoms) show(node, showVrPanels && vrStatusText.length > 0);
    for (const node of this.vrStatuses) label(node, vrStatusText);
    for (const node of this.vrFails) show(node, vrEnabled && !!failBanner);
    for (const node of this.vrFailTexts) label(node, failBanner ? failBanner.replace(/[.!]*$/, '!') : '');

    // Mono-only gameplay widgets (hidden in Cardboard VR or Minimal HUD mode)
    show(el.act, showMonoHud && !isCreeper && state.skill !== 4 && !state.pointerLocked && !failBanner);
    show(el.signal, showMonoHud && !isCreeper && state.skill === 3 && state.crossLightWalk !== null);
    show(el.scan, showMonoHud && !isCreeper && !!scan);
    if (scan) {
      const stages = ['left1', 'right', 'left2', 'done'];
      const index = stages.indexOf(scan.stage);
      for (let i = 0; i < 3; i++) {
        const pill = el[stages[i]];
        pill.classList.toggle('complete', i < index);
        pill.classList.toggle('current', i === index);
      }
      const remaining = scan.active ? Math.max(0, scan.timeRemaining) : scan.maxTime;
      label(el.seconds, scan.stage === 'done' ? '✓' : remaining.toFixed(1) + 's');
      fill(el.timer, 100 * remaining / scan.maxTime);
    }

    // Compact Creeper Escape HUD (hidden in Cardboard VR or Minimal HUD mode!)
    show(el['creeper-hud'], showMonoHud && isCreeper && !failBanner);
    if (creeper) {
      label(el['creeper-blocks'], `#${creeper.intersectionsCleared}`);
      label(el['creeper-dist'], `${Math.max(0, Math.round(creeper.creeperDistance))}m`);
      el['creeper-dist'].classList.toggle('danger', creeper.creeperDanger > 0.65);
      fill(el['creeper-danger-bar'], Math.max(6, creeper.creeperDanger * 100));

      const atCurb = creeper.phase === 'at_curb';
      setClass(
        el['cs-btn'],
        'creeper-step' + (creeper.buttonPressed ? ' done' : atCurb ? ' active' : ''),
      );
      label(
        el['cs-light'],
        creeper.walkLightOn
          ? 'Walk ✓'
          : creeper.buttonPressed && creeper.lightCountdown > 0
            ? `${creeper.lightCountdown.toFixed(1)}s`
            : 'Walk',
      );
      setClass(
        el['cs-light'],
        'creeper-step' + (creeper.walkLightOn ? ' done' : (atCurb && creeper.buttonPressed ? ' active' : '')),
      );

      const lookText = creeper.lookStage === 'done'
        ? 'L·R·L ✓'
        : creeper.lookStage === 'right'
          ? 'Left!'
          : creeper.lookStage === 'left1'
            ? 'Right!'
            : 'L·R·L';
      label(el['cs-look'], lookText);
      setClass(
        el['cs-look'],
        'creeper-step' + (creeper.lookStage === 'done' ? ' done' : (atCurb && creeper.buttonPressed ? ' active' : '')),
      );
      setClass(
        el['cs-cross'],
        'creeper-step' + (creeper.phase === 'crossing' ? ' done' : (atCurb && creeper.canCrossNow ? ' active' : '')),
      );

      const needLeft = atCurb && (creeper.lookStage === 'none' || creeper.lookStage === 'right');
      const needRight = atCurb && creeper.lookStage === 'left1';
      setClass(el['creeper-left'], 'creeper-glance' + (needLeft ? ' highlight' : ''));
      setClass(el['creeper-right'], 'creeper-glance' + (needRight ? ' highlight' : ''));

      const actBtn = el['creeper-act'];
      if (creeper.phase === 'auto_walk') {
        label(actBtn, 'Auto-Walking…');
        setClass(actBtn, 'creeper-action');
        actBtn.toggleAttribute('disabled', true);
      } else if (creeper.phase === 'find_crosswalk') {
        label(actBtn, 'Tap Crosswalk');
        setClass(actBtn, 'creeper-action warn-btn');
        actBtn.toggleAttribute('disabled', false);
      } else if (creeper.phase === 'crossing') {
        label(actBtn, 'Crossing…');
        setClass(actBtn, 'creeper-action');
        actBtn.toggleAttribute('disabled', true);
      } else if (!creeper.buttonPressed) {
        label(actBtn, 'Press Button');
        setClass(actBtn, 'creeper-action warn-btn');
        actBtn.toggleAttribute('disabled', false);
      } else if (creeper.canCrossNow) {
        label(actBtn, 'Cross Now!');
        setClass(actBtn, 'creeper-action');
        actBtn.toggleAttribute('disabled', false);
      } else if (!creeper.walkLightOn) {
        label(actBtn, 'Wait for Walk');
        setClass(actBtn, 'creeper-action danger-btn');
        actBtn.toggleAttribute('disabled', false);
      } else {
        label(actBtn, 'Look L·R·L');
        setClass(actBtn, 'creeper-action danger-btn');
        actBtn.toggleAttribute('disabled', false);
      }
    }

    // Gaze stays visible in VR even on fail (since .vr-fail lives inside .eye); mono hides gaze on fail
    show(el.gaze, vrEnabled || !failBanner);
    show(el.failure, !vrEnabled && !!failBanner);
    if (failBanner) {
      label(el['fail-text'], failBanner.replace(/[.!]*$/, '!'));
      label(el['fail-sub'], isCreeper ? 'Game Over…' : 'Resetting...');
    }
    // Subtle top-tucked toast (never blocks the middle of the screen; hidden in minimal HUD or VR)
    show(el.toast, showMonoHud && !!feedbackBanner && !failBanner);
    if (feedbackBanner) {
      label(el.toast, feedbackBanner.text);
      if (el.toast.className !== feedbackBanner.kind) el.toast.className = feedbackBanner.kind;
    }
  }
}
