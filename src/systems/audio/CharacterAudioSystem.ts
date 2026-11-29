import type { PedestrianEntity } from '../../entities/pedestrian/PedestrianEntity';
import type { PlayerEntity } from '../../entities/player/PlayerEntity';
import type { PoliceEntity } from '../../entities/police/PoliceEntity';
import type { CityMapData } from '../../world/districts/DistrictTypes';
import { AUDIO_ASSETS, audioAssetLoader } from './AudioAssetCatalog';
import { audioSettings } from './AudioSettings';
import { detectSurfaceAt } from './EnvironmentSoundscape';
import type { SpatialAudioEngine } from './SpatialAudioEngine';
import type { AudioListenerState, SurfaceType } from './AudioTypes';

interface TrackedCharacterAudio {
  stridePhase: number;
  lastHalfIdx: number;
  lastZ: number;
  lastState: string;
  voiceCooldown: number;
}

const SURFACE_ASSET_MAP: Record<SurfaceType, string> = {
  asphalt: AUDIO_ASSETS.footsteps.step_asphalt,
  sidewalk: AUDIO_ASSETS.footsteps.step_sidewalk,
  grass: AUDIO_ASSETS.footsteps.step_grass,
  dirt: AUDIO_ASSETS.footsteps.step_dirt,
  concrete: AUDIO_ASSETS.footsteps.step_concrete,
  interior: AUDIO_ASSETS.footsteps.step_interior,
};

const SURFACE_TONE_HZ: Record<SurfaceType, number> = {
  asphalt: 130,
  sidewalk: 175,
  grass: 340,
  dirt: 220,
  concrete: 205,
  interior: 155,
};

export class CharacterAudioSystem {
  private engine: SpatialAudioEngine;
  private trackers = new Map<string, TrackedCharacterAudio>();
  private breathCooldown = 0;
  private preloaded = false;

  constructor(engine: SpatialAudioEngine) {
    this.engine = engine;
  }

  update(
    dt: number,
    player: PlayerEntity,
    pedestrians: PedestrianEntity[],
    officers: PoliceEntity[],
    map: CityMapData | null,
    listener: AudioListenerState,
    insideInterior: boolean,
    wetness: number,
    isPlaying: boolean
  ): void {
    const ctx = this.engine.getContext();
    if (!ctx) return;
    if (!this.preloaded) {
      this.preloaded = true;
      audioAssetLoader.preloadCategory(ctx, 'footsteps');
      audioAssetLoader.preloadCategory(ctx, 'pedestrians');
    }
    if (!isPlaying) return;
    if (audioSettings.getEffectiveBusGain('characters') <= 0.001) return;

    const activeIds = new Set<string>();

    // 1. Player footsteps, jump landings & breathing when on foot
    if (!player.currentVehicle) {
      activeIds.add(player.id);
      const speed = Math.hypot(player.vx, player.vy);
      const lockedByFall =
        player.physics.impactState === 'airborne' ||
        player.physics.impactState === 'knocked_down' ||
        player.physics.impactState === 'getting_up' ||
        player.physics.impactState === 'dead';
      const surface = detectSurfaceAt(player.x, player.y, map, insideInterior);

      this.stepCharacterGait(
        dt,
        player.id,
        player.x,
        player.y,
        player.physics.zHeight,
        speed,
        player.isSprinting,
        lockedByFall || player.physics.zHeight > 1.5,
        surface,
        wetness,
        insideInterior,
        true
      );

      // Exertion breathing during sprint or low health
      if (player.isSprinting || (player.health > 0 && player.health < 34)) {
        this.breathCooldown -= dt * (player.isSprinting ? 1.4 : 0.75);
        if (this.breathCooldown <= 0) {
          this.breathCooldown = player.isSprinting ? 0.95 : 1.75;
          this.playBreathing(player.x, player.y, player.isSprinting ? 0.42 : 0.3, insideInterior);
        }
      }
    }

    // 2. Nearest 8 active NPCs & police officers for 3D footsteps + natural vocalizations
    const candidates: Array<{
      id: string;
      x: number;
      y: number;
      z: number;
      vx: number;
      vy: number;
      dist: number;
      state: string;
      alive: boolean;
      incap: boolean;
      archetypeId: string;
      isPolice: boolean;
    }> = [];

    for (let i = 0; i < pedestrians.length; i++) {
      const p = pedestrians[i];
      const d = Math.hypot(p.x - listener.x, p.y - listener.y);
      if (d < 460) {
        candidates.push({
          id: p.id,
          x: p.x,
          y: p.y,
          z: p.physics.zHeight,
          vx: p.vx,
          vy: p.vy,
          dist: d,
          state: p.state,
          alive: p.alive,
          incap: p.isIncapacitated,
          archetypeId: p.archetypeId,
          isPolice: false,
        });
      }
    }
    for (let i = 0; i < officers.length; i++) {
      const o = officers[i];
      const d = Math.hypot(o.x - listener.x, o.y - listener.y);
      if (d < 500) {
        candidates.push({
          id: o.id,
          x: o.x,
          y: o.y,
          z: o.physics.zHeight,
          vx: o.vx,
          vy: o.vy,
          dist: d,
          state: o.state,
          alive: o.alive,
          incap: o.isIncapacitated,
          archetypeId: o.archetypeId,
          isPolice: o.role === 'police',
        });
      }
    }

    candidates.sort((a, b) => a.dist - b.dist);
    const limit = Math.min(8, candidates.length);

    for (let i = 0; i < limit; i++) {
      const c = candidates[i];
      activeIds.add(c.id);
      const speed = Math.hypot(c.vx, c.vy);
      const surface = detectSurfaceAt(c.x, c.y, map, false);

      const tracker = this.stepCharacterGait(
        dt,
        c.id,
        c.x,
        c.y,
        c.z,
        speed,
        speed > 105,
        !c.alive || c.incap || c.z > 1.5,
        surface,
        wetness,
        false,
        false
      );

      // Vocal reactions & conversation
      if (tracker.voiceCooldown > 0) tracker.voiceCooldown -= dt;
      if (c.alive && tracker.voiceCooldown <= 0 && c.state !== tracker.lastState) {
        if (c.state === 'Fleeing') {
          tracker.voiceCooldown = 5.5 + Math.random() * 4;
          this.playPedestrianScream(c.x, c.y, c.archetypeId);
        } else if (c.state === 'Reacting' || c.state === 'Crouching') {
          tracker.voiceCooldown = 4.5 + Math.random() * 4;
          this.playPedestrianGasp(c.x, c.y, c.archetypeId);
        } else if (c.state === 'Chatting') {
          tracker.voiceCooldown = 6.5 + Math.random() * 5;
          this.playPedestrianChatter(c.x, c.y, c.archetypeId);
        } else if (c.isPolice && (c.state === 'arresting' || c.state === 'foot_pursuit')) {
          tracker.voiceCooldown = 8.0 + Math.random() * 5;
          this.playPoliceHalt(c.x, c.y);
        }
      }
      tracker.lastState = c.state;
    }

    // Prune out-of-range trackers
    if (this.trackers.size > 48) {
      for (const key of this.trackers.keys()) {
        if (!activeIds.has(key)) this.trackers.delete(key);
      }
    }
  }

