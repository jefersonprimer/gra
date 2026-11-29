import { useEffect, useRef } from 'react';
import type { MinimapEntityDot, Vec2 } from '../../engine/core/Types';
import type { GpsHudSnapshot } from '../../systems/gps/GpsTypes';
import { renderGpsOnMinimap } from '../../systems/gps/MinimapRouteRenderer';
import type { PoliceHudSnapshot } from '../../systems/police/CrimeTypes';

interface MinimapCanvasProps {
  playerPos: Vec2;
  playerAngle: number;
  dots: MinimapEntityDot[];
  objectiveDirectionAngle: number | null;
  gps?: GpsHudSnapshot;
  police?: PoliceHudSnapshot;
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
  mapWidth = DEFAULT_WORLD_SIZE,
  mapHeight = DEFAULT_WORLD_SIZE,
  roadCenters,
  mapRoadLines,
  onClick,
}: MinimapCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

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

    // Police Search Area circle when visual contact is lost
    if (police && police.wantedLevel > 0 && police.phase === 'SEARCH' && police.searchZone) {
      const sz = police.searchZone;
      const sx = toMiniX(sz.center.x);
      const sy = toMiniY(sz.center.y);
      const sr = sz.radius * scale;
      ctx.save();
      ctx.fillStyle = 'rgba(239, 68, 68, 0.16)';
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // GPS Route & Waypoint Pin (drawn above roads, below entities & player arrow)
    renderGpsOnMinimap(ctx, gps, playerPos, size, scale);

    // Entity & Mission Markers (clamped near radar rim if off-screen)
    for (const d of dots) {
      let mx = toMiniX(d.x);
      let my = toMiniY(d.y);
      const dist = Math.hypot(mx, my);
      const maxR = half - 8;
      if (dist > maxR && (d.kind === 'objective' || d.kind === 'target_vehicle')) {
        mx = (mx / dist) * maxR;
        my = (my / dist) * maxR;
      }

      if (d.kind === 'police') {
        ctx.fillStyle = '#3b82f6';
        ctx.fillRect(mx - 3, my - 2.5, 3, 5);
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(mx, my - 2.5, 3, 5);
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 0.7;
        ctx.strokeRect(mx - 3, my - 2.5, 6, 5);
      } else if (d.kind === 'ambulance') {
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(mx - 3, my - 2.5, 6, 5);
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(mx - 1, my - 2, 2, 4);
      } else if (d.kind === 'fire_truck') {
        ctx.fillStyle = '#dc2626';
        ctx.fillRect(mx - 3.5, my - 2.5, 7, 5);
        ctx.fillStyle = '#facc15';
        ctx.fillRect(mx - 1.5, my - 1.5, 3, 3);
      } else if (d.kind === 'incident_medical') {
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
  }, [playerPos, playerAngle, dots, objectiveDirectionAngle, gps, police, mapWidth, mapHeight, roadCenters, mapRoadLines]);

  return (
    <canvas
      ref={canvasRef}
      width={148}
      height={148}
      onClick={onClick}
      title={onClick ? 'Abrir Mapa & GPS (M)' : undefined}
      className={`block w-[148px] h-[148px] rounded border border-slate-700/90 bg-[#11151d] ${
        onClick ? 'cursor-pointer hover:border-fuchsia-400/80 transition-colors' : ''
      }`}
    />
  );
}
