import { useEffect, useState } from 'react';
import {
  Ambulance,
  Flame,
  Radio,
  ShieldAlert,
  Siren,
  X,
} from 'lucide-react';
import { gameBridge } from '../../engine/core/GameBridge';
import type {
  EmergencyHudSnapshot,
  EmergencyIncidentState,
  EmergencyPriority,
} from '../../systems/emergency/EmergencyTypes';
import { isWorldDebugAvailable } from './WorldDebugPanel';

interface EmergencyDebugPanelProps {
  emergency: EmergencyHudSnapshot | undefined;
}

const STATE_LABEL: Record<EmergencyIncidentState, string> = {
  detected: 'Detectada',
  awaiting_dispatch: 'Em fila',
  unit_dispatched: 'Acionada',
  en_route: 'Em deslocamento',
  on_scene: 'No local',
  in_progress: 'Em atendimento',
  resolved: 'Resolvida',
  closed: 'Encerrada',
};

const PRIORITY_COLOR: Record<EmergencyPriority, string> = {
  low: 'text-slate-300',
  medium: 'text-amber-300',
  high: 'text-orange-400',
  critical: 'text-red-400 font-bold',
};

const PRIORITY_LABEL: Record<EmergencyPriority, string> = {
  low: 'Baixa',
  medium: 'Média',
  high: 'Alta',
  critical: 'Crítica',
};

