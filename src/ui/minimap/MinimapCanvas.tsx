import { useEffect, useRef, useState } from 'react';
import type { MinimapEntityDot, Vec2 } from '../../engine/core/Types';
import type { GpsHudSnapshot } from '../../systems/gps/GpsTypes';
import { renderGpsOnMinimap } from '../../systems/gps/MinimapRouteRenderer';
import type { PoliceHudSnapshot } from '../../systems/police/CrimeTypes';
import {
  getPoliceAlertMix,
  renderWantedAreaOnMinimap,
  resolveWantedArea,
} from '../../systems/police/WantedMapRenderer';
import { drawGta6PoiIcon, type MapPoiMarker } from '../map/PoiMapIcons';

interface MinimapCanvasProps {
  playerPos: Vec2;
  playerAngle: number;
  dots: MinimapEntityDot[];
  objectiveDirectionAngle: number | null;
  gps?: GpsHudSnapshot;
  police?: PoliceHudSnapshot;
  pois?: MapPoiMarker[];
  mapWidth?: number;
  mapHeight?: number;
  roadCenters?: number[];
  mapRoadLines?: Array<Array<[number, number]>>;
  onClick?: () => void;
}

const DEFAULT_ROAD_CENTERS = [200, 600, 1000, 1400, 1800, 2200, 2600, 3000];
const DEFAULT_WORLD_SIZE = 3200;

