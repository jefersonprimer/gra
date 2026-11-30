import type { Vec2 } from '../../engine/core/Types';
import { STAR_LEVEL_PROFILES, type PoliceHudSnapshot } from './CrimeTypes';

export type WantedAreaMode = 'PURSUIT' | 'SEARCH';

export interface ResolvedWantedArea {
  wantedLevel: number;
  mode: WantedAreaMode;
  center: Vec2;
  radius: number;
  hasVisualContact: boolean;
  insideZone: boolean;
  remainingRatio: number;
}

/**
 * Resolves the active GTA 6-style wanted area for both PURSUIT and SEARCH phases.
 * Returns null when the player is not wanted.
 */
export function resolveWantedArea(
  police: PoliceHudSnapshot | undefined | null,
  playerPos: Vec2
): ResolvedWantedArea | null {
  if (!police || police.wantedLevel <= 0) return null;

  const level = Math.max(1, Math.min(6, Math.round(police.wantedLevel)));
  const profile = STAR_LEVEL_PROFILES[level] ?? STAR_LEVEL_PROFILES[1];
  const mode: WantedAreaMode = police.phase === 'SEARCH' ? 'SEARCH' : 'PURSUIT';

  const center: Vec2 =
    mode === 'SEARCH' && police.searchZone
      ? { x: police.searchZone.center.x, y: police.searchZone.center.y }
      : police.lastKnownPos
        ? { x: police.lastKnownPos.x, y: police.lastKnownPos.y }
        : { x: playerPos.x, y: playerPos.y };

  const radius =
    mode === 'SEARCH' && police.searchZone
      ? Math.max(120, police.searchZone.radius)
      : profile.searchRadius;

  const distToCenter = Math.hypot(playerPos.x - center.x, playerPos.y - center.y);
  const remainingRatio =
    mode === 'SEARCH' && police.searchZone && police.searchZone.durationSec > 0
      ? Math.max(0, Math.min(1, police.searchZone.remainingSec / police.searchZone.durationSec))
      : 1;

  return {
    wantedLevel: level,
    mode,
    center,
    radius,
    hasVisualContact: police.hasVisualContact,
    insideZone: distToCenter <= radius,
    remainingRatio,
  };
}

/**
 * Computes the current GTA-style red/blue siren mix ratio (0 = blue, 1 = red).
 */
export function getPoliceAlertMix(nowMs: number): number {
  const phase = (nowMs / 1000) * Math.PI * 2.4;
  return 0.5 + 0.5 * Math.sin(phase);
}

/**
 * Renders the GTA 6-inspired Wanted Area ("Área de Procurado") on the 148x148 minimap.
 * Drawn centered at (0, 0) where ctx has already translated to (size/2, size/2).
 */
