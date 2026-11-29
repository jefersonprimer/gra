import type { CityPolygonGeometry } from '../city/CityTypes';
import type { CityMapData } from '../../world/districts/DistrictTypes';
import type { TimePeriodId } from '../WorldEnvironment/EnvironmentTypes';
import { AUDIO_ASSETS, audioAssetLoader } from './AudioAssetCatalog';
import { audioSettings } from './AudioSettings';
import type { SpatialAudioEngine } from './SpatialAudioEngine';
import type {
  EnvironmentZoneWeights,
  InteriorSize,
  SurfaceType,
} from './AudioTypes';

function pointInRing(px: number, py: number, ring: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInCityPolygon(px: number, py: number, poly: CityPolygonGeometry): boolean {
  if (!poly.outer || poly.outer.length < 3) return false;
  if (!pointInRing(px, py, poly.outer)) return false;
  if (poly.holes) {
    for (let h = 0; h < poly.holes.length; h++) {
      if (pointInRing(px, py, poly.holes[h])) return false;
    }
  }
  return true;
}

function distToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1e-6) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / lenSq));
  return Math.hypot(px - (ax + vx * t), py - (ay + vy * t));
}

/**
 * Resolves exact ground surface type (`asphalt`, `sidewalk`, `grass`, `dirt`, `concrete`, `interior`)
 * at world coordinate `(x, y)` using terrain grids, OSM polygons/roads, or road grid geometry.
 */
export function detectSurfaceAt(
  x: number,
  y: number,
  map?: CityMapData | null,
  insideInterior = false
): SurfaceType {
  if (insideInterior) return 'interior';
  if (!map) return 'asphalt';

  // 1. Check tile terrainGrid (editor / starter city maps)
  if (map.terrainGrid && map.gridCols && map.gridRows && map.tileSize) {
    const col = Math.floor(x / map.tileSize);
    const row = Math.floor(y / map.tileSize);
    if (col >= 0 && col < map.gridCols && row >= 0 && row < map.gridRows) {
      const tile = map.terrainGrid[row * map.gridCols + col];
      if (tile === 'grass') return 'grass';
      if (tile === 'sidewalk') return 'sidewalk';
      if (tile === 'plaza') return 'concrete';
      if (tile === 'road' || tile === 'avenue' || tile === 'crosswalk' || tile === 'parking') {
        return 'asphalt';
      }
    }
  }

  // 2. Check OSM Vector Roads & Areas
  if (map.osmVectorBase) {
    const areas = map.osmVectorBase.areas.areas;
    for (let i = 0; i < areas.length; i++) {
      const a = areas[i];
      if (
        a.category === 'park' ||
        a.category === 'grass' ||
        a.category === 'forest' ||
        a.category === 'greenery' ||
        a.category === 'plaza'
      ) {
        for (let p = 0; p < a.polygons.length; p++) {
          if (pointInCityPolygon(x, y, a.polygons[p])) {
            return a.category === 'plaza' ? 'concrete' : 'grass';
          }
        }
      }
    }

    const roads = map.osmVectorBase.roads.roads;
    let minSidewalkDist = Infinity;
    for (let i = 0; i < roads.length; i++) {
      const r = roads[i];
      const halfW = Math.max(8, (r.widthPixels || 18) * 0.52);
      const sidewalkOuter = halfW + 14;
      for (let l = 0; l < r.lines.length; l++) {
        const line = r.lines[l];
        for (let k = 0; k < line.length - 1; k++) {
          const ax = line[k][0];
          const ay = line[k][1];
          const bx = line[k + 1][0];
          const by = line[k + 1][1];
          const minX = Math.min(ax, bx) - sidewalkOuter;
          const maxX = Math.max(ax, bx) + sidewalkOuter;
          const minY = Math.min(ay, by) - sidewalkOuter;
          const maxY = Math.max(ay, by) + sidewalkOuter;
          if (x < minX || x > maxX || y < minY || y > maxY) continue;

          const d = distToSegment(x, y, ax, ay, bx, by);
          if (d <= halfW) {
            const surf = (r.surface ?? '').toLowerCase();
            if (
              r.highway === 'track' ||
              surf === 'unpaved' ||
              surf === 'dirt' ||
              surf === 'earth' ||
              surf === 'gravel' ||
              surf === 'sand'
            ) {
              return 'dirt';
            }
            if (r.highway === 'pedestrian' || r.highway === 'footway' || r.highway === 'path') {
              return surf === 'dirt' ? 'dirt' : 'sidewalk';
            }
            return 'asphalt';
          }
          if (d <= sidewalkOuter && d < minSidewalkDist) {
            minSidewalkDist = d;
          }
        }
      }
    }
    if (minSidewalkDist < Infinity) {
      return 'sidewalk';
    }
  }

  // 3. Check building / park / plaza footprints
  for (let i = 0; i < map.buildings.length; i++) {
    const b = map.buildings[i];
    if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
      if (b.kind === 'park') return 'grass';
      if (b.kind === 'plaza') return 'concrete';
      if (b.kind === 'parking' || b.kind === 'gas_station') return 'asphalt';
    }
  }

  // 4. Fallback road grid
  if (map.roadCenters && map.roadCenters.length > 0) {
    const halfRoad = (map.roadWidth || 72) * 0.5;
    const sw = map.sidewalkWidth || 22;
    let minCenterDist = Infinity;
    for (let i = 0; i < map.roadCenters.length; i++) {
      minCenterDist = Math.min(minCenterDist, Math.abs(x - map.roadCenters[i]), Math.abs(y - map.roadCenters[i]));
    }
    if (minCenterDist <= halfRoad) return 'asphalt';
    if (minCenterDist <= halfRoad + sw) return 'sidewalk';
  }

  // Default urban sidewalk / concrete
  return 'concrete';
}

