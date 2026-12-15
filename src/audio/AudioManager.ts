import type * as THREE from 'three';
import type { AudioSettings, CarAudioDef } from '../types';

const AUDIO_BASE = './game-data/audio/';
const MENU_MUSIC = 'RadioKid.mp3';
const SUCCESS_FILE = 'Success.mp3';
const SUCCESS_VOLUME = 0.55;
const ENGINE_GAIN = 0.8;
const DEFAULT_FADE_MS = 900;

interface CarVoice {
  file: string;
  source: AudioBufferSourceNode;
  gain: GainNode;
}

export interface CarAudioState {
  pos: THREE.Vector3;
  audio: CarAudioDef | null;
}

/**
 * Web Audio engine: looping menu music (HTMLAudioElement routed through a gain node so fades
 * work on iOS too), a success chime, a synthesized "fail" buzz and distance-attenuated engine
 * loops for traffic. Nothing makes sound until `unlock()` runs inside a user gesture; it is
 * also wired to the first pointer/key/touch event automatically.
 */
export class AudioManager {
  private settings: AudioSettings = { musicVolume: 0.7, sfxVolume: 0.8, muted: false };

  private ctx: AudioContext | null = null;
  private musicEl: HTMLAudioElement | null = null;
  private musicGain: GainNode | null = null;
  private musicMul = 0; // 0..1 fade multiplier
  private wantMusic = false;
  private fadeTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly loading = new Map<string, Promise<AudioBuffer | null>>();
  private voices: Array<CarVoice | null> = [];
  private disposed = false;

  private readonly gestureEvents = ['pointerdown', 'touchend', 'keydown', 'click'] as const;
  private readonly onGesture = () => this.unlock();

  constructor() {
    for (const ev of this.gestureEvents) window.addEventListener(ev, this.onGesture, { passive: true });
  }

  // ------------------------------------------------------------------ lifecycle

  /** Creates/resumes the AudioContext. Safe to call repeatedly; call it from a user gesture. */
  unlock(): void {
    if (this.disposed) return;
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
      // Silent blip: fully unlocks audio on iOS Safari.
      const blip = this.ctx.createBufferSource();
      blip.buffer = this.ctx.createBuffer(1, 1, 22050);
      blip.connect(this.ctx.destination);
      blip.start(0);
      this.attachMusicToContext();
      void this.loadBuffer(SUCCESS_FILE);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);

    if (this.wantMusic) this.startMusicElement();
    this.applyMusicLevel();