export function renderWantedAreaOnMinimap(
  ctx: CanvasRenderingContext2D,
  area: ResolvedWantedArea | null,
  toMiniX: (wx: number) => number,
  toMiniY: (wy: number) => number,
  scale: number,
  size: number,
  nowMs: number
): void {
  if (!area) return;

  const half = size * 0.5;
  const cx = toMiniX(area.center.x);
  const cy = toMiniY(area.center.y);
  const r = area.radius * scale;
  const mix = getPoliceAlertMix(nowMs);
  const pulse = 0.5 + 0.5 * Math.sin((nowMs / 1000) * Math.PI * 1.6);

  ctx.save();

  if (area.mode === 'PURSUIT') {
    // Alternating red/blue tactical police lockdown zone (GTA 6 style)
    const redAlpha = 0.14 + mix * 0.12;
    const blueAlpha = 0.14 + (1 - mix) * 0.12;
    const grad = ctx.createRadialGradient(cx, cy, Math.max(4, r * 0.15), cx, cy, Math.max(8, r));
    grad.addColorStop(0, `rgba(239, 68, 68, ${redAlpha.toFixed(3)})`);
    grad.addColorStop(0.55, `rgba(59, 130, 246, ${blueAlpha.toFixed(3)})`);
    grad.addColorStop(1, `rgba(239, 68, 68, ${(0.22 + mix * 0.1).toFixed(3)})`);

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    // Outer perimeter stroke alternating red & blue arcs
    ctx.lineWidth = 2;
    ctx.strokeStyle = mix >= 0.5 ? 'rgba(248, 113, 113, 0.92)' : 'rgba(96, 165, 250, 0.92)';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    // Secondary opposing-phase dashed perimeter
    ctx.strokeStyle = mix >= 0.5 ? 'rgba(96, 165, 250, 0.85)' : 'rgba(248, 113, 113, 0.85)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 6]);
    ctx.lineDashOffset = -(nowMs * 0.015);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // If the wanted area exceeds the visible radar bounds, paint a subtle alert vignette at radar edges
    const edgeDist = Math.hypot(cx, cy);
    if (area.insideZone && r - edgeDist > half * 0.85) {
      const vig = ctx.createRadialGradient(0, 0, half * 0.52, 0, 0, half);
      vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
      vig.addColorStop(
        1,
        mix >= 0.5 ? 'rgba(239, 68, 68, 0.24)' : 'rgba(59, 130, 246, 0.24)'
      );
      ctx.fillStyle = vig;
      ctx.fillRect(-half, -half, size, size);
    }
  } else {
    // SEARCH phase: frozen LKP search perimeter — player must leave or stay hidden inside
    const grad = ctx.createRadialGradient(cx, cy, Math.max(4, r * 0.12), cx, cy, Math.max(8, r));
    grad.addColorStop(0, 'rgba(239, 68, 68, 0.18)');
    grad.addColorStop(0.75, 'rgba(245, 158, 11, 0.14)');
    grad.addColorStop(1, `rgba(245, 158, 11, ${(0.24 + pulse * 0.1).toFixed(3)})`);

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    // Expanding sonar sweep ring inside the search perimeter
    const sweepProgress = ((nowMs / 1000) * 0.45) % 1;
    const sweepR = Math.max(4, r * sweepProgress);
    ctx.strokeStyle = `rgba(251, 191, 36, ${((1 - sweepProgress) * 0.45).toFixed(3)})`;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.arc(cx, cy, sweepR, 0, Math.PI * 2);
    ctx.stroke();

    // Outer tactical dashed perimeter
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.92)';
    ctx.lineWidth = 1.75;
    ctx.setLineDash([5, 4]);
    ctx.lineDashOffset = -(nowMs * 0.012);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // If inside search zone & rim is off-radar, show subtle amber vignette + nearest exit chevron on radar edge
    const edgeDist = Math.hypot(cx, cy);
    if (area.insideZone && r - edgeDist > half * 0.85) {
      const vig = ctx.createRadialGradient(0, 0, half * 0.56, 0, 0, half);
      vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
      vig.addColorStop(1, `rgba(245, 158, 11, ${(0.16 + pulse * 0.08).toFixed(3)})`);
      ctx.fillStyle = vig;
      ctx.fillRect(-half, -half, size, size);
    }
  }

  ctx.restore();
}

/**
 * Renders the full GTA 6-style Wanted Area ("Área de Procurado") on the interactive WorldMapModal canvas.
 */