/**
 * Evaluates local urban acoustics zone blend (`residential`, `commercial`, `avenue`, `park`).
 */
export function classifyEnvironmentZone(
  x: number,
  y: number,
  map?: CityMapData | null,
  nearbyVehicleCount = 0
): EnvironmentZoneWeights {
  let residential = 0.25;
  let commercial = 0.15;
  let avenue = Math.min(0.95, nearbyVehicleCount * 0.14);
  let park = 0.08;

  if (map) {
    const r = 340;
    const rSq = r * r;

    // 1. Procedural buildings nearby give sharp residential/commercial distinction
    const procBuildings = map.proceduralWorld?.buildings;
    if (procBuildings && procBuildings.length > 0) {
      for (let i = 0; i < procBuildings.length; i++) {
        const b = procBuildings[i];
        const dx = b.x - x;
        const dy = b.y - y;
        const dSq = dx * dx + dy * dy;
        if (dSq > rSq) continue;
        const w = 1 - Math.sqrt(dSq) / r;
        if (b.category === 'residential') residential += w * 0.38;
        else if (b.category === 'commercial' || b.category === 'highrise' || b.category === 'public') {
          commercial += w * 0.42;
        }
      }
    } else {
      for (let i = 0; i < map.buildings.length; i++) {
        const b = map.buildings[i];
        const cx = b.x + b.w * 0.5;
        const cy = b.y + b.h * 0.5;
        const dSq = (cx - x) * (cx - x) + (cy - y) * (cy - y);
        if (dSq > rSq) continue;
        const w = 1 - Math.sqrt(dSq) / r;
        if (b.kind === 'house') residential += w * 0.42;
        else if (b.kind === 'shop' || b.kind === 'building' || b.kind === 'gas_station') {
          commercial += w * 0.4;
        } else if (b.kind === 'park' || b.kind === 'plaza') {
          park += w * 0.7;
        }
      }
    }

    // 2. OSM Areas (parks, forests, residential/commercial zones)
    const areas = map.osmVectorBase?.areas.areas;
    if (areas) {
      for (let i = 0; i < areas.length; i++) {
        const a = areas[i];
        if (
          a.category === 'park' ||
          a.category === 'forest' ||
          a.category === 'grass' ||
          a.category === 'greenery' ||
          a.category === 'plaza'
        ) {
          for (let p = 0; p < a.polygons.length; p++) {
            const poly = a.polygons[p];
            if (pointInCityPolygon(x, y, poly)) {
              park += a.category === 'plaza' ? 0.9 : 1.55;
              break;
            }
            if (poly.outer.length > 0) {
              const sample = poly.outer[0];
              const d = Math.hypot(sample[0] - x, sample[1] - y);
              if (d < 260) park += (1 - d / 260) * 0.65;
            }
          }
        } else if (a.category === 'residential_zone') {
          for (let p = 0; p < a.polygons.length; p++) {
            if (pointInCityPolygon(x, y, a.polygons[p])) {
              residential += 0.65;
              break;
            }
          }
        } else if (a.category === 'commercial_zone') {
          for (let p = 0; p < a.polygons.length; p++) {
            if (pointInCityPolygon(x, y, a.polygons[p])) {
              commercial += 0.75;
              break;
            }
          }
        }
      }
    }

    // 3. Arterial/Highway roads nearby boost Avenue traffic weight
    const osmRoads = map.osmVectorBase?.roads.roads;
    if (osmRoads) {
      for (let i = 0; i < osmRoads.length; i++) {
        const road = osmRoads[i];
        if (road.category !== 'arterial' && road.category !== 'highway') continue;
        for (let l = 0; l < road.lines.length; l++) {
          const line = road.lines[l];
          for (let k = 0; k < line.length - 1; k++) {
            const d = distToSegment(x, y, line[k][0], line[k][1], line[k + 1][0], line[k + 1][1]);
            if (d < 150) {
              avenue += (1 - d / 150) * (road.category === 'highway' ? 0.85 : 0.6);
              break;
            }
          }
        }
      }
    }

    // 4. Vegetation trees boost park/nature presence
    const veg = map.proceduralWorld?.vegetation;
    if (veg) {
      let treeScore = 0;
      for (let i = 0; i < veg.length; i++) {
        const v = veg[i];
        if (v.kind !== 'tree') continue;
        const dSq = (v.x - x) * (v.x - x) + (v.y - y) * (v.y - y);
        if (dSq < 180 * 180) {
          treeScore += 0.08;
        }
      }
      park += Math.min(0.75, treeScore);
    }
  }

  const total = Math.max(0.001, residential + commercial + avenue + park);
  const wRes = residential / total;
  const wCom = commercial / total;
  const wAve = avenue / total;
  const wPark = park / total;

  let dominant: EnvironmentZoneWeights['dominant'] = 'residential';
  let best = wRes;
  if (wCom > best) {
    best = wCom;
    dominant = 'commercial';
  }
  if (wAve > best) {
    best = wAve;
    dominant = 'avenue';
  }
  if (wPark > best) {
    dominant = 'park';
  }

  return {
    residential: wRes,
    commercial: wCom,
    avenue: wAve,
    park: wPark,
    dominant,
  };
}

