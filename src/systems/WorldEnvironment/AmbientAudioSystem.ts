import { audioSynth } from '../../engine/audio/AudioSynth';
import { soundManager3D } from '../audio/SoundManager3D';
import type { TimePeriodId } from './EnvironmentTypes';

export interface AmbientAudioExternalHooks {
  lightRainUrl?: string;
  heavyRainUrl?: string;
  windUrl?: string;
  thunderUrl?: string;
  nightCityUrl?: string;
}

/**
 * Coordinates weather/time-of-day environment audio with SoundManager3D to guarantee zero duplicate
 * loops in full gameplay while keeping standalone procedural fallback for isolated test scenes.
 */
export class AmbientAudioSystem {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private lightRainGain: GainNode | null = null;
  private heavyRainGain: GainNode | null = null;
  private nightCityGain: GainNode | null = null;
  private loopsStarted = false;

  private externalHooks: AmbientAudioExternalHooks = {};

  registerAudioHooks(hooks: AmbientAudioExternalHooks): void {
    this.externalHooks = { ...this.externalHooks, ...hooks };
  }

  getAudioHooks(): AmbientAudioExternalHooks {
    return { ...this.externalHooks };
  }

  private ensureGraph(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      return null;
    }
    if (!this.loopsStarted) {
      this.buildLoops(this.ctx);
    }
    return this.ctx;
  }

  unlock(): void {
    soundManager3D.unlock();
  }

  private createNoiseBuffer(ctx: AudioContext, seconds = 3.0): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
    const buf = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.06 * white) / 1.06;
      data[i] = white * 0.42 + lastOut * 1.9;
    }
    return buf;
  }

  private buildLoops(ctx: AudioContext): void {
    if (this.loopsStarted) return;
    this.loopsStarted = true;

    const noise = this.createNoiseBuffer(ctx, 3.5);
    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
    this.masterGain = master;

    const mkLoop = (type: BiquadFilterType, freq: number): { filter: BiquadFilterNode; gain: GainNode } => {
      const src = ctx.createBufferSource();
      src.buffer = noise;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = freq;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(filter).connect(gain).connect(master);
      src.start();
      return { filter, gain };
    };

    const w = mkLoop('lowpass', 340);
    this.windFilter = w.filter;
    this.windGain = w.gain;
    this.lightRainGain = mkLoop('bandpass', 1750).gain;
    this.heavyRainGain = mkLoop('lowpass', 980).gain;
    this.nightCityGain = mkLoop('lowpass', 155).gain;
  }

  update(
    _dt: number,
    params: {
      enabled: boolean;
      rainIntensity: number;
      windSpeed: number;
      stormIntensity: number;
      nightFactor: number;
      period: TimePeriodId;
    }
  ): void {
    // When SoundManager3D is driving full 3D urban soundscape, keep standalone fallback muted
    if (soundManager3D.hasActiveFrameFeed()) {
      if (this.ctx && this.masterGain) {
        this.masterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1);
      }
      return;
    }

    const ctx = this.ensureGraph();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    const audible = params.enabled && !audioSynth.isMuted();
    this.masterGain.gain.setTargetAtTime(audible ? 0.68 : 0, now, 0.15);
    if (!audible) return;

    this.windGain?.gain.setTargetAtTime(
      Math.max(0.005, params.windSpeed * 0.08 + params.stormIntensity * 0.055),
      now,
      0.35
    );
    this.windFilter?.frequency.setTargetAtTime(260 + params.windSpeed * 520, now, 0.35);
    this.lightRainGain?.gain.setTargetAtTime(Math.min(0.11, params.rainIntensity * 0.13), now, 0.3);
    this.heavyRainGain?.gain.setTargetAtTime(
      Math.max(0, (params.rainIntensity - 0.35) / 0.65) * 0.15,
      now,
      0.35
    );
    this.nightCityGain?.gain.setTargetAtTime(params.nightFactor * 0.03, now, 0.5);
  }

  playThunder(distanceMeters: number, enabled = true): void {
    if (!enabled || audioSynth.isMuted()) return;
    soundManager3D.playThunder(distanceMeters, Math.max(0.35, 1 - distanceMeters / 2000));
  }

  dispose(): void {
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.loopsStarted = false;
    this.masterGain = null;
    this.windGain = null;
    this.windFilter = null;
    this.lightRainGain = null;
    this.heavyRainGain = null;
    this.nightCityGain = null;
  }
}
