import type { GameOverPayload, MissionResultPayload } from '../../engine/core/Types';

interface MissionResultModalProps {
  missionResult: MissionResultPayload | null;
  gameOver: GameOverPayload | null;
  onContinueMission: () => void;
  onRecoverGameOver: () => void;
}

export function MissionResultModal({
  missionResult,
  gameOver,
  onContinueMission,
  onRecoverGameOver,
}: MissionResultModalProps) {
  if (!missionResult && !gameOver) return null;

  if (gameOver) {
    const isBusted = gameOver.cause === 'busted';
    const penaltyAmount = isBusted
      ? gameOver.fine ?? gameOver.lostCash
      : gameOver.hospitalFee;
    return (
      <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/80 p-4">
        <div
          className={`w-full max-w-md rounded-lg border p-7 text-center text-slate-100 ${
            isBusted
              ? 'border-sky-500/60 bg-[#0c1018]'
              : 'border-red-500/50 bg-[#110d10]'
          }`}
        >
          <h2
            className={`font-display text-5xl font-extrabold tracking-wide ${
              isBusted ? 'text-sky-400' : 'text-red-500'
            }`}
          >
            {isBusted ? 'PRESO' : 'ELIMINADO'}
          </h2>
          <p className="mt-2 text-sm text-slate-300">
            {isBusted
              ? `Você foi detido pela polícia e encaminhado à ${gameOver.stationName ?? 'Delegacia de Polícia'}.`
              : 'Você foi atendido no Hospital Central.'}
          </p>
          <div className="mt-5 space-y-2 rounded border border-slate-800 bg-[#0b0d12] py-3 px-4 font-mono-tabular text-sm text-slate-300">
            <div>
              {isBusted ? 'Multa aplicada: ' : 'Taxa médica cobrada: '}
              <span className="text-red-400 font-bold">
                -${penaltyAmount.toLocaleString('pt-BR')}
              </span>
            </div>
            {isBusted && gameOver.impoundedVehicleName && (
              <div className="text-xs text-amber-300">
                Veículo apreendido: {gameOver.impoundedVehicleName}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onRecoverGameOver}
            className="mt-6 w-full rounded bg-amber-400 py-2.5 font-display text-xl font-bold text-slate-950 hover:bg-amber-300 transition-colors cursor-pointer"
          >
            {isBusted ? 'Sair da Delegacia' : 'Voltar às Ruas'}
          </button>
        </div>
      </div>
    );
  }

  if (missionResult) {
    const ok = missionResult.status === 'completed';
    return (
      <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 p-4">
        <div
          className={`w-full max-w-md rounded-lg border bg-[#10141d] p-7 text-center text-slate-100 ${
            ok ? 'border-emerald-500/60' : 'border-red-500/60'
          }`}
        >
          <h2
            className={`font-display text-4xl font-extrabold tracking-wide ${
              ok ? 'text-emerald-400' : 'text-red-400'
            }`}
          >
            {ok ? 'MISSÃO CONCLUÍDA' : 'MISSÃO FALHOU'}
          </h2>
          <p className="mt-1 text-base font-semibold text-slate-100">{missionResult.title}</p>
          <p className="mt-2 text-sm text-slate-400">{missionResult.reason}</p>

          {ok && (
            <div className="mt-5 rounded border border-slate-800 bg-[#0b0d12] py-3 px-4 font-mono-tabular text-lg font-bold text-emerald-400">
              +${missionResult.reward.toLocaleString('pt-BR')}
            </div>
          )}

          <button
            type="button"
            onClick={onContinueMission}
            className="mt-6 w-full rounded bg-amber-400 py-2.5 font-display text-xl font-bold text-slate-950 hover:bg-amber-300 transition-colors cursor-pointer"
          >
            Continuar
          </button>
        </div>
      </div>
    );
  }

  return null;
}
