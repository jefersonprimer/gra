import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  ChevronDown,
  ChevronUp,
  Download,
  ImagePlus,
  Layers,
  RotateCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  assetLibraryStorage,
  getFullAssetCatalog,
  importImageFileAsAsset,
  type AssetBrowserCategory,
  type AssetCatalogItem,
} from '../../editor/AssetCatalog';
import { getAssetPreviewDataUrl } from '../../editor/AssetPreviewRenderer';
import {
  convertGlbFileToAsset,
  defaultWorldFootprintForCategory,
  GlbBakeSession,
  type GlbRenderResult,
} from '../../editor/GlbTopDownConverter';
import { gameBridge } from '../../engine/core/GameBridge';
import type { CustomAssetCategory } from '../../world/districts/DistrictTypes';

interface AssetBrowserPanelProps {
  activeAssetId: string | null;
  isPlaceAssetActive: boolean;
  mapRevision?: string;
  onStatus: (text: string, tone?: 'ok' | 'err') => void;
}

const CATEGORY_TABS: Array<{ id: AssetBrowserCategory; label: string }> = [
  { id: 'all', label: 'Todos' },
  { id: 'buildings', label: 'Prédios' },
  { id: 'vehicles', label: 'Veículos' },
  { id: 'npcs', label: 'NPCs' },
  { id: 'props', label: 'Objetos' },
  { id: 'pickups', label: 'Pickups' },
  { id: 'custom', label: 'Importados' },
];

const CUSTOM_CATEGORY_OPTIONS: Array<{ id: CustomAssetCategory; label: string }> = [
  { id: 'buildings', label: 'Prédios' },
  { id: 'props', label: 'Objetos' },
  { id: 'vehicles', label: 'Veículos' },
  { id: 'npcs', label: 'NPCs' },
  { id: 'pickups', label: 'Pickups' },
];

function inferCategoryFromFileName(name: string): CustomAssetCategory {
  const lower = name.toLowerCase();
  if (/casa|house|home|building|predio|prédio|loja|shop|bank|banco|hospital|church|igreja|garage|galpao|shed|cabin/.test(lower)) {
    return 'buildings';
  }
  if (/car|carro|truck|taxi|police|viatura|bus|van|moto|vehicle/.test(lower)) {
    return 'vehicles';
  }
  if (/npc|ped|person|human|char|guard|polic/.test(lower)) {
    return 'npcs';
  }
  return 'props';
}

function isGlbFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return lower.endsWith('.glb') || lower.endsWith('.gltf');
}