  private stepCharacterGait(
    dt: number,
    id: string,
    x: number,
    y: number,
    zHeight: number,
    speed: number,
    isRunning: boolean,
    airborneOrLocked: boolean,
    surface: SurfaceType,
    wetness: number,
    indoorSource: boolean,
    isPlayer: boolean
  ): TrackedCharacterAudio {
    let tr = this.trackers.get(id);
    if (!tr) {
      tr = {
        stridePhase: Math.random() * 0.4,
        lastHalfIdx: 0,
        lastZ: zHeight,
        lastState: '',
        voiceCooldown: 0,
      };
      this.trackers.set(id, tr);
    }

    // Ground landing thud when falling from jump or ragdoll launch
    if (tr.lastZ > 2.2 && zHeight <= 0.15) {
      this.playBodyFallOrLand(x, y, tr.lastZ > 6 ? 'fall' : 'jump', indoorSource);
    }
    tr.lastZ = zHeight;

    if (!airborneOrLocked && speed > 14) {
      const cycleRate = isRunning ? 3.25 : Math.max(1.35, speed / 72);
      tr.stridePhase += dt * cycleRate;
      const halfIdx = Math.floor(tr.stridePhase * 2);
      if (halfIdx !== tr.lastHalfIdx) {
        tr.lastHalfIdx = halfIdx;
        this.playFootstep(x, y, surface, isRunning, wetness, indoorSource, isPlayer);
      }
    } else {
      tr.stridePhase = 0;
      tr.lastHalfIdx = 0;
    }

    return tr;
  }

