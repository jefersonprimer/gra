import {
  Ambulance,
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  Eye,
  EyeOff,
  Map,
  Moon,
  Navigation,
  Pause,
  PencilRuler,
  Radio,
  ShieldAlert,
  Star,
  Sun,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { HudSnapshot } from '../../engine/core/Types';
import { MinimapCanvas } from '../minimap/MinimapCanvas';

interface GameHudProps {
  hud: HudSnapshot;
  muted: boolean;
  toast: { text: string; tone: string } | null;
  onPause: () => void;
  onToggleMute: () => void;
  onOpenMap: () => void;
  onClearGps: () => void;
  onReturnToEditor?: () => void;
  onSkipEmergencyHospital?: () => void;
}

function formatGpsDist(meters: number): string {
  return meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${meters} m`;
}

export function GameHud({
  hud,
  muted,
  toast,
  onPause,
  onToggleMute,
  onOpenMap,
  onClearGps,
  onReturnToEditor,
  onSkipEmergencyHospital,
}: GameHudProps) {
  const healthLow = hud.health <= 30;
  const gps = hud.gps;
  const police = hud.police;

  return (
    <div className="fixed inset-0 z-20 pointer-events-none flex flex-col justify-between p-4">
      {/* Top Row: Minimap (Left) | Mission Tracker (Center) | Stats & Controls (Right) */}
      <div className="flex items-start justify-between gap-4">
        {/* Top-Left: Minimap + District Name + GPS Bar */}
        <div className="flex flex-col gap-1.5 pointer-events-auto max-w-[230px]" data-ui-interactive="true">
          <div className="flex items-start gap-1.5">
            <MinimapCanvas
              playerPos={hud.playerPos}
              playerAngle={hud.playerAngle}
              dots={hud.minimapDots}
              objectiveDirectionAngle={hud.objectiveDirectionAngle}
              gps={gps}
              police={police}
              mapWidth={hud.mapWidth}
              mapHeight={hud.mapHeight}
              roadCenters={hud.mapRoadCenters}
              mapRoadLines={hud.mapRoadLines}
              onClick={onOpenMap}
            />
            <button
              type="button"
              onClick={onOpenMap}
              title="Abrir Mapa Completo & GPS (M)"
              className="flex flex-col items-center justify-center gap-1 rounded border border-slate-700/90 bg-[#0d1017]/92 px-2 py-2 text-[10px] font-semibold text-slate-200 hover:border-fuchsia-400 hover:text-fuchsia-300 transition-colors cursor-pointer"
            >
              <Map className="h-4 w-4 text-fuchsia-400" />
              <span className="font-mono-tabular">M</span>
            </button>
          </div>

          <div className="px-2.5 py-1 rounded border border-slate-700/80 bg-[#0d1017]/90">
            <div className="font-display text-sm font-bold tracking-wide text-amber-300 leading-tight truncate">
              {hud.districtName}
            </div>
            {hud.environment && (
              <div className="mt-0.5 flex items-center justify-between gap-2 border-t border-slate-800/80 pt-0.5 text-[11px] text-slate-300">
                <span className="font-mono-tabular font-bold text-slate-100">
                  {hud.environment.formattedTime}
                </span>
                <span className="inline-flex items-center gap-1 truncate text-[10px] text-slate-300">
                  {hud.environment.weather === 'storm' ? (
                    <CloudLightning className="h-3 w-3 text-indigo-300 shrink-0" />
                  ) : hud.environment.weather.includes('rain') ? (
                    <CloudRain className="h-3 w-3 text-sky-300 shrink-0" />
                  ) : hud.environment.weather.includes('fog') ? (
                    <CloudFog className="h-3 w-3 text-slate-300 shrink-0" />
                  ) : hud.environment.weather === 'cloudy' ||
                    hud.environment.weather === 'partly_cloudy' ? (
                    <Cloud className="h-3 w-3 text-slate-300 shrink-0" />
                  ) : hud.environment.nightFactor > 0.55 ? (
                    <Moon className="h-3 w-3 text-sky-200 shrink-0" />
                  ) : (
                    <Sun className="h-3 w-3 text-amber-300 shrink-0" />
                  )}
                  <span className="truncate">{hud.environment.weatherLabel}</span>
                </span>
              </div>
            )}
          </div>

          {gps?.active && gps.waypoint && (
            <div className="rounded border border-fuchsia-500/50 bg-[#0d1017]/92 px-2.5 py-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Navigation className="h-3.5 w-3.5 text-fuchsia-400 shrink-0" />
                  <span className="text-xs font-semibold text-slate-100 truncate">
                    {gps.waypoint.label ?? gps.waypoint.streetName ?? 'Destino GPS'}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="font-mono-tabular text-xs font-bold text-fuchsia-300">
                    {formatGpsDist(gps.remainingDistanceM)}
                  </span>
                  <button
                    type="button"
                    onClick={onClearGps}
                    title="Limpar rota GPS"
                    className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-fuchsia-300 cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              </div>
              {gps.nextInstruction && (
                <div className="mt-0.5 text-[11px] text-fuchsia-200/90 truncate">
                  {gps.offRoute ? 'Recalculando rota...' : gps.nextInstruction}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Top-Center: Active Mission Objective */}
        {hud.missionTitle && (
          <div className="max-w-md rounded border border-cyan-500/40 bg-[#0d1017]/92 px-4 py-2 text-center">
            <div className="flex items-center justify-center gap-3 text-xs text-cyan-300 font-semibold">
              <span>{hud.missionTitle}</span>
              {hud.missionType && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-slate-400">{hud.missionType}</span>
                </>
              )}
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
            <div className="mt-1 flex items-center justify-center gap-2 text-sm text-slate-100">
              <span>{hud.missionObjective}</span>
              {hud.objectiveDirectionAngle !== null && hud.objectiveDistanceM !== null && (
                <span className="inline-flex items-center gap-1 font-mono-tabular text-xs text-cyan-300">
                  <svg
                    viewBox="0 0 16 16"
                    className="h-3.5 w-3.5"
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

        {/* Top-Right: Money, Wanted Stars, Health, Weapon, Mute/Pause */}
        <div className="flex flex-col items-end gap-2">
          <div className="flex items-center gap-2">
            <div className="rounded border border-slate-700/80 bg-[#0d1017]/92 px-3.5 py-2 text-right min-w-[205px]">
              {/* Cash & Wanted Stars */}
              <div className="flex items-center justify-between gap-4">
                <span className="font-mono-tabular text-xl font-bold text-emerald-400">
                  ${hud.money.toLocaleString('pt-BR')}
                </span>
                <div className="flex items-center gap-0.5" aria-label={`Procurado: ${hud.wantedLevel} de 6 estrelas`}>
                  {[1, 2, 3, 4, 5, 6].map((star) => (
                    <Star
                      key={star}
                      className={`h-3.5 w-3.5 ${
                        star <= hud.wantedLevel
                          ? hud.isEvadingPolice
                            ? 'fill-amber-400 text-amber-400 opacity-70'
                            : 'fill-red-500 text-red-400 animate-pulse'
                          : 'text-slate-700'
                      }`}
                    />
                  ))}
                </div>
              </div>

              {hud.wantedLevel > 0 ? (
                <div className="mt-1">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono-tabular">
                    <span className={`inline-flex items-center gap-1 font-bold ${hud.isEvadingPolice ? 'text-amber-300' : 'text-red-400'}`}>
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
                    <span className="text-slate-400">{hud.wantedLevel}/6</span>
                  </div>
                  {hud.isEvadingPolice && (
                    <div className="mt-0.5 h-1 w-full bg-slate-800 rounded overflow-hidden">
                      <div
                        className="h-full bg-amber-400 transition-transform duration-100 origin-left"
                        style={{ transform: `scaleX(${hud.wantedCooldownRatio})` }}
                      />
                    </div>
                  )}
                </div>
              ) : (police?.pendingWitnessCalls ?? 0) > 0 ? (
                <div className="mt-1 flex items-center justify-between text-[10px] font-mono-tabular text-amber-300">
                  <span>TESTEMUNHA LIGANDO 190</span>
                  <span>{police?.pendingWitnessCalls}</span>
                </div>
              ) : null}

              {/* Health Bar */}
              <div className="mt-2">
                <div className="flex items-center justify-between text-[11px] font-mono-tabular">
                  <span className={healthLow ? 'text-red-400 font-bold' : 'text-slate-300'}>
                    SAÚDE
                  </span>
                  <span className="text-slate-100">
                    {hud.health}/{hud.maxHealth}
                  </span>
                </div>
                <div className="mt-0.5 h-1.5 w-full rounded bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full transition-transform duration-100 origin-left ${
                      healthLow ? 'bg-red-500' : 'bg-emerald-500'
                    }`}
                    style={{ transform: `scaleX(${Math.max(0, hud.health / hud.maxHealth)})` }}
                  />
                </div>
              </div>

              {/* Armor Bar if present */}
              {hud.armor > 0 && (
                <div className="mt-1.5">
                  <div className="flex items-center justify-between text-[11px] font-mono-tabular">
                    <span className="text-sky-300">COLETE</span>
                    <span className="text-slate-100">{hud.armor}</span>
                  </div>
                  <div className="mt-0.5 h-1.5 w-full rounded bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-sky-400 transition-transform duration-100 origin-left"
                      style={{ transform: `scaleX(${Math.max(0, hud.armor / 100)})` }}
                    />
                  </div>
                </div>
              )}

              {/* Weapon & Ammo */}
              <div className="mt-2 flex items-center justify-between border-t border-slate-800 pt-1.5 text-xs">
                <span className="font-medium text-amber-300">{hud.activeWeaponName}</span>
                <span className="font-mono-tabular text-slate-300">
                  {hud.activeWeaponAmmo < 0 ? '∞' : hud.activeWeaponAmmo}
                </span>
              </div>
            </div>

            {/* Interactive Mute, Pause & Playtest Return buttons */}
            <div className="flex flex-col items-end gap-1.5 pointer-events-auto" data-ui-interactive="true">
              <div className="flex items-center gap-1.5">
                {hud.isPlaytest && onReturnToEditor && (
                  <button
                    type="button"
                    onClick={onReturnToEditor}
                    title="Voltar para o Editor de Mapas"
                    className="flex h-10 items-center gap-1.5 rounded border border-amber-400/80 bg-[#0d1017]/95 px-3 text-xs font-bold text-amber-300 hover:bg-amber-400 hover:text-slate-950 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <PencilRuler className="h-3.5 w-3.5" />
                    <span>Voltar ao Editor</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onPause}
                  aria-label="Pausar jogo"
                  title="Pausar (ESC)"
                  className="flex h-10 w-10 items-center justify-center rounded border border-slate-700 bg-[#0d1017]/92 text-slate-200 hover:border-amber-400 hover:text-amber-300 transition-colors cursor-pointer"
                >
                  <Pause className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={onToggleMute}
                  aria-label={muted ? 'Ativar áudio' : 'Silenciar áudio'}
                  title="Áudio"
                  className="flex h-10 w-10 items-center justify-center rounded border border-slate-700 bg-[#0d1017]/92 text-slate-200 hover:border-amber-400 hover:text-amber-300 transition-colors cursor-pointer"
                >
                  {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>

          {/* Police Dispatch & Radio Feed */}
          {police && (hud.wantedLevel > 0 || police.radioFeed.length > 0) && (
            <div className="w-[272px] rounded border border-slate-700/85 bg-[#0d1017]/92 px-3 py-2 text-left">
              <div className="flex items-center justify-between gap-2 text-[10px] font-bold tracking-wider text-sky-300">
                <span className="inline-flex items-center gap-1">
                  <Radio className="h-3 w-3" />
                  CENTRAL 190 · RÁDIO
                </span>
                {hud.wantedLevel > 0 && (
                  <span className="font-mono-tabular text-slate-400">
                    {police.activeCruiserCount} VTR · {police.activeOfficerCount} POL
                  </span>
                )}
              </div>

              {police.activeIncident && hud.wantedLevel > 0 && (
                <div className="mt-1 rounded border border-red-500/35 bg-red-950/25 px-2 py-1 text-[11px]">
                  <div className="flex items-center justify-between gap-1 font-semibold text-red-200">
                    <span className="truncate">{police.activeIncident.label}</span>
                    <span className="font-mono-tabular text-[10px] text-red-300 shrink-0">
                      {police.activeIncident.radioCode}
                    </span>
                  </div>
                  {police.activeIncident.streetName && (
                    <div className="text-[10px] text-slate-300 truncate">
                      Local: {police.activeIncident.streetName}
                    </div>
                  )}
                </div>
              )}

              {police.radioFeed.length > 0 && (
                <div className="mt-1.5 space-y-1">
                  {police.radioFeed.slice(0, 2).map((msg) => (
                    <div key={msg.id} className="text-[10px] leading-snug text-slate-300">
                      <span
                        className={`font-bold ${
                          msg.tone === 'alert'
                            ? 'text-red-400'
                            : msg.tone === 'search'
                              ? 'text-amber-300'
                              : msg.tone === 'clear'
                                ? 'text-emerald-300'
                                : 'text-sky-300'
                        }`}
                      >
                        [{msg.sender}]
                      </span>{' '}
                      <span>{msg.text}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Row: Prompts / Toasts / Vehicle Telemetry */}
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-[160px]" />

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
              className={`rounded border px-4 py-1.5 text-xs font-semibold tracking-wide bg-[#0d1017]/95 ${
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
            <div className="rounded border border-red-400/70 bg-[#0d1017]/95 px-4 py-1.5 text-xs font-semibold text-red-300">
              {police.nearbyRobberyPrompt}
            </div>
          )}
          {hud.nearbyInteractPrompt && (
            <div className="rounded border border-amber-400/70 bg-[#0d1017]/95 px-4 py-1.5 text-xs font-semibold text-amber-300">
              {hud.nearbyInteractPrompt}
            </div>
          )}
        </div>

        {/* Bottom-Right: Vehicle Speed, Condition & Controls */}
        <div className="min-w-[196px] flex justify-end">
          {hud.inVehicle && hud.vehicleName && (
            <div className="rounded border border-slate-700/80 bg-[#0d1017]/92 px-3.5 py-2 min-w-[196px]">
              <div className="flex items-baseline justify-between gap-3">
                <span className="font-display text-sm font-bold text-slate-100 truncate max-w-[130px]">
                  {hud.vehicleName}
                </span>
                <span className="font-mono-tabular text-base font-bold text-amber-300">
                  {hud.vehicleSpeedKmh} <span className="text-[10px] text-slate-400">KM/H</span>
                </span>
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono-tabular text-slate-400">
                <span>CARROCERIA</span>
                <span>{hud.vehicleHealthPct}%</span>
              </div>
              <div className="mt-0.5 h-1 w-full rounded bg-slate-800 overflow-hidden">
                <div
                  className={`h-full transition-transform duration-100 origin-left ${
                    hud.vehicleHealthPct < 35 ? 'bg-red-500' : 'bg-amber-400'
                  }`}
                  style={{ transform: `scaleX(${Math.max(0, hud.vehicleHealthPct / 100)})` }}
                />
              </div>
              {hud.vehicleFuelPct !== undefined && (
                <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] font-mono-tabular text-slate-400">
                  <span>COMBUSTÍVEL</span>
                  <span>{hud.vehicleFuelPct}%</span>
                </div>
              )}
              <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-slate-800 pt-1 text-[10px] font-mono-tabular">
                <span className={hud.vehicleHeadlightsOn ? 'text-amber-300 font-bold' : 'text-slate-500'}>
                  [L] FAROL {hud.vehicleHeadlightsOn ? 'ON' : 'OFF'}
                </span>
                {hud.vehicleHasSiren && (
                  <span className={hud.vehicleSirenOn ? 'text-red-400 font-bold animate-pulse' : 'text-slate-500'}>
                    [G] SIRENE {hud.vehicleSirenOn ? 'ON' : 'OFF'}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
