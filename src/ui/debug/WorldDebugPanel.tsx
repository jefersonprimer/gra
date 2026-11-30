import { useEffect, useState } from 'react';
import {
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  FastForward,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Sun,
  X,
  Zap,
} from 'lucide-react';
import type {
  EnvironmentHudSnapshot,
  TimeSpeedMultiplier,
  WeatherType,
} from '../../systems/WorldEnvironment/EnvironmentTypes';
import {
  TIME_PERIOD_PRESETS,
  VALID_SPEED_MULTIPLIERS,
} from '../../systems/WorldEnvironment/TimeSystem';
import { WEATHER_ORDER, WEATHER_PRESETS } from '../../systems/WorldEnvironment/WeatherSystem';
import { worldEnvironment } from '../../systems/WorldEnvironment/WorldEnvironmentManager';

export function isWorldDebugAvailable(): boolean {
  if (import.meta.env.DEV) return true;
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    return params.get('debug') === '1';
  }
  return false;
}

interface WorldDebugPanelProps {
  env: EnvironmentHudSnapshot;
}

export function WorldDebugPanel({ env }: WorldDebugPanelProps) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
      const typingInField =
        activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT';

      const isTShortcut =
        !typingInField &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        e.code === 'KeyT';

      if (isTShortcut || e.key === 'F4' || e.key === 'F9') {
        e.preventDefault();
        setOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const totalMinutes = env.hours * 60 + env.minutes;

  if (!open) {
    const showTrigger =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('debug') === '1';
    if (!showTrigger) return null;
    return (
      <div
        className="fixed bottom-4 left-4 z-40 pointer-events-auto"
        data-ui-interactive="true"
      >
        <button
          type="button"
          onClick={() => setOpen(true)}
          title="Abrir Painel de Tempo & Clima (T ou F4)"
          className="flex items-center gap-1.5 rounded border border-cyan-500/50 bg-[#0d1017]/92 px-2.5 py-1.5 text-[11px] font-semibold text-cyan-300 hover:border-cyan-400 hover:bg-slate-900 transition-colors cursor-pointer"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span>Ambiente</span>
          <span className="font-mono-tabular text-[10px] text-slate-400">[T]</span>
        </button>
      </div>
    );
  }

  return (
    <div
      className="fixed bottom-4 left-4 z-40 w-[380px] max-h-[82vh] overflow-y-auto rounded border border-cyan-500/50 bg-[#0b0e15]/96 p-3 text-slate-100 shadow-2xl pointer-events-auto"
      data-ui-interactive="true"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-800 pb-2">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="h-4 w-4 text-cyan-400" />
          <div>
            <div className="text-xs font-bold tracking-wide text-cyan-300">
              TEMPO &amp; CLIMA <span className="text-[10px] font-normal text-slate-400">[T / F4]</span>
            </div>
            <div className="text-[10px] font-mono-tabular text-slate-400">
              Dia {env.dayCount} · {env.formattedTime} ({env.periodLabel}) · {env.weatherLabel}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Fechar painel dev"
          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Mode Switch: Auto vs Manual */}
      <div className="mt-2.5 flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-slate-300">Modo do Clima</span>
        <div className="flex rounded border border-slate-700 overflow-hidden text-[11px]">
          <button
            type="button"
            onClick={() => worldEnvironment.setMode('auto')}
            className={`px-2.5 py-1 cursor-pointer ${
              env.mode === 'auto'
                ? 'bg-cyan-500/25 text-cyan-200 font-bold'
                : 'bg-slate-900 text-slate-400 hover:text-slate-200'
            }`}
          >
            Automático
          </button>
          <button
            type="button"
            onClick={() => worldEnvironment.setMode('manual')}
            className={`px-2.5 py-1 cursor-pointer ${
              env.mode === 'manual'
                ? 'bg-amber-500/25 text-amber-200 font-bold'
                : 'bg-slate-900 text-slate-400 hover:text-slate-200'
            }`}
          >
            Manual
          </button>
        </div>
      </div>

      {/* Time Section */}
      <div className="mt-3 border-t border-slate-800/80 pt-2.5">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-semibold text-amber-300">Relógio Interno</span>
          <span className="font-mono-tabular text-slate-200">
            {env.formattedTime} · {env.periodLabel}
          </span>
        </div>

        <input
          type="range"
          min={0}
          max={1439}
          step={5}
          value={totalMinutes}
          onChange={(e) => {
            const mins = Number(e.target.value);
            worldEnvironment.setTime(Math.floor(mins / 60), mins % 60);
          }}
          className="mt-1.5 w-full accent-amber-400 cursor-pointer"
        />

        {/* Pause + Step Time */}
        <div className="mt-1.5 flex items-center gap-1 text-[11px]">
          <button
            type="button"
            onClick={() => worldEnvironment.setTimePaused(!env.paused)}
            className="flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-200 hover:border-amber-400 cursor-pointer"
          >
            {env.paused ? <Play className="h-3 w-3 text-emerald-400" /> : <Pause className="h-3 w-3 text-amber-300" />}
            <span>{env.paused ? 'Retomar' : 'Pausar'}</span>
          </button>
          {[
            { label: '-1h', delta: -60 },
            { label: '-15m', delta: -15 },
            { label: '+15m', delta: 15 },
            { label: '+1h', delta: 60 },
          ].map((b) => (
            <button
              key={b.label}
              type="button"
              onClick={() => worldEnvironment.stepTimeMinutes(b.delta)}
              className="rounded border border-slate-700 bg-slate-900 px-1.5 py-1 font-mono-tabular text-slate-300 hover:border-amber-400 cursor-pointer"
            >
              {b.label}
            </button>
          ))}
        </div>

        {/* Time Speed Multipliers */}
        <div className="mt-2 flex items-center justify-between gap-1">
          <span className="flex items-center gap-1 text-[10px] text-slate-400">
            <FastForward className="h-3 w-3" /> Velocidade
          </span>
          <div className="flex gap-1">
            {VALID_SPEED_MULTIPLIERS.map((spd: TimeSpeedMultiplier) => (
              <button
                key={spd}
                type="button"
                onClick={() => worldEnvironment.setTimeSpeedMultiplier(spd)}
                className={`rounded border px-1.5 py-0.5 text-[10px] font-mono-tabular cursor-pointer ${
                  env.speedMultiplier === spd
                    ? 'border-amber-400 bg-amber-500/20 text-amber-200 font-bold'
                    : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200'
                }`}
              >
                {spd}x
              </button>
            ))}
          </div>
        </div>

        {/* Quick Period Presets */}
        <div className="mt-2 grid grid-cols-4 gap-1">
          {TIME_PERIOD_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => worldEnvironment.setTime(p.hours, p.minutes)}
              className={`rounded border px-1.5 py-1 text-[10px] truncate cursor-pointer ${
                env.period === p.id
                  ? 'border-amber-400/80 bg-amber-500/20 text-amber-200 font-semibold'
                  : 'border-slate-800 bg-slate-900/80 text-slate-300 hover:border-slate-600'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* Weather Presets (All 9 states) */}
      <div className="mt-3 border-t border-slate-800/80 pt-2.5">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-semibold text-sky-300">Estados Climáticos</span>
          <button
            type="button"
            onClick={() => worldEnvironment.triggerLightningNow()}
            className="flex items-center gap-1 rounded border border-indigo-400/60 bg-indigo-950/50 px-2 py-0.5 text-[10px] text-indigo-200 hover:border-indigo-300 cursor-pointer"
          >
            <Zap className="h-3 w-3 text-amber-300" />
            Relâmpago
          </button>
        </div>

        <div className="mt-1.5 grid grid-cols-3 gap-1">
          {WEATHER_ORDER.map((wId: WeatherType) => {
            const preset = WEATHER_PRESETS[wId];
            const active = env.weatherTarget === wId;
            return (
              <button
                key={wId}
                type="button"
                onClick={() => {
                  worldEnvironment.setMode('manual');
                  worldEnvironment.setWeather(wId, false);
                }}
                className={`flex items-center gap-1 rounded border px-1.5 py-1 text-[10px] truncate cursor-pointer ${
                  active
                    ? 'border-sky-400 bg-sky-500/20 text-sky-200 font-semibold'
                    : 'border-slate-800 bg-slate-900/80 text-slate-300 hover:border-slate-600'
                }`}
              >
                {wId === 'sunny' ? (
                  <Sun className="h-3 w-3 text-amber-300 shrink-0" />
                ) : wId === 'storm' ? (
                  <CloudLightning className="h-3 w-3 text-indigo-300 shrink-0" />
                ) : wId.includes('rain') ? (
                  <CloudRain className="h-3 w-3 text-sky-300 shrink-0" />
                ) : wId.includes('fog') ? (
                  <CloudFog className="h-3 w-3 text-slate-300 shrink-0" />
                ) : (
                  <Cloud className="h-3 w-3 text-slate-300 shrink-0" />
                )}
                <span className="truncate">{preset.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Live Parameter Sliders */}
      <div className="mt-3 border-t border-slate-800/80 pt-2.5 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-slate-300">Parâmetros Manuais</span>
          <button
            type="button"
            onClick={() =>
              worldEnvironment.updateSettings({
                rainIntensityOverride: null,
                fogDensityOverride: null,
                windSpeedOverride: null,
                cloudCoverageOverride: null,
                lightingIntensityScale: 1.0,
              })
            }
            className="flex items-center gap-1 text-[10px] text-slate-400 hover:text-cyan-300 cursor-pointer"
          >
            <RotateCcw className="h-3 w-3" /> Resetar Sliders
          </button>
        </div>

        {[
          {
            label: 'Chuva',
            val: env.rainIntensity,
            onChange: (v: number) =>
              worldEnvironment.updateSettings({ rainIntensityOverride: v }),
          },
          {
            label: 'Neblina',
            val: env.fogDensity,
            onChange: (v: number) =>
              worldEnvironment.updateSettings({ fogDensityOverride: v }),
          },
          {
            label: 'Vento',
            val: env.windSpeed,
            onChange: (v: number) =>
              worldEnvironment.updateSettings({ windSpeedOverride: v }),
          },
          {
            label: 'Nuvens',
            val: env.cloudCoverage,
            onChange: (v: number) =>
              worldEnvironment.updateSettings({ cloudCoverageOverride: v }),
          },
        ].map((s) => (
          <div key={s.label} className="grid grid-cols-[72px_1fr_36px] items-center gap-2 text-[10px]">
            <span className="text-slate-300">{s.label}</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={s.val}
              onChange={(e) => s.onChange(Number(e.target.value))}
              className="accent-sky-400 cursor-pointer"
            />
            <span className="font-mono-tabular text-right text-slate-400">
              {Math.round(s.val * 100)}%
            </span>
          </div>
        ))}

        <div className="grid grid-cols-[72px_1fr_36px] items-center gap-2 text-[10px]">
          <span className="text-slate-300">Iluminação</span>
          <input
            type="range"
            min={0.3}
            max={1.8}
            step={0.05}
            value={env.settings.lightingIntensityScale}
            onChange={(e) =>
              worldEnvironment.updateSettings({
                lightingIntensityScale: Number(e.target.value),
              })
            }
            className="accent-amber-400 cursor-pointer"
          />
          <span className="font-mono-tabular text-right text-slate-400">
            {Math.round(env.settings.lightingIntensityScale * 100)}%
          </span>
        </div>
      </div>

      {/* Feature Toggles */}
      <div className="mt-3 border-t border-slate-800/80 pt-2.5 grid grid-cols-2 gap-1.5 text-[10px]">
        {[
          {
            label: 'Efeitos Clima',
            val: env.settings.enableEffects,
            toggle: () =>
              worldEnvironment.updateSettings({ enableEffects: !env.settings.enableEffects }),
          },
          {
            label: 'Relâmpagos',
            val: env.settings.enableLightning,
            toggle: () =>
              worldEnvironment.updateSettings({ enableLightning: !env.settings.enableLightning }),
          },
          {
            label: 'Asfalto Molhado',
            val: env.settings.enableWetSurface,
            toggle: () =>
              worldEnvironment.updateSettings({ enableWetSurface: !env.settings.enableWetSurface }),
          },
          {
            label: 'Neblina',
            val: env.settings.enableFog,
            toggle: () =>
              worldEnvironment.updateSettings({ enableFog: !env.settings.enableFog }),
          },
          {
            label: 'Nuvens',
            val: env.settings.enableClouds,
            toggle: () =>
              worldEnvironment.updateSettings({ enableClouds: !env.settings.enableClouds }),
          },
          {
            label: 'Áudio Ambiente',
            val: env.settings.enableAudio,
            toggle: () =>
              worldEnvironment.updateSettings({ enableAudio: !env.settings.enableAudio }),
          },
        ].map((t) => (
          <button
            key={t.label}
            type="button"
            onClick={t.toggle}
            className={`flex items-center justify-between rounded border px-2 py-1 cursor-pointer ${
              t.val
                ? 'border-emerald-500/50 bg-emerald-950/30 text-emerald-200'
                : 'border-slate-800 bg-slate-900 text-slate-400'
            }`}
          >
            <span>{t.label}</span>
            <span className="font-mono-tabular font-bold">{t.val ? 'ON' : 'OFF'}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