  playFootstep(
    x: number,
    y: number,
    surface: SurfaceType,
    isRunning: boolean,
    wetness: number,
    indoorSource = false,
    isPlayer = false
  ): void {
    const url = SURFACE_ASSET_MAP[surface] ?? AUDIO_ASSETS.footsteps.step_concrete;
    const vol = (isPlayer ? 0.48 : 0.28) * (isRunning ? 1.25 : 0.9);
    const pitchBase = isRunning ? 1.08 : 0.96;

    this.engine.playSpatialAssetOrFallback(
      url,
      {
        x,
        y,
        zHeight: 0,
        bus: 'characters',
        priority: isPlayer ? 'high' : 'low',
        volume: vol,
        pitch: pitchBase,
        pitchJitter: 0.08,
        refDistance: 65,
        maxDistance: isPlayer ? 420 : 340,
        indoorSource,
        dedupeKey: isPlayer ? 'step_player' : `step_${Math.round(x / 35)}_${Math.round(y / 35)}`,
        dedupeMs: isPlayer ? 150 : 120,
      },
      (ctx, dest, _g, t0) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = surface === 'grass' ? 'triangle' : 'sine';
        const f0 = SURFACE_TONE_HZ[surface] * (isRunning ? 1.15 : 1.0);
        osc.frequency.setValueAtTime(f0, t0);
        osc.frequency.exponentialRampToValueAtTime(42, t0 + 0.055);
        g.gain.setValueAtTime(vol * 0.35, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.06);
        osc.connect(g).connect(dest);
        osc.start(t0);
        osc.stop(t0 + 0.065);

        // Wet puddle splash overlay on outdoor steps when raining
        if (wetness > 0.28 && !indoorSource && surface !== 'interior') {
          const noise = this.engine.getPinkNoiseBuffer(0.1);
          if (noise) {
            const ns = ctx.createBufferSource();
            ns.buffer = noise;
            const hp = ctx.createBiquadFilter();
            hp.type = 'bandpass';
            hp.frequency.value = 2400;
            const ng = ctx.createGain();
            ng.gain.setValueAtTime(vol * 0.16 * wetness, t0);
            ng.gain.exponentialRampToValueAtTime(0.001, t0 + 0.075);
            ns.connect(hp).connect(ng).connect(dest);
            ns.start(t0);
          }
        }
        return { stop: () => { try { osc.stop(); } catch {} }, durationSec: 0.08 };
      }
    );
  }

  playBodyFallOrLand(
    x: number,
    y: number,
    kind: 'jump' | 'fall',
    indoorSource = false
  ): void {
    this.engine.playSpatialAssetOrFallback(
      AUDIO_ASSETS.collisions.body_fall,
      {
        x,
        y,
        zHeight: 1,
        bus: 'characters',
        priority: kind === 'fall' ? 'high' : 'medium',
        volume: kind === 'fall' ? 0.65 : 0.38,
        pitchJitter: 0.08,
        maxDistance: 460,
        indoorSource,
        dedupeKey: `fall_${Math.round(x / 30)}_${Math.round(y / 30)}`,
        dedupeMs: 180,
      }
    );
  }

  playBreathing(x: number, y: number, volume = 0.35, indoorSource = false): void {
    this.engine.playSpatialAssetOrFallback(AUDIO_ASSETS.pedestrians.breath_run, {
      x,
      y,
      zHeight: 10,
      bus: 'characters',
      priority: 'medium',
      volume,
      pitchJitter: 0.05,
      maxDistance: 200,
      indoorSource,
      dedupeKey: 'player_breath',
      dedupeMs: 700,
    });
  }

  playPedestrianChatter(x: number, y: number, archetypeId = ''): void {
    const female = archetypeId.includes('woman') || archetypeId.includes('female');
    const url = female ? AUDIO_ASSETS.pedestrians.chatter_f : AUDIO_ASSETS.pedestrians.chatter_m;
    this.engine.playSpatialAssetOrFallback(url, {
      x,
      y,
      zHeight: 10,
      bus: 'characters',
      priority: 'low',
      volume: 0.34,
      pitch: female ? 1.05 : 0.96,
      pitchJitter: 0.08,
      maxDistance: 360,
      dedupeKey: 'ped_chatter',
      dedupeMs: 2400,
    });
  }

  playPedestrianGasp(x: number, y: number, archetypeId = ''): void {
    const female = archetypeId.includes('woman') || archetypeId.includes('female');
    this.engine.playSpatialAssetOrFallback(AUDIO_ASSETS.pedestrians.gasp_surprise, {
      x,
      y,
      zHeight: 10,
      bus: 'characters',
      priority: 'medium',
      volume: 0.42,
      pitch: female ? 1.2 : 0.95,
      pitchJitter: 0.08,
      maxDistance: 420,
      dedupeKey: 'ped_gasp',
      dedupeMs: 1100,
    });
  }

  playPedestrianScream(x: number, y: number, archetypeId = ''): void {
    const female = archetypeId.includes('woman') || archetypeId.includes('female');
    this.engine.playSpatialAssetOrFallback(AUDIO_ASSETS.pedestrians.scream_panic, {
      x,
      y,
      zHeight: 10,
      bus: 'characters',
      priority: 'high',
      volume: 0.52,
      pitch: female ? 1.22 : 0.94,
      pitchJitter: 0.08,
      maxDistance: 560,
      dedupeKey: 'ped_scream',
      dedupeMs: 1300,
    });
  }

  playPoliceHalt(x: number, y: number): void {
    this.engine.playSpatialAssetOrFallback(AUDIO_ASSETS.police.police_halt, {
      x,
      y,
      zHeight: 11,
      bus: 'sirens',
      priority: 'high',
      volume: 0.5,
      pitchJitter: 0.06,
      maxDistance: 540,
      dedupeKey: 'police_halt',
      dedupeMs: 3800,
    });
  }
}