export function AssetBrowserPanel({
  activeAssetId,
  isPlaceAssetActive,
  mapRevision,
  onStatus,
}: AssetBrowserPanelProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [category, setCategory] = useState<AssetBrowserCategory>('all');
  const [search, setSearch] = useState('');
  const [catalogTick, setCatalogTick] = useState(0);
  const [importOpen, setImportOpen] = useState(false);

  const [impName, setImpName] = useState('');
  const [impCategory, setImpCategory] = useState<CustomAssetCategory>('buildings');
  const [impSolid, setImpSolid] = useState(true);
  const [impWidth, setImpWidth] = useState('');
  const [impHeight, setImpHeight] = useState('');
  const [isImporting, setIsImporting] = useState(false);

  // Interactive 3D GLB Top-Down Baker state
  const [glbFile, setGlbFile] = useState<File | null>(null);
  const [glbYawDeg, setGlbYawDeg] = useState(0);
  const [glbPitchDeg, setGlbPitchDeg] = useState(68);
  const [glbShadow, setGlbShadow] = useState(true);
  const [glbPreview, setGlbPreview] = useState<GlbRenderResult | null>(null);
  const glbSessionRef = useRef<GlbBakeSession | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const disposeGlbSession = () => {
    if (glbSessionRef.current) {
      glbSessionRef.current.dispose();
      glbSessionRef.current = null;
    }
    setGlbFile(null);
    setGlbPreview(null);
  };

  useEffect(() => {
    return () => {
      glbSessionRef.current?.dispose();
      glbSessionRef.current = null;
    };
  }, []);

  // Re-render live GLB top-down preview whenever camera angle/shadow changes
  useEffect(() => {
    const session = glbSessionRef.current;
    if (!session) return;
    try {
      const rendered = session.renderSprite({
        yawDeg: glbYawDeg,
        pitchDeg: glbPitchDeg,
        sizePx: 256,
        showShadow: glbShadow,
      });
      setGlbPreview(rendered);
    } catch {
      // Ignore render errors if disposed
    }
  }, [glbYawDeg, glbPitchDeg, glbShadow]);

  const allItems = useMemo(() => {
    void catalogTick;
    void mapRevision;
    const mapCustom = gameBridge.editorGetMap()?.customAssets;
    return getFullAssetCatalog(mapCustom);
  }, [catalogTick, mapRevision]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allItems.filter((item) => {
      if (category === 'custom' && !item.isCustom) return false;
      if (category !== 'all' && category !== 'custom' && item.category !== category) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [allItems, category, search]);

  const customCount = useMemo(
    () => allItems.filter((item) => item.isCustom).length,
    [allItems]
  );

  const closeImportModal = () => {
    disposeGlbSession();
    setImportOpen(false);
  };

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const list = Array.from(files);

    // Single .glb/.gltf file -> open interactive 3D top-down camera configurator!
    if (list.length === 1 && isGlbFile(list[0])) {
      const file = list[0];
      setIsImporting(true);
      disposeGlbSession();
      try {
        const inferredCat = inferCategoryFromFileName(file.name);
        const defaultPitch = inferredCat === 'buildings' ? 68 : 84;
        const session = await GlbBakeSession.fromFile(file);
        glbSessionRef.current = session;
        setGlbFile(file);
        setImpCategory(inferredCat);
        setImpSolid(inferredCat !== 'pickups');
        if (!impName.trim()) {
          setImpName(file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim());
        }
        setGlbYawDeg(0);
        setGlbPitchDeg(defaultPitch);
        setGlbShadow(true);
        const rendered = session.renderSprite({
          yawDeg: 0,
          pitchDeg: defaultPitch,
          sizePx: 256,
          showShadow: true,
        });
        setGlbPreview(rendered);
      } catch (err) {
        onStatus(
          err instanceof Error ? err.message : 'Falha ao carregar modelo .glb.',
          'err'
        );
      } finally {
        setIsImporting(false);
      }
      return;
    }

    setIsImporting(true);
    let addedAssets = 0;
    let addedPackItems = 0;
    let lastAssetCatalogId: string | null = null;

    try {
      for (const file of list) {
        if (file.name.toLowerCase().endsWith('.json') || file.type === 'application/json') {
          const text = await file.text();
          const res = assetLibraryStorage.importPackJson(text);
          if (res.error) {
            onStatus(res.error, 'err');
          } else {
            addedPackItems += res.added;
          }
          continue;
        }

        const wNum = Number(impWidth);
        const hNum = Number(impHeight);
        const validW = Number.isFinite(wNum) && wNum >= 12 ? wNum : undefined;
        const validH = Number.isFinite(hNum) && hNum >= 12 ? hNum : undefined;

        const def = isGlbFile(file)
          ? await convertGlbFileToAsset(file, {
              name: list.length === 1 ? impName : undefined,
              category: impCategory,
              solid: impSolid,
              width: validW,
              height: validH,
              yawDeg: glbYawDeg,
              pitchDeg: impCategory === 'buildings' ? 68 : 84,
              showShadow: glbShadow,
            })
          : await importImageFileAsAsset(file, {
              name: list.length === 1 ? impName : undefined,
              category: impCategory,
              solid: impSolid,
              width: validW,
              height: validH,
            });

        assetLibraryStorage.saveCustomAsset(def);
        lastAssetCatalogId = `custom_${def.id}`;
        addedAssets++;
      }

      gameBridge.editorRefreshCustomAssets();
      setCatalogTick((t) => t + 1);
      if (lastAssetCatalogId) {
        gameBridge.editorSetActiveAsset(lastAssetCatalogId);
        setCategory('custom');
      }
      if (addedAssets > 0 || addedPackItems > 0) {
        closeImportModal();
        setImpName('');
        setImpWidth('');
        setImpHeight('');
        onStatus(
          `Importados: ${addedAssets} asset(s)${addedPackItems > 0 ? ` e ${addedPackItems} itens de pacote` : ''}. Arraste para o mapa!`
        );
      }
    } catch (err) {
      onStatus(
        err instanceof Error ? err.message : 'Falha ao importar arquivo.',
        'err'
      );
    } finally {
      setIsImporting(false);
    }
  };

  const handleConfirmGlbBake = async () => {
    if (!glbFile || !glbPreview) return;
    setIsImporting(true);
    try {
      const wNum = Number(impWidth);
      const hNum = Number(impHeight);
      const def = await convertGlbFileToAsset(glbFile, {
        name: impName,
        category: impCategory,
        solid: impSolid,
        width: Number.isFinite(wNum) && wNum >= 12 ? wNum : undefined,
        height: Number.isFinite(hNum) && hNum >= 12 ? hNum : undefined,
        yawDeg: glbYawDeg,
        pitchDeg: glbPitchDeg,
        showShadow: glbShadow,
        existingResult: glbPreview,
      });

      assetLibraryStorage.saveCustomAsset(def);
      gameBridge.editorRefreshCustomAssets();
      setCatalogTick((t) => t + 1);
      gameBridge.editorSetActiveAsset(`custom_${def.id}`);
      setCategory('custom');
      closeImportModal();
      setImpName('');
      setImpWidth('');
      setImpHeight('');
      onStatus(`Modelo 3D "${def.name}" convertido para top-down e salvo no Asset Browser!`);
    } catch (err) {
      onStatus(
        err instanceof Error ? err.message : 'Falha ao salvar modelo .glb.',
        'err'
      );
    } finally {
      setIsImporting(false);
    }
  };

  const handleExportPack = () => {
    const json = assetLibraryStorage.exportPackJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'gra_asset_pack.json';
    link.click();
    URL.revokeObjectURL(url);
    onStatus('Pacote de assets (.json) exportado.');
  };

  const handleUpdateCustomCategory = (customId: string, nextCat: CustomAssetCategory) => {
    assetLibraryStorage.updateCustomAsset(customId, { category: nextCat });
    setCatalogTick((t) => t + 1);
  };

  const handleDeleteCustom = (customId: string, name: string) => {
    assetLibraryStorage.deleteCustomAsset(customId);
    setCatalogTick((t) => t + 1);
    onStatus(`Asset "${name}" removido da biblioteca local.`);
  };

  const autoGlbFootprint = glbPreview
    ? defaultWorldFootprintForCategory(impCategory, glbPreview.aspectW, glbPreview.aspectH)
    : null;

  return (
    <section
      className={`pointer-events-auto shrink-0 border-t border-slate-700/90 bg-[#0d1017]/95 flex flex-col transition-all ${
        collapsed ? 'h-9' : 'h-56'
      }`}
    >
      {/* Header Strip */}
      <div className="h-9 shrink-0 px-2.5 border-b border-slate-800 flex items-center justify-between gap-2 overflow-x-auto">
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="flex items-center gap-1.5 rounded border border-slate-700 bg-[#141923] px-2 py-1 text-[11px] font-bold tracking-wide text-amber-400 hover:border-amber-400 cursor-pointer whitespace-nowrap"
          >
            <Layers className="h-3.5 w-3.5" />
            <span>ASSET BROWSER</span>
            <span className="font-mono-tabular text-slate-400">({filteredItems.length})</span>
            {collapsed ? (
              <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
            )}
          </button>

          {!collapsed && (
            <div className="flex items-center gap-1">
              {CATEGORY_TABS.map((tab) => {
                const active = category === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setCategory(tab.id)}
                    className={`rounded border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'border-amber-400 bg-amber-400/15 text-amber-300'
                        : 'border-slate-800 bg-[#131822] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {tab.label}
                    {tab.id === 'custom' && customCount > 0 ? ` (${customCount})` : ''}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {!collapsed && (
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="relative flex items-center">
              <Search className="h-3 w-3 text-slate-500 absolute left-2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar..."
                className="w-36 rounded border border-slate-700 bg-[#131822] pl-6 pr-2 py-0.5 text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="flex items-center gap-1 rounded border border-emerald-500/60 bg-emerald-500/12 px-2 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/20 cursor-pointer whitespace-nowrap"
            >
              <ImagePlus className="h-3.5 w-3.5" />
              <span>Importar Sprite / .GLB</span>
            </button>

            {customCount > 0 && (
              <button
                type="button"
                onClick={handleExportPack}
                title="Exportar sprites importados (.json)"
                className="flex items-center gap-1 rounded border border-slate-700 bg-[#131822] px-2 py-1 text-[11px] text-slate-300 hover:border-cyan-400 cursor-pointer whitespace-nowrap"
              >
                <Download className="h-3 w-3" />
                <span>Pack</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Cards Grid */}
      {!collapsed && (
        <div className="flex-1 min-h-0 overflow-y-auto p-2">
          {filteredItems.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-slate-500">
              {category === 'custom'
                ? 'Nenhum asset importado ainda. Clique em "Importar Sprite / .GLB" para enviar modelos .glb, imagens PNG/SVG ou pacotes JSON.'
                : 'Nenhum asset encontrado para este filtro.'}
            </div>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-1.5">
              {filteredItems.map((item: AssetCatalogItem) => {
                const isSelected = isPlaceAssetActive && activeAssetId === item.id;
                const preview = getAssetPreviewDataUrl(item);
                const customId =
                  item.payload.kind === 'custom' ? item.payload.asset.id : null;

                return (
                  <div
                    key={item.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('text/plain', item.id);
                      e.dataTransfer.effectAllowed = 'copy';
                      gameBridge.editorBeginAssetDrag(item.id);
                    }}
                    onDragEnd={() => gameBridge.editorEndAssetDrag()}
                    onClick={() => gameBridge.editorSetActiveAsset(item.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        gameBridge.editorSetActiveAsset(item.id);
                      }
                    }}
                    title={`${item.name} — Clique para carimbar ou arraste para o mapa`}
                    className={`group relative rounded border p-1.5 flex flex-col gap-1 transition-colors cursor-grab active:cursor-grabbing ${
                      isSelected
                        ? 'border-amber-400 bg-amber-400/12'
                        : 'border-slate-800 bg-[#131822] hover:border-slate-600'
                    }`}
                  >
                    <div className="h-12 rounded-sm bg-[#0b0e14] border border-slate-800/80 flex items-center justify-center overflow-hidden">
                      {preview ? (
                        <img
                          src={preview}
                          alt={item.name}
                          draggable={false}
                          className="h-10 w-10 object-contain pointer-events-none"
                        />
                      ) : (
                        <span className="text-[10px] text-slate-600">IMG</span>
                      )}
                    </div>

                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-slate-100 truncate">
                        {item.name}
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">
                        {item.subtitle}
                      </div>
                    </div>

                    {item.isCustom && customId && (
                      <div
                        className="flex items-center gap-1 pt-0.5 border-t border-slate-800/80"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <select
                          value={item.category}
                          onChange={(e) =>
                            handleUpdateCustomCategory(
                              customId,
                              e.target.value as CustomAssetCategory
                            )
                          }
                          aria-label="Categoria do asset"
                          className="flex-1 min-w-0 rounded border border-slate-700 bg-[#0d1017] px-1 py-0.5 text-[10px] text-slate-300"
                        >
                          {CUSTOM_CATEGORY_OPTIONS.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => handleDeleteCustom(customId, item.name)}
                          title="Excluir asset importado"
                          className="p-0.5 rounded border border-slate-800 text-slate-400 hover:border-red-500 hover:text-red-300 cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Import Sprite / GLB / Pack Modal */}
      {importOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-lg rounded-lg border border-slate-700 bg-[#10141d] p-5 text-slate-100">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Box className="h-5 w-5 text-amber-400" />
                <h3 className="font-display text-xl font-bold text-amber-400">
                  IMPORTAR SPRITE, MODELO .GLB OU PACK
                </h3>
              </div>
              <button
                type="button"
                onClick={closeImportModal}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Nome do Asset
                </label>
                <input
                  type="text"
                  value={impName}
                  onChange={(e) => setImpName(e.target.value)}
                  placeholder="Ex: Casa Colonial, Posto Shell..."
                  className="w-full rounded border border-slate-700 bg-[#141923] px-2.5 py-1.5 text-xs text-slate-100"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-1">
                  <label className="block text-[11px] text-slate-400 mb-1">Categoria</label>
                  <select
                    value={impCategory}
                    onChange={(e) => setImpCategory(e.target.value as CustomAssetCategory)}
                    className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1.5 text-xs text-slate-100"
                  >
                    {CUSTOM_CATEGORY_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Largura (px)</label>
                  <input
                    type="number"
                    min={12}
                    max={512}
                    value={impWidth}
                    onChange={(e) => setImpWidth(e.target.value)}
                    placeholder={autoGlbFootprint ? String(autoGlbFootprint.width) : 'Auto'}
                    className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1.5 text-xs font-mono-tabular text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Altura (px)</label>
                  <input
                    type="number"
                    min={12}
                    max={512}
                    value={impHeight}
                    onChange={(e) => setImpHeight(e.target.value)}
                    placeholder={autoGlbFootprint ? String(autoGlbFootprint.height) : 'Auto'}
                    className="w-full rounded border border-slate-700 bg-[#141923] px-2 py-1.5 text-xs font-mono-tabular text-slate-100"
                  />
                </div>
              </div>

              <label className="flex items-center justify-between rounded border border-slate-800 bg-[#131822] px-3 py-2 cursor-pointer">
                <span className="text-slate-200">Colisão sólida no jogo (bloqueia jogador e carros)</span>
                <input
                  type="checkbox"
                  checked={impSolid}
                  onChange={(e) => setImpSolid(e.target.checked)}
                  className="accent-amber-400"
                />
              </label>

              {/* Interactive 3D -> Top-Down Preview when a .GLB is loaded */}
              {glbFile && glbPreview ? (
                <div className="rounded border border-emerald-500/40 bg-[#0b0e14] p-3 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-emerald-300">
                      Preview Top-Down 3D → 2D ({glbFile.name} · {glbPreview.meshCount} malha(s))
                    </span>
                    <button
                      type="button"
                      onClick={disposeGlbSession}
                      className="text-[11px] text-slate-400 hover:text-amber-300 cursor-pointer"
                    >
                      Trocar arquivo
                    </button>
                  </div>

                  <div className="flex gap-3 items-center">
                    <div className="h-32 w-32 shrink-0 rounded border border-slate-700 bg-[#161b26] flex items-center justify-center p-1.5">
                      <img
                        src={glbPreview.dataUrl}
                        alt="Preview Top-Down"
                        className="max-h-full max-w-full object-contain"
                      />
                    </div>

                    <div className="flex-1 space-y-2.5">
                      <div>
                        <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                          <span>Ângulo da Câmera</span>
                          <span className="font-mono-tabular text-slate-200">{glbPitchDeg}°</span>
                        </div>
                        <div className="grid grid-cols-3 gap-1">
                          {[
                            { deg: 90, label: '90° Topo' },
                            { deg: 68, label: '68° GTA' },
                            { deg: 52, label: '52° Oblíquo' },
                          ].map((preset) => (
                            <button
                              key={preset.deg}
                              type="button"
                              onClick={() => setGlbPitchDeg(preset.deg)}
                              className={`rounded border py-1 text-[11px] cursor-pointer ${
                                glbPitchDeg === preset.deg
                                  ? 'border-amber-400 bg-amber-400/15 text-amber-300'
                                  : 'border-slate-700 bg-[#131822] text-slate-300'
                              }`}
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                          <span className="flex items-center gap-1">
                            <RotateCw className="h-3 w-3" /> Rotação Horizontal
                          </span>
                          <span className="font-mono-tabular text-slate-200">{glbYawDeg}°</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={345}
                          step={15}
                          value={glbYawDeg}
                          onChange={(e) => setGlbYawDeg(Number(e.target.value))}
                          className="w-full accent-amber-400 cursor-pointer"
                        />
                      </div>

                      <label className="flex items-center justify-between text-[11px] text-slate-300 cursor-pointer">
                        <span>Sombra de contato</span>
                        <input
                          type="checkbox"
                          checked={glbShadow}
                          onChange={(e) => setGlbShadow(e.target.checked)}
                          className="accent-amber-400"
                        />
                      </label>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={isImporting}
                    onClick={() => void handleConfirmGlbBake()}
                    className="w-full rounded bg-amber-400 py-2 text-xs font-bold text-slate-950 hover:bg-amber-300 disabled:opacity-60 cursor-pointer"
                  >
                    {isImporting
                      ? 'Salvando sprite...'
                      : 'Converter e Adicionar ao Asset Browser'}
                  </button>
                </div>
              ) : (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    void handleFilesSelected(e.dataTransfer.files);
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  className="rounded border border-dashed border-slate-600 bg-[#0b0e14] p-5 text-center hover:border-amber-400 transition-colors cursor-pointer"
                >
                  <Upload className="h-6 w-6 text-amber-400 mx-auto mb-2" />
                  <div className="font-semibold text-slate-200">
                    {isImporting
                      ? 'Convertendo arquivo...'
                      : 'Clique ou solte arquivos .GLB / .GLTF, PNG, SVG, JPG, WebP ou JSON'}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    Modelos .GLB 3D são renderizados automaticamente em visão top-down para usar no mapa.
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept=".glb,.gltf,.png,.svg,.jpg,.jpeg,.webp,.json,image/*,application/json"
                    onChange={(e) => {
                      void handleFilesSelected(e.target.files);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
