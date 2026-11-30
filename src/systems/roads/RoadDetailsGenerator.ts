import type { IntersectionHub } from './IntersectionGenerator';
import {
  createSeededRng,
  type PreparedRoad,
  type RoadGenerationConfig,
  type RoadRenderLod,
} from './RoadConfig';
import { samplePolylineAt } from './RoadGeometryGenerator';

export type RoadDetailKind =
  | 'crack'
  | 'patch'
  | 'oil_stain'
  | 'manhole'
  | 'storm_drain'
  | 'speed_bump';

export interface RoadDetailItem {
  id: string;
  kind: RoadDetailKind;
  x: number;
  y: number;
  angle: number;
  width: number;
  length: number;
  intensity: number;
  branches?: Array<Array<[number, number]>>;
}

/**
 * Generates deterministic surface cracks, bitumen patches, oil stains, cast-iron storm drains,
 * round manhole inspection lids, and speed bumps anchored permanently to world coordinates.
 */
export function generateRoadDetailsForNetwork(
  roads: PreparedRoad[],
  hubs: IntersectionHub[],
  config: RoadGenerationConfig
): RoadDetailItem[] {
  const details: RoadDetailItem[] = [];
  let seq = 1;

  // Spatial bucket lookup for intersection hubs so drains & speed bumps stay clear of crosswalks
  const hubGrid = new Map<string, IntersectionHub[]>();
  const HUB_CELL = 160;
  for (const h of hubs) {
    const k = `${Math.floor(h.x / HUB_CELL)},${Math.floor(h.y / HUB_CELL)}`;
    let arr = hubGrid.get(k);
    if (!arr) {
      arr = [];
      hubGrid.set(k, arr);
    }
    arr.push(h);
  }
  const isNearHub = (px: number, py: number, extraMargin: number): boolean => {
    const cx = Math.floor(px / HUB_CELL);
    const cy = Math.floor(py / HUB_CELL);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const list = hubGrid.get(`${cx + dx},${cy + dy}`);
        if (!list) continue;
        for (const h of list) {
          const r = h.radius + extraMargin;
          if (Math.hypot(px - h.x, py - h.y) < r) return true;
        }
      }
    }
    return false;
  };

  for (const road of roads) {
    if (!road.isDrivable) continue;
    const isUnpaved = road.surfaceStyle === 'unpaved' || road.surfaceStyle === 'dirt';
    const rng = createSeededRng(road.seed);

    for (const poly of road.polylines) {
      const totalLen = poly.totalLength;
      if (totalLen < 32) continue;

      // 1. Storm drains (bueiros) tucked along curb gutters on paved streets
      if (road.hasCurb && !isUnpaved && config.drainFrequency > 0.05) {
        const drainSpacing = Math.max(95, 260 - config.drainFrequency * 145);
        for (let d = 55 + rng() * 45; d < totalLen - 45; d += drainSpacing) {
          const side = rng() > 0.5 ? 1 : -1;
          const s = samplePolylineAt(poly, d, side * (road.halfWidth - 3.5));
          if (isNearHub(s.x, s.y, 18)) continue;
          details.push({
            id: `det_${seq++}`,
            kind: 'storm_drain',
            x: s.x,
            y: s.y,
            angle: Math.atan2(s.ty, s.tx),
            width: 5.2,
            length: 11,
            intensity: 1,
          });
        }
      }

      // 2. Round cast-iron inspection manhole covers (tampas de inspeção)
      if (!isUnpaved && config.drainFrequency > 0.08 && road.widthPixels >= 28) {
        const manholeSpacing = Math.max(120, 320 - config.drainFrequency * 170);
        for (let d = 70 + rng() * 65; d < totalLen - 55; d += manholeSpacing) {
          const lat = (rng() - 0.5) * Math.max(6, road.widthPixels * 0.42);
          const s = samplePolylineAt(poly, d, lat);
          if (isNearHub(s.x, s.y, 14)) continue;
          details.push({
            id: `det_${seq++}`,
            kind: 'manhole',
            x: s.x,
            y: s.y,
            angle: rng() * Math.PI * 2,
            width: 8.5,
            length: 8.5,
            intensity: 0.8 + rng() * 0.2,
          });
        }
      }

      // 3. Bitumen repair patches & dark oil drips
      if (!isUnpaved && config.stainDensity > 0.05) {
        const stainSpacing = Math.max(85, 260 - config.stainDensity * 155);
        for (let d = 35 + rng() * 50; d < totalLen - 35; d += stainSpacing) {
          const lat = (rng() - 0.5) * (road.widthPixels * 0.65);
          const s = samplePolylineAt(poly, d, lat);
          const isPatch = rng() < 0.42 && road.surfaceStyle === 'aged_asphalt';
          details.push({
            id: `det_${seq++}`,
            kind: isPatch ? 'patch' : 'oil_stain',
            x: s.x,
            y: s.y,
            angle: Math.atan2(s.ty, s.tx) + (rng() - 0.5) * 0.35,
            width: isPatch ? 10 + rng() * 14 : 6 + rng() * 9,
            length: isPatch ? 14 + rng() * 20 : 8 + rng() * 14,
            intensity: (0.4 + rng() * 0.5) * (0.4 + config.stainDensity * 0.6),
          });
        }
      }

      // 4. Asphalt branching cracks (local surface fissures)
      if (!isUnpaved && config.crackIntensity > 0.08) {
        const crackBoost = road.surfaceStyle === 'aged_asphalt' ? 1.25 : 0.7;
        const crackSpacing = Math.max(70, (250 - config.crackIntensity * 165) / crackBoost);
        for (let d = 30 + rng() * 55; d < totalLen - 30; d += crackSpacing) {
          const lat = (rng() - 0.5) * (road.widthPixels * 0.72);
          const s = samplePolylineAt(poly, d, lat);
          const baseAng = Math.atan2(s.ty, s.tx) + (rng() - 0.5) * 2.4;
          const segs = 4 + Math.floor(rng() * 4);
          const mainPts: Array<[number, number]> = [[0, 0]];
          let cx = 0;
          let cy = 0;
          let a = 0;
          for (let k = 0; k < segs; k++) {
            a += (rng() - 0.5) * 0.95;
            const len = 4 + rng() * 6;
            cx += Math.cos(a) * len;
            cy += Math.sin(a) * len;
            mainPts.push([cx, cy]);
          }
          const branches: Array<Array<[number, number]>> = [mainPts];
          if (rng() < 0.65 && mainPts.length >= 3) {
            const origin = mainPts[Math.floor(mainPts.length * 0.5)];
            const sub: Array<[number, number]> = [[origin[0], origin[1]]];
            let bx = origin[0];
            let by = origin[1];
            let ba = (rng() > 0.5 ? 1 : -1) * (0.65 + rng() * 0.7);
            for (let k = 0; k < 2; k++) {
              bx += Math.cos(ba) * (4 + rng() * 4);
              by += Math.sin(ba) * (4 + rng() * 4);
              sub.push([bx, by]);
              ba += (rng() - 0.5) * 0.6;
            }
            branches.push(sub);
          }
          details.push({
            id: `det_${seq++}`,
            kind: 'crack',
            x: s.x,
            y: s.y,
            angle: baseAng,
            width: 1,
            length: 18,
            intensity: Math.min(1, 0.35 + config.crackIntensity * 0.65),
            branches,
          });
        }
      }

      // 5. Speed bumps (lombadas) on explicit traffic_calming roads or residential mid-blocks
      if (config.showSpeedBumps && !isUnpaved && (road.speedBumpCount > 0 || (road.category === 'local' && totalLen > 240 && config.markingDensity >= 0.6 && rng() < 0.25))) {
        const count = Math.max(1, Math.min(4, road.speedBumpCount || 1));
        for (let b = 0; b < count; b++) {
          const d = ((b + 1) / (count + 1)) * totalLen;
          if (d < 48 || d > totalLen - 48) continue;
          const s = samplePolylineAt(poly, d, 0);
          if (isNearHub(s.x, s.y, 24)) continue;
          details.push({
            id: `det_${seq++}`,
            kind: 'speed_bump',
            x: s.x,
            y: s.y,
            angle: Math.atan2(s.ty, s.tx),
            width: Math.max(20, road.widthPixels - 5),
            length: 7,
            intensity: 1,
          });
        }
      }
    }
  }

  return details;
}

