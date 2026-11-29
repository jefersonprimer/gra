import type { Rect } from '../../engine/core/Types';
import type { WallQueryFn } from '../police/LineOfSight';
import { segmentIntersectsRect } from '../police/LineOfSight';
import { audioAssetLoader } from './AudioAssetCatalog';
import { audioSettings } from './AudioSettings';
import type {
  AudioBusId,
  AudioListenerState,
  InteriorSize,
  SoundPriority,
  SpatialPlayOptions,
} from './AudioTypes';

interface ActiveVoice {
  id: number;
  priorityRank: number;
  bus: AudioBusId;
  startedAtMs: number;
  stop: () => void;
}

const PRIORITY_RANK: Record<SoundPriority, number> = {
  low: 0,
  medium: 1,
  high: 2,
  critical: 3,
};

const MAX_CONCURRENT_VOICES = 28;

export interface OcclusionResult {
  wallCount: number;
  lowpassHz: number;
  gainMult: number;
}

/**
 * Computes acoustic wall occlusion between a 2D/3D sound source and listener
 * using solid building boxes (ignoring thin street poles/trees < 10px).
 */
export function computeBuildingOcclusion(
  sx: number,
  sy: number,
  lx: number,
  ly: number,
  wallQuery?: WallQueryFn | null
): OcclusionResult {
  if (!wallQuery) {
    return { wallCount: 0, lowpassHz: 18500, gainMult: 1 };
  }
  const dist = Math.hypot(sx - lx, sy - ly);
  if (dist < 28 || dist > 1300) {
    return { wallCount: 0, lowpassHz: 18500, gainMult: 1 };
  }
  const midX = (sx + lx) * 0.5;
  const midY = (sy + ly) * 0.5;
  const walls = wallQuery(midX, midY, dist * 0.5 + 24);
  let wallCount = 0;

  for (let i = 0; i < walls.length; i++) {
    const r: Rect = walls[i];
    // Ignore tiny curb poles / hydrants / trees for heavy wall acoustic occlusion
    if (r.w < 12 && r.h < 12) continue;
    // Skip walls containing the source or listener directly (e.g. standing on edge)
    const containsSource =
      sx >= r.x + 2 && sx <= r.x + r.w - 2 && sy >= r.y + 2 && sy <= r.y + r.h - 2;
    const containsListener =
      lx >= r.x + 2 && lx <= r.x + r.w - 2 && ly >= r.y + 2 && ly <= r.y + r.h - 2;
    if (containsSource || containsListener) continue;

    if (segmentIntersectsRect(sx, sy, lx, ly, r, 0)) {
      wallCount++;
      if (wallCount >= 3) break;
    }
  }

  if (wallCount === 0) {
    return { wallCount: 0, lowpassHz: 18500, gainMult: 1 };
  }
  const lowpassHz = wallCount === 1 ? 1550 : wallCount === 2 ? 780 : 420;
  const gainMult = wallCount === 1 ? 0.62 : wallCount === 2 ? 0.4 : 0.25;
  return { wallCount, lowpassHz, gainMult };
}

/**
 * Pure Doppler pitch ratio helper given source & listener positions and velocities.
 */
export function computeDopplerPitch(
  sx: number,
  sy: number,
  svx: number,
  svy: number,
  lx: number,
  ly: number,
  lvx: number,
  lvy: number,
  speedOfSoundPx = 1850
): number {
  const dx = lx - sx;
  const dy = ly - sy;
  const dist = Math.hypot(dx, dy);
  if (dist < 4) return 1.0;
  const nx = dx / dist;
  const ny = dy / dist;
  // Positive radial speed means distance is shrinking (approaching -> higher pitch)
  const vSourceToward = svx * nx + svy * ny;
  const vListenerAway = lvx * nx + lvy * ny;
  const relApproach = vSourceToward - vListenerAway;
  const ratio = (speedOfSoundPx + relApproach * 0.65) / speedOfSoundPx;
  return Math.max(0.84, Math.min(1.18, ratio));
}

export class SpatialAudioEngine {
  private ctx: AudioContext | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;