export class EnvironmentSoundscape {
  private engine: SpatialAudioEngine;
  private loopsBuilt = false;

  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private trafficGain: GainNode | null = null;
  private trafficFilter: BiquadFilterNode | null = null;
  private lightRainGain: GainNode | null = null;
  private heavyRainGain: GainNode | null = null;
  private roofRainGain: GainNode | null = null;
  private roomToneGain: GainNode | null = null;
  private roomToneFilter: BiquadFilterNode | null = null;
  private musicPadGain: GainNode | null = null;

  // Spatialized looping world emitters (machinery / AC / park fountain)
  private emitterNodes: Array<{
    panner: PannerNode;
    filter: BiquadFilterNode;
    gain: GainNode;
    src: AudioBufferSourceNode;
  }> = [];

  private birdCooldown = 3.2;
  private dogCooldown = 7.5;
  private cricketCooldown = 2.5;
  private leavesCooldown = 4.0;
  private kidsCooldown = 9.0;
  private domesticCooldown = 11.0;
  private constructionCooldown = 12.0;
  private shopChimeCooldown = 8.5;

  private lastWeights: EnvironmentZoneWeights = {
    residential: 0.4,
    commercial: 0.25,
    avenue: 0.2,
    park: 0.15,
    dominant: 'residential',
  };

  constructor(engine: SpatialAudioEngine) {
    this.engine = engine;
  }

  getLastZoneWeights(): EnvironmentZoneWeights {
    return this.lastWeights;
  }

