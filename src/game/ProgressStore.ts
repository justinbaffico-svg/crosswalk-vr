import type { AudioSettings, SavedProgress } from '../types';

const progressKey = 'crosswalk-vr.progress.v1';
const audioKey = 'crosswalk-vr.audio.v1';

function read<T>(key: string): Partial<T> {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

function write(key: string, data: SavedProgress | AudioSettings) {
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch {
    // Keep the session's in-memory copy when storage is unavailable or full.
  }
}

function score(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(100, Math.round(value))) : 0;
}

function volume(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(1, value)) : fallback;
}

function normalizeAudio(data: Partial<AudioSettings>): AudioSettings {
  return {
    musicVolume: volume(data.musicVolume, 0.45),
    sfxVolume: volume(data.sfxVolume, 0.75),
    muted: data.muted === true,
  };
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.floor(value)) : 0;
}

function emptyProgress(): SavedProgress {
  return { skills: [0, 0, 0, 0, 0], arcade: 0, exam: 0, creeperBest: 0 };
}

export function getAverageSkillPercent(saved: SavedProgress): number {
  return Math.floor(saved.skills.reduce((sum, value) => sum + value, 0) / 5);
}

export class ProgressStore {
  private progress = emptyProgress();
  private audio = normalizeAudio(read<AudioSettings>(audioKey));

  constructor() {
    const saved = read<SavedProgress>(progressKey);
    this.progress.arcade = score(saved.arcade);
    this.progress.exam = score(saved.exam);
    this.progress.creeperBest = count(saved.creeperBest);
    if (Array.isArray(saved.skills)) {
      for (let i = 0; i < 5; i++) this.progress.skills[i] = score(saved.skills[i]);
    }
  }

  loadProgress(): SavedProgress {
    return { ...this.progress, skills: [...this.progress.skills] };
  }

  saveSkillScore(skill: number, percent: number): boolean {
    if (!Number.isInteger(skill) || skill < 1 || skill > 5) return false;
    const next = score(percent);
    if (next <= this.progress.skills[skill - 1]) return false;
    this.progress.skills[skill - 1] = next;
    write(progressKey, this.progress);
    return true;
  }

  saveModeScore(mode: 'arcade' | 'exam', percent: number): boolean {
    const next = score(percent);
    if (next <= this.progress[mode]) return false;
    this.progress[mode] = next;
    write(progressKey, this.progress);
    return true;
  }

  saveCreeperBest(intersections: number): boolean {
    const next = count(intersections);
    if (next <= this.progress.creeperBest) return false;
    this.progress.creeperBest = next;
    write(progressKey, this.progress);
    return true;
  }

  getAverageSkillPercent(saved: SavedProgress): number {
    return getAverageSkillPercent(saved);
  }

  resetProgress(): SavedProgress {
    this.progress = emptyProgress();
    write(progressKey, this.progress);
    return this.loadProgress();
  }

  loadAudioSettings(): AudioSettings {
    return { ...this.audio };
  }

  saveAudioSettings(settings: AudioSettings): void {
    this.audio = normalizeAudio(settings);
    write(audioKey, this.audio);
  }
}
