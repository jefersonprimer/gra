import { audioSynth } from '../../engine/audio/AudioSynth';
import type { TimePeriodId } from './EnvironmentTypes';

export interface AmbientAudioExternalHooks {
  lightRainUrl?: string;
  heavyRainUrl?: string;
  windUrl?: string;
  thunderUrl?: string;
  nightCityUrl?: string;
}

/**
 * Procedural Web Audio ambient soundscape with smooth crossfading:
 * wind, light rain, heavy rain, distant/close thunder, night city hum,
 * daytime birds, and nighttime crickets. Respects global AudioSynth mute state.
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

  private birdCooldownSec = 4;
  private cricketCooldownSec = 3;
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
      return null; // Wait for user gesture / unlock()
    }
    if (!this.loopsStarted) {
      this.buildLoops(this.ctx);
    }
    return this.ctx;
  }

  unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx
        .resume()
        .then(() => {
          if (this.ctx && !this.loopsStarted) {
            this.buildLoops(this.ctx);
          }
        })
        .catch(() => {});
    } else if (!this.loopsStarted) {
      this.buildLoops(this.ctx);
    }
  }

  private createNoiseBuffer(ctx: AudioContext, seconds = 3.0): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
    const buf = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      // Slightly pink/warm noise blend so rain & wind never sound harsh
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
    master.gain.value = audioSynth.isMuted() ? 0 : 0.75;
    master.connect(ctx.destination);
    this.masterGain = master;

    // 1. Wind loop
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = noise;
    windSrc.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'lowpass';
    windFilter.frequency.value = 340;
    windFilter.Q.value = 1.4;
    const windGain = ctx.createGain();
    windGain.gain.value = 0;
    windSrc.connect(windFilter).connect(windGain).connect(master);
    windSrc.start();
    this.windFilter = windFilter;
    this.windGain = windGain;

    // 2. Light rain loop (crisp droplet band)
    const lrSrc = ctx.createBufferSource();
    lrSrc.buffer = noise;
    lrSrc.loop = true;
    const lrFilter = ctx.createBiquadFilter();
    lrFilter.type = 'bandpass';
    lrFilter.frequency.value = 1750;
    lrFilter.Q.value = 0.55;
    const lrGain = ctx.createGain();
    lrGain.gain.value = 0;
    lrSrc.connect(lrFilter).connect(lrGain).connect(master);
    lrSrc.start();
    this.lightRainGain = lrGain;

    // 3. Heavy rain loop (full-bodied downpour)
    const hrSrc = ctx.createBufferSource();
    hrSrc.buffer = noise;
    hrSrc.loop = true;
    const hrFilter = ctx.createBiquadFilter();
    hrFilter.type = 'lowpass';
    hrFilter.frequency.value = 980;
    const hrGain = ctx.createGain();
    hrGain.gain.value = 0;
    hrSrc.connect(hrFilter).connect(hrGain).connect(master);
    hrSrc.start();
    this.heavyRainGain = hrGain;

    // 4. Night urban ambience hum
    const ncSrc = ctx.createBufferSource();
    ncSrc.buffer = noise;
    ncSrc.loop = true;
    const ncFilter = ctx.createBiquadFilter();
    ncFilter.type = 'lowpass';
    ncFilter.frequency.value = 155;
    const ncGain = ctx.createGain();
    ncGain.gain.value = 0;
    ncSrc.connect(ncFilter).connect(ncGain).connect(master);
    ncSrc.start();
    this.nightCityGain = ncGain;
  }

  update(
    dt: number,
    params: {
      enabled: boolean;
      rainIntensity: number;
      windSpeed: number;
      stormIntensity: number;
      nightFactor: number;
      period: TimePeriodId;
    }
  ): void {
    const ctx = this.ensureGraph();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    const audible = params.enabled && !audioSynth.isMuted();
    this.masterGain.gain.setTargetAtTime(audible ? 0.72 : 0, now, 0.15);

    if (!audible) return;

    const windVol = Math.max(0.005, params.windSpeed * 0.085 + params.stormIntensity * 0.06);
    const lightRainVol = Math.min(0.11, params.rainIntensity * 0.13);
    const heavyRainVol = Math.max(0, (params.rainIntensity - 0.35) / 0.65) * 0.16;
    const nightCityVol = params.nightFactor * 0.032;

    this.windGain?.gain.setTargetAtTime(windVol, now, 0.35);
    this.windFilter?.frequency.setTargetAtTime(260 + params.windSpeed * 520, now, 0.35);
    this.lightRainGain?.gain.setTargetAtTime(lightRainVol, now, 0.3);
    this.heavyRainGain?.gain.setTargetAtTime(heavyRainVol, now, 0.35);
    this.nightCityGain?.gain.setTargetAtTime(nightCityVol, now, 0.5);

    // Daytime birds (calm/dry daylight)
    const isDay = params.nightFactor < 0.35;
    if (isDay && params.rainIntensity < 0.15 && params.stormIntensity < 0.2) {
      this.birdCooldownSec -= dt;
      if (this.birdCooldownSec <= 0) {
        this.birdCooldownSec = 4.5 + Math.random() * 6.5;
        this.playBirdChirp(ctx);
      }
    }

    // Nighttime crickets (dry nights/madrugada)
    if (params.nightFactor > 0.65 && params.rainIntensity < 0.12 && params.stormIntensity < 0.15) {
      this.cricketCooldownSec -= dt;
      if (this.cricketCooldownSec <= 0) {
        this.cricketCooldownSec = 3.2 + Math.random() * 5.0;
        this.playCricketChirp(ctx);
      }
    }
  }

  playThunder(distanceMeters: number, enabled = true): void {
    if (!enabled || audioSynth.isMuted()) return;
    const ctx = this.ensureGraph();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    const closeness = Math.max(0.2, 1 - distanceMeters / 2200);
    const duration = 1.8 + (1 - closeness) * 1.4;

    const noise = this.createNoiseBuffer(ctx, duration);
    const src = ctx.createBufferSource();
    src.buffer = noise;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(180 + closeness * 620, now);
    filter.frequency.exponentialRampToValueAtTime(65, now + duration);

    const gain = ctx.createGain();
    const peak = 0.12 + closeness * 0.24;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + (closeness > 0.65 ? 0.04 : 0.18));
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    src.connect(filter).connect(gain).connect(this.masterGain);
    src.start(now);
  }

  private playBirdChirp(ctx: AudioContext): void {
    if (!this.masterGain) return;
    const now = ctx.currentTime;
    const notes = Math.random() > 0.45 ? [2100, 2650] : [2450, 2900, 2300];
    notes.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const t0 = now + idx * 0.09;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t0);
      osc.frequency.exponentialRampToValueAtTime(f * 1.18, t0 + 0.055);
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(0.018, t0 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.075);
      osc.connect(gain).connect(this.masterGain!);
      osc.start(t0);
      osc.stop(t0 + 0.08);
    });
  }

  private playCricketChirp(ctx: AudioContext): void {
    if (!this.masterGain) return;
    const now = ctx.currentTime;
    const pulses = 3 + Math.floor(Math.random() * 2);
    for (let i = 0; i < pulses; i++) {
      const t0 = now + i * 0.065;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(4150 + Math.random() * 160, t0);
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(0.011, t0 + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.045);
      osc.connect(gain).connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.05);
    }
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
