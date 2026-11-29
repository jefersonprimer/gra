import { useEffect, useState } from 'react';
import { RotateCcw, SlidersHorizontal, Volume2, VolumeX, X } from 'lucide-react';
import { eventBus } from '../../engine/core/EventBus';
import { AUDIO_CHANNEL_META, audioSettings } from '../../systems/audio/AudioSettings';
import type { AudioSettingChannel, AudioSettingsState } from '../../systems/audio/AudioTypes';
import { soundManager3D } from '../../systems/audio/SoundManager3D';

interface AudioSettingsPanelProps {
  onClose: () => void;
}

export function AudioSettingsPanel({ onClose }: AudioSettingsPanelProps) {
  const [settings, setSettings] = useState<AudioSettingsState>(() => audioSettings.getSnapshot());

  useEffect(() => {
    const off = eventBus.on('audio_settings_changed', (next) => {
      setSettings(next);
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      off();
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [onClose]);

  const handleVolumeChange = (channel: AudioSettingChannel, value: number) => {
    soundManager3D.unlock();
    audioSettings.setVolume(channel, value);
  };

  const handleToggleChannelMute = (channel: AudioSettingChannel) => {
    soundManager3D.unlock();
    audioSettings.toggleChannelMuted(channel);
    soundManager3D.playUiSound('menu_click');
  };

  const handleReset = () => {
    soundManager3D.unlock();
    audioSettings.resetDefaults();
    soundManager3D.playUiSound('menu_click');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Configurações de Áudio 3D"
    >
      <div className="w-full max-w-xl rounded-lg border border-slate-700 bg-[#10141d] p-6 text-slate-100 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded border border-amber-400/40 bg-amber-400/10 text-amber-400">
              <SlidersHorizontal className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-display text-2xl font-extrabold tracking-wide text-amber-400">
                MIXAGEM &amp; ÁUDIO 3D
              </h2>
              <p className="text-xs text-slate-400">
                Ajuste independente por canal com espacialização e acústica urbana
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              soundManager3D.playUiSound('menu_click');
              onClose();
            }}
            aria-label="Fechar configurações de áudio"
            className="flex h-9 w-9 items-center justify-center rounded border border-slate-700 bg-[#161c28] text-slate-300 hover:border-amber-400 hover:text-amber-300 transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-3 max-h-[62vh] overflow-y-auto pr-1">
          {AUDIO_CHANNEL_META.map((ch) => {
            const val = settings[ch.id];
            const isMuted = settings.muted[ch.id];
            const effectivePct = Math.round((isMuted ? 0 : val) * 100);
            const rawPct = Math.round(val * 100);
            const isMaster = ch.id === 'master';

            return (
              <div
                key={ch.id}
                className={`rounded border px-3.5 py-2.5 transition-colors ${
                  isMaster
                    ? 'border-amber-400/40 bg-[#151b28]'
                    : 'border-slate-800 bg-[#0c1017]'
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-sm font-semibold ${
                          isMaster ? 'text-amber-300' : 'text-slate-100'
                        }`}
                      >
                        {ch.label}
                      </span>
                      {isMuted && (
                        <span className="rounded bg-red-500/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-red-300">
                          Mudo
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-400 truncate">{ch.description}</p>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <span className="w-10 text-right font-mono-tabular text-xs font-semibold text-slate-200">
                      {effectivePct}%
                    </span>
                    <button
                      type="button"
                      onClick={() => handleToggleChannelMute(ch.id)}
                      aria-label={isMuted ? `Ativar ${ch.label}` : `Silenciar ${ch.label}`}
                      className={`flex h-8 w-8 items-center justify-center rounded border transition-colors cursor-pointer ${
                        isMuted
                          ? 'border-red-500/60 bg-red-500/15 text-red-300 hover:bg-red-500/25'
                          : 'border-slate-700 bg-[#161c28] text-slate-200 hover:border-amber-400 hover:text-amber-300'
                      }`}
                    >
                      {isMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>

                <div className="mt-2 flex items-center gap-3">
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={val}
                    aria-label={`Volume de ${ch.label}`}
                    onChange={(e) => handleVolumeChange(ch.id, Number(e.target.value))}
                    className={`h-1.5 w-full cursor-pointer rounded-lg bg-slate-800 accent-amber-400 ${
                      isMuted ? 'opacity-45' : 'opacity-100'
                    }`}
                  />
                  {isMuted && (
                    <span className="font-mono-tabular text-[10px] text-slate-500 w-9 text-right">
                      ({rawPct}%)
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-5 flex items-center justify-between border-t border-slate-800 pt-4">
          <button
            type="button"
            onClick={handleReset}
            className="flex items-center gap-2 rounded border border-slate-700 bg-[#161c28] px-3.5 py-2 text-xs font-semibold text-slate-300 hover:border-slate-500 hover:text-slate-100 transition-colors cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Restaurar Padrão
          </button>

          <button
            type="button"
            onClick={() => {
              soundManager3D.playUiSound('menu_click');
              onClose();
            }}
            className="rounded bg-amber-400 px-5 py-2 text-xs font-bold uppercase tracking-wide text-slate-950 hover:bg-amber-300 transition-colors cursor-pointer"
          >
            Concluir
          </button>
        </div>
      </div>
    </div>
  );
}
