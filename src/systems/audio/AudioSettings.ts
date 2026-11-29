import { eventBus } from '../../engine/core/EventBus';
import type { AudioSettingChannel, AudioSettingsState } from './AudioTypes';

const STORAGE_KEY = 'gta_fw_audio_settings_v1';

export const AUDIO_CHANNEL_META: Array<{
  id: AudioSettingChannel;
  label: string;
  description: string;
}> = [
  { id: 'master', label: 'Volume Geral', description: 'Controle mestre de todo o áudio' },
  { id: 'sfx', label: 'Efeitos Sonoros', description: 'Armas, colisões, explosões e impactos' },
  { id: 'vehicles', label: 'Veículos', description: 'Motores, marchas, pneus, portas e buzinas' },
  { id: 'environment', label: 'Ambiente & Clima', description: 'Cidade, pássaros, chuva, vento e trovões' },
  { id: 'characters', label: 'Personagens', description: 'Passos por superfície, vozes e reações' },
  { id: 'sirens', label: 'Sirenes & Rádio', description: 'Viaturas, SAMU, bombeiros e Central 190' },
  { id: 'music', label: 'Música', description: 'Temas musicais e rádio ambiente' },
];

export function createDefaultAudioSettings(): AudioSettingsState {
  return {
    master: 0.85,
    sfx: 0.9,
    vehicles: 0.85,
    environment: 0.8,
    characters: 0.85,
    music: 0.65,
    sirens: 0.85,
    muted: {
      master: false,
      sfx: false,
      vehicles: false,
      environment: false,
      characters: false,
      music: false,
      sirens: false,
    },
  };
}

function clamp01(v: unknown, fallback: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  return Math.max(0, Math.min(1, n));
}

class AudioSettingsStore {
  private state: AudioSettingsState;

  constructor() {
    this.state = this.load();
  }

  private load(): AudioSettingsState {
    const def = createDefaultAudioSettings();
    if (typeof window === 'undefined' || !window.localStorage) return def;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return def;
      const parsed = JSON.parse(raw) as Partial<AudioSettingsState>;
      const muted = parsed.muted ?? ({} as Partial<Record<AudioSettingChannel, boolean>>);
      return {
        master: clamp01(parsed.master, def.master),
        sfx: clamp01(parsed.sfx, def.sfx),
        vehicles: clamp01(parsed.vehicles, def.vehicles),
        environment: clamp01(parsed.environment, def.environment),
        characters: clamp01(parsed.characters, def.characters),
        music: clamp01(parsed.music, def.music),
        sirens: clamp01(parsed.sirens, def.sirens),
        muted: {
          master: Boolean(muted.master),
          sfx: Boolean(muted.sfx),
          vehicles: Boolean(muted.vehicles),
          environment: Boolean(muted.environment),
          characters: Boolean(muted.characters),
          music: Boolean(muted.music),
          sirens: Boolean(muted.sirens),
        },
      };
    } catch {
      return def;
    }
  }

  private saveAndNotify(emitMuteEvent = false): void {
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
      } catch {
        // Ignore quota/storage errors
      }
    }
    const snap = this.getSnapshot();
    eventBus.emit('audio_settings_changed', snap);
    if (emitMuteEvent) {
      eventBus.emit('audio_muted_changed', snap.muted.master);
    }
  }

  getSnapshot(): AudioSettingsState {
    return {
      ...this.state,
      muted: { ...this.state.muted },
    };
  }

  isMasterMuted(): boolean {
    return this.state.muted.master;
  }

  setVolume(channel: AudioSettingChannel, value: number): void {
    const clamped = clamp01(value, this.state[channel]);
    this.state[channel] = clamped;
    this.saveAndNotify(false);
  }

  setChannelMuted(channel: AudioSettingChannel, muted: boolean): void {
    this.state.muted[channel] = muted;
    this.saveAndNotify(channel === 'master');
  }

  toggleChannelMuted(channel: AudioSettingChannel): boolean {
    const next = !this.state.muted[channel];
    this.setChannelMuted(channel, next);
    return next;
  }

  resetDefaults(): void {
    this.state = createDefaultAudioSettings();
    this.saveAndNotify(true);
  }

  getEffectiveBusGain(bus: AudioSettingChannel): number {
    if (this.state.muted.master) return 0;
    if (bus === 'master') return this.state.master;
    if (this.state.muted[bus]) return 0;
    return this.state.master * this.state[bus];
  }
}

export const audioSettings = new AudioSettingsStore();
