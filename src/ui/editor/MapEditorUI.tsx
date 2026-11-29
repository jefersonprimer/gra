import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Box,
  Building2,
  Check,
  CircleDot,
  Copy,
  Crosshair,
  Download,
  Eraser,
  Eye,
  EyeOff,
  FilePlus2,
  FolderOpen,
  Footprints,
  GitCommitHorizontal,
  Globe2,
  Grid,
  Hand,
  Lock,
  Magnet,
  Maximize2,
  MousePointer2,
  Package,
  Paintbrush,
  Play,
  Redo2,
  RefreshCw,
  RotateCcw,
  Route,
  Save,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  TrafficCone,
  Trash2,
  Trees,
  Undo2,
  Unlock,
  Upload,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  EDITOR_OBJECT_PRESETS,
  type EditorSnapshot,
  type EditorToolId,
  type TerrainBrushMode,
} from '../../editor/EditorTypes';
import {
  mapStorage,
  parseAndValidateMapJson,
  serializeMapToJson,
  type SavedCitySummary,
} from '../../editor/MapSerializer';
import { createStarterCityMap } from '../../editor/MapTemplates';
import { eventBus } from '../../engine/core/EventBus';
import { gameBridge } from '../../engine/core/GameBridge';
import { OSM_LAYER_DEFINITIONS } from '../../systems/city/CityTypes';
import { BUILTIN_FREDERICO_MAP_ID, loadFredericoPlayableMap } from '../../systems/city/OsmToPlayableMap';
import {
  ARCHETYPE_LABELS_PT,
  COLOR_PRESET_PALETTES,
  DEFAULT_PROCEDURAL_OPTIONS,
  type BuildingArchetype,
  type BuildingCategory,
  type ProceduralWorldGenerationOptions,
  type RoofStyle,
} from '../../systems/ProceduralWorldGenerator/ProceduralWorldTypes';
import { DEFAULT_ROAD_CONFIG, type RoadSurfaceStyle } from '../../systems/roads/RoadConfig';
import type { NpcSpawnBehavior, NpcSpawnKind, TileTerrainType, ZoneKind } from '../../world/districts/DistrictTypes';
import { AssetBrowserPanel } from './AssetBrowserPanel';

interface MapEditorUIProps {
  onExitToTitle: () => void;
  onTestPlay: () => void;
  onPlaySavedCity: (cityId: string) => void;
}

const TOOL_ITEMS: Array<{ id: EditorToolId; label: string; icon: typeof MousePointer2 }> = [
  { id: 'pan', label: 'Mover Mapa', icon: Hand },
  { id: 'select', label: 'Selecionar', icon: MousePointer2 },
  { id: 'erase', label: 'Apagar', icon: Eraser },
  { id: 'paint_terrain', label: 'Terreno/Rua', icon: Paintbrush },
  { id: 'place_building', label: 'Prédios', icon: Building2 },
  { id: 'place_object', label: 'Objetos', icon: Box },
  { id: 'place_procedural', label: '3D Manual', icon: Trees },
  { id: 'pick_procedural_region', label: 'Região 3D', icon: Crosshair },
  { id: 'place_asset', label: 'Carimbar', icon: Package },
  { id: 'place_collision', label: 'Colisão', icon: ShieldAlert },
  { id: 'traffic_node', label: 'Nó Viário', icon: CircleDot },
  { id: 'traffic_edge', label: 'Via/Faixa', icon: GitCommitHorizontal },
  { id: 'traffic_signal', label: 'Semáforo', icon: TrafficCone },
  { id: 'ped_node', label: 'Nó Pedestre', icon: Footprints },
  { id: 'ped_edge', label: 'Rota Ped.', icon: Route },
];

const TERRAIN_OPTIONS: Array<{ id: TileTerrainType; label: string; swatch: string }> = [
  { id: 'road', label: 'Rua', swatch: '#262a31' },
  { id: 'avenue', label: 'Avenida', swatch: '#181c24' },
  { id: 'sidewalk', label: 'Calçada', swatch: '#747b84' },
  { id: 'crosswalk', label: 'Faixa Ped.', swatch: '#cbd5e1' },
  { id: 'grass', label: 'Grama', swatch: '#365334' },
  { id: 'plaza', label: 'Praça', swatch: '#8a8478' },
  { id: 'parking', label: 'Estac.', swatch: '#2d3138' },
  { id: 'water', label: 'Água', swatch: '#1e4e79' },
  { id: 'empty', label: 'Vazio', swatch: '#11151d' },
];

const BUILDING_OPTIONS: Array<{ id: ZoneKind; label: string }> = [
  { id: 'house', label: 'Casa' },
  { id: 'shop', label: 'Loja' },
  { id: 'building', label: 'Prédio' },
  { id: 'warehouse', label: 'Galpão' },
  { id: 'park', label: 'Parque' },
  { id: 'parking', label: 'Estacionamento' },
  { id: 'gas_station', label: 'Posto' },
  { id: 'containers', label: 'Pátio' },
  { id: 'plaza', label: 'Praça' },
];

const ROOF_COLORS: Array<{ hex: number; css: string; name: string }> = [
  { hex: 0x334155, css: '#334155', name: 'Ardósia' },
  { hex: 0x7c4a3a, css: '#7c4a3a', name: 'Terracota' },
  { hex: 0x1e293b, css: '#1e293b', name: 'Grafite' },
  { hex: 0x475569, css: '#475569', name: 'Aço' },
  { hex: 0x4c1d95, css: '#4c1d95', name: 'Vinho' },
  { hex: 0x1e3a8a, css: '#1e3a8a', name: 'Azul' },
  { hex: 0x2f6b3c, css: '#2f6b3c', name: 'Verde' },
  { hex: 0x713f12, css: '#713f12', name: 'Bronze' },
];

const PROC_VEG_PRESETS: Array<{ kindId: string; label: string }> = [
  { kindId: 'tree:ipe_amarelo', label: 'Ipê Amarelo' },
  { kindId: 'tree:ipe_roxo', label: 'Ipê Roxo' },
  { kindId: 'tree:araucaria', label: 'Araucária (Pinheiro)' },
  { kindId: 'tree:palmeira', label: 'Palmeira Imperial' },
  { kindId: 'tree:urbana_copa', label: 'Árvore Urbana' },
  { kindId: 'tree:figueira', label: 'Figueira Grande' },
  { kindId: 'bush', label: 'Arbusto' },
  { kindId: 'grass_tuft', label: 'Moita de Grama' },
  { kindId: 'flower_bed', label: 'Canteiro de Flores' },
  { kindId: 'ornamental_pot', label: 'Vaso Ornamental' },
];

const PROC_URBAN_PRESETS: Array<{ kindId: string; label: string }> = [
  { kindId: 'streetlight', label: 'Poste de Luz' },
  { kindId: 'traffic_signal', label: 'Semáforo 3D' },
  { kindId: 'traffic_sign', label: 'Placa de Trânsito' },
  { kindId: 'street_sign', label: 'Placa de Rua' },
  { kindId: 'crosswalk', label: 'Faixa de Pedestres' },
  { kindId: 'speed_bump', label: 'Lombada' },
  { kindId: 'hydrant', label: 'Hidrante' },
  { kindId: 'trash_bin', label: 'Lixeira Urbana' },
  { kindId: 'bench', label: 'Banco de Praça' },
  { kindId: 'bus_shelter', label: 'Abrigo de Ônibus' },
  { kindId: 'wall', label: 'Muro de Alvenaria' },
  { kindId: 'fence', label: 'Cerca / Grade' },
  { kindId: 'gate', label: 'Portão' },
  { kindId: 'power_box', label: 'Caixa de Energia' },
  { kindId: 'manhole', label: 'Bueiro / Tampão' },
];

const ARCHETYPE_CATEGORIES: Record<BuildingArchetype, BuildingCategory> = {
  house_small: 'residential',
  house_medium: 'residential',
  house_large: 'residential',
  house_sobrado: 'residential',
  house_garage: 'residential',
  house_walled: 'residential',
  house_yard: 'residential',
  market: 'commercial',
  pharmacy: 'commercial',
  shop: 'commercial',
  restaurant: 'commercial',
  gas_station: 'commercial',
  workshop: 'commercial',
  dealership: 'commercial',
  warehouse: 'commercial',
  hospital: 'public',
  school: 'public',
  city_hall: 'public',
  health_clinic: 'public',
  fire_station: 'public',
  police_station: 'public',
  prison: 'public',
  apartment_block: 'highrise',
  commercial_tower: 'highrise',
  office_building: 'highrise',
  mixed_midrise: 'highrise',
};

const PROC_COLOR_SWATCHES: Array<{ hex: number; css: string }> = [
  { hex: 0xf4efe6, css: '#f4efe6' },
  { hex: 0xeadbc8, css: '#eadbc8' },
  { hex: 0xfde68a, css: '#fde68a' },
  { hex: 0xfecaca, css: '#fecaca' },
  { hex: 0xdbeafe, css: '#dbeafe' },
  { hex: 0xd1fae5, css: '#d1fae5' },
  { hex: 0xe2e8f0, css: '#e2e8f0' },
  { hex: 0x94a3b8, css: '#94a3b8' },
  { hex: 0xa8432b, css: '#a8432b' },
  { hex: 0x7c3626, css: '#7c3626' },
  { hex: 0x475569, css: '#475569' },
  { hex: 0x1e293b, css: '#1e293b' },
];

const INITIAL_SNAPSHOT: EditorSnapshot = {
  mapId: 'starter',
  mapName: 'Costa Dourada',
  gridCols: 48,
  gridRows: 48,
  tileSize: 52,
  worldWidth: 2496,
  worldHeight: 2496,
  activeTool: 'paint_terrain',
  activeTerrain: 'road',
  brushSize: 1,
  brushMode: 'cell',
  activeBuildingKind: 'building',
  activeObjectPresetIndex: 0,
  activeAssetId: null,
  edgeBidirectional: true,
  edgeLanes: 1,
  edgeRoadType: 'street',
  pedEdgeKind: 'sidewalk',
  activeLayer: 'terrain',
  layers: [],
  hasOsmBase: false,
  osmLayerVisibility: {},
  osmLayerCounts: {},
  proceduralRoadConfig: DEFAULT_ROAD_CONFIG,
  showGrid: true,
  snapToGrid: true,
  zoom: 0.75,
  cursorWorldX: 0,
  cursorWorldY: 0,
  cursorCol: 0,
  cursorRow: 0,
  canUndo: false,
  canRedo: false,
  pendingConnectNodeId: null,
  selection: null,
  counts: {
    buildings: 0,
    props: 0,
    collisions: 0,
    npcs: 0,
    customObjects: 0,
    roadNodes: 0,
    roadEdges: 0,
    signals: 0,
    pedNodes: 0,
    pedEdges: 0,
  },
  proceduralViewEnabled: true,
  proceduralPitchDeg: 70,
  proceduralYawDeg: 0,
  proceduralActiveRegion: { rx: 0, ry: 0 },
  proceduralBairros: [],
  proceduralPreview: null,
  proceduralPlacePreset: null,
  proceduralCounts: {
    buildings: 0,
    vegetation: 0,
    urbanObjects: 0,
    locked: 0,
  },
};