  private busNodes: Partial<Record<AudioBusId, GainNode>> = {};
  private exteriorFilter: BiquadFilterNode | null = null;
  private exteriorGain: GainNode | null = null;
  private outdoorSfxGain: GainNode | null = null;
  private indoorFilter: BiquadFilterNode | null = null;

  private urbanReverb: ConvolverNode | null = null;
  private urbanReverbGain: GainNode | null = null;
  private interiorSmallReverb: ConvolverNode | null = null;
  private interiorLargeReverb: ConvolverNode | null = null;
  private interiorReverbGain: GainNode | null = null;

  private pinkNoiseBuffer: AudioBuffer | null = null;
  private whiteNoiseBuffer: AudioBuffer | null = null;

  private listener: AudioListenerState = {
    x: 0,
    y: 0,
    zHeight: 0,
    vx: 0,
    vy: 0,
    headingRad: 0,
    cameraCenterX: 0,
    cameraCenterY: 0,
    zoom: 1,
  };

  private insideInterior = false;
  private interiorSize: InteriorSize = 'small';
  private pausedDuck = false;
  private wallQuery: WallQueryFn | null = null;

  private voices = new Map<number, ActiveVoice>();
  private nextVoiceId = 1;
  private dedupeTimestamps = new Map<string, number>();

