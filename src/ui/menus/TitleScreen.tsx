import { useEffect, useState } from 'react';
import { Globe2, Map, PencilRuler, SlidersHorizontal, Volume2, VolumeX } from 'lucide-react';
import type { SavedCitySummary } from '../../editor/MapSerializer';
import { BUILTIN_FREDERICO_MAP_ID } from '../../systems/city/OsmToPlayableMap';
import { AudioSettingsPanel } from './AudioSettingsPanel';

interface TitleScreenProps {
  hasSave: boolean;
  savedMoney: number | null;
  muted: boolean;
  selectedCityId: string;
  savedCities: SavedCitySummary[];
  isBusy?: boolean;
  onSelectCity: (id: string) => void;
  onStartNew: () => void;
  onContinue: () => void;
  onOpenEditor: () => void;
  onOpenCityViewer: () => void;
  onToggleMute: () => void;
}

export function TitleScreen({
  hasSave,
  savedMoney,
  muted,
  selectedCityId,
  savedCities,
  isBusy = false,
  onSelectCity,
  onStartNew,
  onContinue,
  onOpenEditor,
  onOpenCityViewer,
  onToggleMute,
}: TitleScreenProps) {
  const [showAudioSettings, setShowAudioSettings] = useState(false);
  const isOfficialCity = selectedCityId === BUILTIN_FREDERICO_MAP_ID;
  const showContinue = hasSave && isOfficialCity;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isBusy || showAudioSettings) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'SELECT' || tag === 'INPUT' || tag === 'BUTTON') return;
      if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        if (showContinue) onContinue();
        else onStartNew();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isBusy, showAudioSettings, showContinue, onContinue, onStartNew]);

  return (
    <div className="fixed inset-0 z-30 flex flex-col justify-between bg-gradient-to-r from-[#090b10]/92 via-[#090b10]/72 to-[#090b10]/25 p-8 md:p-14">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium tracking-widest text-slate-400">
          FREDERICO WESTPHALEN · RS
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAudioSettings(true)}
            aria-label="Configurações de áudio"
            className="flex h-10 items-center gap-2 rounded border border-slate-700 bg-[#121620] px-3 text-xs font-semibold text-slate-200 hover:border-amber-400 hover:text-amber-300 transition-colors cursor-pointer"
          >
            <SlidersHorizontal className="h-4 w-4" />
            <span>Áudio</span>
          </button>
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? 'Ativar áudio' : 'Silenciar áudio'}
            className="flex h-10 w-10 items-center justify-center rounded border border-slate-700 bg-[#121620] text-slate-200 hover:border-amber-400 hover:text-amber-300 transition-colors cursor-pointer"
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
        </div>
      </div>

      <div className="max-w-xl">
        {/* Bespoke inline SVG Title Lockup */}
        <svg
          viewBox="0 0 500 128"
          className="w-full max-w-[460px] mb-5"
          role="img"
          aria-label="GTA Classic: Frederico Westphalen"
        >
          <rect x="0" y="6" width="44" height="5" fill="#f59e0b" />
          <text
            x="0"
            y="62"
            fill="#f8fafc"
            fontFamily="Barlow Condensed, sans-serif"
            fontWeight="800"
            fontSize="60"
            letterSpacing="2"
          >
            GTA CLASSIC
          </text>
          <text
            x="2"
            y="104"
            fill="#fbbf24"
            fontFamily="Barlow Condensed, sans-serif"
            fontWeight="700"
            fontSize="26"
            letterSpacing="5"
          >
            FREDERICO WESTPHALEN
          </text>
        </svg>

        <p className="max-w-md text-[15px] leading-relaxed text-slate-300 mb-6">
          Explore as ruas reais de Frederico Westphalen, pilote doze modelos de veículos,
          despiste buscas policiais de até seis estrelas e construa novas cidades no editor integrado.
        </p>

        {/* City Selector for Built-in & Custom Maps */}
        <div className="mb-5 max-w-sm">
          <label
            htmlFor="city-select"
            className="flex items-center gap-1.5 text-xs font-medium text-slate-400 mb-1.5"
          >
            <Map className="h-3.5 w-3.5 text-amber-400" />
            <span>Cidade Selecionada</span>
          </label>
          <select
            id="city-select"
            disabled={isBusy}
            value={selectedCityId}
            onChange={(e) => onSelectCity(e.target.value)}
            className="w-full rounded border border-slate-700 bg-[#121620] px-3 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-none disabled:opacity-60 cursor-pointer"
          >
            <option value={BUILTIN_FREDERICO_MAP_ID}>
              Frederico Westphalen · RS (Cidade Oficial · OSM Real)
            </option>
            {savedCities.map((city) => (
              <option key={city.id} value={city.id}>
                {city.name} ({city.gridCols}×{city.gridRows})
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {showContinue ? (
            <>
              <button
                type="button"
                disabled={isBusy}
                onClick={onContinue}
                className="px-7 py-3 rounded bg-amber-400 text-slate-950 font-display text-xl font-bold tracking-wide hover:bg-amber-300 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
              >
                Continuar{savedMoney !== null ? ` ($${savedMoney.toLocaleString('pt-BR')})` : ''}
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={onStartNew}
                className="px-6 py-3 rounded border border-slate-600 bg-[#121620] text-slate-100 font-display text-xl font-semibold tracking-wide hover:border-slate-400 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
              >
                Novo Jogo
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={isBusy}
              onClick={onStartNew}
              className="px-8 py-3 rounded bg-amber-400 text-slate-950 font-display text-xl font-bold tracking-wide hover:bg-amber-300 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
            >
              {isBusy
                ? 'Carregando Cidade...'
                : isOfficialCity
                  ? 'Iniciar Jogo'
                  : 'Jogar Cidade'}
            </button>
          )}

          <button
            type="button"
            disabled={isBusy}
            onClick={onOpenEditor}
            className="flex items-center gap-2 px-6 py-3 rounded border border-cyan-500/50 bg-[#101826] text-cyan-200 font-display text-xl font-semibold tracking-wide hover:border-cyan-400 hover:bg-cyan-500/15 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
          >
            <PencilRuler className="h-5 w-5" />
            <span>Editor de Mapas</span>
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={onOpenCityViewer}
            className="flex items-center gap-2 px-5 py-3 rounded border border-emerald-500/50 bg-[#101c18] text-emerald-200 font-display text-xl font-semibold tracking-wide hover:border-emerald-400 hover:bg-emerald-500/15 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Globe2 className="h-5 w-5" />
            <span>Mapa GeoJSON</span>
          </button>
        </div>
      </div>

      <div className="text-xs tracking-wide text-slate-400 font-mono-tabular">
        WASD Mover · E Entrar/Sair do Veículo · Mouse Mirar/Atirar · Q Trocar Arma · Espaço Freio de Mão · ESC Pausar
      </div>

      {showAudioSettings && (
        <AudioSettingsPanel onClose={() => setShowAudioSettings(false)} />
      )}
    </div>
  );
}