export function MinimapCanvas({
  playerPos,
  playerAngle,
  dots,
  objectiveDirectionAngle,
  gps,
  police,
  pois,
  mapWidth = DEFAULT_WORLD_SIZE,
  mapHeight = DEFAULT_WORLD_SIZE,
  roadCenters,
  mapRoadLines,
  onClick,
}: MinimapCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [animNowMs, setAnimNowMs] = useState<number>(() => Date.now());
  const isWanted = (police?.wantedLevel ?? 0) > 0;

  // Smooth ~24fps animation tick only while wanted so red/blue siren & search perimeter pulse smoothly
  useEffect(() => {
    if (!isWanted) return;
    let rafId = 0;
    let lastTick = 0;
    const step = (ts: number) => {
      if (ts - lastTick >= 42) {
        lastTick = ts;
        setAnimNowMs(Date.now());
      }
      rafId = window.requestAnimationFrame(step);
    };
    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [isWanted]);

  const wantedArea = resolveWantedArea(police, playerPos);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = 148;
    const half = size / 2;
    const scale = 0.095; // ~1550px world span visible on radar

    ctx.clearRect(0, 0, size, size);

    // Radar background
    ctx.fillStyle = '#11151d';
    ctx.fillRect(0, 0, size, size);

    ctx.save();
    ctx.translate(half, half);

    // Draw city blocks & roads relative to player
    const toMiniX = (wx: number) => (wx - playerPos.x) * scale;
    const toMiniY = (wy: number) => (wy - playerPos.y) * scale;

    // World border box
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(toMiniX(0), toMiniY(0), mapWidth * scale, mapHeight * scale);

    // District divider crosshairs
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(toMiniX(mapWidth * 0.5), toMiniY(0));
    ctx.lineTo(toMiniX(mapWidth * 0.5), toMiniY(mapHeight));
    ctx.moveTo(toMiniX(0), toMiniY(mapHeight * 0.5));
    ctx.lineTo(toMiniX(mapWidth), toMiniY(mapHeight * 0.5));
    ctx.stroke();

    // Roads
    const activeRoads = roadCenters ?? DEFAULT_ROAD_CENTERS;
    if (activeRoads.length > 0) {
      ctx.strokeStyle = '#3f4756';
      ctx.lineWidth = 104 * scale;
      for (const rc of activeRoads) {
        const rx = toMiniX(rc);
        const ry = toMiniY(rc);
        ctx.beginPath();
        ctx.moveTo(rx, toMiniY(0));
        ctx.lineTo(rx, toMiniY(mapHeight));
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(toMiniX(0), ry);
        ctx.lineTo(toMiniX(mapWidth), ry);
        ctx.stroke();
      }
    } else if (mapRoadLines && mapRoadLines.length > 0) {
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = Math.max(2.5, 64 * scale);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const line of mapRoadLines) {
        if (line.length < 2) continue;
        ctx.beginPath();
        ctx.moveTo(toMiniX(line[0][0]), toMiniY(line[0][1]));
        for (let i = 1; i < line.length; i++) {
          ctx.lineTo(toMiniX(line[i][0]), toMiniY(line[i][1]));
        }
        ctx.stroke();
      }
    }

    // GTA 6-style Wanted Area (visible during both PURSUIT and SEARCH)
    renderWantedAreaOnMinimap(ctx, wantedArea, toMiniX, toMiniY, scale, size, animNowMs);

    // GPS Route & Waypoint Pin (drawn above roads & wanted zone, below POIs & entities)
    renderGpsOnMinimap(ctx, gps, playerPos, size, scale);

    // Nearby GTA 6-style Monochrome Black & White POIs
    if (pois && pois.length > 0) {
      const placed: Array<{ mx: number; my: number }> = [];
      const minSpacingSq = 14 * 14;
      const bound = half - 8;
      // Priority 1 landmarks first, then Priority 2 commercial POIs
      for (const tier of [1, 2] as const) {
        for (const poi of pois) {
          if (poi.priority !== tier) continue;
          const mx = toMiniX(poi.x);
          const my = toMiniY(poi.y);
          if (Math.abs(mx) > bound || Math.abs(my) > bound) continue;

          let overlaps = false;
          for (const prev of placed) {
            const dx = prev.mx - mx;
            const dy = prev.my - my;
            if (dx * dx + dy * dy < minSpacingSq) {
              overlaps = true;
              break;
            }
          }
          if (overlaps) continue;

          placed.push({ mx, my });
          drawGta6PoiIcon(ctx, poi.category, mx, my, tier === 1 ? 6.5 : 5.8, false);
        }
      }
    }

    // Entity & Mission Markers (police & emergency vehicles are concealed on radar)
    for (const d of dots) {
      if (d.kind === 'police' || d.kind === 'ambulance' || d.kind === 'fire_truck') continue;

      let mx = toMiniX(d.x);
      let my = toMiniY(d.y);
      const dist = Math.hypot(mx, my);
      const maxR = half - 8;
      if (dist > maxR && (d.kind === 'objective' || d.kind === 'target_vehicle')) {
        mx = (mx / dist) * maxR;
        my = (my / dist) * maxR;
      }

      if (d.kind === 'incident_medical') {
        ctx.strokeStyle = '#f87171';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(mx - 3.5, my);
        ctx.lineTo(mx + 3.5, my);
        ctx.moveTo(mx, my - 3.5);
        ctx.lineTo(mx, my + 3.5);
        ctx.stroke();
      } else if (d.kind === 'incident_fire') {
        ctx.fillStyle = '#f97316';
        ctx.beginPath();
        ctx.arc(mx, my, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(mx, my, 1.8, 0, Math.PI * 2);
        ctx.fill();
      } else if (d.kind === 'incident_police') {
        ctx.strokeStyle = '#60a5fa';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(mx, my, 4.2, 0, Math.PI * 2);
        ctx.stroke();
      } else if (d.kind === 'roadblock') {
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(mx - 3.5, my - 3.5);
        ctx.lineTo(mx + 3.5, my + 3.5);
        ctx.moveTo(mx + 3.5, my - 3.5);
        ctx.lineTo(mx - 3.5, my + 3.5);
        ctx.stroke();
      } else if (d.kind === 'last_known') {
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(mx, my, 4.5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.arc(mx, my, 2, 0, Math.PI * 2);
        ctx.fill();
      } else if (d.kind === 'mission_start') {
        ctx.fillStyle = '#facc15';
        ctx.beginPath();
        ctx.arc(mx, my, 4, 0, Math.PI * 2);
        ctx.fill();
      } else if (d.kind === 'objective') {
        ctx.fillStyle = '#22d3ee';
        ctx.beginPath();
        ctx.arc(mx, my, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1;
        ctx.stroke();
      } else if (d.kind === 'target_vehicle') {
        ctx.fillStyle = '#f97316';
        ctx.beginPath();
        ctx.arc(mx, my, 4, 0, Math.PI * 2);
        ctx.fill();
      } else if (d.kind === 'enemy') {
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.arc(mx, my, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Objective rim directional pointer
    if (objectiveDirectionAngle !== null) {
      const px = Math.cos(objectiveDirectionAngle) * (half - 7);
      const py = Math.sin(objectiveDirectionAngle) * (half - 7);
      ctx.fillStyle = '#22d3ee';
      ctx.beginPath();
      ctx.arc(px, py, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Player Directional Arrow at Center
    ctx.rotate(playerAngle);
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.moveTo(6, 0);
    ctx.lineTo(-4, -4);
    ctx.lineTo(-2, 0);
    ctx.lineTo(-4, 4);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }, [
    playerPos,
    playerAngle,
    dots,
    objectiveDirectionAngle,
    gps,
    wantedArea,
    pois,
    animNowMs,
    mapWidth,
    mapHeight,
    roadCenters,
    mapRoadLines,
  ]);

  const alertMix = getPoliceAlertMix(animNowMs);
  const frameBorderClass = !wantedArea
    ? 'border-slate-700/90'
    : wantedArea.mode === 'PURSUIT'
      ? alertMix >= 0.5
        ? 'border-red-500 shadow-[0_0_12px_rgba(239,68,68,0.45)]'
        : 'border-sky-500 shadow-[0_0_12px_rgba(59,130,246,0.45)]'
      : 'border-amber-400/95 shadow-[0_0_10px_rgba(245,158,11,0.32)]';

  return (
    <div className="relative w-[148px] h-[148px] shrink-0">
      <canvas
        ref={canvasRef}
        width={148}
        height={148}
        onClick={onClick}
        title={onClick ? 'Abrir Mapa & GPS (M)' : undefined}
        className={`block w-[148px] h-[148px] rounded border-2 bg-[#11151d] transition-colors ${frameBorderClass} ${
          onClick ? 'cursor-pointer hover:border-fuchsia-400/80' : ''
        }`}
      />
      {wantedArea && (
        <div
          className={`pointer-events-none absolute inset-x-1 bottom-1 flex items-center justify-between rounded px-1.5 py-0.5 text-[9px] font-bold tracking-wider uppercase ${
            wantedArea.mode === 'PURSUIT'
              ? alertMix >= 0.5
                ? 'bg-red-950/90 text-red-200 border border-red-500/70'
                : 'bg-sky-950/90 text-sky-200 border border-sky-500/70'
              : 'bg-amber-950/90 text-amber-200 border border-amber-400/70'
          }`}
        >
          <span className="truncate">
            {wantedArea.mode === 'PURSUIT'
              ? 'ÁREA PROCURADA'
              : wantedArea.insideZone
                ? 'BUSCA · DENTRO'
                : 'BUSCA · FORA'}
          </span>
          <span className="font-mono-tabular shrink-0">{wantedArea.wantedLevel}★</span>
        </div>
      )}
    </div>
  );
}