  unlock(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.buildMasterGraph(this.ctx);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  getContext(): AudioContext | null {
    if (!this.ctx) return null;
    if (this.ctx.state === 'suspended') return null;
    return this.ctx;
  }

  setWallQuery(fn: WallQueryFn | null): void {
    this.wallQuery = fn;
  }

  getListener(): AudioListenerState {
    return this.listener;
  }

  getActiveVoiceCount(): number {
    return this.voices.size;
  }

  private buildMasterGraph(ctx: AudioContext): void {
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -16;
    compressor.knee.value = 18;
    compressor.ratio.value = 4.5;
    compressor.attack.value = 0.008;
    compressor.release.value = 0.18;

    const masterGain = ctx.createGain();
    masterGain.gain.value = audioSettings.getEffectiveBusGain('master');
    compressor.connect(masterGain).connect(ctx.destination);

    this.compressor = compressor;
    this.masterGain = masterGain;

    // Channel buses
    const buses: AudioBusId[] = ['sfx', 'vehicles', 'environment', 'characters', 'music', 'sirens'];
    for (const id of buses) {
      const g = ctx.createGain();
      g.gain.value = this.getBusTargetGain(id);
      g.connect(compressor);
      this.busNodes[id] = g;
    }

    // Outdoor acoustic isolation filter (lowpass + gain ducking when player steps indoors)
    const extFilter = ctx.createBiquadFilter();
    extFilter.type = 'lowpass';
    extFilter.frequency.value = 20000;
    extFilter.Q.value = 0.6;
    const extGain = ctx.createGain();
    extGain.gain.value = 1;
    extFilter.connect(extGain).connect(this.busNodes.environment!);
    this.exteriorFilter = extFilter;
    this.exteriorGain = extGain;

    // Outdoor world-SFX isolation node -> routes to sfx bus with same interior wall attenuation
    const outdoorSfx = ctx.createGain();
    outdoorSfx.gain.value = 1;
    // Slight reflection send into urban reverb
    this.outdoorSfxGain = outdoorSfx;

    // Urban subtle outdoor slapback reverb
    const urbanRev = ctx.createConvolver();
    urbanRev.buffer = this.createImpulseResponse(ctx, 0.55, 3.2, 0.25);
    const urbanRevGain = ctx.createGain();
    urbanRevGain.gain.value = 0.14;
    urbanRev.connect(urbanRevGain).connect(this.busNodes.sfx!);
    this.urbanReverb = urbanRev;
    this.urbanReverbGain = urbanRevGain;

    outdoorSfx.connect(this.busNodes.sfx!);
    outdoorSfx.connect(urbanRev);

    // Interior room reverbs (small storefront/house vs large hospital/market/police station)
    const smallRev = ctx.createConvolver();
    smallRev.buffer = this.createImpulseResponse(ctx, 0.42, 4.0, 0.45);
    const largeRev = ctx.createConvolver();
    largeRev.buffer = this.createImpulseResponse(ctx, 1.35, 2.3, 0.52);

    const intRevGain = ctx.createGain();
    intRevGain.gain.value = 0;

    const intFilter = ctx.createBiquadFilter();
    intFilter.type = 'lowpass';
    intFilter.frequency.value = 5800;

    smallRev.connect(intFilter);
    largeRev.connect(intFilter);
    intFilter.connect(intRevGain).connect(this.busNodes.sfx!);

    this.interiorSmallReverb = smallRev;
    this.interiorLargeReverb = largeRev;
    this.interiorReverbGain = intRevGain;
  }

  private getBusTargetGain(id: AudioBusId): number {
    const snap = audioSettings.getSnapshot();
    if (snap.muted[id]) return 0;
    let base = snap[id];
    if (this.pausedDuck && id !== 'music') {
      base *= 0.28;
    }
    return base;
  }

  syncSettings(paused = this.pausedDuck): void {
    this.pausedDuck = paused;
    const ctx = this.ctx;
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const snap = audioSettings.getSnapshot();
    const master = snap.muted.master ? 0 : snap.master;
    this.masterGain.gain.setTargetAtTime(master, now, 0.04);

    const buses: AudioBusId[] = ['sfx', 'vehicles', 'environment', 'characters', 'music', 'sirens'];
    for (const id of buses) {
      const node = this.busNodes[id];
      if (node) {
        node.gain.setTargetAtTime(this.getBusTargetGain(id), now, 0.05);
      }
    }
  }

  setInteriorAcoustics(inside: boolean, size: InteriorSize): void {
    this.insideInterior = inside;
    this.interiorSize = size;
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;

    if (this.exteriorFilter && this.exteriorGain) {
      this.exteriorFilter.frequency.setTargetAtTime(
        inside ? (size === 'large' ? 420 : 520) : 20000,
        now,
        0.18
      );
      this.exteriorGain.gain.setTargetAtTime(
        inside ? (size === 'large' ? 0.24 : 0.34) : 1.0,
        now,
        0.18
      );
    }
    if (this.urbanReverbGain) {
      this.urbanReverbGain.gain.setTargetAtTime(inside ? 0.02 : 0.14, now, 0.16);
    }
    if (this.interiorReverbGain) {
      this.interiorReverbGain.gain.setTargetAtTime(inside ? (size === 'large' ? 0.28 : 0.18) : 0, now, 0.16);
    }
  }

  updateListener(state: AudioListenerState): void {
    this.listener = state;
    const ctx = this.getContext();
    if (!ctx) return;
    const l = ctx.listener;
    const now = ctx.currentTime;

    // Map world (x, y, zHeight) -> Web Audio 3D (x, zHeight, y)
    // Listener sits above character matching pitch=70deg camera perspective looking North (-Z)
    const lx = state.x;
    const ly = state.zHeight + 52;
    const lz = state.y;

    // Forward vector tilted slightly downward (-Y, -Z) so North=-Z, East=+X, West=-X
    const fwdX = 0;
    const fwdY = -0.34;
    const fwdZ = -0.94;
    const upX = 0;
    const upY = 0.94;
    const upZ = -0.34;

    if (l.positionX) {
      l.positionX.setTargetAtTime(lx, now, 0.02);
      l.positionY.setTargetAtTime(ly, now, 0.02);
      l.positionZ.setTargetAtTime(lz, now, 0.02);
      l.forwardX.setTargetAtTime(fwdX, now, 0.03);
      l.forwardY.setTargetAtTime(fwdY, now, 0.03);
      l.forwardZ.setTargetAtTime(fwdZ, now, 0.03);
      l.upX.setTargetAtTime(upX, now, 0.03);
      l.upY.setTargetAtTime(upY, now, 0.03);
      l.upZ.setTargetAtTime(upZ, now, 0.03);
    } else if (typeof (l as unknown as { setPosition?: (...args: number[]) => void }).setPosition === 'function') {
      (l as unknown as { setPosition: (x: number, y: number, z: number) => void }).setPosition(lx, ly, lz);
      (l as unknown as { setOrientation: (...args: number[]) => void }).setOrientation(
        fwdX,
        fwdY,
        fwdZ,
        upX,
        upY,
        upZ
      );
    }
  }

  getBusNode(bus: AudioBusId): AudioNode | null {
    return this.busNodes[bus] ?? this.masterGain;
  }

  getExteriorEnvironmentNode(): AudioNode | null {
    return this.exteriorFilter ?? this.busNodes.environment ?? this.masterGain;
  }

  getInteriorReverbNode(): AudioNode | null {
    return this.interiorSize === 'large'
      ? this.interiorLargeReverb
      : this.interiorSmallReverb;
  }

  createSpatialPanner(
    x: number,
    y: number,
    zHeight = 0,
    refDistance = 95,
    maxDistance = 1250,
    rolloffFactor = 1.25
  ): PannerNode | null {
    const ctx = this.getContext();
    if (!ctx) return null;
    const panner = ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = refDistance;
    panner.maxDistance = maxDistance;
    panner.rolloffFactor = rolloffFactor;
    panner.coneInnerAngle = 360;
    panner.coneOuterAngle = 360;
    panner.positionX.value = x;
    panner.positionY.value = zHeight;
    panner.positionZ.value = y;
    return panner;
  }

  updatePannerPosition(panner: PannerNode, x: number, y: number, zHeight = 0): void {
    const ctx = this.getContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    if (panner.positionX) {
      panner.positionX.setTargetAtTime(x, now, 0.03);
      panner.positionY.setTargetAtTime(zHeight, now, 0.03);
      panner.positionZ.setTargetAtTime(y, now, 0.03);
    }
  }

  getPinkNoiseBuffer(seconds = 3.2): AudioBuffer | null {
    const ctx = this.getContext();
    if (!ctx) return null;
    if (this.pinkNoiseBuffer && Math.abs(this.pinkNoiseBuffer.duration - seconds) < 0.4) {
      return this.pinkNoiseBuffer;
    }
    const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.14) * 0.65));
    }
    this.pinkNoiseBuffer = buf;
    return buf;
  }

  getWhiteNoiseBuffer(seconds = 1.0): AudioBuffer | null {
    const ctx = this.getContext();
    if (!ctx) return null;
    if (this.whiteNoiseBuffer && this.whiteNoiseBuffer.duration >= seconds) {
      return this.whiteNoiseBuffer;
    }
    const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.whiteNoiseBuffer = buf;
    return buf;
  }

  private createImpulseResponse(
    ctx: AudioContext,
    durationSec: number,
    decay: number,
    brightness: number
  ): AudioBuffer {
    const len = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const env = Math.pow(1 - t, decay);
        const raw = Math.random() * 2 - 1;
        lp = lp + brightness * (raw - lp);
        data[i] = lp * env;
      }
    }
    return buf;
  }

  canTriggerKey(dedupeKey: string | undefined, dedupeMs = 70): boolean {
    if (!dedupeKey) return true;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const last = this.dedupeTimestamps.get(dedupeKey) ?? -Infinity;
    if (now - last < dedupeMs) return false;
    this.dedupeTimestamps.set(dedupeKey, now);
    if (this.dedupeTimestamps.size > 240) {
      for (const [k, ts] of this.dedupeTimestamps) {
        if (now - ts > 4000) this.dedupeTimestamps.delete(k);
      }
    }
    return true;
  }

  private acquireVoiceSlot(priority: SoundPriority): number | null {
    const rank = PRIORITY_RANK[priority];
    if (this.voices.size >= MAX_CONCURRENT_VOICES) {
      let victim: ActiveVoice | null = null;
      for (const v of this.voices.values()) {
        if (v.priorityRank < rank) {
          if (!victim || v.priorityRank < victim.priorityRank || v.startedAtMs < victim.startedAtMs) {
            victim = v;
          }
        }
      }
      if (!victim && rank >= 1) {
        for (const v of this.voices.values()) {
          if (v.priorityRank === rank && (!victim || v.startedAtMs < victim.startedAtMs)) {
            victim = v;
          }
        }
      }
      if (!victim) return null;
      this.voices.delete(victim.id);
      try {
        victim.stop();
      } catch {
        // ignore stopped audio node
      }
    }
    return this.nextVoiceId++;
  }

  registerCustomVoice(priority: SoundPriority, bus: AudioBusId, stop: () => void): number | null {
    const id = this.acquireVoiceSlot(priority);
    if (id === null) return null;
    this.voices.set(id, {
      id,
      priorityRank: PRIORITY_RANK[priority],
      bus,
      startedAtMs: typeof performance !== 'undefined' ? performance.now() : Date.now(),
      stop,
    });
    return id;
  }

  releaseVoice(id: number | null): void {
    if (id !== null) {
      this.voices.delete(id);
    }
  }

  /**
   * Plays a spatialized WAV asset if decoded & cached (triggering lazy fetch on first use),
   * or invokes `fallbackSynth` into the exact same pre-wired spatial+occluded+reverb destination!
   */
  playSpatialAssetOrFallback(
    assetUrl: string | null,
    opts: SpatialPlayOptions,
    fallbackSynth?: (
      ctx: AudioContext,
      dest: AudioNode,
      gainScale: number,
      now: number
    ) => { stop: () => void; durationSec?: number } | void
  ): boolean {
    const ctx = this.getContext();
    if (!ctx) return false;
    if (audioSettings.getEffectiveBusGain(opts.bus) <= 0.001) return false;

    const maxDist = opts.maxDistance ?? 1100;
    const dist = Math.hypot(opts.x - this.listener.x, opts.y - this.listener.y);
    if (dist > maxDist * 1.05) return false;

    if (!this.canTriggerKey(opts.dedupeKey, opts.dedupeMs ?? 65)) return false;

    const priority = opts.priority ?? 'medium';
    const busNode = this.getBusNode(opts.bus);
    if (!busNode) return false;

    const panner = this.createSpatialPanner(
      opts.x,
      opts.y,
      opts.zHeight ?? 0,
      opts.refDistance ?? 90,
      maxDist,
      opts.rolloffFactor ?? 1.25
    );
    if (!panner) return false;

    // Occlusion & interior isolation
    const occ =
      opts.occlude !== false && !opts.indoorSource && dist > 35
        ? computeBuildingOcclusion(opts.x, opts.y, this.listener.x, this.listener.y, this.wallQuery)
        : { wallCount: 0, lowpassHz: 18500, gainMult: 1 };

    let tailNode: AudioNode = panner;
    let occlusionFilter: BiquadFilterNode | null = null;
    const interiorMuffleHz =
      this.insideInterior && !opts.indoorSource
        ? this.interiorSize === 'large'
          ? 560
          : 720
        : 20000;
    const targetHz = Math.min(occ.lowpassHz, interiorMuffleHz);

    if (targetHz < 16000) {
      occlusionFilter = ctx.createBiquadFilter();
      occlusionFilter.type = 'lowpass';
      occlusionFilter.frequency.value = targetHz;
      panner.connect(occlusionFilter);
      tailNode = occlusionFilter;
    }

    const interiorGainScale = this.insideInterior && !opts.indoorSource ? 0.36 : 1.0;
    const volScale = (opts.volume ?? 1) * occ.gainMult * interiorGainScale;

    const outGain = ctx.createGain();
    outGain.gain.value = Math.max(0.001, volScale);
    tailNode.connect(outGain);
    outGain.connect(busNode);

    // Subtle urban or interior reverb send
    if (opts.indoorSource && this.insideInterior) {
      const rev = this.getInteriorReverbNode();
      if (rev && this.interiorReverbGain) {
        const revSend = ctx.createGain();
        revSend.gain.value = 0.35;
        outGain.connect(revSend).connect(rev);
      }
    } else if (opts.bus === 'sfx' && !this.insideInterior && this.urbanReverb && dist > 90) {
      const revSend = ctx.createGain();
      revSend.gain.value = Math.min(0.24, (dist / maxDist) * 0.26);
      outGain.connect(revSend).connect(this.urbanReverb);
    }

    const buffer = assetUrl ? audioAssetLoader.requestBuffer(ctx, assetUrl) : null;
    if (buffer) {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const jitter = opts.pitchJitter ? 1 + (Math.random() * 2 - 1) * opts.pitchJitter : 1;
      src.playbackRate.value = Math.max(0.45, Math.min(2.2, (opts.pitch ?? 1) * jitter));
      src.connect(panner);

      const voiceId = this.registerCustomVoice(priority, opts.bus, () => {
        try {
          src.stop();
        } catch {
          // ignore
        }
        src.disconnect();
        panner.disconnect();
        occlusionFilter?.disconnect();
        outGain.disconnect();
      });
      if (voiceId === null) {
        panner.disconnect();
        occlusionFilter?.disconnect();
        outGain.disconnect();
        return false;
      }

      src.onended = () => {
        this.releaseVoice(voiceId);
        src.disconnect();
        panner.disconnect();
        occlusionFilter?.disconnect();
        outGain.disconnect();
      };
      src.start();
      return true;
    }

    if (fallbackSynth) {
      let handle: { stop: () => void; durationSec?: number } | void;
      const voiceId = this.registerCustomVoice(priority, opts.bus, () => {
        try {
          handle?.stop();
        } catch {
          // ignore
        }
        panner.disconnect();
        occlusionFilter?.disconnect();
        outGain.disconnect();
      });
      if (voiceId === null) {
        panner.disconnect();
        occlusionFilter?.disconnect();
        outGain.disconnect();
        return false;
      }
      handle = fallbackSynth(ctx, panner, 1.0, ctx.currentTime);
      const cleanupDelayMs = Math.max(120, Math.round(((handle && handle.durationSec) || 0.7) * 1000) + 80);
      setTimeout(() => {
        this.releaseVoice(voiceId);
        panner.disconnect();
        occlusionFilter?.disconnect();
        outGain.disconnect();
      }, cleanupDelayMs);
      return true;
    }

    panner.disconnect();
    occlusionFilter?.disconnect();
    outGain.disconnect();
    return false;
  }

  /**
   * Plays a non-spatialized 2D UI or stereo score sound on a given bus.
   */
  playUiAssetOrFallback(
    assetUrl: string | null,
    bus: AudioBusId,
    volume = 0.8,
    fallbackSynth?: (ctx: AudioContext, dest: AudioNode, now: number) => void
  ): boolean {
    const ctx = this.getContext();
    if (!ctx) return false;
    if (audioSettings.getEffectiveBusGain(bus) <= 0.001) return false;
    const busNode = this.getBusNode(bus);
    if (!busNode) return false;

    const buffer = assetUrl ? audioAssetLoader.requestBuffer(ctx, assetUrl) : null;
    if (buffer) {
      const src = ctx.createBufferSource();
      const gain = ctx.createGain();
      gain.gain.value = volume;
      src.buffer = buffer;
      src.connect(gain).connect(busNode);
      src.onended = () => {
        src.disconnect();
        gain.disconnect();
      };
      src.start();
      return true;
    }

    if (fallbackSynth) {
      const gain = ctx.createGain();
      gain.gain.value = volume;
      gain.connect(busNode);
      fallbackSynth(ctx, gain, ctx.currentTime);
      setTimeout(() => gain.disconnect(), 1200);
      return true;
    }
    return false;
  }

  dispose(): void {
    for (const v of this.voices.values()) {
      try {
        v.stop();
      } catch {
        // ignore
      }
    }
    this.voices.clear();
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.busNodes = {};
    this.masterGain = null;
    this.compressor = null;
    this.exteriorFilter = null;
    this.exteriorGain = null;
    this.outdoorSfxGain = null;
    this.urbanReverb = null;
    this.urbanReverbGain = null;
    this.interiorSmallReverb = null;
    this.interiorLargeReverb = null;
    this.interiorReverbGain = null;
    this.pinkNoiseBuffer = null;
    this.whiteNoiseBuffer = null;
  }
}
