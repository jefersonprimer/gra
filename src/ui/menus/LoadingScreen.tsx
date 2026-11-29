interface LoadingScreenProps {
  progress: number;
  label: string;
}

export function LoadingScreen({ progress, label }: LoadingScreenProps) {
  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#0b0d12] text-slate-100 px-6">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <h1 className="font-display text-4xl font-extrabold tracking-wide text-amber-400">
            GTA CLASSIC
          </h1>
          <p className="mt-1 text-sm text-slate-400">Frederico Westphalen · RS</p>
        </div>

        <div className="h-2 w-full overflow-hidden rounded bg-slate-800">
          <div
            className="h-full bg-amber-400 transition-transform duration-150 ease-out origin-left"
            style={{ transform: `scaleX(${Math.max(0.05, Math.min(1, progress / 100))})` }}
          />
        </div>

        <div className="mt-3 flex items-center justify-between text-xs text-slate-400">
          <span>{label}</span>
          <span className="font-mono-tabular text-slate-300">{Math.round(progress)}%</span>
        </div>
      </div>
    </div>
  );
}