/**
 * Renders subtle longitudinal tire wear tracks along lanes before cracks & markings.
 */
export function renderRoadTireWearTracks(
  ctx: CanvasRenderingContext2D,
  roads: PreparedRoad[],
  config: RoadGenerationConfig,
  lod: RoadRenderLod
): void {
  if (lod === 'overview' || config.wearIntensity < 0.1) return;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const road of roads) {
    if (!road.isDrivable || road.widthPixels < 32) continue;
    const isUnpaved = road.surfaceStyle === 'unpaved' || road.surfaceStyle === 'dirt';
    const alpha = (isUnpaved ? 0.24 : 0.19) * config.wearIntensity;
    ctx.strokeStyle = isUnpaved
      ? `rgba(42, 28, 18, ${alpha.toFixed(3)})`
      : `rgba(8, 10, 14, ${alpha.toFixed(3)})`;
    ctx.lineWidth = Math.max(5.5, road.widthPixels * 0.19);

    for (const poly of road.polylines) {
      const pts = poly.points;
      if (pts.length < 2) continue;

      const trackOffsets = road.oneway
        ? [-road.halfWidth * 0.22, road.halfWidth * 0.22]
        : [-road.halfWidth * 0.45, road.halfWidth * 0.45];

      for (const off of trackOffsets) {
        ctx.beginPath();
        for (let i = 0; i < pts.length; i++) {
          let nx: number;
          let ny: number;
          let adj = 1;
          if (i === 0) {
            nx = poly.segDirs[0].nx;
            ny = poly.segDirs[0].ny;
          } else if (i === pts.length - 1) {
            const lastDir = poly.segDirs[poly.segDirs.length - 1];
            nx = lastDir.nx;
            ny = lastDir.ny;
          } else {
            const sPrev = poly.segDirs[i - 1];
            const sNext = poly.segDirs[i];
            nx = sPrev.nx + sNext.nx;
            ny = sPrev.ny + sNext.ny;
            const nLen = Math.hypot(nx, ny) || 1;
            nx /= nLen;
            ny /= nLen;
            const dot = Math.max(0.45, sPrev.nx * nx + sPrev.ny * ny);
            adj = Math.min(1.8, 1 / dot);
          }
          const px = pts[i][0] + nx * off * adj;
          const py = pts[i][1] + ny * off * adj;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
    }
  }

  ctx.restore();
}

/**
 * Renders surface details overlapping the active chunk rectangle (cracks, stains, manholes, drains, speed bumps).
 */
export function renderRoadDetailsInChunk(
  ctx: CanvasRenderingContext2D,
  details: RoadDetailItem[],
  lod: RoadRenderLod
): void {
  if (lod === 'overview' || details.length === 0) return;

  ctx.save();
  for (const det of details) {
    ctx.save();
    ctx.translate(det.x, det.y);
    ctx.rotate(det.angle);

    if (det.kind === 'patch') {
      ctx.fillStyle = `rgba(19, 22, 29, ${(0.45 * det.intensity).toFixed(2)})`;
      ctx.fillRect(-det.length * 0.5, -det.width * 0.5, det.length, det.width);
      ctx.strokeStyle = 'rgba(8, 10, 14, 0.42)';
      ctx.lineWidth = 1;
      ctx.strokeRect(-det.length * 0.5, -det.width * 0.5, det.length, det.width);
    } else if (det.kind === 'oil_stain') {
      const r = Math.max(det.width, det.length) * 0.55;
      const g = ctx.createRadialGradient(0, 0, 1, 0, 0, r);
      g.addColorStop(0, `rgba(9, 11, 16, ${(0.34 * det.intensity).toFixed(2)})`);
      g.addColorStop(1, 'rgba(9, 11, 16, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(0, 0, det.length * 0.55, det.width * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
    } else if (det.kind === 'crack' && lod === 'high' && det.branches) {
      ctx.strokeStyle = `rgba(9, 11, 16, ${(0.55 * det.intensity).toFixed(2)})`;
      ctx.lineWidth = 1.05;
      for (const b of det.branches) {
        if (b.length < 2) continue;
        ctx.beginPath();
        ctx.moveTo(b[0][0], b[0][1]);
        for (let i = 1; i < b.length; i++) {
          ctx.lineTo(b[i][0], b[i][1]);
        }
        ctx.stroke();
      }
    } else if (det.kind === 'storm_drain' && lod === 'high') {
      // Cast-iron rectangular curb drain grate
      ctx.fillStyle = '#181d25';
      ctx.fillRect(-det.length * 0.5, -det.width * 0.5, det.length, det.width);
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 0.85;
      ctx.strokeRect(-det.length * 0.5, -det.width * 0.5, det.length, det.width);
      ctx.strokeStyle = '#090c10';
      ctx.lineWidth = 1;
      for (let gx = -det.length * 0.32; gx <= det.length * 0.34; gx += 2.2) {
        ctx.beginPath();
        ctx.moveTo(gx, -det.width * 0.35);
        ctx.lineTo(gx, det.width * 0.35);
        ctx.stroke();
      }
    } else if (det.kind === 'manhole' && lod === 'high') {
      // Round cast-iron inspection manhole cover with rim & cross relief
      const r = det.width * 0.5;
      ctx.fillStyle = '#363d48';
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#141820';
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.65, 0, Math.PI * 2);
      ctx.moveTo(-r * 0.5, 0);
      ctx.lineTo(r * 0.5, 0);
      ctx.moveTo(0, -r * 0.5);
      ctx.lineTo(0, r * 0.5);
      ctx.stroke();
    } else if (det.kind === 'speed_bump') {
      // 2.5D raised speed bump (lombada) with alternating yellow/charcoal diagonal bars
      const halfW = det.width * 0.5;
      const halfL = det.length * 0.5;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
      ctx.fillRect(-halfL + 1.5, -halfW + 1, det.length, det.width);
      ctx.fillStyle = '#1e242d';
      ctx.fillRect(-halfL, -halfW, det.length, det.width);
      ctx.fillStyle = '#eab308';
      for (let y = -halfW + 1; y < halfW - 3; y += 8) {
        ctx.fillRect(-halfL + 0.8, y, det.length - 1.6, 4);
      }
    }

    ctx.restore();
  }
  ctx.restore();
}