  private ensureLoops(ctx: AudioContext): boolean {
    if (this.loopsBuilt) return true;
    const extEnv = this.engine.getExteriorEnvironmentNode();
    const rawEnv = this.engine.getBusNode('environment');
    const musicBus = this.engine.getBusNode('music');
    if (!extEnv || !rawEnv || !musicBus) return false;

    const noise = this.engine.getPinkNoiseBuffer(3.5);
    if (!noise) return false;

    // 1. Wind / foliage bed (filtered noise)
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = noise;
    windSrc.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'lowpass';
    windFilter.frequency.value = 340;
    windFilter.Q.value = 1.2;
    const windGain = ctx.createGain();
    windGain.gain.value = 0;
    windSrc.connect(windFilter).connect(windGain).connect(extEnv);
    windSrc.start();

    // 2. Urban Traffic Wash (low rumble for avenues & busy commercial areas)
    const trafSrc = ctx.createBufferSource();
    trafSrc.buffer = noise;
    trafSrc.loop = true;
    const trafFilter = ctx.createBiquadFilter();
    trafFilter.type = 'lowpass';
    trafFilter.frequency.value = 230;
    const trafGain = ctx.createGain();
    trafGain.gain.value = 0;
    trafSrc.connect(trafFilter).connect(trafGain).connect(extEnv);
    trafSrc.start();

    // 3. Light Rain (crisp asphalt droplets)
    const lrSrc = ctx.createBufferSource();
    lrSrc.buffer = noise;
    lrSrc.loop = true;
    const lrFilter = ctx.createBiquadFilter();
    lrFilter.type = 'bandpass';
    lrFilter.frequency.value = 1750;
    lrFilter.Q.value = 0.55;
    const lrGain = ctx.createGain();
    lrGain.gain.value = 0;
    lrSrc.connect(lrFilter).connect(lrGain).connect(extEnv);
    lrSrc.start();

    // 4. Heavy Rain (downpour + gutter runoff)
    const hrSrc = ctx.createBufferSource();
    hrSrc.buffer = noise;
    hrSrc.loop = true;
    const hrFilter = ctx.createBiquadFilter();
    hrFilter.type = 'lowpass';
    hrFilter.frequency.value = 980;
    const hrGain = ctx.createGain();
    hrGain.gain.value = 0;
    hrSrc.connect(hrFilter).connect(hrGain).connect(extEnv);
    hrSrc.start();

    // 5. Rain drumming on Roof (bypasses exterior attenuation when inside building!)
    const rrSrc = ctx.createBufferSource();
    rrSrc.buffer = noise;
    rrSrc.loop = true;
    const rrFilter = ctx.createBiquadFilter();
    rrFilter.type = 'bandpass';
    rrFilter.frequency.value = 680;
    rrFilter.Q.value = 0.85;
    const rrGain = ctx.createGain();
    rrGain.gain.value = 0;
    rrSrc.connect(rrFilter).connect(rrGain).connect(rawEnv);
    rrSrc.start();

    // 6. Indoor Room Tone (air conditioning hum / enclosed acoustic air)
    const roomSrc = ctx.createBufferSource();
    roomSrc.buffer = noise;
    roomSrc.loop = true;
    const roomFilter = ctx.createBiquadFilter();
    roomFilter.type = 'lowpass';
    roomFilter.frequency.value = 180;
    const roomGain = ctx.createGain();
    roomGain.gain.value = 0;
    roomSrc.connect(roomFilter).connect(roomGain).connect(rawEnv);
    roomSrc.start();

    // 7. Subtle Procedural City Groove / Ambient Score on `music` bus
    // (gentle warm electric pad chord so the Music channel slider/mute works seamlessly)
    const musicGain = ctx.createGain();
    musicGain.gain.value = 0;
    musicGain.connect(musicBus);
    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.frequency.value = 460;
    padFilter.connect(musicGain);
    [110, 164.81, 220, 261.63].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx % 2 === 0 ? 'triangle' : 'sine';
      osc.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.value = 0.018 / (idx * 0.4 + 1);
      osc.connect(g).connect(padFilter);
      osc.start();
    });

    // 8. Three pooled 3D positional building/park emitters (AC unit / Machinery / Fountain)
    for (let i = 0; i < 3; i++) {
      const panner = this.engine.createSpatialPanner(0, 0, 10, 55, 360, 1.35);
      if (!panner) break;
      const src = ctx.createBufferSource();
      src.buffer = noise;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = i === 2 ? 'bandpass' : 'lowpass';
      filter.frequency.value = i === 0 ? 220 : i === 1 ? 140 : 1200;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(filter).connect(gain).connect(panner);
      panner.connect(extEnv);
      src.start();
      this.emitterNodes.push({ panner, filter, gain, src });
    }

    this.windGain = windGain;
    this.windFilter = windFilter;
    this.trafficGain = trafGain;
    this.trafficFilter = trafFilter;
    this.lightRainGain = lrGain;
    this.heavyRainGain = hrGain;
    this.roofRainGain = rrGain;
    this.roomToneGain = roomGain;
    this.roomToneFilter = roomFilter;
    this.musicPadGain = musicGain;

    // Warm up common environment/weather WAVs asynchronously
    audioAssetLoader.preloadCategory(ctx, 'environment');
    audioAssetLoader.preloadCategory(ctx, 'weather');

    this.loopsBuilt = true;
    return true;
  }

  update(
    dt: number,
    params: {
      listenerX: number;
      listenerY: number;
      map: CityMapData | null;
      rainIntensity: number;
      windSpeed: number;
      stormIntensity: number;
      nightFactor: number;
      period: TimePeriodId;
      nearbyVehicleCount: number;
      insideInterior: boolean;
      interiorSize: InteriorSize;
      isPlaying: boolean;
    }
  ): void {
    this.lastWeights = classifyEnvironmentZone(
      params.listenerX,
      params.listenerY,
      params.map,
      params.nearbyVehicleCount
    );

    const ctx = this.engine.getContext();
    if (!ctx || !this.ensureLoops(ctx)) return;
    if (audioSettings.getEffectiveBusGain('environment') <= 0.001 && !params.isPlaying) {
      return;
    }

    const now = ctx.currentTime;
    const z = this.lastWeights;
    const isDay = params.nightFactor < 0.4;
    const isCalmDry = params.rainIntensity < 0.14 && params.stormIntensity < 0.2;

    // Continuous layered ambient gains
    const windLevel =
      0.01 +
      params.windSpeed * (0.07 + z.park * 0.05) +
      params.stormIntensity * 0.065;
    const trafficLevel =
      (0.015 + z.avenue * 0.095 + z.commercial * 0.045) *
      (1 - params.nightFactor * 0.55) *
      Math.min(1.3, 0.55 + params.nearbyVehicleCount * 0.12);
    const lightRainLevel = Math.min(0.11, params.rainIntensity * 0.13);
    const heavyRainLevel = Math.max(0, (params.rainIntensity - 0.35) / 0.65) * 0.15;
    const roofRainLevel = params.insideInterior ? Math.min(0.11, params.rainIntensity * 0.14) : 0;
    const roomToneLevel = params.insideInterior
      ? params.interiorSize === 'large'
        ? 0.055
        : 0.038
      : 0;

    this.windGain?.gain.setTargetAtTime(windLevel, now, 0.3);
    this.windFilter?.frequency.setTargetAtTime(250 + params.windSpeed * 540, now, 0.3);
    this.trafficGain?.gain.setTargetAtTime(trafficLevel, now, 0.35);
    this.trafficFilter?.frequency.setTargetAtTime(
      175 + z.avenue * 140 + (params.rainIntensity > 0.2 ? 90 : 0),
      now,
      0.35
    );
    this.lightRainGain?.gain.setTargetAtTime(lightRainLevel, now, 0.25);
    this.heavyRainGain?.gain.setTargetAtTime(heavyRainLevel, now, 0.3);
    this.roofRainGain?.gain.setTargetAtTime(roofRainLevel, now, 0.22);
    this.roomToneGain?.gain.setTargetAtTime(roomToneLevel, now, 0.2);
    this.roomToneFilter?.frequency.setTargetAtTime(
      params.interiorSize === 'large' ? 140 : 210,
      now,
      0.2
    );

    // Subtle music ambience during active gameplay
    this.musicPadGain?.gain.setTargetAtTime(
      params.isPlaying ? (params.nightFactor > 0.5 ? 0.35 : 0.22) : 0,
      now,
      0.8
    );

    // Update 3D positional building/park emitters (AC, machinery, fountain)
    this.updatePositionalEmitters(params.listenerX, params.listenerY, params.map, params.insideInterior, now);

    // Skip exterior intermittent life if deep inside or menu paused
    if (!params.isPlaying) return;

    // 1. Daytime Birds (localized on real nearby 3D trees!)
    if (isDay && isCalmDry) {
      this.birdCooldown -= dt * (0.75 + z.park * 1.1 + z.residential * 0.55);
      if (this.birdCooldown <= 0) {
        this.birdCooldown = 3.2 + Math.random() * 5.2;
        const treePt = this.pickNearbyTreePoint(params.listenerX, params.listenerY, params.map);
        this.engine.playSpatialAssetOrFallback(
          AUDIO_ASSETS.environment.birds_day,
          {
            x: treePt.x,
            y: treePt.y,
            zHeight: 28,
            bus: 'environment',
            priority: 'low',
            volume: 0.35 + z.park * 0.25,
            pitchJitter: 0.12,
            refDistance: 85,
            maxDistance: 560,
            dedupeKey: 'env_bird',
            dedupeMs: 1400,
          },
          (aCtx, dest, _g, t0) => {
            const base = 1950 + Math.random() * 700;
            [base, base * 1.24, base * 0.96].forEach((f, idx) => {
              const osc = aCtx.createOscillator();
              const g = aCtx.createGain();
              const s = t0 + idx * 0.085;
              osc.type = 'sine';
              osc.frequency.setValueAtTime(f, s);
              osc.frequency.exponentialRampToValueAtTime(f * 1.15, s + 0.055);
              g.gain.setValueAtTime(0.001, s);
              g.gain.linearRampToValueAtTime(0.08, s + 0.015);
              g.gain.exponentialRampToValueAtTime(0.001, s + 0.075);
              osc.connect(g).connect(dest);
              osc.start(s);
              osc.stop(s + 0.08);
            });
            return { stop: () => {}, durationSec: 0.35 };
          }
        );
      }
    }

    // 2. Wind & Leaves rustling near trees
    if (params.windSpeed > 0.25 || z.park > 0.25) {
      this.leavesCooldown -= dt * (0.6 + params.windSpeed);
      if (this.leavesCooldown <= 0) {
        this.leavesCooldown = 4.5 + Math.random() * 6.5;
        const treePt = this.pickNearbyTreePoint(params.listenerX, params.listenerY, params.map);
        this.engine.playSpatialAssetOrFallback(
          AUDIO_ASSETS.environment.leaves_rustle,
          {
            x: treePt.x,
            y: treePt.y,
            zHeight: 24,
            bus: 'environment',
            priority: 'low',
            volume: 0.22 + params.windSpeed * 0.25,
            pitchJitter: 0.1,
            maxDistance: 460,
            dedupeKey: 'env_leaves',
            dedupeMs: 2500,
          }
        );
      }
    }

    // 3. Residential Dog Barks (localized near residential houses)
    if (z.residential > 0.22 && params.stormIntensity < 0.65) {
      this.dogCooldown -= dt * (0.65 + z.residential * 0.9 + params.nightFactor * 0.45);
      if (this.dogCooldown <= 0) {
        this.dogCooldown = 8.0 + Math.random() * 11.0;
        const housePt = this.pickNearbyBuildingPoint(params.listenerX, params.listenerY, params.map, 'residential');
        this.engine.playSpatialAssetOrFallback(
          AUDIO_ASSETS.environment.dog_bark,
          {
            x: housePt.x,
            y: housePt.y,
            zHeight: 6,
            bus: 'environment',
            priority: 'low',
            volume: 0.34,
            pitchJitter: 0.14,
            refDistance: 95,
            maxDistance: 640,
            dedupeKey: 'env_dog',
            dedupeMs: 3500,
          },
          (aCtx, dest, _g, t0) => {
            [0, 0.2].forEach((off) => {
              const osc = aCtx.createOscillator();
              const f = aCtx.createBiquadFilter();
              const g = aCtx.createGain();
              osc.type = 'sawtooth';
              osc.frequency.setValueAtTime(340, t0 + off);
              osc.frequency.exponentialRampToValueAtTime(140, t0 + off + 0.11);
              f.type = 'bandpass';
              f.frequency.value = 540;
              g.gain.setValueAtTime(0.001, t0 + off);
              g.gain.linearRampToValueAtTime(0.11, t0 + off + 0.02);
              g.gain.exponentialRampToValueAtTime(0.001, t0 + off + 0.12);
              osc.connect(f).connect(g).connect(dest);
              osc.start(t0 + off);
              osc.stop(t0 + off + 0.13);
            });
            return { stop: () => {}, durationSec: 0.4 };
          }
        );
      }
    }

    // 4. Nighttime & Dusk Crickets
    if (params.nightFactor > 0.5 && isCalmDry) {
      this.cricketCooldown -= dt * (0.8 + z.park * 0.9 + z.residential * 0.4);
      if (this.cricketCooldown <= 0) {
        this.cricketCooldown = 2.6 + Math.random() * 4.5;
        const ang = Math.random() * Math.PI * 2;
        const dist = 80 + Math.random() * 190;
        this.engine.playSpatialAssetOrFallback(
          AUDIO_ASSETS.environment.crickets_night,
          {
            x: params.listenerX + Math.cos(ang) * dist,
            y: params.listenerY + Math.sin(ang) * dist,
            zHeight: 2,
            bus: 'environment',
            priority: 'low',
            volume: 0.25 + z.park * 0.2,
            pitchJitter: 0.08,
            maxDistance: 460,
            dedupeKey: 'env_cricket',
            dedupeMs: 1400,
          },
          (aCtx, dest, _g, t0) => {
            for (let i = 0; i < 4; i++) {
              const osc = aCtx.createOscillator();
              const g = aCtx.createGain();
              const s = t0 + i * 0.06;
              osc.type = 'sine';
              osc.frequency.setValueAtTime(4200, s);
              g.gain.setValueAtTime(0.001, s);
              g.gain.linearRampToValueAtTime(0.045, s + 0.01);
              g.gain.exponentialRampToValueAtTime(0.001, s + 0.045);
              osc.connect(g).connect(dest);
              osc.start(s);
              osc.stop(s + 0.05);
            }
            return { stop: () => {}, durationSec: 0.32 };
          }
        );
      }
    }

    // 5. Park children playing (daytime parks/plazas, dry)
    if (isDay && isCalmDry && z.park > 0.24) {
      this.kidsCooldown -= dt * z.park * 1.4;
      if (this.kidsCooldown <= 0) {
        this.kidsCooldown = 9.0 + Math.random() * 12.0;
        const parkPt = this.pickNearbyTreePoint(params.listenerX, params.listenerY, params.map);
        this.engine.playSpatialAssetOrFallback(AUDIO_ASSETS.pedestrians.kids_play, {
          x: parkPt.x,
          y: parkPt.y,
          zHeight: 8,
          bus: 'environment',
          priority: 'low',
          volume: 0.28,
          pitchJitter: 0.06,
          maxDistance: 480,
          dedupeKey: 'env_kids',
          dedupeMs: 5000,
        });
      }
    }

    // 6. Residential metallic gates / domestic sounds
    if (z.residential > 0.28 && !params.insideInterior) {
      this.domesticCooldown -= dt * z.residential;
      if (this.domesticCooldown <= 0) {
        this.domesticCooldown = 11.0 + Math.random() * 14.0;
        const housePt = this.pickNearbyBuildingPoint(params.listenerX, params.listenerY, params.map, 'residential');
        this.engine.playSpatialAssetOrFallback(AUDIO_ASSETS.buildings.gate_metallic, {
          x: housePt.x,
          y: housePt.y,
          zHeight: 8,
          bus: 'environment',
          priority: 'low',
          volume: 0.26,
          pitchJitter: 0.1,
          maxDistance: 420,
          dedupeKey: 'env_gate',
          dedupeMs: 5000,
        });
      }
    }

    // 7. Daytime Construction / Workshop Hammering near commercial/industrial buildings
    if (isDay && z.commercial > 0.22 && params.stormIntensity < 0.5) {
      this.constructionCooldown -= dt * z.commercial * 1.1;
      if (this.constructionCooldown <= 0) {
        this.constructionCooldown = 12.0 + Math.random() * 14.0;
        const comPt = this.pickNearbyBuildingPoint(params.listenerX, params.listenerY, params.map, 'commercial');
        this.engine.playSpatialAssetOrFallback(AUDIO_ASSETS.buildings.construction_hammer, {
          x: comPt.x,
          y: comPt.y,
          zHeight: 12,
          bus: 'environment',
          priority: 'low',
          volume: 0.25,
          pitchJitter: 0.12,
          maxDistance: 560,
          dedupeKey: 'env_construct',
          dedupeMs: 6000,
        });
      }
    }

    // 8. Commercial store bell chimes when strolling commercial districts during daytime
    if (isDay && z.commercial > 0.25 && !params.insideInterior) {
      this.shopChimeCooldown -= dt * z.commercial;
      if (this.shopChimeCooldown <= 0) {
        this.shopChimeCooldown = 9.0 + Math.random() * 11.0;
        const comPt = this.pickNearbyBuildingPoint(params.listenerX, params.listenerY, params.map, 'commercial');
        this.engine.playSpatialAssetOrFallback(AUDIO_ASSETS.buildings.shop_bell, {
          x: comPt.x,
          y: comPt.y,
          zHeight: 10,
          bus: 'environment',
          priority: 'low',
          volume: 0.24,
          pitchJitter: 0.05,
          maxDistance: 360,
          dedupeKey: 'env_shopbell',
          dedupeMs: 5000,
        });
      }
    }
  }

  private updatePositionalEmitters(
    lx: number,
    ly: number,
    map: CityMapData | null,
    insideInterior: boolean,
    now: number
  ): void {
    if (!map || this.emitterNodes.length < 3 || insideInterior) {
      for (const n of this.emitterNodes) n.gain.gain.setTargetAtTime(0, now, 0.2);
      return;
    }

    // Node 0: Nearest AC unit (commercial/public/highrise building)
    let bestComDist = 420;
    let bestComX = lx;
    let bestComY = ly;
    // Node 1: Nearest Workshop/Warehouse machinery hum
    let bestWorkDist = 460;
    let bestWorkX = lx;
    let bestWorkY = ly;

    const procB = map.proceduralWorld?.buildings;
    if (procB) {
      for (let i = 0; i < procB.length; i++) {
        const b = procB[i];
        const d = Math.hypot(b.x - lx, b.y - ly);
        if (d > 460) continue;
        if ((b.category === 'commercial' || b.category === 'highrise' || b.category === 'public') && d < bestComDist) {
          bestComDist = d;
          bestComX = b.x;
          bestComY = b.y;
        }
        if ((b.archetype === 'workshop' || b.archetype === 'warehouse' || b.archetype === 'gas_station') && d < bestWorkDist) {
          bestWorkDist = d;
          bestWorkX = b.x;
          bestWorkY = b.y;
        }
      }
    }

    const n0 = this.emitterNodes[0];
    this.engine.updatePannerPosition(n0.panner, bestComX, bestComY, 16);
    n0.gain.gain.setTargetAtTime(bestComDist < 380 ? 0.036 : 0, now, 0.25);

    const n1 = this.emitterNodes[1];
    this.engine.updatePannerPosition(n1.panner, bestWorkX, bestWorkY, 10);
    n1.gain.gain.setTargetAtTime(bestWorkDist < 420 ? 0.042 : 0, now, 0.25);

    // Node 2: Park fountain / plaza water feature
    let bestParkDist = 420;
    let bestParkX = lx;
    let bestParkY = ly;
    for (let i = 0; i < map.buildings.length; i++) {
      const b = map.buildings[i];
      if (b.kind !== 'park' && b.kind !== 'plaza') continue;
      const cx = b.x + b.w * 0.5;
      const cy = b.y + b.h * 0.5;
      const d = Math.hypot(cx - lx, cy - ly);
      if (d < bestParkDist) {
        bestParkDist = d;
        bestParkX = cx;
        bestParkY = cy;
      }
    }
    const n2 = this.emitterNodes[2];
    this.engine.updatePannerPosition(n2.panner, bestParkX, bestParkY, 6);
    n2.gain.gain.setTargetAtTime(bestParkDist < 360 ? 0.032 : 0, now, 0.3);
  }

  playThunder3D(distanceMeters: number, stormIntensity: number): void {
    const listener = this.engine.getListener();
    const ang = Math.random() * Math.PI * 2;
    const distPx = Math.max(120, Math.min(950, distanceMeters * 0.65));
    const sx = listener.x + Math.cos(ang) * distPx;
    const sy = listener.y + Math.sin(ang) * distPx;
    const close = distanceMeters < 480;
    const url = close ? AUDIO_ASSETS.weather.thunder_close : AUDIO_ASSETS.weather.thunder_distant;

    this.engine.playSpatialAssetOrFallback(
      url,
      {
        x: sx,
        y: sy,
        zHeight: 180,
        bus: 'environment',
        priority: 'high',
        volume: Math.min(1.0, 0.6 + stormIntensity * 0.4),
        refDistance: 280,
        maxDistance: 1600,
        rolloffFactor: 0.7,
        occlude: false,
        dedupeKey: 'weather_thunder',
        dedupeMs: 900,
      },
      (ctx, dest, _g, t0) => {
        const dur = close ? 1.9 : 2.9;
        const noise = this.engine.getPinkNoiseBuffer(dur);
        if (!noise) return { stop: () => {} };
        const src = ctx.createBufferSource();
        src.buffer = noise;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(close ? 680 : 280, t0);
        lp.frequency.exponentialRampToValueAtTime(55, t0 + dur);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, t0);
        g.gain.linearRampToValueAtTime(close ? 0.42 : 0.24, t0 + (close ? 0.05 : 0.22));
        g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
        src.connect(lp).connect(g).connect(dest);
        src.start(t0);
        return { stop: () => { try { src.stop(); } catch {} }, durationSec: dur };
      }
    );
  }

  private pickNearbyTreePoint(lx: number, ly: number, map: CityMapData | null): { x: number; y: number } {
    const veg = map?.proceduralWorld?.vegetation;
    if (veg && veg.length > 0) {
      const candidates: Array<{ x: number; y: number }> = [];
      for (let i = 0; i < veg.length; i++) {
        const v = veg[i];
        if (v.kind !== 'tree') continue;
        const d = Math.hypot(v.x - lx, v.y - ly);
        if (d > 50 && d < 360) {
          candidates.push({ x: v.x, y: v.y });
          if (candidates.length >= 12) break;
        }
      }
      if (candidates.length > 0) {
        return candidates[Math.floor(Math.random() * candidates.length)];
      }
    }
    const a = Math.random() * Math.PI * 2;
    const d = 110 + Math.random() * 190;
    return { x: lx + Math.cos(a) * d, y: ly + Math.sin(a) * d };
  }

  private pickNearbyBuildingPoint(
    lx: number,
    ly: number,
    map: CityMapData | null,
    targetCat: 'residential' | 'commercial'
  ): { x: number; y: number } {
    const procB = map?.proceduralWorld?.buildings;
    if (procB && procB.length > 0) {
      const candidates: Array<{ x: number; y: number }> = [];
      for (let i = 0; i < procB.length; i++) {
        const b = procB[i];
        const match =
          targetCat === 'residential'
            ? b.category === 'residential'
            : b.category === 'commercial' || b.category === 'highrise';
        if (!match) continue;
        const d = Math.hypot(b.x - lx, b.y - ly);
        if (d > 45 && d < 420) {
          candidates.push({ x: b.x, y: b.y });
          if (candidates.length >= 10) break;
        }
      }
      if (candidates.length > 0) {
        return candidates[Math.floor(Math.random() * candidates.length)];
      }
    }
    const a = Math.random() * Math.PI * 2;
    const d = 130 + Math.random() * 220;
    return { x: lx + Math.cos(a) * d, y: ly + Math.sin(a) * d };
  }

  dispose(): void {
    for (const e of this.emitterNodes) {
      try {
        e.src.stop();
      } catch {
        // ignore
      }
      e.src.disconnect();
      e.filter.disconnect();
      e.gain.disconnect();
      e.panner.disconnect();
    }
    this.emitterNodes = [];
    this.loopsBuilt = false;
  }
}
