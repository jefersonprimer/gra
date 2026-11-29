import { useEffect, useMemo, useRef, useState } from 'react';
import type { GeoJsonObject } from 'geojson';
import {
  ArrowLeft,
  Eye,
  EyeOff,
  FolderUp,
  Layers,
  Maximize2,
  PanelRightClose,
  PanelRightOpen,
  PencilRuler,
  Play,
  RefreshCw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { eventBus } from '../../engine/core/EventBus';
import { gameBridge } from '../../engine/core/GameBridge';
import type { CityViewerSnapshot } from '../../games/city/CityScene';
import {
  FREDERICO_WESTPHALEN_CONFIG,
  OSM_LAYER_DEFINITIONS,
  type OsmLayerMeta,
} from '../../systems/city/CityTypes';
import { convertGeoJsonToCityBundle } from '../../systems/city/GeoJsonConverter';
import { convertImportedCityToPlayableMap } from '../../systems/city/OsmToPlayableMap';

interface CityViewerUIProps {
  onExitToTitle: () => void;
}

const INITIAL_VIEWER: CityViewerSnapshot = {
  status: 'loading',
  errorMessage: null,
  metadata: null,
  zoom: 1,
  cursorX: 0,
  cursorY: 0,
  hoveredFeature: null,
  loadedLayers: [],
  layerVisibility: {},
  layerCounts: {},
};

const GROUP_LABELS: Array<{ id: OsmLayerMeta['group']; title: string }> = [
  { id: 'base', title: 'Mapa Base' },
  { id: 'infra', title: 'Infra & Bairros' },
  { id: 'services', title: 'Serviços Públicos' },
  { id: 'commerce', title: 'Comércio & Lazer' },
];

export function CityViewerUI({ onExitToTitle }: CityViewerUIProps) {
  const [viewer, setViewer] = useState<CityViewerSnapshot>(INITIAL_VIEWER);
  const [localError, setLocalError] = useState<string | null>(null);
  const [layersOpen, setLayersOpen] = useState(true);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const unsub = eventBus.on('city_viewer_state_changed', (next) => {
      setViewer(next);
    });
    return () => unsub();
  }, []);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLocalError(null);
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = typeof reader.result === 'string' ? reader.result : '';
        const parsed = JSON.parse(text) as GeoJsonObject;
        const bundle = convertGeoJsonToCityBundle(parsed, FREDERICO_WESTPHALEN_CONFIG);
        gameBridge.cityViewerLoadBundle(bundle);
      } catch (err) {
        setLocalError(
          err instanceof Error ? err.message : 'Não foi possível importar o arquivo GeoJSON.'
        );
      }
    };
    reader.readAsText(file);
  };

  const handleOpenInEditor = () => {
    const bundle = gameBridge.cityViewerGetBundle();
    if (!bundle) {
      setLocalError('Carregue um mapa GeoJSON antes de abrir no editor.');
      return;
    }
    const playableMap = convertImportedCityToPlayableMap(bundle);
    gameBridge.openEditorFromCityViewer(playableMap);
  };

  const handlePlayInGta = () => {
    const bundle = gameBridge.cityViewerGetBundle();
    if (!bundle) {
      setLocalError('Carregue um mapa GeoJSON antes de iniciar o jogo.');
      return;
    }
    const playableMap = convertImportedCityToPlayableMap(bundle);
    gameBridge.playMapFromExternalScene(playableMap);
  };

  const visibleLayerDefs = useMemo(() => {
    const loadedSet = new Set(viewer.loadedLayers);
    return OSM_LAYER_DEFINITIONS.filter(
      (def) =>
        loadedSet.size === 0 ||
        loadedSet.has(def.id) ||
        (viewer.layerCounts[def.id] ?? 0) > 0
    );
  }, [viewer.loadedLayers, viewer.layerCounts]);

  const anyPoiVisible = useMemo(
    () =>
      OSM_LAYER_DEFINITIONS.some(
        (d) =>
          (d.group === 'services' || d.group === 'commerce') &&
          viewer.layerVisibility[d.id] !== false
      ),
    [viewer.layerVisibility]
  );

  const meta = viewer.metadata;

  return (
    <div className="fixed inset-0 z-30 pointer-events-none flex flex-col justify-between text-slate-100 select-none">
      {/* Top Bar */}
      <header className="pointer-events-auto h-12 shrink-0 border-b border-slate-700/90 bg-[#0d1017]/95 px-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onExitToTitle}
            className="flex items-center gap-1.5 rounded border border-slate-700 bg-[#141923] px-3 h-8 text-xs font-medium text-slate-200 hover:border-amber-400 hover:text-amber-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Menu Principal</span>
          </button>
          <span className="font-display text-lg font-extrabold tracking-wide text-amber-400 whitespace-nowrap shrink-0">
            {meta ? meta.cityName : 'Frederico Westphalen'}
          </span>
          {meta && (
            <span className="hidden xl:inline text-xs text-slate-400 font-mono-tabular whitespace-nowrap truncate">
              {meta.dimensionsMeters.width}m × {meta.dimensionsMeters.height}m ·{' '}
              {meta.dimensionsPixels.width}×{meta.dimensionsPixels.height}px ·{' '}
              {meta.pixelsPerMeter} px/m
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {viewer.status === 'ready' && (
            <>
              <button
                type="button"
                onClick={handleOpenInEditor}
                className="flex items-center gap-1.5 rounded border border-cyan-500/60 bg-cyan-500/12 px-3 h-8 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/22 transition-colors cursor-pointer whitespace-nowrap"
              >
                <PencilRuler className="h-3.5 w-3.5" />
                <span>Editar no Editor</span>
              </button>
              <button
                type="button"
                onClick={handlePlayInGta}
                className="flex items-center gap-1.5 rounded bg-emerald-400 px-3.5 h-8 text-xs font-bold text-slate-950 hover:bg-emerald-300 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>Jogar GTA Neste Mapa</span>
              </button>
              <button
                type="button"
                onClick={() => setLayersOpen((v) => !v)}
                title="Painel de Camadas (.geojson)"
                className={`flex items-center gap-1.5 rounded border px-2.5 h-8 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  layersOpen
                    ? 'border-amber-400/70 bg-amber-400/12 text-amber-300'
                    : 'border-slate-700 bg-[#141923] text-slate-300 hover:border-slate-500'
                }`}
              >
                {layersOpen ? (
                  <PanelRightClose className="h-3.5 w-3.5" />
                ) : (
                  <PanelRightOpen className="h-3.5 w-3.5" />
                )}
                <span>Camadas ({visibleLayerDefs.length})</span>
              </button>
              <div className="mx-1 h-5 w-px bg-slate-800" />
            </>
          )}

          <button
            type="button"
            onClick={() => gameBridge.cityViewerZoomBy(0.8)}
            title="Diminuir zoom"
            className="flex h-8 w-8 items-center justify-center rounded border border-slate-700 bg-[#141923] text-slate-200 hover:border-amber-400 cursor-pointer"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => gameBridge.cityViewerResetZoom()}
            title="Zoom 100%"
            className="h-8 min-w-[54px] rounded border border-slate-700 bg-[#141923] px-2 text-xs font-mono-tabular text-slate-200 hover:border-amber-400 cursor-pointer whitespace-nowrap"
          >
            {Math.round(viewer.zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => gameBridge.cityViewerZoomBy(1.25)}
            title="Aumentar zoom"
            className="flex h-8 w-8 items-center justify-center rounded border border-slate-700 bg-[#141923] text-slate-200 hover:border-amber-400 cursor-pointer"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => gameBridge.cityViewerFitMap()}
            title="Enquadrar região"
            className="flex h-8 w-8 items-center justify-center rounded border border-slate-700 bg-[#141923] text-slate-200 hover:border-amber-400 cursor-pointer"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>

          <div className="mx-1 h-5 w-px bg-slate-800" />

          <button
            type="button"
            onClick={() => gameBridge.cityViewerReloadPublic('/maps/frederico')}
            title="Recarregar de /maps/frederico"
            className="flex items-center gap-1.5 rounded border border-slate-700 bg-[#141923] px-3 h-8 text-xs font-medium text-slate-200 hover:border-cyan-400 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Recarregar</span>
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 rounded bg-amber-400 px-3.5 h-8 text-xs font-bold text-slate-950 hover:bg-amber-300 transition-colors cursor-pointer whitespace-nowrap"
          >
            <FolderUp className="h-3.5 w-3.5" />
            <span>Carregar .geojson</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".geojson,.json,application/geo+json,application/json"
            onChange={handleFileChange}
            className="hidden"
          />
        </div>
      </header>

      {/* Main Content Area: Center Status + Right Layered GeoJSON Dock */}
      <div className="flex-1 min-h-0 flex justify-between pointer-events-none">
        <div className="flex-1 flex items-center justify-center p-6 pointer-events-none">
          {viewer.status === 'loading' && (
            <div className="pointer-events-auto rounded-lg border border-slate-700 bg-[#10141d]/95 px-6 py-4 text-sm text-slate-200">
              Carregando camadas GeoJSON em /maps/frederico...
            </div>
          )}

          {(viewer.status === 'missing' || viewer.status === 'error' || localError) && (
            <div className="pointer-events-auto max-w-lg rounded-lg border border-slate-700 bg-[#10141d]/96 p-6 text-slate-100">
              <h2 className="font-display text-2xl font-bold text-amber-400">
                Mapa GeoJSON não encontrado em public/maps/frederico
              </h2>
              <p className="mt-2 text-sm text-slate-300 leading-relaxed">
                Adicione os arquivos de camada (
                <span className="font-mono-tabular text-slate-100">roads.geojson</span>,{' '}
                <span className="font-mono-tabular text-slate-100">buildings.geojson</span>,{' '}
                <span className="font-mono-tabular text-slate-100">water.geojson</span>,{' '}
                <span className="font-mono-tabular text-slate-100">banks.geojson</span>, etc.) em{' '}
                <span className="font-mono-tabular text-amber-300">public/maps/frederico/</span> ou
                execute <span className="font-mono-tabular text-amber-300">npm run import:city</span>.
              </p>
              {(viewer.errorMessage || localError) && (
                <p className="mt-2 text-xs text-red-400">
                  {localError ?? viewer.errorMessage}
                </p>
              )}
              <div className="mt-5 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center gap-2 rounded bg-amber-400 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-300 cursor-pointer"
                >
                  <FolderUp className="h-4 w-4" />
                  <span>Selecionar .geojson agora</span>
                </button>
                <button
                  type="button"
                  onClick={onExitToTitle}
                  className="rounded border border-slate-700 bg-[#141923] px-4 py-2 text-xs font-medium text-slate-300 hover:border-slate-500 cursor-pointer"
                >
                  Voltar
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Collapsible Camadas (.geojson) Sidebar */}
        {viewer.status === 'ready' && layersOpen && (
          <aside className="pointer-events-auto w-72 shrink-0 border-l border-slate-700/90 bg-[#0d1017]/95 flex flex-col min-h-0">
            <div className="p-3 border-b border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber-300">
                <Layers className="h-3.5 w-3.5" />
                <span>Camadas (.geojson)</span>
              </div>
              <button
                type="button"
                onClick={() => gameBridge.cityViewerSetAllPoiLayersVisible(!anyPoiVisible)}
                className="rounded border border-slate-700 bg-[#141923] px-2 py-1 text-[11px] font-medium text-slate-200 hover:border-amber-400 cursor-pointer whitespace-nowrap"
              >
                {anyPoiVisible ? 'Ocultar POIs' : 'Mostrar POIs'}
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-4 text-xs">
              {GROUP_LABELS.map((grp) => {
                const items = visibleLayerDefs.filter((d) => d.group === grp.id);
                if (items.length === 0) return null;
                return (
                  <div key={grp.id}>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                      {grp.title}
                    </div>
                    <div className="space-y-1">
                      {items.map((def) => {
                        const visible = viewer.layerVisibility[def.id] !== false;
                        const count = viewer.layerCounts[def.id] ?? 0;
                        return (
                          <button
                            key={def.id}
                            type="button"
                            onClick={() => gameBridge.cityViewerSetLayerVisible(def.id, !visible)}
                            className={`w-full flex items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-left transition-colors cursor-pointer ${
                              visible
                                ? 'border-slate-700 bg-[#141923] text-slate-100 hover:border-slate-500'
                                : 'border-slate-800/80 bg-[#0b0e14] text-slate-500 hover:text-slate-300'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className="h-3 w-3 shrink-0 rounded-[2px] border border-white/20"
                                style={{ backgroundColor: def.swatch, opacity: visible ? 1 : 0.35 }}
                              />
                              <span className="truncate">{def.label}</span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-mono-tabular text-[11px] text-slate-400">
                                {count}
                              </span>
                              {visible ? (
                                <Eye className="h-3.5 w-3.5 text-amber-400" />
                              ) : (
                                <EyeOff className="h-3.5 w-3.5 text-slate-600" />
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </aside>
        )}
      </div>

      {/* Bottom Attribution & Metrics Strip */}
      <footer className="pointer-events-auto h-8 shrink-0 border-t border-slate-700/90 bg-[#0d1017]/95 px-4 flex items-center justify-between gap-4 text-[11px] font-mono-tabular text-slate-400">
        <div className="flex items-center gap-4 min-w-0">
          <span>
            Cursor: {viewer.cursorX}, {viewer.cursorY} px
          </span>
          {viewer.hoveredFeature && (
            <span className="text-amber-300 truncate">{viewer.hoveredFeature}</span>
          )}
        </div>
        <div className="flex items-center gap-4 shrink-0">
          {meta && (
            <>
              <span>Ruas: {meta.counts.roads}</span>
              <span>Edifícios: {meta.counts.buildings}</span>
              <span>Áreas: {meta.counts.areas}</span>
              {typeof meta.counts.pois === 'number' && <span>POIs: {meta.counts.pois}</span>}
            </>
          )}
          <span className="text-slate-300">
            {meta?.attribution ?? 'Dados geográficos © OpenStreetMap contributors — ODbL.'}
          </span>
        </div>
      </footer>
    </div>
  );
}