    // Once unlocked we no longer need the global listeners.
    if (this.ctx.state === 'running') this.removeGestureListeners();
  }

  setSettings(settings: AudioSettings): void {
    this.settings = { ...settings };
    this.applyMusicLevel();
    if (this.settings.muted) {
      for (const v of this.voices) v?.gain.gain.setTargetAtTime(0, this.ctx?.currentTime ?? 0, 0.03);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.removeGestureListeners();
    if (this.fadeTimer) clearTimeout(this.fadeTimer);
    this.stopCarAudio();
    if (this.musicEl) {
      this.musicEl.pause();
      this.musicEl.removeAttribute('src');
      this.musicEl.load();
      this.musicEl = null;
    }
    this.musicGain?.disconnect();
    this.musicGain = null;
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.buffers.clear();
    this.loading.clear();
  }

  // ------------------------------------------------------------------ music

  playMenuMusic(): void {
    if (this.disposed) return;
    this.wantMusic = true;
    this.ensureMusicElement();
    this.cancelFade();
    this.startMusicElement();
    this.fadeMusicTo(1, 600);
  }

  /** Fades the menu music out, then pauses it. */
  stopMenuMusic(fadeMs: number = DEFAULT_FADE_MS): void {
    this.wantMusic = false;
    const el = this.musicEl;
    if (!el) return;
    this.cancelFade();
    this.fadeMusicTo(0, fadeMs);
    this.fadeTimer = setTimeout(() => {
      this.fadeTimer = null;
      if (!this.wantMusic) el.pause();
    }, fadeMs + 40);
  }

  private ensureMusicElement(): HTMLAudioElement {
    if (!this.musicEl) {
      const el = new Audio(`${AUDIO_BASE}${MENU_MUSIC}`);
      el.loop = true;
      el.preload = 'auto';
      this.musicEl = el;
      this.attachMusicToContext();
    }
    return this.musicEl;
  }

  private attachMusicToContext(): void {
    if (!this.ctx || !this.musicEl || this.musicGain) return;
    try {
      const src = this.ctx.createMediaElementSource(this.musicEl);
      this.musicGain = this.ctx.createGain();
      src.connect(this.musicGain).connect(this.ctx.destination);
      this.musicEl.volume = 1;
    } catch {
      this.musicGain = null; // fall back to element.volume
    }
  }

  private startMusicElement(): void {
    const el = this.musicEl;
    if (!el || !el.paused) return;
    el.play().catch(() => {
      /* blocked until the first gesture; unlock() retries while wantMusic is set */
    });
  }

  private musicLevel(): number {
    return this.settings.muted ? 0 : this.settings.musicVolume;
  }

  private applyMusicLevel(): void {
    const level = Math.max(0, Math.min(1, this.musicLevel() * this.musicMul));
    if (this.musicGain && this.ctx) {
      this.musicGain.gain.cancelScheduledValues(this.ctx.currentTime);
      this.musicGain.gain.setTargetAtTime(level, this.ctx.currentTime, 0.02);
    } else if (this.musicEl) {
      this.musicEl.volume = level;
    }
  }

  private cancelFade(): void {
    if (this.fadeTimer) {
      clearTimeout(this.fadeTimer);
      this.fadeTimer = null;
    }
  }

  private fadeTimerStep: ReturnType<typeof setInterval> | null = null;

  private fadeMusicTo(target: number, ms: number): void {
    if (this.fadeTimerStep) clearInterval(this.fadeTimerStep);
    const from = this.musicMul;
    const start = performance.now();
    if (ms <= 0 || from === target) {
      this.musicMul = target;
      this.applyMusicLevel();
      return;
    }
    this.fadeTimerStep = setInterval(() => {
      const t = Math.min(1, (performance.now() - start) / ms);
      this.musicMul = from + (target - from) * t;
      this.applyMusicLevel();
      if (t >= 1 && this.fadeTimerStep) {
        clearInterval(this.fadeTimerStep);
        this.fadeTimerStep = null;
      }
    }, 40);
  }

  // ------------------------------------------------------------------ one-shots

  playSuccess(): void {
    if (this.settings.muted) return;
    void this.loadBuffer(SUCCESS_FILE).then((buf) => {
      const ctx = this.ctx;
      if (!ctx || !buf || this.disposed) return;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const gain = ctx.createGain();
      gain.gain.value = SUCCESS_VOLUME * this.settings.sfxVolume;
      src.connect(gain).connect(ctx.destination);
      src.start();
    });
  }

  /** Short low buzz with a falling pitch, for "stepped in front of a car". */
  playFailTone(): void {
    const ctx = this.ctx;
    if (!ctx || this.settings.muted || this.disposed) return;
    const now = ctx.currentTime;
    const dur = 0.55;
    const peak = 0.22 * this.settings.sfxVolume;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(700, now);
    filter.frequency.exponentialRampToValueAtTime(220, now + dur);

    filter.connect(gain).connect(ctx.destination);

    for (const [type, f0, f1] of [
      ['sawtooth', 120, 62],
      ['square', 91, 48],
    ] as const) {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(f0, now);
      osc.frequency.exponentialRampToValueAtTime(f1, now + dur);
      osc.connect(filter);
      osc.start(now);
      osc.stop(now + dur + 0.05);
    }
  }

  /** Crisp crosswalk push-button beep. */
  playButtonClick(): void {
    const ctx = this.ctx;
    if (!ctx || this.settings.muted || this.disposed) return;
    const now = ctx.currentTime;
    const peak = 0.2 * this.settings.sfxVolume;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
    gain.connect(ctx.destination);

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.exponentialRampToValueAtTime(1174, now + 0.09);
    osc.connect(gain);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  /** Classic blocky Creeper "tsssss..." fuse hiss. */
  playCreeperHiss(duration = 0.85, intensity = 0.85): void {
    const ctx = this.ctx;
    if (!ctx || this.settings.muted || this.disposed) return;
    const now = ctx.currentTime;
    const len = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      ch[i] = (Math.random() * 2 - 1) * (0.4 + 0.6 * (i / len));
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2600, now);
    filter.frequency.linearRampToValueAtTime(4800, now + duration);
    filter.Q.value = 1.4;

    const gain = ctx.createGain();
    const peak = Math.min(0.35, 0.24 * intensity * this.settings.sfxVolume);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + duration * 0.82);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(now);
  }

  /** Blocky Creeper explosion boom! */
  playCreeperExplosion(): void {
    const ctx = this.ctx;
    if (!ctx || this.settings.muted || this.disposed) return;
    const now = ctx.currentTime;
    const dur = 0.7;
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 1.8);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(620, now);
    lp.frequency.exponentialRampToValueAtTime(75, now + dur);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.45 * this.settings.sfxVolume, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    src.connect(lp).connect(gain).connect(ctx.destination);
    src.start(now);
  }

  /** Evil Creeper Car horn + hiss ambush sting! */
  playCreeperCarHonk(): void {
    const ctx = this.ctx;
    if (!ctx || this.settings.muted || this.disposed) return;
    this.playCreeperHiss(0.45, 0.9);
    const now = ctx.currentTime;
    const dur = 0.55;
    const peak = 0.26 * this.settings.sfxVolume;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.02);
    gain.gain.setValueAtTime(peak, now + 0.36);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    gain.connect(ctx.destination);

    for (const freq of [311, 392]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.linearRampToValueAtTime(freq * 0.92, now + dur);
      osc.connect(gain);
      osc.start(now);
      osc.stop(now + dur + 0.05);
    }
  }

  // ------------------------------------------------------------------ traffic

  /**
   * Call every frame. Cars are matched to voices by array index, so keep the order stable
   * (SceneRuntime.getCarAudioStates() does). Volume falls off quadratically to 0 at `maxDist`.
   */
  updateCarAudio(cars: CarAudioState[], listenerPos: THREE.Vector3, paused: boolean): void {
    const ctx = this.ctx;
    if (!ctx || this.disposed || ctx.state !== 'running') return;

    for (let i = 0; i < cars.length; i++) {
      const { pos, audio } = cars[i];
      let voice = this.voices[i] ?? null;

      if (!audio) {
        if (voice) this.stopVoice(i);
        continue;
      }

      if (voice && voice.file !== audio.file) {
        this.stopVoice(i);
        voice = null;
      }

      if (!voice) {
        const buf = this.buffers.get(audio.file);
        if (!buf) {
          void this.loadBuffer(audio.file); // starts on a later frame once decoded
          continue;
        }
        voice = this.startVoice(buf, audio.file);
        this.voices[i] = voice;
      }

      const dist = pos.distanceTo(listenerPos);
      const falloff = audio.maxDist > 0 ? Math.max(0, 1 - dist / audio.maxDist) : 0;
      const silent = paused || this.settings.muted;
      const level = silent ? 0 : audio.volume * this.settings.sfxVolume * ENGINE_GAIN * falloff * falloff;
      voice.gain.gain.setTargetAtTime(level, ctx.currentTime, 0.06);
    }

    for (let i = cars.length; i < this.voices.length; i++) this.stopVoice(i);
    this.voices.length = Math.min(this.voices.length, cars.length);
  }

  /** Silences all engine loops (call when leaving a traffic scene). */
  stopCarAudio(): void {
    for (let i = 0; i < this.voices.length; i++) this.stopVoice(i);
    this.voices = [];
  }

  /** Optionally warm the decode cache so engines start without a gap. */
  preloadCarAudio(files: string[]): void {
    for (const f of new Set(files)) void this.loadBuffer(f);
  }

  private startVoice(buf: AudioBuffer, file: string): CarVoice {
    const ctx = this.ctx as AudioContext;
    const source = ctx.createBufferSource();
    source.buffer = buf;
    source.loop = true;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    source.connect(gain).connect(ctx.destination);
    source.start(0, Math.random() * buf.duration); // de-sync identical engines
    return { file, source, gain };
  }

  private stopVoice(i: number): void {
    const v = this.voices[i];
    if (!v) return;
    try {
      v.source.stop();
    } catch {
      /* already stopped */
    }
    v.source.disconnect();
    v.gain.disconnect();
    this.voices[i] = null;
  }

  // ------------------------------------------------------------------ buffers

  private loadBuffer(file: string): Promise<AudioBuffer | null> {
    const cached = this.buffers.get(file);
    if (cached) return Promise.resolve(cached);
    const pending = this.loading.get(file);
    if (pending) return pending;
    const ctx = this.ctx;
    if (!ctx) return Promise.resolve(null);

    const p = fetch(`${AUDIO_BASE}${file}`)
      .then((r) => {
        if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
        return r.arrayBuffer();
      })
      .then((data) => ctx.decodeAudioData(data))
      .then((buf) => {
        this.buffers.set(file, buf);
        return buf;
      })
      .catch((err) => {
        console.warn(`[AudioManager] Could not load ${file}:`, err);
        return null;
      })
      .finally(() => this.loading.delete(file));
    this.loading.set(file, p);
    return p;
  }

  private removeGestureListeners(): void {
    for (const ev of this.gestureEvents) window.removeEventListener(ev, this.onGesture);
  }
}
