import { useState } from 'react';
import { Check, Map, SlidersHorizontal, Volume2, VolumeX } from 'lucide-react';
import type { HudSnapshot } from '../../engine/core/Types';
import { AudioSettingsPanel } from './AudioSettingsPanel';

interface PauseMenuProps {
  hud: HudSnapshot;
  muted: boolean;
  onResume: () => void;
  onSave: () => void;
  onToggleMute: () => void;
  onOpenMap: () => void;
  onStartMission: (id: string) => void;
  onAbortMission: () => void;
  onReturnToTitle: () => void;
  onReturnToEditor?: () => void;
}

export function PauseMenu({
  hud,
  muted,
  onResume,
  onSave,
  onToggleMute,
  onOpenMap,
  onStartMission,
  onAbortMission,
  onReturnToTitle,
  onReturnToEditor,
}: PauseMenuProps) {
  const [savedFeedback, setSavedFeedback] = useState(false);
  const [showAudioSettings, setShowAudioSettings] = useState(false);

  const handleSave = () => {
    onSave();
    setSavedFeedback(true);
    setTimeout(() => setSavedFeedback(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 p-4">
      <div className="w-full max-w-2xl rounded-lg border border-slate-700 bg-[#10141d] p-6 md:p-8 text-slate-100">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <div>
            <h2 className="font-display text-3xl font-extrabold tracking-wide text-amber-400">
              JOGO PAUSADO
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {hud.districtName} · Saldo: ${hud.money.toLocaleString('pt-BR')} · Regiões ativas: {hud.activeRegionsCount}
            </p>
          </div>
          <button
            type="button"
            onClick={onResume}
            className="px-5 py-2 rounded bg-amber-400 text-slate-950 font-semibold text-sm hover:bg-amber-300 transition-colors cursor-pointer"
          >
            Continuar
          </button>
        </div>

        {/* Actions Grid */}
        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-2.5">
          <button
            type="button"
            onClick={onOpenMap}
            className="flex items-center justify-center gap-2 rounded border border-fuchsia-500/60 bg-fuchsia-500/10 px-3 py-2.5 text-sm font-semibold text-fuchsia-300 hover:bg-fuchsia-500/20 transition-colors cursor-pointer"
          >
            <Map className="h-4 w-4 shrink-0" />
            <span>Mapa (M)</span>
          </button>

          <button
            type="button"
            onClick={handleSave}
            className="flex items-center justify-center gap-2 rounded border border-slate-700 bg-[#161c28] px-3 py-2.5 text-sm font-medium hover:border-emerald-400 hover:text-emerald-300 transition-colors cursor-pointer"
          >
            {savedFeedback && <Check className="h-4 w-4 shrink-0 text-emerald-400" />}
            <span>{savedFeedback ? 'Salvo' : 'Salvar'}</span>
          </button>

          <button
            type="button"
            onClick={onToggleMute}
            className="flex items-center justify-center gap-2 rounded border border-slate-700 bg-[#161c28] px-3 py-2.5 text-sm font-medium hover:border-amber-400 hover:text-amber-300 transition-colors cursor-pointer"
          >
            {muted ? <VolumeX className="h-4 w-4 shrink-0" /> : <Volume2 className="h-4 w-4 shrink-0" />}
            <span>{muted ? 'Mudo' : 'Som Ativo'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowAudioSettings(true)}
            className="flex items-center justify-center gap-2 rounded border border-cyan-500/45 bg-[#121a28] px-3 py-2.5 text-sm font-medium text-cyan-200 hover:border-cyan-400 hover:bg-cyan-500/15 transition-colors cursor-pointer"
          >
            <SlidersHorizontal className="h-4 w-4 shrink-0" />
            <span>Mixagem</span>
          </button>

          {hud.isPlaytest && onReturnToEditor ? (
            <button
              type="button"
              onClick={onReturnToEditor}
              className="rounded border border-amber-400/70 bg-amber-400/15 px-3 py-2.5 text-sm font-semibold text-amber-300 hover:bg-amber-400/25 transition-colors cursor-pointer"
            >
              Ao Editor
            </button>
          ) : (
            <button
              type="button"
              onClick={onReturnToTitle}
              className="rounded border border-slate-700 bg-[#161c28] px-3 py-2.5 text-sm font-medium text-slate-300 hover:border-red-400 hover:text-red-300 transition-colors cursor-pointer"
            >
              Menu Inicial
            </button>
          )}
        </div>

        {/* Modular Missions Dispatcher */}
        {hud.availableMissions.length > 0 && (
          <div className="mt-6">
            <div className="flex items-center justify-between mb-2.5">
              <h3 className="text-sm font-semibold text-slate-200">Contratos &amp; Missões da Cidade</h3>
              {hud.missionTitle && (
                <button
                  type="button"
                  onClick={onAbortMission}
                  className="text-xs text-red-400 hover:text-red-300 underline cursor-pointer"
                >
                  Cancelar missão atual ({hud.missionTitle})
                </button>
              )}
            </div>

            <div className="divide-y divide-slate-800 rounded border border-slate-800 bg-[#0c1017]">
              {hud.availableMissions.map((m) => (
                <div key={m.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-sm font-medium text-slate-100">
                      <span className="truncate">{m.title}</span>
                      <span className="text-xs text-slate-400">· {m.typeLabel}</span>
                      {m.completed && (
                        <span className="text-xs text-emerald-400 font-medium">· Concluída</span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono-tabular text-xs font-semibold text-emerald-400">
                      +${m.reward.toLocaleString('pt-BR')}
                    </span>
                    <button
                      type="button"
                      disabled={hud.missionTitle !== null}
                      onClick={() => onStartMission(m.id)}
                      className={`px-3 py-1 rounded text-xs font-semibold transition-colors ${
                        hud.missionTitle !== null
                          ? 'bg-slate-800 text-slate-500 cursor-not-allowed'
                          : 'bg-amber-400 text-slate-950 hover:bg-amber-300 cursor-pointer'
                      }`}
                    >
                      Iniciar
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Controls Reference */}
        <div className="mt-5 pt-4 border-t border-slate-800 text-xs text-slate-400 grid grid-cols-2 sm:grid-cols-3 gap-y-1.5 gap-x-4 font-mono-tabular">
          <span>WASD / Setas: Mover / Dirigir</span>
          <span>E: Entrar em veículo / interior</span>
          <span>Mouse + Clique: Mirar e atirar</span>
          <span>Q / Scroll: Trocar arma</span>
          <span>R: Render-se · F: Assaltar / Buzina</span>
          <span>M: Mapa · T: Clima · Espaço: Drift · ESC: Pausar</span>
        </div>
      </div>

      {showAudioSettings && (
        <AudioSettingsPanel onClose={() => setShowAudioSettings(false)} />
      )}
    </div>
  );
}