export function renderWantedAreaOnWorldMap(
  ctx: CanvasRenderingContext2D,
  area: ResolvedWantedArea | null,
  worldToScreen: (wx: number, wy: number) => Vec2,
  zoom: number,
  nowMs: number
): void {
  if (!area) return;

  const sc = worldToScreen(area.center.x, area.center.y);
  const sr = Math.max(18, area.radius * zoom);
  const mix = getPoliceAlertMix(nowMs);
  const pulse = 0.5 + 0.5 * Math.sin((nowMs / 1000) * Math.PI * 1.5);

  ctx.save();

  if (area.mode === 'PURSUIT') {
    const redAlpha = 0.13 + mix * 0.09;
    const blueAlpha = 0.13 + (1 - mix) * 0.09;
    const grad = ctx.createRadialGradient(sc.x, sc.y, Math.max(6, sr * 0.15), sc.x, sc.y, sr);
    grad.addColorStop(0, `rgba(239, 68, 68, ${redAlpha.toFixed(3)})`);
    grad.addColorStop(0.55, `rgba(59, 130, 246, ${blueAlpha.toFixed(3)})`);
    grad.addColorStop(1, `rgba(239, 68, 68, ${(0.22 + mix * 0.08).toFixed(3)})`);

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(sc.x, sc.y, sr, 0, Math.PI * 2);
    ctx.fill();

    // Soft outer halo
    ctx.strokeStyle = mix >= 0.5 ? 'rgba(239, 68, 68, 0.32)' : 'rgba(59, 130, 246, 0.32)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(sc.x, sc.y, sr, 0, Math.PI * 2);
    ctx.stroke();

    // Crisp alternating perimeter
    ctx.strokeStyle = mix >= 0.5 ? 'rgba(248, 113, 113, 0.95)' : 'rgba(96, 165, 250, 0.95)';
    ctx.lineWidth = 2.25;
    ctx.beginPath();
    ctx.arc(sc.x, sc.y, sr, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = mix >= 0.5 ? 'rgba(96, 165, 250, 0.9)' : 'rgba(248, 113, 113, 0.9)';
    ctx.lineWidth = 2;
    ctx.setLineDash([12, 10]);
    ctx.lineDashOffset = -(nowMs * 0.025);
    ctx.beginPath();
    ctx.arc(sc.x, sc.y, sr, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  } else {
    const grad = ctx.createRadialGradient(sc.x, sc.y, Math.max(6, sr * 0.12), sc.x, sc.y, sr);
    grad.addColorStop(0, 'rgba(239, 68, 68, 0.16)');
    grad.addColorStop(0.7, 'rgba(245, 158, 11, 0.13)');
    grad.addColorStop(1, `rgba(245, 158, 11, ${(0.22 + pulse * 0.08).toFixed(3)})`);

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(sc.x, sc.y, sr, 0, Math.PI * 2);
    ctx.fill();

    // Expanding sonar pulse inside search area
    const sweepProgress = ((nowMs / 1000) * 0.4) % 1;
    const sweepR = Math.max(8, sr * sweepProgress);
    ctx.strokeStyle = `rgba(251, 191, 36, ${((1 - sweepProgress) * 0.42).toFixed(3)})`;
    ctx.lineWidth = 1.75;
    ctx.beginPath();
    ctx.arc(sc.x, sc.y, sweepR, 0, Math.PI * 2);
    ctx.stroke();

    // Outer halo + crisp dashed perimeter
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.28)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(sc.x, sc.y, sr, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(251, 191, 36, 0.95)';
    ctx.lineWidth = 2.25;
    ctx.setLineDash([10, 7]);
    ctx.lineDashOffset = -(nowMs * 0.02);
    ctx.beginPath();
    ctx.arc(sc.x, sc.y, sr, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Subtle LKP center crosshair when in SEARCH mode
  if (area.mode === 'SEARCH') {
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.78)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(sc.x, sc.y, 7, 0, Math.PI * 2);
    ctx.moveTo(sc.x - 11, sc.y);
    ctx.lineTo(sc.x - 4, sc.y);
    ctx.moveTo(sc.x + 4, sc.y);
    ctx.lineTo(sc.x + 11, sc.y);
    ctx.moveTo(sc.x, sc.y - 11);
    ctx.lineTo(sc.x, sc.y - 4);
    ctx.moveTo(sc.x, sc.y + 4);
    ctx.lineTo(sc.x, sc.y + 11);
    ctx.stroke();
  }

  // Zone Badge Label above circle perimeter
  const label =
    area.mode === 'PURSUIT'
      ? `ÁREA DE PROCURADO · ${area.wantedLevel}★`
      : `ÁREA DE BUSCA POLICIAL · ${area.wantedLevel}★`;
  ctx.font = '700 11px "Plus Jakarta Sans", sans-serif';
  const tw = ctx.measureText(label).width + 18;
  const labelY = sc.y - sr - 16;
  ctx.fillStyle = 'rgba(13, 16, 23, 0.92)';
  ctx.fillRect(sc.x - tw * 0.5, labelY - 10, tw, 20);
  ctx.strokeStyle =
    area.mode === 'PURSUIT'
      ? mix >= 0.5
        ? 'rgba(248, 113, 113, 0.9)'
        : 'rgba(96, 165, 250, 0.9)'
      : 'rgba(251, 191, 36, 0.9)';
  ctx.lineWidth = 1.25;
  ctx.strokeRect(sc.x - tw * 0.5, labelY - 10, tw, 20);

  ctx.fillStyle = area.mode === 'PURSUIT' ? '#f8fafc' : '#fde047';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, sc.x, labelY);

  ctx.restore();
}