export function MapEditorUI({
  onExitToTitle,
  onTestPlay,
  onPlaySavedCity,
}: MapEditorUIProps) {
  const [snap, setSnap] = useState<EditorSnapshot>(INITIAL_SNAPSHOT);
  const [modal, setModal] = useState<'none' | 'grid' | 'library'>('none');
  const [gridColsInput, setGridColsInput] = useState(48);
  const [gridRowsInput, setGridRowsInput] = useState(48);
  const [newCityNameInput, setNewCityNameInput] = useState('Nova Metrópole');
  const [savedCities, setSavedCities] = useState<SavedCitySummary[]>([]);
  const [isImportingOsm, setIsImportingOsm] = useState(false);
  const [osmLayersOpen, setOsmLayersOpen] = useState(false);
  const [proceduralRoadsOpen, setProceduralRoadsOpen] = useState(false);
  const [proceduralWorldOpen, setProceduralWorldOpen] = useState(true);
  const [procPaletteTab, setProcPaletteTab] = useState<'building' | 'vegetation' | 'urban'>('building');
  const [procOpts, setProcOpts] = useState<ProceduralWorldGenerationOptions>({
    ...DEFAULT_PROCEDURAL_OPTIONS,
  });
  const [statusMessage, setStatusMessage] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const unsub = eventBus.on('editor_state_changed', (next) => {
      setSnap(next);
    });
    return () => unsub();
  }, []);

  const showStatus = (text: string, tone: 'ok' | 'err' = 'ok') => {
    setStatusMessage({ text, tone });
    window.setTimeout(() => setStatusMessage(null), 3200);
  };

  const refreshLibrary = () => {
    setSavedCities(mapStorage.listMaps());
  };

  const handleOpenGridModal = () => {
    setGridColsInput(snap.gridCols);
    setGridRowsInput(snap.gridRows);
    setNewCityNameInput(snap.mapName);
    setModal('grid');
  };

  const handleOpenLibraryModal = () => {
    refreshLibrary();
    setModal('library');
  };

  const handleQuickSave = () => {
    const current = gameBridge.editorGetMap();
    if (!current) return;
    const saved = mapStorage.saveMap(current);
    mapStorage.setSelectedPlayMapId(saved.id ?? BUILTIN_FREDERICO_MAP_ID);
    refreshLibrary();
    showStatus(`Mapa "${saved.name}" salvo na biblioteca local.`);
  };

  const handleExportJson = () => {
    const current = gameBridge.editorGetMap();
    if (!current) return;
    const json = serializeMapToJson(current, true);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const safeName = (current.name || 'cidade')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_');
    link.href = url;
    link.download = `${safeName}.json`;
    link.click();
    URL.revokeObjectURL(url);
    showStatus('Arquivo JSON exportado.');
  };

  const handleImportJsonFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const parsed = parseAndValidateMapJson(text);
      if (!parsed.ok) {
        showStatus(parsed.error, 'err');
        return;
      }
      gameBridge.editorLoadMap(parsed.map);
      setModal('none');
      showStatus(`Mapa "${parsed.map.name}" carregado via JSON.`);
    };
    reader.readAsText(file);
  };

  const handleCreateEmpty = () => {
    const cols = Math.max(8, Math.min(256, Number(gridColsInput) || 48));
    const rows = Math.max(8, Math.min(256, Number(gridRowsInput) || 48));
    gameBridge.editorCreateNewMap(cols, rows, newCityNameInput.trim() || 'Nova Cidade');
    setModal('none');
    showStatus(`Novo mapa ${cols}×${rows} criado.`);
  };

  const handleCreateStarter = () => {
    const starter = createStarterCityMap(newCityNameInput.trim() || 'Costa Dourada (Starter)');
    gameBridge.editorLoadMap(starter);
    setModal('none');
    showStatus('Cidade inicial carregada no editor.');
  };

  const handleImportFredericoOsm = async () => {
    if (isImportingOsm) return;
    setIsImportingOsm(true);
    try {
      const osmMap = await loadFredericoPlayableMap();
      gameBridge.editorLoadMap(osmMap);
      setModal('none');
      showStatus('Frederico Westphalen (OSM Real) carregada com trânsito e colisões no editor.');
    } catch (err) {
      showStatus(
        err instanceof Error ? err.message : 'Falha ao importar Frederico Westphalen.',
        'err'
      );
    } finally {
      setIsImportingOsm(false);
    }
  };

  const handleResizeCurrent = () => {
    const cols = Math.max(8, Math.min(256, Number(gridColsInput) || 48));
    const rows = Math.max(8, Math.min(256, Number(gridRowsInput) || 48));
    gameBridge.editorResizeGrid(cols, rows);
    setModal('none');
    showStatus(`Grade redimensionada para ${cols}×${rows} blocos.`);
  };

  const sel = snap.selection;

  return (
    <div className="fixed inset-0 z-30 pointer-events-none flex flex-col justify-between text-slate-100 select-none">
      {/* Top Toolbar */}
      <header className="pointer-events-auto h-12 shrink-0 border-b border-slate-700/90 bg-[#0d1017]/95 px-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-display text-lg font-extrabold tracking-wide text-amber-400 whitespace-nowrap shrink-0">
            EDITOR DE MAPAS
          </span>
          <span className="text-slate-600 shrink-0">|</span>
          <input
            type="text"
            value={snap.mapName}
            onChange={(e) => gameBridge.editorSetMapName(e.target.value)}
            aria-label="Nome da cidade"
            className="w-44 rounded border border-slate-700 bg-[#141923] px-2.5 py-1 text-xs font-medium text-slate-100 focus:border-amber-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={handleOpenGridModal}
            title="Configurar grade ou criar novo mapa (até 256×256)"
            className="flex items-center gap-1.5 rounded border border-slate-700 bg-[#141923] px-2.5 py-1 text-xs font-mono-tabular text-slate-200 hover:border-amber-400 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <FilePlus2 className="h-3.5 w-3.5 text-amber-400" />
            <span>{snap.gridCols}×{snap.gridRows}</span>
          </button>
        </div>

        {/* Center Undo/Redo, Grid/Snap, Zoom */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={!snap.canUndo}
            onClick={() => gameBridge.editorUndo()}
            title="Desfazer (Ctrl+Z)"
            className={`flex h-8 w-8 items-center justify-center rounded border transition-colors ${
              snap.canUndo
                ? 'border-slate-700 bg-[#141923] text-slate-200 hover:border-amber-400 cursor-pointer'
                : 'border-slate-800 bg-[#0f131b] text-slate-600 cursor-not-allowed'
            }`}
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!snap.canRedo}
            onClick={() => gameBridge.editorRedo()}
            title="Refazer (Ctrl+Y)"
            className={`flex h-8 w-8 items-center justify-center rounded border transition-colors ${
              snap.canRedo
                ? 'border-slate-700 bg-[#141923] text-slate-200 hover:border-amber-400 cursor-pointer'
                : 'border-slate-800 bg-[#0f131b] text-slate-600 cursor-not-allowed'
            }`}
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>

          <div className="mx-1 h-5 w-px bg-slate-800" />

          <button
            type="button"
            onClick={() => gameBridge.editorToggleGrid()}
            title="Mostrar/ocultar grade"
            className={`flex items-center gap-1 rounded border px-2.5 h-8 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              snap.showGrid
                ? 'border-cyan-500/60 bg-cyan-500/10 text-cyan-300'
                : 'border-slate-700 bg-[#141923] text-slate-400 hover:text-slate-200'
            }`}
          >
            <Grid className="h-3.5 w-3.5" />
            <span>Grade</span>
          </button>
          <button
            type="button"
            onClick={() => gameBridge.editorToggleSnap()}
            title="Alinhamento automático à grade"
            className={`flex items-center gap-1 rounded border px-2.5 h-8 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              snap.snapToGrid
                ? 'border-cyan-500/60 bg-cyan-500/10 text-cyan-300'
                : 'border-slate-700 bg-[#141923] text-slate-400 hover:text-slate-200'
            }`}
          >
            <Magnet className="h-3.5 w-3.5" />
            <span>Snap</span>
          </button>
          <button
            type="button"
            onClick={() =>
              gameBridge.editorSetProceduralView(
                !snap.proceduralViewEnabled,
                snap.proceduralPitchDeg,
                snap.proceduralYawDeg
              )
            }
            title="Ativar/Desativar camada procedural 3D (2.5D)"
            className={`flex items-center gap-1 rounded border px-2.5 h-8 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              snap.proceduralViewEnabled
                ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                : 'border-slate-700 bg-[#141923] text-slate-400 hover:text-slate-200'
            }`}
          >
            <Box className="h-3.5 w-3.5" />
            <span>3D</span>
          </button>

          <div className="mx-1 h-5 w-px bg-slate-800" />

          <button
            type="button"
            onClick={() => gameBridge.editorZoomBy(0.8)}
            title="Diminuir zoom"
            className="flex h-8 w-8 items-center justify-center rounded border border-slate-700 bg-[#141923] text-slate-200 hover:border-amber-400 cursor-pointer"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => gameBridge.editorResetZoom()}
            title="Zoom 100%"
            className="h-8 min-w-[52px] rounded border border-slate-700 bg-[#141923] px-2 text-xs font-mono-tabular text-slate-200 hover:border-amber-400 cursor-pointer whitespace-nowrap"
          >
            {Math.round(snap.zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => gameBridge.editorZoomBy(1.25)}
            title="Aumentar zoom"
            className="flex h-8 w-8 items-center justify-center rounded border border-slate-700 bg-[#141923] text-slate-200 hover:border-amber-400 cursor-pointer"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => gameBridge.editorFitMap()}
            title="Enquadrar mapa inteiro"
            className="flex h-8 w-8 items-center justify-center rounded border border-slate-700 bg-[#141923] text-slate-200 hover:border-amber-400 cursor-pointer"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Right File & Mode Actions */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleQuickSave}
            className="flex items-center gap-1.5 rounded border border-slate-700 bg-[#141923] px-3 h-8 text-xs font-medium text-slate-200 hover:border-emerald-400 hover:text-emerald-300 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Save className="h-3.5 w-3.5" />
            <span>Salvar</span>
          </button>
          <button
            type="button"
            onClick={handleOpenLibraryModal}
            className="flex items-center gap-1.5 rounded border border-slate-700 bg-[#141923] px-3 h-8 text-xs font-medium text-slate-200 hover:border-amber-400 hover:text-amber-300 transition-colors cursor-pointer whitespace-nowrap"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>Mapas / JSON</span>
          </button>
          <button
            type="button"
            onClick={onExitToTitle}
            className="flex items-center gap-1.5 rounded border border-slate-700 bg-[#141923] px-3 h-8 text-xs font-medium text-slate-300 hover:border-slate-500 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
          >
            <span>Modo Jogo</span>
          </button>
          <button
            type="button"
            onClick={onTestPlay}
            className="flex items-center gap-1.5 rounded bg-amber-400 px-4 h-8 text-xs font-bold text-slate-950 hover:bg-amber-300 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            <span>Testar no Gameplay</span>
          </button>
        </div>
      </header>

      {/* Main Middle Workspace: Left Dock + Open Viewport + Right Inspector */}
      <div className="flex-1 min-h-0 flex justify-between pointer-events-none">
        {/* Left Tool Dock */}
        <aside className="pointer-events-auto w-64 shrink-0 border-r border-slate-700/90 bg-[#0d1017]/94 flex flex-col overflow-y-auto">
          <div className="p-3 border-b border-slate-800">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Ferramentas
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {TOOL_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = snap.activeTool === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => gameBridge.editorSetTool(item.id)}
                    className={`flex items-center gap-1.5 rounded border px-2 py-1.5 text-left text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'border-amber-400 bg-amber-400/15 text-amber-300'
                        : 'border-slate-800 bg-[#131822] text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Contextual Options for Active Tool */}
          <div className="p-3 space-y-3 text-xs">
            {snap.activeTool === 'paint_terrain' && (
              <>
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                    Tipo de Piso / Via
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {TERRAIN_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => gameBridge.editorSetTerrain(opt.id)}
                        className={`flex flex-col items-center gap-1 rounded border p-1.5 text-[11px] transition-colors cursor-pointer ${
                          snap.activeTerrain === opt.id
                            ? 'border-amber-400 bg-amber-400/10 text-amber-300'
                            : 'border-slate-800 bg-[#131822] text-slate-300 hover:border-slate-600'
                        }`}
                      >
                        <span
                          className="h-3.5 w-full rounded-sm border border-white/15"
                          style={{ backgroundColor: opt.swatch }}
                        />
                        <span className="truncate w-full text-center">{opt.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                    Modo de Traço
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { id: 'cell', label: 'Pincel' },
                        { id: 'rect', label: 'Retângulo' },
                        { id: 'road_auto', label: 'Via Auto' },
                      ] as Array<{ id: TerrainBrushMode; label: string }>
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => gameBridge.editorSetBrushMode(m.id)}
                        className={`rounded border py-1.5 text-[11px] font-medium cursor-pointer ${
                          snap.brushMode === m.id
                            ? 'border-cyan-400 bg-cyan-400/15 text-cyan-200'
                            : 'border-slate-800 bg-[#131822] text-slate-300 hover:border-slate-600'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                    Tamanho do Pincel
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {([1, 2, 3] as const).map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => gameBridge.editorSetBrushSize(sz)}
                        className={`rounded border py-1 font-mono-tabular text-xs cursor-pointer ${
                          snap.brushSize === sz
                            ? 'border-amber-400 bg-amber-400/15 text-amber-300'
                            : 'border-slate-800 bg-[#131822] text-slate-300 hover:border-slate-600'
                        }`}
                      >
                        {sz}×{sz}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            {snap.activeTool === 'place_building' && (
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                  Estrutura / Lote
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {BUILDING_OPTIONS.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => gameBridge.editorSetBuildingKind(b.id)}
                      className={`rounded border px-2 py-1.5 text-left text-xs cursor-pointer ${
                        snap.activeBuildingKind === b.id
                          ? 'border-amber-400 bg-amber-400/15 text-amber-300'
                          : 'border-slate-800 bg-[#131822] text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      {b.label}
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-[11px] text-slate-400 leading-snug">
                  Clique no mapa para posicionar ou arraste na grade para definir dimensões customizadas.
                </p>
              </div>
            )}

            {snap.activeTool === 'place_object' && (
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                  Objetos, Veículos & Spawns
                </div>
                <div className="space-y-1 max-h-80 overflow-y-auto pr-1">
                  {EDITOR_OBJECT_PRESETS.map((preset, idx) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => gameBridge.editorSetObjectPreset(idx)}
                      className={`w-full rounded border px-2.5 py-1.5 text-left text-xs cursor-pointer ${
                        snap.activeObjectPresetIndex === idx
                          ? 'border-amber-400 bg-amber-400/15 text-amber-300'
                          : 'border-slate-800 bg-[#131822] text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {snap.activeTool === 'place_procedural' && (
              <div className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                  Paleta Procedural 3D (Travado)
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'building', label: 'Prédios' },
                      { id: 'vegetation', label: 'Árvores' },
                      { id: 'urban', label: 'Urbano' },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setProcPaletteTab(t.id)}
                      className={`rounded border py-1 text-[11px] font-medium cursor-pointer ${
                        procPaletteTab === t.id
                          ? 'border-emerald-400 bg-emerald-400/15 text-emerald-200'
                          : 'border-slate-800 bg-[#131822] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                <div className="space-y-1 max-h-80 overflow-y-auto pr-1">
                  {procPaletteTab === 'building' &&
                    (Object.entries(ARCHETYPE_LABELS_PT) as Array<[BuildingArchetype, string]>).map(
                      ([kindId, label]) => {
                        const active =
                          snap.proceduralPlacePreset?.category === 'building' &&
                          snap.proceduralPlacePreset.kindId === kindId;
                        return (
                          <button
                            key={kindId}
                            type="button"
                            onClick={() =>
                              gameBridge.editorSetProceduralPlacePreset({
                                category: 'building',
                                kindId,
                                label,
                              })
                            }
                            className={`w-full rounded border px-2.5 py-1.5 text-left text-xs cursor-pointer ${
                              active
                                ? 'border-emerald-400 bg-emerald-400/15 text-emerald-200'
                                : 'border-slate-800 bg-[#131822] text-slate-300 hover:border-slate-600'
                            }`}
                          >
                            {label}
                          </button>
                        );
                      }
                    )}
                  {procPaletteTab === 'vegetation' &&
                    PROC_VEG_PRESETS.map((v) => {
                      const active =
                        snap.proceduralPlacePreset?.category === 'vegetation' &&
                        snap.proceduralPlacePreset.kindId === v.kindId;
                      return (
                        <button
                          key={v.kindId}
                          type="button"
                          onClick={() =>
                            gameBridge.editorSetProceduralPlacePreset({
                              category: 'vegetation',
                              kindId: v.kindId,
                              label: v.label,
                            })
                          }
                          className={`w-full rounded border px-2.5 py-1.5 text-left text-xs cursor-pointer ${
                            active
                              ? 'border-emerald-400 bg-emerald-400/15 text-emerald-200'
                              : 'border-slate-800 bg-[#131822] text-slate-300 hover:border-slate-600'
                          }`}
                        >
                          {v.label}
                        </button>
                      );
                    })}
                  {procPaletteTab === 'urban' &&
                    PROC_URBAN_PRESETS.map((u) => {
                      const active =
                        snap.proceduralPlacePreset?.category === 'urban' &&
                        snap.proceduralPlacePreset.kindId === u.kindId;
                      return (
                        <button
                          key={u.kindId}
                          type="button"
                          onClick={() =>
                            gameBridge.editorSetProceduralPlacePreset({
                              category: 'urban',
                              kindId: u.kindId,
                              label: u.label,
                            })
                          }
                          className={`w-full rounded border px-2.5 py-1.5 text-left text-xs cursor-pointer ${
                            active
                              ? 'border-emerald-400 bg-emerald-400/15 text-emerald-200'
                              : 'border-slate-800 bg-[#131822] text-slate-300 hover:border-slate-600'
                          }`}
                        >
                          {u.label}
                        </button>
                      );
                    })}
                </div>
                <p className="text-[11px] text-slate-400 leading-snug">
                  {snap.proceduralPlacePreset
                    ? `Clique no mapa para posicionar "${snap.proceduralPlacePreset.label}" (fica travado contra regeneração).`
                    : 'Escolha um item procedural acima e clique no mapa para posicionar.'}
                </p>
              </div>
            )}

            {snap.activeTool === 'pick_procedural_region' && (
              <div className="space-y-2 text-[11px] text-slate-300">
                <div className="rounded border border-cyan-500/40 bg-cyan-500/10 p-2 font-mono-tabular">
                  Região Ativa: ({snap.proceduralActiveRegion.rx}, {snap.proceduralActiveRegion.ry})
                </div>
                <p className="text-slate-400 leading-snug">
                  Clique em qualquer ponto do mapa para selecionar a região (800×800px) para pré-visualizar ou regenerar.
                </p>
              </div>
            )}

            {snap.activeTool === 'traffic_edge' && (
              <div className="space-y-2.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Configuração da Via
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => gameBridge.editorSetEdgeConfig({ bidirectional: true })}
                    className={`rounded border py-1.5 text-xs cursor-pointer ${
                      snap.edgeBidirectional
                        ? 'border-amber-400 bg-amber-400/15 text-amber-300'
                        : 'border-slate-800 bg-[#131822] text-slate-300'
                    }`}
                  >
                    Mão Dupla
                  </button>
                  <button
                    type="button"
                    onClick={() => gameBridge.editorSetEdgeConfig({ bidirectional: false })}
                    className={`rounded border py-1.5 text-xs cursor-pointer ${
                      !snap.edgeBidirectional
                        ? 'border-amber-400 bg-amber-400/15 text-amber-300'
                        : 'border-slate-800 bg-[#131822] text-slate-300'
                    }`}
                  >
                    Mão Única
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => gameBridge.editorSetEdgeConfig({ lanes: 1 })}
                    className={`rounded border py-1.5 text-xs cursor-pointer ${
                      snap.edgeLanes === 1
                        ? 'border-cyan-400 bg-cyan-400/15 text-cyan-200'
                        : 'border-slate-800 bg-[#131822] text-slate-300'
                    }`}
                  >
                    1 Faixa/sent.
                  </button>
                  <button
                    type="button"
                    onClick={() => gameBridge.editorSetEdgeConfig({ lanes: 2 })}
                    className={`rounded border py-1.5 text-xs cursor-pointer ${
                      snap.edgeLanes === 2
                        ? 'border-cyan-400 bg-cyan-400/15 text-cyan-200'
                        : 'border-slate-800 bg-[#131822] text-slate-300'
                    }`}
                  >
                    2 Faixas/sent.
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => gameBridge.editorSetEdgeConfig({ roadType: 'street' })}
                    className={`rounded border py-1.5 text-xs cursor-pointer ${
                      snap.edgeRoadType === 'street'
                        ? 'border-amber-400 bg-amber-400/15 text-amber-300'
                        : 'border-slate-800 bg-[#131822] text-slate-300'
                    }`}
                  >
                    Rua Local
                  </button>
                  <button
                    type="button"
                    onClick={() => gameBridge.editorSetEdgeConfig({ roadType: 'avenue' })}
                    className={`rounded border py-1.5 text-xs cursor-pointer ${
                      snap.edgeRoadType === 'avenue'
                        ? 'border-amber-400 bg-amber-400/15 text-amber-300'
                        : 'border-slate-800 bg-[#131822] text-slate-300'
                    }`}
                  >
                    Avenida
                  </button>
                </div>
                <p className="text-[11px] text-slate-400 leading-snug">
                  {snap.pendingConnectNodeId
                    ? 'Clique no nó viário de destino para concluir a conexão.'
                    : 'Clique no nó de origem e depois no nó de destino.'}
                </p>
              </div>
            )}

            {snap.activeTool === 'ped_edge' && (
              <div className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Tipo de Trecho Pedestre
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => gameBridge.editorSetPedEdgeKind('sidewalk')}
                    className={`rounded border py-1.5 text-xs cursor-pointer ${
                      snap.pedEdgeKind === 'sidewalk'
                        ? 'border-emerald-400 bg-emerald-400/15 text-emerald-300'
                        : 'border-slate-800 bg-[#131822] text-slate-300'
                    }`}
                  >
                    Calçada
                  </button>
                  <button
                    type="button"
                    onClick={() => gameBridge.editorSetPedEdgeKind('crosswalk')}
                    className={`rounded border py-1.5 text-xs cursor-pointer ${
                      snap.pedEdgeKind === 'crosswalk'
                        ? 'border-emerald-400 bg-emerald-400/15 text-emerald-300'
                        : 'border-slate-800 bg-[#131822] text-slate-300'
                    }`}
                  >
                    Faixa Ped.
                  </button>
                </div>
                <p className="text-[11px] text-slate-400 leading-snug">
                  {snap.pendingConnectNodeId
                    ? 'Clique no segundo nó de pedestre para ligar.'
                    : 'Clique em dois nós de pedestres para criar rota.'}
                </p>
              </div>
            )}

            {snap.activeTool === 'select' && (
              <p className="text-[11px] text-slate-400 leading-snug">
                Clique para selecionar e arraste para mover objetos, prédios, colisões ou nós. Ctrl+D duplica, Del apaga.
              </p>
            )}
            {snap.activeTool === 'erase' && (
              <p className="text-[11px] text-slate-400 leading-snug">
                Clique sobre qualquer objeto, prédio, nó, conexão ou célula para apagar imediatamente.
              </p>
            )}
            {snap.activeTool === 'place_collision' && (
              <p className="text-[11px] text-slate-400 leading-snug">
                Clique e arraste no mapa para desenhar uma caixa de colisão invisível (bloqueio sólido).
              </p>
            )}
            {snap.activeTool === 'traffic_node' && (
              <p className="text-[11px] text-slate-400 leading-snug">
                Clique nas interseções das ruas para criar nós de navegação dos veículos.
              </p>
            )}
            {snap.activeTool === 'traffic_signal' && (
              <p className="text-[11px] text-slate-400 leading-snug">
                Clique próximo a um nó viário existente para instalar um semáforo sincronizado.
              </p>
            )}
            {snap.activeTool === 'ped_node' && (
              <p className="text-[11px] text-slate-400 leading-snug">
                Clique nas calçadas e esquinas para criar pontos de caminhada para pedestres.
              </p>
            )}
            {(snap.activeTool === 'pan' || snap.activeTool === 'select') && (
              <p className="text-[11px] text-slate-400 leading-snug">
                {snap.activeTool === 'pan'
                  ? 'Clique, segure e arraste para mover pelo mapa (atalho H). Use o scroll do mouse para dar zoom.'
                  : 'Clique em um objeto para selecioná-lo e mover, ou clique e arraste no chão vazio para mover o mapa. Segure Espaço ou botão direito com qualquer ferramenta.'}
              </p>
            )}
            {snap.activeTool === 'place_asset' && (
              <p className="text-[11px] text-slate-400 leading-snug">
                {snap.activeAssetId
                  ? 'Clique no mapa para posicionar o asset escolhido ou arraste qualquer card do Asset Browser abaixo.'
                  : 'Escolha um item no Asset Browser abaixo para clicar e carimbar ou arraste-o para o mapa.'}
              </p>
            )}
          </div>
        </aside>

        {/* Center Open Viewport + Floating Status Toast + Bottom Asset Browser Shelf */}
        <div className="flex-1 min-w-0 flex flex-col justify-between pointer-events-none">
          <div className="flex-1 relative pointer-events-none flex justify-center items-start pt-3">
            {statusMessage && (
              <div
                className={`rounded border px-4 py-1.5 text-xs font-medium bg-[#0d1017]/95 ${
                  statusMessage.tone === 'err'
                    ? 'border-red-500/80 text-red-300'
                    : 'border-emerald-500/80 text-emerald-300'
                }`}
              >
                {statusMessage.text}
              </div>
            )}
          </div>

          <AssetBrowserPanel
            activeAssetId={snap.activeAssetId}
            isPlaceAssetActive={snap.activeTool === 'place_asset'}
            mapRevision={`${snap.mapId}:${snap.counts.customObjects}`}
            onStatus={showStatus}
          />
        </div>

        {/* Right Layers & Inspector Dock */}
        <aside className="pointer-events-auto w-72 shrink-0 border-l border-slate-700/90 bg-[#0d1017]/94 flex flex-col overflow-y-auto">
          {/* Navigation Auto-Builder */}
          <div className="p-3 border-b border-slate-800">
            <button
              type="button"
              onClick={() => gameBridge.editorRunAutoNavigation()}
              className="w-full flex items-center justify-center gap-2 rounded border border-cyan-500/50 bg-cyan-500/12 px-3 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/20 transition-colors cursor-pointer"
            >
              <Wand2 className="h-3.5 w-3.5" />
              <span>Gerar Malha Viária & Pedestres</span>
            </button>
          </div>

          {/* Layers List */}
          <div className="p-3 border-b border-slate-800">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Camadas
            </div>
            <div className="space-y-1">
              {snap.layers.map((layer) => {
                const isActive = snap.activeLayer === layer.id;
                return (
                  <div
                    key={layer.id}
                    className={`flex items-center justify-between gap-2 rounded border px-2 py-1 text-xs ${
                      isActive
                        ? 'border-amber-400/70 bg-amber-400/10 text-amber-200'
                        : 'border-slate-800 bg-[#131822] text-slate-300'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => gameBridge.editorSetActiveLayer(layer.id)}
                      className="flex-1 text-left truncate cursor-pointer"
                    >
                      {layer.label}
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => gameBridge.editorToggleLayerVisible(layer.id)}
                        title={layer.visible ? 'Ocultar camada' : 'Mostrar camada'}
                        className="p-1 text-slate-400 hover:text-white cursor-pointer"
                      >
                        {layer.visible ? (
                          <Eye className="h-3.5 w-3.5" />
                        ) : (
                          <EyeOff className="h-3.5 w-3.5 text-slate-600" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => gameBridge.editorToggleLayerLocked(layer.id)}
                        title={layer.locked ? 'Desbloquear camada' : 'Bloquear camada'}
                        className="p-1 text-slate-400 hover:text-white cursor-pointer"
                      >
                        {layer.locked ? (
                          <Lock className="h-3.5 w-3.5 text-amber-400" />
                        ) : (
                          <Unlock className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* OSM GeoJSON Layers (when editing an imported real city) */}
          {snap.hasOsmBase && (
            <div className="border-b border-slate-800">
              <button
                type="button"
                onClick={() => setOsmLayersOpen((o) => !o)}
                className="w-full px-3 py-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-emerald-300 hover:bg-slate-800/40 cursor-pointer"
              >
                <span>Camadas GeoJSON ({Object.keys(snap.osmLayerCounts).length})</span>
                <span>{osmLayersOpen ? '−' : '+'}</span>
              </button>
              {osmLayersOpen && (
                <div className="px-3 pb-2.5 max-h-48 overflow-y-auto space-y-1">
                  {OSM_LAYER_DEFINITIONS.filter(
                    (def) =>
                      def.id === 'roads' ||
                      def.id === 'buildings' ||
                      (snap.osmLayerCounts[def.id] ?? 0) > 0
                  ).map((def) => {
                    const visible = snap.osmLayerVisibility[def.id] ?? true;
                    const count = snap.osmLayerCounts[def.id] ?? 0;
                    return (
                      <div
                        key={def.id}
                        className="flex items-center justify-between gap-2 rounded border border-slate-800 bg-[#131822] px-2 py-1 text-[11px]"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-xs border border-white/20"
                            style={{ backgroundColor: def.swatch }}
                          />
                          <span className="truncate text-slate-200">{def.label}</span>
                          {count > 0 && (
                            <span className="font-mono-tabular text-[10px] text-slate-500">
                              {count}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => gameBridge.editorSetOsmLayerVisible(def.id, !visible)}
                          className="p-0.5 text-slate-400 hover:text-white cursor-pointer shrink-0"
                        >
                          {visible ? (
                            <Eye className="h-3.5 w-3.5" />
                          ) : (
                            <EyeOff className="h-3.5 w-3.5 text-slate-600" />
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Procedural Road Generator Settings */}
          <div className="border-b border-slate-800">
            <button
              type="button"
              onClick={() => setProceduralRoadsOpen((o) => !o)}
              className="w-full px-3 py-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-amber-300 hover:bg-slate-800/40 cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>Ruas Procedurais</span>
              </span>
              <span>{proceduralRoadsOpen ? '−' : '+'}</span>
            </button>
            {proceduralRoadsOpen && (
              <div className="px-3 pb-3 space-y-2 text-[11px] max-h-72 overflow-y-auto">
                <div>
                  <div className="flex justify-between text-slate-400">
                    <span>Largura Base (m)</span>
                    <span className="font-mono-tabular text-slate-200">
                      {snap.proceduralRoadConfig.defaultRoadWidthMeters.toFixed(1)}m
                    </span>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={11}
                    step={0.5}
                    value={snap.proceduralRoadConfig.defaultRoadWidthMeters}
                    onChange={(e) =>
                      gameBridge.editorUpdateRoadConfig({
                        defaultRoadWidthMeters: Number(e.target.value),
                      })
                    }
                    className="w-full accent-amber-400 cursor-pointer"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-slate-400">
                    <span>Largura Calçadas</span>
                    <span className="font-mono-tabular text-slate-200">
                      {snap.proceduralRoadConfig.sidewalkWidthPx.toFixed(0)}px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={24}
                    step={1}
                    value={snap.proceduralRoadConfig.sidewalkWidthPx}
                    onChange={(e) =>
                      gameBridge.editorUpdateRoadConfig({
                        sidewalkWidthPx: Number(e.target.value),
                      })
                    }
                    className="w-full accent-amber-400 cursor-pointer"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-slate-400">
                    <span>Altura Meio-Fio</span>
                    <span className="font-mono-tabular text-slate-200">
                      {snap.proceduralRoadConfig.curbHeightPx.toFixed(1)}px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1.5}
                    max={8}
                    step={0.5}
                    value={snap.proceduralRoadConfig.curbHeightPx}
                    onChange={(e) =>
                      gameBridge.editorUpdateRoadConfig({
                        curbHeightPx: Number(e.target.value),
                      })
                    }
                    className="w-full accent-amber-400 cursor-pointer"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-slate-400">
                    <span>Placas da Calçada</span>
                    <span className="font-mono-tabular text-slate-200">
                      {snap.proceduralRoadConfig.sidewalkSlabSizePx.toFixed(0)}px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={36}
                    step={2}
                    value={snap.proceduralRoadConfig.sidewalkSlabSizePx}
                    onChange={(e) =>
                      gameBridge.editorUpdateRoadConfig({
                        sidewalkSlabSizePx: Number(e.target.value),
                      })
                    }
                    className="w-full accent-amber-400 cursor-pointer"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-slate-400">
                    <span>Granulação Asfalto</span>
                    <span className="font-mono-tabular text-slate-200">
                      {Math.round(snap.proceduralRoadConfig.asphaltGrain * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={snap.proceduralRoadConfig.asphaltGrain}
                    onChange={(e) =>
                      gameBridge.editorUpdateRoadConfig({
                        asphaltGrain: Number(e.target.value),
                      })
                    }
                    className="w-full accent-amber-400 cursor-pointer"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-slate-400">
                    <span>Rachaduras</span>
                    <span className="font-mono-tabular text-slate-200">
                      {Math.round(snap.proceduralRoadConfig.crackIntensity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={snap.proceduralRoadConfig.crackIntensity}
                    onChange={(e) =>
                      gameBridge.editorUpdateRoadConfig({
                        crackIntensity: Number(e.target.value),
                      })
                    }
                    className="w-full accent-amber-400 cursor-pointer"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-slate-400">
                    <span>Manchas &amp; Óleo</span>
                    <span className="font-mono-tabular text-slate-200">
                      {Math.round(snap.proceduralRoadConfig.stainDensity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={snap.proceduralRoadConfig.stainDensity}
                    onChange={(e) =>
                      gameBridge.editorUpdateRoadConfig({
                        stainDensity: Number(e.target.value),
                      })
                    }
                    className="w-full accent-amber-400 cursor-pointer"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-slate-400">
                    <span>Desgaste Pneus</span>
                    <span className="font-mono-tabular text-slate-200">
                      {Math.round(snap.proceduralRoadConfig.wearIntensity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={snap.proceduralRoadConfig.wearIntensity}
                    onChange={(e) =>
                      gameBridge.editorUpdateRoadConfig({
                        wearIntensity: Number(e.target.value),
                      })
                    }
                    className="w-full accent-amber-400 cursor-pointer"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-slate-400">
                    <span>Bueiros &amp; Tampas</span>
                    <span className="font-mono-tabular text-slate-200">
                      {Math.round(snap.proceduralRoadConfig.drainFrequency * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={snap.proceduralRoadConfig.drainFrequency}
                    onChange={(e) =>
                      gameBridge.editorUpdateRoadConfig({
                        drainFrequency: Number(e.target.value),
                      })
                    }
                    className="w-full accent-amber-400 cursor-pointer"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-slate-400">
                    <span>Sinalização &amp; Faixas</span>
                    <span className="font-mono-tabular text-slate-200">
                      {Math.round(snap.proceduralRoadConfig.markingDensity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={snap.proceduralRoadConfig.markingDensity}
                    onChange={(e) =>
                      gameBridge.editorUpdateRoadConfig({
                        markingDensity: Number(e.target.value),
                      })
                    }
                    className="w-full accent-amber-400 cursor-pointer"
                  />
                </div>

                <div className="space-y-1 pt-1">
                  <label className="flex items-center justify-between cursor-pointer text-slate-300">
                    <span>Setas Direcionais</span>
                    <input
                      type="checkbox"
                      checked={snap.proceduralRoadConfig.showDirectionalArrows}
                      onChange={(e) =>
                        gameBridge.editorUpdateRoadConfig({
                          showDirectionalArrows: e.target.checked,
                        })
                      }
                      className="accent-amber-400"
                    />
                  </label>
                  <label className="flex items-center justify-between cursor-pointer text-slate-300">
                    <span>Vagas Estacionamento</span>
                    <input
                      type="checkbox"
                      checked={snap.proceduralRoadConfig.showParkingMarkings}
                      onChange={(e) =>
                        gameBridge.editorUpdateRoadConfig({
                          showParkingMarkings: e.target.checked,
                        })
                      }
                      className="accent-amber-400"
                    />
                  </label>
                  <label className="flex items-center justify-between cursor-pointer text-slate-300">
                    <span>Lombadas</span>
                    <input
                      type="checkbox"
                      checked={snap.proceduralRoadConfig.showSpeedBumps}
                      onChange={(e) =>
                        gameBridge.editorUpdateRoadConfig({
                          showSpeedBumps: e.target.checked,
                        })
                      }
                      className="accent-amber-400"
                    />
                  </label>
                </div>

                <button
                  type="button"
                  onClick={() => gameBridge.editorRegenerateAllRoads()}
                  className="w-full flex items-center justify-center gap-1.5 rounded border border-amber-500/60 bg-amber-500/15 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Regenerar Texturas</span>
                </button>
              </div>
            )}
          </div>

          {/* Procedural World Generator Panel */}
          <div className="border-b border-slate-800">
            <button
              type="button"
              onClick={() => setProceduralWorldOpen((o) => !o)}
              className="w-full px-3 py-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-emerald-300 hover:bg-slate-800/40 cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5" />
                <span>Mundo Procedural 3D</span>
              </span>
              <span>{proceduralWorldOpen ? '−' : '+'}</span>
            </button>
            {proceduralWorldOpen && (
              <div className="px-3 pb-3 space-y-2.5 text-[11px] max-h-96 overflow-y-auto">
                {/* 3D Inspector Camera Controls */}
                <div className="rounded border border-slate-800 bg-[#131822] p-2 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-200">Câmera 2.5D / 3D</span>
                    <input
                      type="checkbox"
                      checked={snap.proceduralViewEnabled}
                      onChange={(e) =>
                        gameBridge.editorSetProceduralView(
                          e.target.checked,
                          snap.proceduralPitchDeg,
                          snap.proceduralYawDeg
                        )
                      }
                      className="accent-emerald-400 cursor-pointer"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-slate-400">
                      <span>Inclinação (Pitch)</span>
                      <span className="font-mono-tabular text-slate-200">{snap.proceduralPitchDeg}°</span>
                    </div>
                    <input
                      type="range"
                      min={25}
                      max={80}
                      step={1}
                      value={snap.proceduralPitchDeg}
                      onChange={(e) =>
                        gameBridge.editorSetProceduralView(
                          snap.proceduralViewEnabled,
                          Number(e.target.value),
                          snap.proceduralYawDeg
                        )
                      }
                      className="w-full accent-emerald-400 cursor-pointer"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-slate-400">
                      <span>Rotação (Yaw)</span>
                      <span className="font-mono-tabular text-slate-200">{snap.proceduralYawDeg}°</span>
                    </div>
                    <input
                      type="range"
                      min={-180}
                      max={180}
                      step={5}
                      value={snap.proceduralYawDeg}
                      onChange={(e) =>
                        gameBridge.editorSetProceduralView(
                          snap.proceduralViewEnabled,
                          snap.proceduralPitchDeg,
                          Number(e.target.value)
                        )
                      }
                      className="w-full accent-emerald-400 cursor-pointer"
                    />
                  </div>
                  {(snap.proceduralPitchDeg !== 70 || snap.proceduralYawDeg !== 0) && (
                    <button
                      type="button"
                      onClick={() => gameBridge.editorSetProceduralView(snap.proceduralViewEnabled, 70, 0)}
                      className="w-full rounded border border-slate-700 py-1 text-[10px] text-slate-300 hover:border-emerald-400 cursor-pointer"
                    >
                      Restaurar Ângulo Padrão (70° / 0°)
                    </button>
                  )}
                </div>

                {/* Scope Picker */}
                <div>
                  <div className="text-slate-400 mb-1">Escopo de Geração</div>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { id: 'region', label: 'Região' },
                        { id: 'bairro', label: 'Bairro' },
                        { id: 'full_map', label: 'Mapa Todo' },
                      ] as const
                    ).map((sc) => (
                      <button
                        key={sc.id}
                        type="button"
                        onClick={() =>
                          setProcOpts((prev) => ({
                            ...prev,
                            targetScope: sc.id,
                            targetBairro:
                              sc.id === 'bairro'
                                ? prev.targetBairro ?? snap.proceduralBairros[0] ?? 'Centro'
                                : prev.targetBairro,
                          }))
                        }
                        className={`rounded border py-1 text-[11px] font-medium cursor-pointer ${
                          procOpts.targetScope === sc.id
                            ? 'border-cyan-400 bg-cyan-400/15 text-cyan-200'
                            : 'border-slate-800 bg-[#131822] text-slate-400'
                        }`}
                      >
                        {sc.label}
                      </button>
                    ))}
                  </div>
                </div>

                {procOpts.targetScope === 'region' && (
                  <div className="flex items-center justify-between gap-1.5 rounded border border-slate-800 bg-[#131822] px-2 py-1.5">
                    <span className="font-mono-tabular text-cyan-200">
                      Região ({snap.proceduralActiveRegion.rx}, {snap.proceduralActiveRegion.ry})
                    </span>
                    <button
                      type="button"
                      onClick={() => gameBridge.editorSetTool('pick_procedural_region')}
                      className="rounded border border-cyan-500/50 bg-cyan-500/10 px-2 py-0.5 text-[10px] text-cyan-200 hover:bg-cyan-500/20 cursor-pointer"
                    >
                      Selecionar no Mapa
                    </button>
                  </div>
                )}

                {procOpts.targetScope === 'bairro' && (
                  <div>
                    <label className="block text-slate-400 mb-1">Bairro Alvo</label>
                    <select
                      value={procOpts.targetBairro ?? snap.proceduralBairros[0] ?? ''}
                      onChange={(e) =>
                        setProcOpts((prev) => ({ ...prev, targetBairro: e.target.value }))
                      }
                      className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs text-slate-100"
                    >
                      {snap.proceduralBairros.length === 0 ? (
                        <option value="Centro">Centro</option>
                      ) : (
                        snap.proceduralBairros.map((b) => (
                          <option key={b} value={b}>
                            {b}
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                )}

                {/* Categories */}
                <div className="grid grid-cols-2 gap-x-2 gap-y-1">
                  {(
                    [
                      { key: 'includeResidential', label: 'Residencial' },
                      { key: 'includeCommercial', label: 'Comercial' },
                      { key: 'includePublic', label: 'Público' },
                      { key: 'includeHighrise', label: 'Edifícios' },
                      { key: 'enableVegetation', label: 'Vegetação' },
                      { key: 'enableUrbanObjects', label: 'Obj. Urbanos' },
                    ] as const
                  ).map((item) => (
                    <label key={item.key} className="flex items-center justify-between cursor-pointer text-slate-300">
                      <span>{item.label}</span>
                      <input
                        type="checkbox"
                        checked={procOpts[item.key]}
                        onChange={(e) =>
                          setProcOpts((prev) => ({ ...prev, [item.key]: e.target.checked }))
                        }
                        className="accent-emerald-400"
                      />
                    </label>
                  ))}
                </div>

                {/* Density Sliders */}
                <div>
                  <div className="flex justify-between text-slate-400">
                    <span>Densidade Vegetação</span>
                    <span className="font-mono-tabular text-slate-200">
                      {procOpts.vegetationDensity.toFixed(1)}×
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.1}
                    max={2.0}
                    step={0.1}
                    value={procOpts.vegetationDensity}
                    onChange={(e) =>
                      setProcOpts((prev) => ({
                        ...prev,
                        vegetationDensity: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-emerald-400 cursor-pointer"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-slate-400">
                    <span>Densidade Objetos Urbanos</span>
                    <span className="font-mono-tabular text-slate-200">
                      {procOpts.urbanObjectDensity.toFixed(1)}×
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.1}
                    max={2.0}
                    step={0.1}
                    value={procOpts.urbanObjectDensity}
                    onChange={(e) =>
                      setProcOpts((prev) => ({
                        ...prev,
                        urbanObjectDensity: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-emerald-400 cursor-pointer"
                  />
                </div>

                {/* Palette & Seed */}
                <div className="grid grid-cols-3 gap-1.5">
                  <div className="col-span-2">
                    <label className="block text-slate-400 mb-0.5">Paleta de Cores</label>
                    <select
                      value={procOpts.colorPreset}
                      onChange={(e) =>
                        setProcOpts((prev) => ({
                          ...prev,
                          colorPreset: e.target.value as ProceduralWorldGenerationOptions['colorPreset'],
                        }))
                      }
                      className="w-full rounded border border-slate-700 bg-[#141923] px-1.5 py-1 text-[11px] text-slate-100"
                    >
                      {Object.values(COLOR_PRESET_PALETTES).map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-slate-400 mb-0.5">Seed</label>
                    <input
                      type="number"
                      value={procOpts.seed}
                      onChange={(e) =>
                        setProcOpts((prev) => ({ ...prev, seed: Number(e.target.value) || 1 }))
                      }
                      className="w-full rounded border border-slate-700 bg-[#141923] px-1.5 py-1 text-[11px] font-mono-tabular text-slate-100"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 text-slate-300">
                  <label className="flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={procOpts.preserveLocked}
                      onChange={(e) =>
                        setProcOpts((prev) => ({ ...prev, preserveLocked: e.target.checked }))
                      }
                      className="accent-emerald-400"
                    />
                    <span>Manter Travados</span>
                  </label>
                  <label className="flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={procOpts.preserveManual}
                      onChange={(e) =>
                        setProcOpts((prev) => ({ ...prev, preserveManual: e.target.checked }))
                      }
                      className="accent-emerald-400"
                    />
                    <span>Manter Manuais</span>
                  </label>
                </div>

                {/* Preview & Confirm */}
                <div className="space-y-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      gameBridge.editorPreviewProceduralWorld({
                        ...procOpts,
                        targetRegionX: snap.proceduralActiveRegion.rx,
                        targetRegionY: snap.proceduralActiveRegion.ry,
                      });
                    }}
                    className="w-full flex items-center justify-center gap-1.5 rounded border border-cyan-500/60 bg-cyan-500/15 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    <span>Pré-visualizar Geração</span>
                  </button>

                  {snap.proceduralPreview && (
                    <div className="rounded border border-emerald-500/50 bg-emerald-500/10 p-2 space-y-1.5">
                      <div className="font-semibold text-emerald-200">
                        Preview: {snap.proceduralPreview.scopeLabel}
                      </div>
                      <div className="grid grid-cols-2 gap-1 font-mono-tabular text-[10px] text-slate-200">
                        <span>Novos prédios: +{snap.proceduralPreview.buildingsToAdd}</span>
                        <span>Substituir: {snap.proceduralPreview.buildingsToReplace}</span>
                        <span>Preservados: {snap.proceduralPreview.buildingsPreserved}</span>
                        <span>Veg/Obj: +{snap.proceduralPreview.vegetationToAdd}/{snap.proceduralPreview.urbanObjectsToAdd}</span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            gameBridge.editorCommitProceduralPreview();
                            showStatus('Preview procedural aplicado ao mapa!');
                          }}
                          className="flex items-center justify-center gap-1 rounded bg-emerald-500 py-1 text-[11px] font-bold text-slate-950 hover:bg-emerald-400 cursor-pointer"
                        >
                          <Check className="h-3 w-3" />
                          <span>Confirmar</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => gameBridge.editorCancelProceduralPreview()}
                          className="rounded border border-slate-700 bg-[#141923] py-1 text-[11px] text-slate-300 hover:border-red-400 cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      gameBridge.editorGenerateProceduralWorld({
                        ...procOpts,
                        targetRegionX: snap.proceduralActiveRegion.rx,
                        targetRegionY: snap.proceduralActiveRegion.ry,
                      });
                      showStatus('Ambiente procedural gerado!');
                    }}
                    className="w-full flex items-center justify-center gap-1.5 rounded border border-emerald-500/60 bg-emerald-500/15 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Gerar Região / Escopo Agora</span>
                  </button>

                  <div className="grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        gameBridge.editorGenerateProceduralWorld({
                          ...procOpts,
                          enableBuildings: false,
                          enableVegetation: true,
                          enableUrbanObjects: false,
                          targetRegionX: snap.proceduralActiveRegion.rx,
                          targetRegionY: snap.proceduralActiveRegion.ry,
                        })
                      }
                      className="rounded border border-slate-700 bg-[#131822] py-1 text-[10px] text-slate-300 hover:border-emerald-400 cursor-pointer"
                    >
                      Só Vegetação
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        gameBridge.editorGenerateProceduralWorld({
                          ...procOpts,
                          enableBuildings: false,
                          enableVegetation: false,
                          enableUrbanObjects: true,
                          targetRegionX: snap.proceduralActiveRegion.rx,
                          targetRegionY: snap.proceduralActiveRegion.ry,
                        })
                      }
                      className="rounded border border-slate-700 bg-[#131822] py-1 text-[10px] text-slate-300 hover:border-emerald-400 cursor-pointer"
                    >
                      Só Obj. Urbanos
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Selected Element Inspector */}
          <div className="p-3 flex-1">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Propriedades
              </span>
              {sel && sel.kind !== 'osm_road' && (
                <div className="flex items-center gap-1">
                  {(sel.kind === 'procedural_building' ||
                    sel.kind === 'procedural_vegetation' ||
                    sel.kind === 'procedural_urban') && (
                    <button
                      type="button"
                      onClick={() => gameBridge.editorToggleProceduralLock(sel.id)}
                      title={sel.locked ? 'Destravar contra regeneração' : 'Travar contra regeneração'}
                      className={`p-1 rounded border bg-[#141923] cursor-pointer ${
                        sel.locked
                          ? 'border-emerald-500/70 text-emerald-300'
                          : 'border-slate-700 text-slate-300 hover:border-amber-400'
                      }`}
                    >
                      {sel.locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                    </button>
                  )}
                  {(sel.kind === 'building' ||
                    sel.kind === 'collision' ||
                    sel.kind === 'prop' ||
                    sel.kind === 'pickup' ||
                    sel.kind === 'parked_car' ||
                    sel.kind === 'npc' ||
                    sel.kind === 'custom_object') && (
                    <button
                      type="button"
                      onClick={() => gameBridge.editorDuplicateSelected()}
                      title="Duplicar (Ctrl+D)"
                      className="p-1 rounded border border-slate-700 bg-[#141923] text-slate-300 hover:border-amber-400 hover:text-amber-300 cursor-pointer"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => gameBridge.editorDeleteSelected()}
                    title="Apagar selecionado (Del)"
                    className="p-1 rounded border border-slate-700 bg-[#141923] text-slate-300 hover:border-red-400 hover:text-red-300 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>

            {!sel && (
              <p className="text-xs text-slate-500">
                Nenhum objeto selecionado. Use a ferramenta Selecionar para inspecionar ruas, prédios ou itens.
              </p>
            )}

            {sel?.kind === 'osm_road' && (
              <div className="space-y-2.5 text-xs">
                <div className="rounded border border-cyan-500/40 bg-cyan-500/10 p-2">
                  <div className="font-semibold text-cyan-200 truncate">
                    {sel.name ?? 'Via Urbana sem nome'}
                  </div>
                  <div className="text-[11px] font-mono-tabular text-slate-400 mt-0.5">
                    {sel.highway} · {sel.lanes} faixa(s) · {sel.oneway ? 'Mão única' : 'Mão dupla'}
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                    <span>Largura da Via</span>
                    <span className="font-mono-tabular text-slate-200">
                      {sel.widthPixels.toFixed(1)}px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={6}
                    max={48}
                    step={1}
                    value={sel.widthPixels}
                    onChange={(e) =>
                      gameBridge.editorUpdateSelectedOsmRoad({
                        widthPixels: Number(e.target.value),
                      })
                    }
                    className="w-full accent-amber-400 cursor-pointer"
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Superfície</label>
                  <select
                    value={sel.surfaceStyle}
                    onChange={(e) =>
                      gameBridge.editorUpdateSelectedOsmRoad({
                        surfaceStyle: e.target.value as RoadSurfaceStyle,
                      })
                    }
                    className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs text-slate-100"
                  >
                    <option value="asphalt">Asfalto Urbano</option>
                    <option value="aged_asphalt">Asfalto Desgastado</option>
                    <option value="concrete">Concreto</option>
                    <option value="paving_stones">Paralelepípedo / Paver</option>
                    <option value="unpaved">Cascalho / Não Pav.</option>
                    <option value="dirt">Terra Batida</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Faixas</label>
                    <select
                      value={sel.lanes}
                      onChange={(e) =>
                        gameBridge.editorUpdateSelectedOsmRoad({
                          lanes: Number(e.target.value),
                        })
                      }
                      className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs text-slate-100"
                    >
                      <option value={1}>1 faixa</option>
                      <option value={2}>2 faixas</option>
                      <option value={3}>3 faixas</option>
                      <option value={4}>4 faixas</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Lombadas</label>
                    <input
                      type="number"
                      min={0}
                      max={6}
                      value={sel.speedBumpCount}
                      onChange={(e) =>
                        gameBridge.editorUpdateSelectedOsmRoad({
                          speedBumpCount: Math.max(0, Math.min(6, Number(e.target.value) || 0)),
                        })
                      }
                      className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs font-mono-tabular text-slate-100"
                    />
                  </div>
                </div>

                <div className="space-y-1.5 pt-1">
                  <label className="flex items-center justify-between cursor-pointer">
                    <span className="text-[11px] text-slate-300">Calçadas &amp; Meio-Fio</span>
                    <input
                      type="checkbox"
                      checked={sel.hasSidewalk}
                      onChange={(e) =>
                        gameBridge.editorUpdateSelectedOsmRoad({ hasSidewalk: e.target.checked })
                      }
                      className="accent-amber-400"
                    />
                  </label>
                  <label className="flex items-center justify-between cursor-pointer">
                    <span className="text-[11px] text-slate-300">Sinalização Horizontal</span>
                    <input
                      type="checkbox"
                      checked={sel.showMarkings}
                      onChange={(e) =>
                        gameBridge.editorUpdateSelectedOsmRoad({ showMarkings: e.target.checked })
                      }
                      className="accent-amber-400"
                    />
                  </label>
                  <label className="flex items-center justify-between cursor-pointer">
                    <span className="text-[11px] text-slate-300">Faixas de Pedestres</span>
                    <input
                      type="checkbox"
                      checked={sel.showCrosswalks}
                      onChange={(e) =>
                        gameBridge.editorUpdateSelectedOsmRoad({ showCrosswalks: e.target.checked })
                      }
                      className="accent-amber-400"
                    />
                  </label>
                  <label className="flex items-center justify-between cursor-pointer">
                    <span className="text-[11px] text-slate-300">Setas Direcionais</span>
                    <input
                      type="checkbox"
                      checked={sel.showArrows}
                      onChange={(e) =>
                        gameBridge.editorUpdateSelectedOsmRoad({ showArrows: e.target.checked })
                      }
                      className="accent-amber-400"
                    />
                  </label>
                  <label className="flex items-center justify-between cursor-pointer">
                    <span className="text-[11px] text-slate-300">Estacionamento</span>
                    <input
                      type="checkbox"
                      checked={sel.showParking}
                      onChange={(e) =>
                        gameBridge.editorUpdateSelectedOsmRoad({ showParking: e.target.checked })
                      }
                      className="accent-amber-400"
                    />
                  </label>
                </div>

                <div className="pt-1 flex flex-col gap-1.5">
                  <button
                    type="button"
                    onClick={() => gameBridge.editorRegenerateSelectedOsmRoad()}
                    className="w-full flex items-center justify-center gap-1.5 rounded border border-amber-500/60 bg-amber-500/15 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Regenerar Texturas da Rua</span>
                  </button>
                  {sel.hasOverride && (
                    <button
                      type="button"
                      onClick={() => gameBridge.editorUpdateSelectedOsmRoad({ resetOverride: true })}
                      className="w-full flex items-center justify-center gap-1.5 rounded border border-slate-700 bg-[#141923] py-1.5 text-[11px] text-slate-300 hover:border-slate-500 cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Restaurar Padrão OSM</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {sel?.kind === 'building' && (
              <div className="space-y-2.5 text-xs">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Rótulo</label>
                  <input
                    type="text"
                    value={sel.label ?? ''}
                    onChange={(e) => gameBridge.editorUpdateSelected({ label: e.target.value })}
                    className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Tipo</label>
                  <select
                    value={sel.zoneKind}
                    onChange={(e) => gameBridge.editorUpdateSelected({ kind: e.target.value })}
                    className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs text-slate-100"
                  >
                    {BUILDING_OPTIONS.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Largura (px)</label>
                    <input
                      type="number"
                      min={24}
                      step={26}
                      value={Math.round(sel.w)}
                      onChange={(e) =>
                        gameBridge.editorUpdateSelected({ w: Number(e.target.value) || 52 })
                      }
                      className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs font-mono-tabular text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Altura (px)</label>
                    <input
                      type="number"
                      min={24}
                      step={26}
                      value={Math.round(sel.h)}
                      onChange={(e) =>
                        gameBridge.editorUpdateSelected({ h: Number(e.target.value) || 52 })
                      }
                      className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs font-mono-tabular text-slate-100"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-slate-400">Andares / Elevação</span>
                  <div className="flex gap-1">
                    {([1, 2, 3] as const).map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => gameBridge.editorUpdateSelected({ heightLevel: lvl })}
                        className={`px-2 py-0.5 rounded border font-mono-tabular cursor-pointer ${
                          sel.heightLevel === lvl
                            ? 'border-amber-400 bg-amber-400/15 text-amber-300'
                            : 'border-slate-700 bg-[#141923] text-slate-300'
                        }`}
                      >
                        {lvl}
                      </button>
                    ))}
                  </div>
                </div>
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="text-[11px] text-slate-300">Colisão Sólida</span>
                  <input
                    type="checkbox"
                    checked={sel.solid}
                    onChange={(e) => gameBridge.editorUpdateSelected({ solid: e.target.checked })}
                    className="accent-amber-400"
                  />
                </label>
                <div>
                  <div className="text-[11px] text-slate-400 mb-1">Cor da Cobertura</div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {ROOF_COLORS.map((rc) => (
                      <button
                        key={rc.hex}
                        type="button"
                        title={rc.name}
                        onClick={() => gameBridge.editorUpdateSelected({ roofColor: rc.hex })}
                        className={`h-6 rounded border cursor-pointer ${
                          sel.roofColor === rc.hex ? 'border-amber-400 scale-105' : 'border-slate-700'
                        }`}
                        style={{ backgroundColor: rc.css }}
                      />
                    ))}
                  </div>
                </div>
              </div>
            )}

            {sel?.kind === 'collision' && (
              <div className="space-y-2.5 text-xs">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Rótulo</label>
                  <input
                    type="text"
                    value={sel.label ?? ''}
                    onChange={(e) => gameBridge.editorUpdateSelected({ label: e.target.value })}
                    className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs text-slate-100"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Largura</label>
                    <input
                      type="number"
                      min={16}
                      step={16}
                      value={Math.round(sel.w)}
                      onChange={(e) =>
                        gameBridge.editorUpdateSelected({ w: Number(e.target.value) || 40 })
                      }
                      className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs font-mono-tabular text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Altura</label>
                    <input
                      type="number"
                      min={16}
                      step={16}
                      value={Math.round(sel.h)}
                      onChange={(e) =>
                        gameBridge.editorUpdateSelected({ h: Number(e.target.value) || 40 })
                      }
                      className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs font-mono-tabular text-slate-100"
                    />
                  </div>
                </div>
              </div>
            )}

            {sel?.kind === 'prop' && (
              <div className="space-y-2 text-xs">
                <div className="text-slate-300 font-medium">Objeto: {sel.propKind}</div>
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="text-slate-400">Colisão Sólida</span>
                  <input
                    type="checkbox"
                    checked={sel.solid}
                    onChange={(e) => gameBridge.editorUpdateSelected({ solid: e.target.checked })}
                    className="accent-amber-400"
                  />
                </label>
              </div>
            )}

            {sel?.kind === 'pickup' && (
              <div className="space-y-2 text-xs">
                <div className="text-slate-300 font-medium">
                  Pickup: {sel.weaponId ?? sel.pickupKind}
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Quantidade</label>
                  <input
                    type="number"
                    min={1}
                    value={sel.amount}
                    onChange={(e) =>
                      gameBridge.editorUpdateSelected({ amount: Number(e.target.value) || 10 })
                    }
                    className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs font-mono-tabular text-slate-100"
                  />
                </div>
              </div>
            )}

            {sel?.kind === 'parked_car' && (
              <div className="space-y-2 text-xs">
                <div className="text-slate-300 font-medium">Vaga de Veículo</div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Modelo Preferido</label>
                  <select
                    value={sel.specId}
                    onChange={(e) => gameBridge.editorUpdateSelected({ specId: e.target.value })}
                    className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs text-slate-100"
                  >
                    <option value="sports_gt">Esportivo GT</option>
                    <option value="taxi_cab">Táxi</option>
                    <option value="police_cruiser">Viatura</option>
                    <option value="muscle_v8">Muscle V8</option>
                    <option value="sedan_std">Sedã</option>
                    <option value="pickup_4x4">Pickup 4×4</option>
                    <option value="ambulance">Ambulância</option>
                  </select>
                </div>
              </div>
            )}

            {sel?.kind === 'road_edge' && (
              <div className="space-y-2.5 text-xs">
                <div className="text-slate-300 font-medium">Conexão Viária</div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => gameBridge.editorUpdateSelected({ bidirectional: true })}
                    className={`rounded border py-1.5 cursor-pointer ${
                      sel.bidirectional
                        ? 'border-amber-400 bg-amber-400/15 text-amber-300'
                        : 'border-slate-700 bg-[#141923] text-slate-300'
                    }`}
                  >
                    Mão Dupla
                  </button>
                  <button
                    type="button"
                    onClick={() => gameBridge.editorUpdateSelected({ bidirectional: false })}
                    className={`rounded border py-1.5 cursor-pointer ${
                      !sel.bidirectional
                        ? 'border-amber-400 bg-amber-400/15 text-amber-300'
                        : 'border-slate-700 bg-[#141923] text-slate-300'
                    }`}
                  >
                    Mão Única
                  </button>
                </div>
                {!sel.bidirectional && (
                  <button
                    type="button"
                    onClick={() => gameBridge.editorUpdateSelected({ reverseDirection: true })}
                    className="w-full flex items-center justify-center gap-1.5 rounded border border-slate-700 bg-[#141923] py-1.5 text-slate-200 hover:border-amber-400 cursor-pointer"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                    <span>Inverter Sentido</span>
                  </button>
                )}
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => gameBridge.editorUpdateSelected({ lanes: 1 })}
                    className={`rounded border py-1.5 cursor-pointer ${
                      sel.lanes === 1
                        ? 'border-cyan-400 bg-cyan-400/15 text-cyan-200'
                        : 'border-slate-700 bg-[#141923] text-slate-300'
                    }`}
                  >
                    1 Faixa
                  </button>
                  <button
                    type="button"
                    onClick={() => gameBridge.editorUpdateSelected({ lanes: 2 })}
                    className={`rounded border py-1.5 cursor-pointer ${
                      sel.lanes === 2
                        ? 'border-cyan-400 bg-cyan-400/15 text-cyan-200'
                        : 'border-slate-700 bg-[#141923] text-slate-300'
                    }`}
                  >
                    2 Faixas
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => gameBridge.editorUpdateSelected({ roadType: 'street' })}
                    className={`rounded border py-1.5 cursor-pointer ${
                      sel.roadType === 'street'
                        ? 'border-amber-400 bg-amber-400/15 text-amber-300'
                        : 'border-slate-700 bg-[#141923] text-slate-300'
                    }`}
                  >
                    Rua
                  </button>
                  <button
                    type="button"
                    onClick={() => gameBridge.editorUpdateSelected({ roadType: 'avenue' })}
                    className={`rounded border py-1.5 cursor-pointer ${
                      sel.roadType === 'avenue'
                        ? 'border-amber-400 bg-amber-400/15 text-amber-300'
                        : 'border-slate-700 bg-[#141923] text-slate-300'
                    }`}
                  >
                    Avenida
                  </button>
                </div>
              </div>
            )}

            {sel?.kind === 'traffic_signal' && (
              <div className="space-y-2 text-xs">
                <div className="text-slate-300 font-medium">Semáforo ({sel.nodeId})</div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Defasagem de Fase (seg)
                  </label>
                  <input
                    type="number"
                    step={0.5}
                    min={0}
                    max={20}
                    value={sel.phaseOffsetSec}
                    onChange={(e) =>
                      gameBridge.editorUpdateSelected({
                        phaseOffsetSec: Number(e.target.value) || 0,
                      })
                    }
                    className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs font-mono-tabular text-slate-100"
                  />
                </div>
              </div>
            )}

            {sel?.kind === 'ped_edge' && (
              <div className="space-y-2 text-xs">
                <div className="text-slate-300 font-medium">Trecho de Pedestre</div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => gameBridge.editorUpdateSelected({ kind: 'sidewalk' })}
                    className={`rounded border py-1.5 cursor-pointer ${
                      sel.edgeKind === 'sidewalk'
                        ? 'border-emerald-400 bg-emerald-400/15 text-emerald-300'
                        : 'border-slate-700 bg-[#141923] text-slate-300'
                    }`}
                  >
                    Calçada
                  </button>
                  <button
                    type="button"
                    onClick={() => gameBridge.editorUpdateSelected({ kind: 'crosswalk' })}
                    className={`rounded border py-1.5 cursor-pointer ${
                      sel.edgeKind === 'crosswalk'
                        ? 'border-emerald-400 bg-emerald-400/15 text-emerald-300'
                        : 'border-slate-700 bg-[#141923] text-slate-300'
                    }`}
                  >
                    Faixa Ped.
                  </button>
                </div>
              </div>
            )}

            {sel?.kind === 'npc' && (
              <div className="space-y-2.5 text-xs">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Rótulo do NPC</label>
                  <input
                    type="text"
                    value={sel.label ?? ''}
                    onChange={(e) => gameBridge.editorUpdateSelected({ label: e.target.value })}
                    className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Personagem / Facção</label>
                  <select
                    value={sel.npcKind}
                    onChange={(e) =>
                      gameBridge.editorUpdateSelected({ kind: e.target.value as NpcSpawnKind })
                    }
                    className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs text-slate-100"
                  >
                    <option value="ped_0">Pedestre A</option>
                    <option value="ped_1">Pedestre B</option>
                    <option value="ped_2">Pedestre C</option>
                    <option value="ped_3">Pedestre D</option>
                    <option value="police">Policial</option>
                    <option value="gang">Gangue</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Comportamento</label>
                  <select
                    value={sel.behavior}
                    onChange={(e) =>
                      gameBridge.editorUpdateSelected({ behavior: e.target.value as NpcSpawnBehavior })
                    }
                    className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs text-slate-100"
                  >
                    <option value="guard">Guarda (Posto Fixo)</option>
                    <option value="patrol">Patrulha (Calçadas)</option>
                    <option value="wander">Caminhada Livre</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Direção (Graus)</label>
                  <input
                    type="number"
                    step={15}
                    value={Math.round((sel.angle * 180) / Math.PI)}
                    onChange={(e) =>
                      gameBridge.editorUpdateSelected({
                        angle: ((Number(e.target.value) || 0) * Math.PI) / 180,
                      })
                    }
                    className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs font-mono-tabular text-slate-100"
                  />
                </div>
              </div>
            )}

            {sel?.kind === 'custom_object' && (
              <div className="space-y-2.5 text-xs">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Nome / Rótulo</label>
                  <input
                    type="text"
                    value={sel.label ?? ''}
                    onChange={(e) => gameBridge.editorUpdateSelected({ label: e.target.value })}
                    className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs text-slate-100"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Largura (px)</label>
                    <input
                      type="number"
                      min={12}
                      max={512}
                      step={4}
                      value={Math.round(sel.w)}
                      onChange={(e) =>
                        gameBridge.editorUpdateSelected({ w: Number(e.target.value) || 48 })
                      }
                      className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs font-mono-tabular text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Altura (px)</label>
                    <input
                      type="number"
                      min={12}
                      max={512}
                      step={4}
                      value={Math.round(sel.h)}
                      onChange={(e) =>
                        gameBridge.editorUpdateSelected({ h: Number(e.target.value) || 48 })
                      }
                      className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs font-mono-tabular text-slate-100"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Rotação (Graus)</label>
                  <input
                    type="number"
                    step={15}
                    value={Math.round((sel.rotation * 180) / Math.PI)}
                    onChange={(e) =>
                      gameBridge.editorUpdateSelected({
                        rotation: ((Number(e.target.value) || 0) * Math.PI) / 180,
                      })
                    }
                    className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs font-mono-tabular text-slate-100"
                  />
                </div>
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="text-[11px] text-slate-300">Colisão Sólida</span>
                  <input
                    type="checkbox"
                    checked={sel.solid}
                    onChange={(e) => gameBridge.editorUpdateSelected({ solid: e.target.checked })}
                    className="accent-amber-400"
                  />
                </label>
              </div>
            )}

            {sel?.kind === 'procedural_building' && (
              <div className="space-y-2.5 text-xs">
                <div className="rounded border border-emerald-500/40 bg-emerald-500/10 p-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-emerald-200 truncate">
                      {ARCHETYPE_LABELS_PT[sel.archetype] ?? sel.archetype}
                    </div>
                    <div className="text-[10px] font-mono-tabular text-slate-400">
                      {sel.bairro ? `${sel.bairro} · ` : ''}
                      {sel.manual ? 'Manual' : 'Procedural'}
                      {sel.locked ? ' · Travado' : ''}
                    </div>
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Rótulo</label>
                  <input
                    type="text"
                    value={sel.label ?? ''}
                    onChange={(e) =>
                      gameBridge.editorUpdateProceduralBuilding(sel.id, { label: e.target.value })
                    }
                    className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Arquétipo</label>
                  <select
                    value={sel.archetype}
                    onChange={(e) => {
                      const nextArch = e.target.value as BuildingArchetype;
                      gameBridge.editorUpdateProceduralBuilding(sel.id, {
                        archetype: nextArch,
                        category: ARCHETYPE_CATEGORIES[nextArch],
                      });
                    }}
                    className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs text-slate-100"
                  >
                    {(Object.entries(ARCHETYPE_LABELS_PT) as Array<[BuildingArchetype, string]>).map(
                      ([id, lbl]) => (
                        <option key={id} value={id}>
                          {lbl}
                        </option>
                      )
                    )}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Telhado</label>
                    <select
                      value={sel.roofStyle}
                      onChange={(e) =>
                        gameBridge.editorUpdateProceduralBuilding(sel.id, {
                          roofStyle: e.target.value as RoofStyle,
                        })
                      }
                      className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs text-slate-100"
                    >
                      <option value="gable">2 Águas</option>
                      <option value="hip">4 Águas</option>
                      <option value="flat_slab">Laje Plana</option>
                      <option value="shed">Meia Água</option>
                      <option value="sawtooth">Shed Galpão</option>
                      <option value="canopy">Cobertura Posto</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Pavimentos</label>
                    <input
                      type="number"
                      min={1}
                      max={16}
                      value={sel.floors}
                      onChange={(e) =>
                        gameBridge.editorUpdateProceduralBuilding(sel.id, {
                          floors: Math.max(1, Math.min(16, Number(e.target.value) || 1)),
                        })
                      }
                      className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs font-mono-tabular text-slate-100"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Largura (px)</label>
                    <input
                      type="number"
                      min={12}
                      max={220}
                      step={2}
                      value={Math.round(sel.w)}
                      onChange={(e) =>
                        gameBridge.editorUpdateProceduralBuilding(sel.id, {
                          w: Math.max(12, Number(e.target.value) || 24),
                        })
                      }
                      className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs font-mono-tabular text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Profund. (px)</label>
                    <input
                      type="number"
                      min={12}
                      max={220}
                      step={2}
                      value={Math.round(sel.d)}
                      onChange={(e) =>
                        gameBridge.editorUpdateProceduralBuilding(sel.id, {
                          d: Math.max(12, Number(e.target.value) || 24),
                        })
                      }
                      className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1 text-xs font-mono-tabular text-slate-100"
                    />
                  </div>
                </div>
                <div>
                  <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                    <span>Rotação</span>
                    <span className="font-mono-tabular text-slate-200">
                      {Math.round((sel.rotation * 180) / Math.PI)}°
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-180}
                    max={180}
                    step={5}
                    value={Math.round((sel.rotation * 180) / Math.PI)}
                    onChange={(e) =>
                      gameBridge.editorUpdateProceduralBuilding(sel.id, {
                        rotation: ((Number(e.target.value) || 0) * Math.PI) / 180,
                      })
                    }
                    className="w-full accent-emerald-400 cursor-pointer"
                  />
                </div>
                <div>
                  <div className="text-[11px] text-slate-400 mb-1">Cor da Parede</div>
                  <div className="grid grid-cols-6 gap-1">
                    {PROC_COLOR_SWATCHES.map((sw) => (
                      <button
                        key={`w_${sw.hex}`}
                        type="button"
                        onClick={() =>
                          gameBridge.editorUpdateProceduralBuilding(sel.id, { wallColor: sw.hex })
                        }
                        className={`h-5 rounded border cursor-pointer ${
                          sel.wallColor === sw.hex ? 'border-amber-400 scale-105' : 'border-slate-700'
                        }`}
                        style={{ backgroundColor: sw.css }}
                      />
                    ))}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400 mb-1">Cor do Telhado</div>
                  <div className="grid grid-cols-6 gap-1">
                    {PROC_COLOR_SWATCHES.map((sw) => (
                      <button
                        key={`r_${sw.hex}`}
                        type="button"
                        onClick={() =>
                          gameBridge.editorUpdateProceduralBuilding(sel.id, { roofColor: sw.hex })
                        }
                        className={`h-5 rounded border cursor-pointer ${
                          sel.roofColor === sw.hex ? 'border-amber-400 scale-105' : 'border-slate-700'
                        }`}
                        style={{ backgroundColor: sw.css }}
                      />
                    ))}
                  </div>
                </div>
              </div>
            )}

            {sel?.kind === 'procedural_vegetation' && (
              <div className="space-y-2.5 text-xs">
                <div className="rounded border border-emerald-500/40 bg-emerald-500/10 p-2">
                  <div className="font-semibold text-emerald-200">
                    Vegetação: {sel.species ?? sel.vegKind}
                  </div>
                  <div className="text-[10px] font-mono-tabular text-slate-400">
                    {sel.manual ? 'Manual' : 'Procedural'} {sel.locked ? '· Travado' : ''}
                  </div>
                </div>
                <div>
                  <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                    <span>Escala</span>
                    <span className="font-mono-tabular text-slate-200">{sel.scale.toFixed(2)}×</span>
                  </div>
                  <input
                    type="range"
                    min={0.4}
                    max={2.4}
                    step={0.1}
                    value={sel.scale}
                    onChange={(e) =>
                      gameBridge.editorUpdateSelected({ scale: Number(e.target.value) })
                    }
                    className="w-full accent-emerald-400 cursor-pointer"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                    <span>Rotação</span>
                    <span className="font-mono-tabular text-slate-200">
                      {Math.round((sel.rotation * 180) / Math.PI)}°
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-180}
                    max={180}
                    step={10}
                    value={Math.round((sel.rotation * 180) / Math.PI)}
                    onChange={(e) =>
                      gameBridge.editorUpdateSelected({
                        rotation: ((Number(e.target.value) || 0) * Math.PI) / 180,
                      })
                    }
                    className="w-full accent-emerald-400 cursor-pointer"
                  />
                </div>
              </div>
            )}

            {sel?.kind === 'procedural_urban' && (
              <div className="space-y-2.5 text-xs">
                <div className="rounded border border-cyan-500/40 bg-cyan-500/10 p-2">
                  <div className="font-semibold text-cyan-200">
                    Objeto Urbano: {sel.urbanKind}
                  </div>
                  {sel.variant && (
                    <div className="text-[11px] text-slate-300 mt-0.5">{sel.variant}</div>
                  )}
                  <div className="text-[10px] font-mono-tabular text-slate-400">
                    {sel.manual ? 'Manual' : 'Procedural'} {sel.locked ? '· Travado' : ''}
                  </div>
                </div>
                <div>
                  <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                    <span>Escala</span>
                    <span className="font-mono-tabular text-slate-200">{sel.scale.toFixed(2)}×</span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={2.2}
                    step={0.1}
                    value={sel.scale}
                    onChange={(e) =>
                      gameBridge.editorUpdateSelected({ scale: Number(e.target.value) })
                    }
                    className="w-full accent-cyan-400 cursor-pointer"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                    <span>Rotação</span>
                    <span className="font-mono-tabular text-slate-200">
                      {Math.round((sel.rotation * 180) / Math.PI)}°
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-180}
                    max={180}
                    step={5}
                    value={Math.round((sel.rotation * 180) / Math.PI)}
                    onChange={(e) =>
                      gameBridge.editorUpdateSelected({
                        rotation: ((Number(e.target.value) || 0) * Math.PI) / 180,
                      })
                    }
                    className="w-full accent-cyan-400 cursor-pointer"
                  />
                </div>
              </div>
            )}

            {(sel?.kind === 'road_node' ||
              sel?.kind === 'ped_node' ||
              sel?.kind === 'gas_pump') && (
              <div className="text-xs text-slate-400 font-mono-tabular space-y-1">
                <div>Tipo: {sel.kind}</div>
                <div>
                  Pos: {Math.round(sel.x)}, {Math.round(sel.y)}
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Bottom Status Strip */}
      <footer className="pointer-events-auto h-8 shrink-0 border-t border-slate-700/90 bg-[#0d1017]/95 px-4 flex items-center justify-between text-[11px] font-mono-tabular text-slate-400">
        <div className="flex items-center gap-4">
          <span>
            Cursor: {snap.cursorWorldX}, {snap.cursorWorldY} (Célula {snap.cursorCol}, {snap.cursorRow})
          </span>
          <span>
            Mundo: {snap.worldWidth}×{snap.worldHeight}px
          </span>
        </div>
        <div className="flex items-center gap-3">
          <span>3D: {snap.proceduralCounts.buildings}p/{snap.proceduralCounts.vegetation}v/{snap.proceduralCounts.urbanObjects}u</span>
          <span>Prédios: {snap.counts.buildings}</span>
          <span>NPCs: {snap.counts.npcs}</span>
          <span>Vias: {snap.counts.roadNodes}n/{snap.counts.roadEdges}e</span>
          <span>Semáforos: {snap.counts.signals}</span>
          <span className="hidden lg:inline text-slate-500">
            WASD/Setas ou Botão Direito: Câmera · Scroll: Zoom
          </span>
        </div>
      </footer>

      {/* Modal: New / Resize Grid */}
      {modal === 'grid' && (
        <div className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-lg rounded-lg border border-slate-700 bg-[#10141d] p-6 text-slate-100">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h2 className="font-display text-2xl font-bold text-amber-400">
                GRADE & NOVO MAPA (ATÉ 256×256)
              </h2>
              <button
                type="button"
                onClick={() => setModal('none')}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-4 text-xs">
              <div>
                <label className="block text-slate-400 mb-1">Nome da Cidade</label>
                <input
                  type="text"
                  value={newCityNameInput}
                  onChange={(e) => setNewCityNameInput(e.target.value)}
                  className="w-full rounded border border-slate-700 bg-[#141923] px-3 py-2 text-sm text-slate-100"
                />
              </div>

              <div>
                <div className="text-slate-400 mb-1.5">Tamanhos Rápidos (Blocos de 52px)</div>
                <div className="grid grid-cols-5 gap-1.5">
                  {[24, 48, 96, 128, 256].map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => {
                        setGridColsInput(sz);
                        setGridRowsInput(sz);
                      }}
                      className={`rounded border py-1.5 font-mono-tabular cursor-pointer ${
                        gridColsInput === sz && gridRowsInput === sz
                          ? 'border-amber-400 bg-amber-400/15 text-amber-300'
                          : 'border-slate-700 bg-[#141923] text-slate-300'
                      }`}
                    >
                      {sz}×{sz}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Colunas (8–256)</label>
                  <input
                    type="number"
                    min={8}
                    max={256}
                    value={gridColsInput}
                    onChange={(e) => setGridColsInput(Number(e.target.value))}
                    className="w-full rounded border border-slate-700 bg-[#141923] px-3 py-2 text-sm font-mono-tabular text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Linhas (8–256)</label>
                  <input
                    type="number"
                    min={8}
                    max={256}
                    value={gridRowsInput}
                    onChange={(e) => setGridRowsInput(Number(e.target.value))}
                    className="w-full rounded border border-slate-700 bg-[#141923] px-3 py-2 text-sm font-mono-tabular text-slate-100"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={handleCreateEmpty}
                  className="rounded bg-amber-400 px-4 py-2.5 text-sm font-bold text-slate-950 hover:bg-amber-300 cursor-pointer"
                >
                  Criar Mapa em Branco
                </button>
                <button
                  type="button"
                  onClick={handleResizeCurrent}
                  className="rounded border border-cyan-500/60 bg-cyan-500/10 px-4 py-2.5 text-sm font-semibold text-cyan-200 hover:bg-cyan-500/20 cursor-pointer"
                >
                  Redimensionar Mapa Atual
                </button>
                <button
                  type="button"
                  onClick={handleCreateStarter}
                  className="sm:col-span-2 rounded border border-slate-700 bg-[#141923] px-4 py-2 text-xs font-medium text-slate-200 hover:border-amber-400 cursor-pointer"
                >
                  Carregar Cidade Modelo (48×48)
                </button>
                <button
                  type="button"
                  disabled={isImportingOsm}
                  onClick={handleImportFredericoOsm}
                  className="sm:col-span-2 flex items-center justify-center gap-2 rounded border border-emerald-500/50 bg-emerald-500/12 px-4 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-60 cursor-pointer"
                >
                  <Globe2 className="h-3.5 w-3.5" />
                  <span>
                    {isImportingOsm
                      ? 'Convertendo Frederico Westphalen...'
                      : 'Importar Frederico Westphalen (OSM Real)'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Library & JSON Save/Load */}
      {modal === 'library' && (
        <div className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-2xl rounded-lg border border-slate-700 bg-[#10141d] p-6 text-slate-100">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h2 className="font-display text-2xl font-bold text-amber-400">
                BIBLIOTECA DE CIDADES & JSON
              </h2>
              <button
                type="button"
                onClick={() => setModal('none')}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={handleQuickSave}
                className="flex items-center gap-2 rounded bg-amber-400 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-300 cursor-pointer"
              >
                <Save className="h-4 w-4" />
                <span>Salvar Cidade Atual na Biblioteca</span>
              </button>
              <button
                type="button"
                onClick={handleExportJson}
                className="flex items-center gap-2 rounded border border-slate-700 bg-[#141923] px-4 py-2 text-xs font-medium text-slate-200 hover:border-cyan-400 cursor-pointer"
              >
                <Download className="h-4 w-4" />
                <span>Exportar JSON (.json)</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center gap-2 rounded border border-slate-700 bg-[#141923] px-4 py-2 text-xs font-medium text-slate-200 hover:border-amber-400 cursor-pointer"
              >
                <Upload className="h-4 w-4" />
                <span>Carregar JSON (.json)</span>
              </button>
              <button
                type="button"
                disabled={isImportingOsm}
                onClick={handleImportFredericoOsm}
                className="flex items-center gap-2 rounded border border-emerald-500/50 bg-emerald-500/12 px-4 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-60 cursor-pointer"
              >
                <Globe2 className="h-4 w-4" />
                <span>
                  {isImportingOsm ? 'Importando...' : 'Carregar Frederico (OSM Real)'}
                </span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleImportJsonFile}
                className="hidden"
              />
            </div>

            <div className="mt-5">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                Cidades Salvas ({savedCities.length})
              </div>
              {savedCities.length === 0 ? (
                <div className="rounded border border-slate-800 bg-[#0b0e15] p-6 text-center text-xs text-slate-500">
                  Nenhuma cidade customizada salva ainda. Clique em "Salvar Cidade Atual na Biblioteca".
                </div>
              ) : (
                <div className="max-h-72 overflow-y-auto divide-y divide-slate-800 rounded border border-slate-800 bg-[#0b0e15]">
                  {savedCities.map((city) => (
                    <div
                      key={city.id}
                      className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-100 truncate">{city.name}</div>
                        <div className="font-mono-tabular text-[11px] text-slate-400">
                          {city.gridCols}×{city.gridRows} · {city.buildingsCount} prédios · {city.roadNodesCount} nós viários
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            const loaded = mapStorage.loadMap(city.id);
                            if (loaded) {
                              gameBridge.editorLoadMap(loaded);
                              setModal('none');
                              showStatus(`Editando "${loaded.name}".`);
                            }
                          }}
                          className="rounded border border-slate-700 bg-[#141923] px-3 py-1 text-slate-200 hover:border-amber-400 cursor-pointer"
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setModal('none');
                            onPlaySavedCity(city.id);
                          }}
                          className="rounded bg-emerald-500/20 border border-emerald-500/60 px-3 py-1 text-emerald-200 hover:bg-emerald-500/30 cursor-pointer"
                        >
                          Jogar
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            mapStorage.deleteMap(city.id);
                            refreshLibrary();
                          }}
                          title="Excluir cidade"
                          className="p-1.5 rounded border border-slate-800 text-slate-400 hover:border-red-500 hover:text-red-300 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