export function EmergencyDebugPanel({ emergency }: EmergencyDebugPanelProps) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F8') {
        e.preventDefault();
        setOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const activeCount = emergency?.activeIncidents.length ?? 0;
  const worldDbg = isWorldDebugAvailable();

  if (!open) {
    const showTrigger =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('debug') === '1';
    if (!showTrigger) return null;
    return (
      <div
        className={`fixed bottom-4 z-40 pointer-events-auto ${worldDbg ? 'left-44' : 'left-4'}`}
        data-ui-interactive="true"
      >
        <button
          type="button"
          onClick={() => setOpen(true)}
          title="Abrir Monitor da Central de Ocorrências (F8)"
          className="flex items-center gap-1.5 rounded border border-slate-700/90 bg-[#0d1017]/92 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:border-amber-400/80 hover:text-amber-300 transition-colors cursor-pointer"
        >
          <Radio className="h-3.5 w-3.5 text-amber-400" />
          <span>Central 190/192/193</span>
          {activeCount > 0 && (
            <span className="font-mono-tabular text-[11px] font-bold text-amber-300">
              ({activeCount})
            </span>
          )}
          <span className="font-mono-tabular text-[10px] text-slate-400">[F8]</span>
        </button>
      </div>
    );
  }

  const bases = emergency?.bases ?? [];
  const activeIncidents = emergency?.activeIncidents ?? [];
  const recentClosed = emergency?.recentClosed ?? [];

  return (
    <div
      className="fixed bottom-4 left-4 z-40 w-[440px] max-h-[82vh] flex flex-col rounded border border-slate-700 bg-[#0b0e15]/96 text-slate-100 shadow-2xl pointer-events-auto"
      data-ui-interactive="true"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-800 px-3.5 py-2.5 shrink-0">
        <div className="flex items-center gap-2">
          <Siren className="h-4 w-4 text-amber-400" />
          <div>
            <div className="text-xs font-bold tracking-wide text-slate-100">
              CENTRAL DE EMERGÊNCIAS · 190 / 192 / 193
            </div>
            <div className="text-[11px] font-mono-tabular text-slate-400">
              {activeCount} ativa(s) · {emergency?.queuedCount ?? 0} em fila · {emergency?.activeUnitsCount ?? 0} viatura(s) em operação
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Fechar central de emergências"
          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/80">
        {/* Fleet Bases Overview */}
        <div className="px-3.5 py-2.5">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-300">
              Bases &amp; Disponibilidade
            </span>
            <label className="flex items-center gap-1.5 text-[11px] text-slate-400 cursor-pointer">
              <input
                type="checkbox"
                checked={emergency?.spontaneousEnabled ?? true}
                onChange={(e) => gameBridge.setSpontaneousEmergenciesEnabled(e.target.checked)}
                className="accent-amber-400"
              />
              <span>Ocorrências espontâneas</span>
            </label>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {bases.map((b) => (
              <div
                key={b.id}
                className="rounded border border-slate-800 bg-[#11151f] px-2.5 py-1.5"
              >
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-200 truncate">
                  {b.kind === 'ambulance' ? (
                    <Ambulance className="h-3 w-3 text-red-400 shrink-0" />
                  ) : b.kind === 'fire' ? (
                    <Flame className="h-3 w-3 text-orange-400 shrink-0" />
                  ) : (
                    <ShieldAlert className="h-3 w-3 text-blue-400 shrink-0" />
                  )}
                  <span className="truncate">
                    {b.kind === 'ambulance' ? 'SAMU 192' : b.kind === 'fire' ? 'Bomb. 193' : 'Polícia 190'}
                  </span>
                </div>
                <div className="mt-0.5 font-mono-tabular text-xs text-slate-300">
                  {b.availableUnits}/{b.maxUnits} livres
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Active Incidents */}
        <div className="px-3.5 py-2.5">
          <div className="mb-1.5 text-[11px] font-semibold text-slate-300">
            Ocorrências Ativas
          </div>
          {activeIncidents.length === 0 ? (
            <div className="rounded border border-slate-800/80 bg-[#10141d] px-3 py-2.5 text-xs text-slate-400">
              Nenhuma ocorrência em andamento no momento.
            </div>
          ) : (
            <div className="space-y-1.5">
              {activeIncidents.map((inc) => (
                <div
                  key={inc.id}
                  className="rounded border border-slate-800 bg-[#11151f] px-2.5 py-2"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-100 truncate">
                      {inc.description}
                    </span>
                    <span className={`text-[11px] shrink-0 ${PRIORITY_COLOR[inc.priority]}`}>
                      {PRIORITY_LABEL[inc.priority]}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-400 font-mono-tabular">
                    <span className="truncate">
                      {inc.streetName ?? inc.districtName} ({inc.x}, {inc.y})
                    </span>
                    <span className="text-slate-300 shrink-0">
                      {STATE_LABEL[inc.state]}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-400 font-mono-tabular">
                    <span>
                      Unidades: {inc.assignedUnitCallsigns.length > 0 ? inc.assignedUnitCallsigns.join(', ') : 'Aguardando'}
                    </span>
                    <span>
                      {inc.responseTimeSec !== null
                        ? `Resp ${inc.responseTimeSec}s`
                        : `Decorrido ${inc.ageSec}s`}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recent Closed Log */}
        {recentClosed.length > 0 && (
          <div className="px-3.5 py-2.5">
            <div className="mb-1.5 text-[11px] font-semibold text-slate-400">
              Últimas Encerradas
            </div>
            <div className="space-y-1">
              {recentClosed.slice(0, 4).map((inc) => (
                <div
                  key={inc.id}
                  className="flex items-center justify-between gap-2 text-[11px] text-slate-400"
                >
                  <span className="truncate">{inc.description}</span>
                  <span className="font-mono-tabular shrink-0 text-slate-500">
                    {inc.gameTimeLabel}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Dev Quick Simulation Controls */}
        {import.meta.env.DEV && (
          <div className="px-3.5 py-2.5">
            <div className="mb-1.5 text-[11px] font-semibold text-slate-400">
              Simular Ocorrência Próxima (Dev)
            </div>
            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() => gameBridge.triggerSpontaneousEmergency('vehicle_fire')}
                className="rounded border border-slate-700 bg-[#141925] px-2 py-1 text-left text-orange-300 hover:border-orange-400/70 cursor-pointer"
              >
                Incêndio (193)
              </button>
              <button
                type="button"
                onClick={() => gameBridge.triggerSpontaneousEmergency('medical_collapse')}
                className="rounded border border-slate-700 bg-[#141925] px-2 py-1 text-left text-red-300 hover:border-red-400/70 cursor-pointer"
              >
                Emergência Médica (192)
              </button>
              <button
                type="button"
                onClick={() => gameBridge.triggerSpontaneousEmergency('npc_fight')}
                className="rounded border border-slate-700 bg-[#141925] px-2 py-1 text-left text-blue-300 hover:border-blue-400/70 cursor-pointer"
              >
                Briga de Rua (190)
              </button>
              <button
                type="button"
                onClick={() => gameBridge.triggerSpontaneousEmergency('npc_mugging')}
                className="rounded border border-slate-700 bg-[#141925] px-2 py-1 text-left text-sky-300 hover:border-sky-400/70 cursor-pointer"
              >
                Assalto NPC (190)
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
