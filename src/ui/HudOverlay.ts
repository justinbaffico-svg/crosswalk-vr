import type { AppScreen, HudCallbacks, HudState } from '../types';
import { getAverageSkillPercent } from '../game/ProgressStore';

const skills = [
  'Find the Crosswalks', 'Press Cross Button', '"Ok to Cross" Light',
  'Look Left, Right, Left', 'Avoid Traffic',
];

const eye = '<div class="eye"><div class="ring"></div><span class="target"></span></div>';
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
      <header>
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
          <button id="recenter" class="tool" aria-label="Recenter" title="Recenter">
            ${icon('M12 2v5m0 10v5M2 12h5m10 0h5M12 4a8 8 0 1 0 .01 0')}
            <span>Recenter</span>
          </button>
          <button id="pause" class="tool" aria-label="Pause" title="Pause">
            ${icon('M8 5v14m8-14v14')}<span>Pause</span>
          </button>
        </nav>
      </header>
      <div id="signal" hidden>Watch the crossing signal</div>
      <div id="scan" hidden>
        <div><b id="left1">Left</b> → <b id="right">Right</b> → <b id="left2">Left</b>
          <span id="seconds"></span>
        </div>
        <div class="meter"><div id="timer"></div></div>
      </div>
      <div id="creeper-hud" hidden>
        <div class="creeper-top">
          <span id="creeper-blocks">Cleared: 0</span>
          <div class="creeper-meter-wrap">
            <span>Creepers</span>
            <div class="creeper-meter"><div id="creeper-danger-bar"></div></div>
            <span id="creeper-dist">24m</span>
          </div>
        </div>
        <div class="creeper-steps">
          <div id="cs-btn" class="creeper-step">1. Press Button</div>
          <div id="cs-light" class="creeper-step">2. Walk Light</div>
          <div id="cs-look" class="creeper-step">3. Look L·R·L</div>
          <div id="cs-cross" class="creeper-step">4. Cross Safe</div>
        </div>
        <div class="creeper-controls">
          <button id="creeper-left" class="creeper-glance">◀ Look Left</button>
          <button id="creeper-act" class="creeper-action">Auto-Walking…</button>
          <button id="creeper-right" class="creeper-glance">Look Right ▶</button>
        </div>
      </div>
      <div id="toast" role="status" hidden></div>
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
  private screen: AppScreen = 'loading';
  private previousFocus: HTMLElement | null = null;

  constructor(root: HTMLElement, callbacks: HudCallbacks) {
    root.innerHTML = template;
    const el = this.nodes;
    for (const node of root.querySelectorAll<HTMLElement>('[id]')) el[node.id] = node;
    this.targets = root.querySelectorAll('.target');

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

  private updatePlay(state: HudState) {
    const el = this.nodes;
    const { vrEnabled, reticleHover, level4Scan: scan, creeper, feedbackBanner, failBanner } = state;
    const isCreeper = !!creeper;

    el.playing.classList.toggle('creeper-mode', isCreeper);
    label(el.objective, state.objectiveTitle);
    label(el.hint, state.objectiveHint);
    label(
      el.step,
      isCreeper
        ? `Best: ${creeper.bestIntersections}`
        : `${state.stepIndex} / ${state.stepTotal}`,
    );
    fill(el.progress, state.progressPercent);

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
    el.gaze.classList.toggle('stereo', vrEnabled);
    el.gaze.classList.toggle('hover', reticleHover);
    for (const target of this.targets) label(target, reticleHover ? state.reticleLabel : '');

    show(el.act, !isCreeper && state.skill !== 4 && !state.pointerLocked && !failBanner);
    show(el.signal, !isCreeper && state.skill === 3 && state.crossLightWalk !== null);
    show(el.scan, !isCreeper && !!scan);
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

    show(el['creeper-hud'], isCreeper && !failBanner);
    if (creeper) {
      label(el['creeper-blocks'], `Intersections: ${creeper.intersectionsCleared}`);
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
          ? '2. WALK ✓'
          : creeper.buttonPressed && creeper.lightCountdown > 0
            ? `2. Wait ${creeper.lightCountdown.toFixed(1)}s`
            : '2. Walk Light',
      );
      setClass(
        el['cs-light'],
        'creeper-step' + (creeper.walkLightOn ? ' done' : (atCurb && creeper.buttonPressed ? ' active' : '')),
      );

      const lookText = creeper.lookStage === 'done'
        ? '3. L·R·L ✓'
        : creeper.lookStage === 'right'
          ? '3. Look LEFT!'
          : creeper.lookStage === 'left1'
            ? '3. Look RIGHT!'
            : '3. Look L·R·L';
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
        label(actBtn, 'AUTO-WALKING…');
        setClass(actBtn, 'creeper-action');
        actBtn.toggleAttribute('disabled', true);
      } else if (creeper.phase === 'find_crosswalk') {
        label(actBtn, 'TAP CROSSWALK (Click / Space)');
        setClass(actBtn, 'creeper-action warn-btn');
        actBtn.toggleAttribute('disabled', false);
      } else if (creeper.phase === 'crossing') {
        label(actBtn, 'CROSSING…');
        setClass(actBtn, 'creeper-action');
        actBtn.toggleAttribute('disabled', true);
      } else if (!creeper.buttonPressed) {
        label(actBtn, 'PRESS BUTTON (Click / Space)');
        setClass(actBtn, 'creeper-action warn-btn');
        actBtn.toggleAttribute('disabled', false);
      } else if (creeper.canCrossNow) {
        label(actBtn, 'CROSS NOW! (Click / Space)');
        setClass(actBtn, 'creeper-action');
        actBtn.toggleAttribute('disabled', false);
      } else if (!creeper.walkLightOn) {
        label(actBtn, 'WAIT FOR WALK (or Risk It!)');
        setClass(actBtn, 'creeper-action danger-btn');
        actBtn.toggleAttribute('disabled', false);
      } else {
        label(actBtn, 'LOOK L·R·L FIRST (or Risk It!)');
        setClass(actBtn, 'creeper-action danger-btn');
        actBtn.toggleAttribute('disabled', false);
      }
    }

    show(el.gaze, !failBanner);
    show(el.failure, !!failBanner);
    if (failBanner) {
      label(el['fail-text'], failBanner.replace(/[.!]*$/, '!'));
      label(el['fail-sub'], isCreeper ? 'Game Over…' : 'Resetting...');
    }
    show(el.toast, !!feedbackBanner && !failBanner);
    if (feedbackBanner) {
      label(el.toast, feedbackBanner.text);
      if (el.toast.className !== feedbackBanner.kind) el.toast.className = feedbackBanner.kind;
    }
  }
}
