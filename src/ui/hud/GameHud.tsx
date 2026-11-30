import {
  Ambulance,
  Eye,
  EyeOff,
  Navigation,
  PencilRuler,
  ShieldAlert,
  X,
} from 'lucide-react';
import type { HudSnapshot, WeaponId } from '../../engine/core/Types';
import type { MapPoiMarker } from '../map/PoiMapIcons';
import { MinimapCanvas } from '../minimap/MinimapCanvas';

interface GameHudProps {
  hud: HudSnapshot;
  pois?: MapPoiMarker[];
  toast: { text: string; tone: string } | null;
  onOpenMap: () => void;
  onClearGps: () => void;
  onReturnToEditor?: () => void;
  onSkipEmergencyHospital?: () => void;
}

function formatGpsDist(meters: number): string {
  return meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${meters} m`;
}

function WeaponHudIcon({ weapon }: { weapon: WeaponId }) {
  if (weapon === 'pistol') {
    return (
      <svg viewBox="0 0 36 36" className="h-9 w-9 text-slate-100 drop-shadow-[0_1px_2px_rgba(0,0,0,0.95)]" fill="currentColor" aria-hidden="true">
        <path d="M5 12h23v4.5h-9.5l-1.5 3.5h-4l-1 8H7.5l2.2-11.5H5V12Zm23.5 1h2.5v2.5h-2.5V13Z" />
      </svg>
    );
  }
  if (weapon === 'smg') {
    return (
      <svg viewBox="0 0 36 36" className="h-9 w-9 text-slate-100 drop-shadow-[0_1px_2px_rgba(0,0,0,0.95)]" fill="currentColor" aria-hidden="true">
        <path d="M4 13h22v4h-4l-1.2 10h-3.6l.8-10h-4.5l-1.5 7H8.5l1.3-7H4v-4Zm22.5 1.2h5.5v1.8h-5.5v-1.8ZM10 10.5h7v1.8h-7v-1.8Z" />
      </svg>
    );
  }
  if (weapon === 'shotgun') {
    return (
      <svg viewBox="0 0 36 36" className="h-9 w-9 text-slate-100 drop-shadow-[0_1px_2px_rgba(0,0,0,0.95)]" fill="currentColor" aria-hidden="true">
        <path d="M3 16.5l19-5.5 11-3.2.8 2.4-11 3.3-5.2 1.6 1.2 2.4-4.8 1.4-1.2-2.2-3.3 1-3 7.5H3.5l2.2-6.6-2.7.8v-2.9Z" />
      </svg>
    );
  }
  // Fists (default unarmed silhouette inspired by classic GTA HUD)
  return (
    <svg viewBox="0 0 36 36" className="h-9 w-9 text-slate-100 drop-shadow-[0_1px_2px_rgba(0,0,0,0.95)]" fill="currentColor" aria-hidden="true">
      <path d="M11 10.5a2.2 2.2 0 0 1 2.2-2.2c.7 0 1.3.3 1.7.8a2.3 2.3 0 0 1 3.7-.3 2.3 2.3 0 0 1 3.7.4 2.2 2.2 0 0 1 3.5 1.8v6.3c0 2.5-1.2 4.8-3.1 6.2l-.4 3.5h-9.2l-.5-3.2c-2.2-1.4-3.6-3.9-3.6-6.6v-2.2a2.2 2.2 0 0 1 2-2.2v-2.3Zm-1.2 6.8c0 1.4.7 2.8 1.9 3.6l1.3.9v-4.2a1.4 1.4 0 0 1 2.8 0v1.4h.9v-7a.8.8 0 0 0-1.6 0v3.2h-1.1V11a.8.8 0 0 0-1.6 0v4.3h-1.1v-2.5a.8.8 0 0 0-1.5 0v4.5Z" />
    </svg>
  );
}

function WantedStarIcon({ active, evading }: { active: boolean; evading: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={`h-4 w-4 drop-shadow-[0_1.5px_2px_rgba(0,0,0,0.95)] ${
        active
          ? evading
            ? 'text-amber-400 opacity-75 animate-pulse'
            : 'text-amber-400'
          : 'text-slate-900/80'
      }`}
      aria-hidden="true"
    >
      <path
        d="M12 2.2l2.92 5.92 6.53.95-4.72 4.6 1.11 6.5L12 17.1l-5.84 3.07 1.11-6.5-4.72-4.6 6.53-.95L12 2.2z"
        fill={active ? 'currentColor' : 'rgba(15, 23, 42, 0.55)'}
        stroke="#05070b"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const OUTLINE_TEXT = '[text-shadow:0_1.5px_2px_rgba(0,0,0,0.98),0_0_6px_rgba(0,0,0,0.85)]';

export function GameHud({
  hud,
  pois,
  toast,
  onOpenMap,
  onClearGps,
  onReturnToEditor,
  onSkipEmergencyHospital,
}: GameHudProps) {
  const healthRatio = Math.max(0, Math.min(1, hud.health / Math.max(1, hud.maxHealth)));
  const healthLow = hud.health <= 30;
  const gps = hud.gps;
  const police = hud.police;
  const timeText = hud.environment?.formattedTime ?? '12:00';

  return (
    <div className="fixed inset-0 z-20 pointer-events-none flex flex-col justify-between p-4">
      {/* Top Row: Clean Minimap (Left) | Active Mission (Center) | Classic GTA Status Cluster (Right) */}
      <div className="flex items-start justify-between gap-4">
        {/* Top-Left: Minimap + Subtle District Name + GPS (only when route active) */}
        <div className="flex flex-col gap-1.5 pointer-events-auto max-w-[210px]" data-ui-interactive="true">
          <MinimapCanvas
            playerPos={hud.playerPos}
            playerAngle={hud.playerAngle}
            dots={hud.minimapDots}
            objectiveDirectionAngle={hud.objectiveDirectionAngle}
            gps={gps}
            police={police}
            pois={pois}
            mapWidth={hud.mapWidth}
            mapHeight={hud.mapHeight}
            roadCenters={hud.mapRoadCenters}
            mapRoadLines={hud.mapRoadLines}
            onClick={onOpenMap}
          />

          <div className={`px-0.5 font-display text-sm font-bold tracking-wide text-slate-100 leading-tight truncate ${OUTLINE_TEXT}`}>
            {hud.districtName}
          </div>

          {gps?.active && gps.waypoint && (
            <div className="rounded border border-fuchsia-500/45 bg-[#0b0e15]/85 px-2.5 py-1.5 backdrop-blur-[2px]">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Navigation className="h-3 w-3 text-fuchsia-400 shrink-0" />
                  <span className="text-[11px] font-semibold text-slate-100 truncate">
                    {gps.waypoint.label ?? gps.waypoint.streetName ?? 'Destino GPS'}
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <span className="font-mono-tabular text-[11px] font-bold text-fuchsia-300">
                    {formatGpsDist(gps.remainingDistanceM)}
                  </span>
                  <button
                    type="button"
                    onClick={onClearGps}
                    title="Limpar rota GPS"
                    className="rounded p-0.5 text-slate-400 hover:text-fuchsia-300 cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              </div>
              {gps.nextInstruction && (
                <div className="mt-0.5 text-[10px] text-fuchsia-200/85 truncate">
                  {gps.offRoute ? 'Recalculando rota...' : gps.nextInstruction}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Top-Center: Active Mission Objective (only shown during an active mission) */}
        {hud.missionTitle && (
          <div className="max-w-md rounded border border-cyan-500/35 bg-[#0b0e15]/80 px-4 py-1.5 text-center backdrop-blur-[2px]">
            <div className="flex items-center justify-center gap-2.5 text-[11px] text-cyan-300 font-semibold">
              <span>{hud.missionTitle}</span>
              {hud.missionTimerSec !== null && (
                <>
                  <span aria-hidden="true">·</span>
                  <span
                    className={`font-mono-tabular font-bold ${
                      hud.missionTimerSec <= 15 ? 'text-red-400' : 'text-amber-300'
                    }`}
                  >
                    {hud.missionTimerSec}s
                  </span>
                </>
              )}
            </div>
            <div className="mt-0.5 flex items-center justify-center gap-2 text-xs text-slate-100">
              <span>{hud.missionObjective}</span>
              {hud.objectiveDirectionAngle !== null && hud.objectiveDistanceM !== null && (
                <span className="inline-flex items-center gap-1 font-mono-tabular text-[11px] text-cyan-300">
                  <svg
                    viewBox="0 0 16 16"
                    className="h-3 w-3"
                    style={{ transform: `rotate(${hud.objectiveDirectionAngle}rad)` }}
                  >
                    <path d="M2 8h9M8 4l4 4-4 4" stroke="currentColor" strokeWidth="2" fill="none" />
                  </svg>
                  {hud.objectiveDistanceM}m
                </span>
              )}
            </div>
          </div>
        )}

        {/* Top-Right: Clean GTA Status Cluster (Weapon, Clock, Health, Armor if >0, Money, Stars ONLY when wanted) */}
        <div className="flex flex-col items-end gap-1.5 select-none">
          <div className="flex items-start gap-2.5">
            {/* Weapon Slot Square */}
            <div className="relative flex h-[54px] w-[54px] items-center justify-center rounded-md border-2 border-black/85 bg-[#0b0e15]/75 shadow-[0_2px_8px_rgba(0,0,0,0.65)]">
              <WeaponHudIcon weapon={hud.activeWeapon} />
              {hud.activeWeaponAmmo >= 0 && (
                <span
                  className={`absolute bottom-0.5 right-1 font-mono-tabular text-[10px] font-extrabold text-slate-100 ${OUTLINE_TEXT}`}
                >
                  {hud.activeWeaponAmmo}
                </span>
              )}
            </div>

            {/* Clock + Health & Armor Bars */}
            <div className="flex flex-col items-end justify-between min-w-[116px] pt-0.5">
              <div
                className={`font-display text-[23px] font-extrabold leading-none tracking-wide text-slate-100 font-mono-tabular ${OUTLINE_TEXT}`}
              >
                {timeText}
              </div>

              {/* Health Bar */}
              <div
                className="mt-2 h-[11px] w-[114px] rounded-[2px] border-2 border-black/90 bg-[#3b0a0a]/90 overflow-hidden shadow-[0_1px_4px_rgba(0,0,0,0.75)]"
                aria-label={`Saúde ${hud.health} de ${hud.maxHealth}`}
              >
                <div
                  className={`h-full transition-transform duration-100 origin-left ${
                    healthLow ? 'bg-red-500 animate-pulse' : 'bg-[#dc2626]'
                  }`}
                  style={{ transform: `scaleX(${healthRatio})` }}
                />
              </div>

              {/* Armor Bar (only shown when equipped) */}
              {hud.armor > 0 && (
                <div
                  className="mt-1 h-[8px] w-[114px] rounded-[2px] border-2 border-black/90 bg-slate-900/90 overflow-hidden shadow-[0_1px_4px_rgba(0,0,0,0.75)]"
                  aria-label={`Colete ${hud.armor}`}
                >
                  <div
                    className="h-full bg-sky-300 transition-transform duration-100 origin-left"
                    style={{ transform: `scaleX(${Math.max(0, Math.min(1, hud.armor / 100))})` }}
                  />
                </div>
              )}
            </div>
          </div>

          {/* Cash */}
          <div
            className={`font-display text-[22px] font-extrabold leading-none tracking-wide text-[#4ade80] font-mono-tabular ${OUTLINE_TEXT}`}
          >
            ${Math.max(0, Math.round(hud.money)).toLocaleString('pt-BR')}
          </div>

          {/* Wanted Stars — ONLY shown while wanted */}
          {hud.wantedLevel > 0 && (
            <div className="mt-0.5 flex flex-col items-end gap-1">
              <div
                className="flex items-center gap-0.5"
                aria-label={`Procurado: ${hud.wantedLevel} de 6 estrelas`}
              >
                {[1, 2, 3, 4, 5, 6].map((star) => (
                  <WantedStarIcon
                    key={star}
                    active={star <= hud.wantedLevel}
                    evading={hud.isEvadingPolice}
                  />
                ))}
              </div>

              <div className="flex items-center gap-1.5 text-[10px] font-bold tracking-wider uppercase">
                <span
                  className={`inline-flex items-center gap-1 ${
                    hud.isEvadingPolice ? 'text-amber-300' : 'text-red-400'
                  } ${OUTLINE_TEXT}`}
                >
                  {hud.isEvadingPolice ? (
                    <>
                      <EyeOff className="h-3 w-3" />
                      BUSCA POLICIAL
                    </>
                  ) : (
                    <>
                      <Eye className="h-3 w-3" />
                      {police?.hasVisualContact ? 'PERSEGUIÇÃO' : 'PERDENDO CONTATO'}
                    </>
                  )}
                </span>
              </div>

              {hud.isEvadingPolice && (
                <div className="h-1 w-[114px] rounded-sm bg-black/75 border border-black/80 overflow-hidden">
                  <div
                    className="h-full bg-amber-400 transition-transform duration-100 origin-left"
                    style={{ transform: `scaleX(${hud.wantedCooldownRatio})` }}
                  />
                </div>
              )}
            </div>
          )}

          {/* Subtle witness indicator only during an active 190 call before stars trigger */}
          {hud.wantedLevel === 0 && (police?.pendingWitnessCalls ?? 0) > 0 && (
            <div className={`text-[10px] font-bold tracking-wide text-amber-300 ${OUTLINE_TEXT}`}>
              TESTEMUNHA LIGANDO 190
            </div>
          )}

          {/* Return to Map Editor button — only shown during Editor Playtest */}
          {hud.isPlaytest && onReturnToEditor && (
            <button
              type="button"
              onClick={onReturnToEditor}
              title="Voltar para o Editor de Mapas"
              className="pointer-events-auto mt-1 flex h-8 items-center gap-1.5 rounded border border-amber-400/80 bg-[#0d1017]/92 px-2.5 text-xs font-bold text-amber-300 hover:bg-amber-400 hover:text-slate-950 transition-colors cursor-pointer whitespace-nowrap"
              data-ui-interactive="true"
            >
              <PencilRuler className="h-3.5 w-3.5" />
              <span>Voltar ao Editor</span>
            </button>
          )}
        </div>
      </div>

      {/* Bottom Row: Contextual Alerts (Center) & Vehicle Telemetry (Right, only inside a vehicle) */}
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-[140px]" />

        <div className="flex flex-col items-center gap-2">
          {hud.playerDowned?.active && (
            <div
              className="w-88 rounded border border-red-500/70 bg-[#0d1017]/95 px-4 py-2.5 text-center pointer-events-auto"
              data-ui-interactive="true"
            >
              <div className="flex items-center justify-between gap-2 text-xs font-bold text-red-300">
                <span className="inline-flex items-center gap-1.5">
                  <Ambulance className="h-4 w-4 text-red-400" />
                  <span>{hud.playerDowned.stateLabel}</span>
                </span>
                {hud.playerDowned.unitCallsign && (
                  <span className="font-mono-tabular text-[11px] text-slate-300">
                    {hud.playerDowned.unitCallsign}
                  </span>
                )}
              </div>
              <div className="mt-1 flex items-center justify-between text-[11px] font-mono-tabular text-slate-400">
                <span>
                  {hud.playerDowned.etaSec !== null
                    ? `Previsão: ${hud.playerDowned.etaSec}s`
                    : 'Despachando viatura próxima'}
                </span>
                <span>
                  {Math.max(
                    0,
                    Math.ceil(hud.playerDowned.maxTimeoutSec - hud.playerDowned.elapsedSec)
                  )}
                  s limite
                </span>
              </div>
              <div className="mt-1.5 h-1 w-full rounded bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-red-500 transition-transform duration-100 origin-left"
                  style={{
                    transform: `scaleX(${Math.min(
                      1,
                      Math.max(
                        0,
                        hud.playerDowned.elapsedSec / Math.max(1, hud.playerDowned.maxTimeoutSec)
                      )
                    )})`,
                  }}
                />
              </div>
              {onSkipEmergencyHospital && (
                <button
                  type="button"
                  onClick={onSkipEmergencyHospital}
                  className="mt-2 w-full rounded border border-slate-700 bg-slate-900 px-3 py-1 text-[11px] font-semibold text-slate-200 hover:border-red-400 hover:text-red-200 transition-colors cursor-pointer"
                >
                  Ir para o Hospital Agora
                </button>
              )}
            </div>
          )}

          {police && (police.surrenderOrdered || police.arrestProgress > 0) && (
            <div className="w-80 rounded border border-red-500/80 bg-[#120b0f]/95 px-4 py-2 text-center">
              <div className="flex items-center justify-center gap-1.5 text-xs font-bold tracking-wide text-red-300">
                <ShieldAlert className="h-4 w-4 text-red-400" />
                <span>ABORDAGEM POLICIAL — [R] RENDER-SE</span>
              </div>
              <div className="mt-1.5 h-1.5 w-full rounded bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-amber-400 to-red-500 transition-transform duration-75 origin-left"
                  style={{ transform: `scaleX(${Math.min(1, Math.max(0, police.arrestProgress))})` }}
                />
              </div>
            </div>
          )}

          {toast && (
            <div
              className={`rounded border px-4 py-1.5 text-xs font-semibold tracking-wide bg-[#0d1017]/92 ${
                toast.tone === 'danger'
                  ? 'border-red-500/70 text-red-300'
                  : toast.tone === 'success'
                    ? 'border-emerald-500/70 text-emerald-300'
                    : toast.tone === 'warning'
                      ? 'border-amber-500/70 text-amber-300'
                      : 'border-slate-600 text-slate-100'
              }`}
            >
              {toast.text}
            </div>
          )}

          {police?.nearbyRobberyPrompt && (
            <div className="rounded border border-red-400/70 bg-[#0d1017]/92 px-4 py-1.5 text-xs font-semibold text-red-300">
              {police.nearbyRobberyPrompt}
            </div>
          )}

          {hud.nearbyInteractPrompt && (
            <div className="rounded border border-amber-400/70 bg-[#0d1017]/92 px-4 py-1.5 text-xs font-semibold text-amber-300">
              {hud.nearbyInteractPrompt}
            </div>
          )}
        </div>

        {/* Bottom-Right: Minimal Vehicle Speed & Condition (ONLY when driving) */}
        <div className="min-w-[164px] flex justify-end">
          {hud.inVehicle && hud.vehicleName && (
            <div className="flex flex-col items-end gap-1 select-none">
              <div className="flex items-baseline gap-2">
                <span className={`font-display text-sm font-bold text-slate-200 truncate max-w-[140px] ${OUTLINE_TEXT}`}>
                  {hud.vehicleName}
                </span>
                <span className={`font-mono-tabular text-lg font-extrabold text-amber-300 ${OUTLINE_TEXT}`}>
                  {hud.vehicleSpeedKmh} <span className="text-[10px] text-slate-300">KM/H</span>
                </span>
              </div>
              <div className="h-[5px] w-32 rounded-[2px] border border-black/85 bg-slate-900/85 overflow-hidden">
                <div
                  className={`h-full transition-transform duration-100 origin-left ${
                    hud.vehicleHealthPct < 35 ? 'bg-red-500' : 'bg-amber-400'
                  }`}
                  style={{ transform: `scaleX(${Math.max(0, Math.min(1, hud.vehicleHealthPct / 100))})` }}
                />
              </div>
              {hud.vehicleHasSiren && (
                <span
                  className={`text-[10px] font-mono-tabular font-bold ${
                    hud.vehicleSirenOn ? 'text-red-400 animate-pulse' : 'text-slate-400'
                  } ${OUTLINE_TEXT}`}
                >
                  [G] SIRENE {hud.vehicleSirenOn ? 'ON' : 'OFF'}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
