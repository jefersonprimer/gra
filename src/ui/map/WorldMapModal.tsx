import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Crosshair,
  LocateFixed,
  MapPin,
  Maximize2,
  Navigation,
  Search,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { gameBridge } from '../../engine/core/GameBridge';
import type { HudSnapshot } from '../../engine/core/Types';
import { renderOsmBundleToCanvas } from '../../systems/city/OsmCanvasRenderer';
import type { GpsHudSnapshot } from '../../systems/gps/GpsTypes';
import { MapWaypointController } from '../../systems/gps/MapWaypointController';
import type { CityMapData } from '../../world/districts/DistrictTypes';

interface WorldMapModalProps {
  map: CityMapData;
  hud: HudSnapshot;
  gps: GpsHudSnapshot | undefined;
  onClose: () => void;
}

interface QuickDestination {
  id: string;
  name: string;
  categoryLabel: string;
  x: number;
  y: number;
}

function formatDistance(meters: number): string {
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(2)} km`;
  }
  return `${meters} m`;
}

function buildMapBackdropCanvas(map: CityMapData): {
  canvas: HTMLCanvasElement;
  scale: number;
} {
  const maxDim = 2048;
  const scale = Math.min(1, maxDim / Math.max(map.width, map.height));
  const cw = Math.max(256, Math.round(map.width * scale));
  const ch = Math.max(256, Math.round(map.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { canvas, scale };

  ctx.save();
  ctx.scale(scale, scale);

  if (map.osmVectorBase) {
    renderOsmBundleToCanvas(ctx, map.osmVectorBase, 0, 0, map.width, map.height, {
      drawBackground: true,
      drawMetricGrid: false,
      drawBuildings: true,
      drawLabels: true,
      drawPois: true,
      curbPaddingPx: 6,
      layerVisibility: map.osmLayerVisibility,
      roadLod: 'overview',
      roadConfig: map.proceduralRoadConfig,
      roadOverrides: map.roadOverrides,
    });
  } else {
    ctx.fillStyle = '#1b2029';
    ctx.fillRect(0, 0, map.width, map.height);
  }

  // Paint custom tile-grid edits if present
  if (map.terrainGrid && map.gridCols && map.gridRows && map.tileSize) {
    const ts = map.tileSize;
    const cols = map.gridCols;
    const rows = map.gridRows;
    const hasOsm = Boolean(map.osmVectorBase);
    const tileColors: Record<string, string> = {
      empty: '#1a1e26',
      grass: '#365334',
      sidewalk: '#747b84',
      road: '#262a31',
      avenue: '#1f232a',
      crosswalk: '#242830',
      plaza: '#8a8478',
      parking: '#2d3138',
      water: '#1e4e79',
    };
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const t = map.terrainGrid[r * cols + c] ?? 'empty';
        if (hasOsm && t === 'empty') continue;
        ctx.fillStyle = tileColors[t] ?? '#1a1e26';
        ctx.fillRect(c * ts, r * ts, ts + 0.6, ts + 0.6);
      }
    }
  }

  // Liberty Bay / Grid roads
  if (map.roadCenters.length > 0) {
    const rw = map.roadWidth;
    ctx.fillStyle = '#262b34';
    for (const rc of map.roadCenters) {
      ctx.fillRect(rc - rw * 0.5, 0, rw, map.height);
      ctx.fillRect(0, rc - rw * 0.5, map.width, rw);
    }
    ctx.strokeStyle = 'rgba(234, 179, 8, 0.45)';
    ctx.lineWidth = 2;
    ctx.setLineDash([16, 16]);
    for (const rc of map.roadCenters) {
      ctx.beginPath();
      ctx.moveTo(rc, 0);
      ctx.lineTo(rc, map.height);
      ctx.moveTo(0, rc);
      ctx.lineTo(map.width, rc);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  // Custom / Liberty Bay Buildings
  for (const b of map.buildings) {
    ctx.fillStyle = `#${b.roofColor.toString(16).padStart(6, '0')}`;
    ctx.fillRect(b.x, b.y, b.w, b.h);
    if (b.solid) {
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 2;
      ctx.strokeRect(b.x, b.y, b.w, b.h);
    }
    if (b.label) {
      ctx.fillStyle = 'rgba(248, 250, 252, 0.85)';
      ctx.font = 'bold 18px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(b.label, b.x + b.w * 0.5, b.y + b.h * 0.5 + 6);
    }
  }

  // Hospital & Police markers
  ctx.fillStyle = '#dc2626';
  ctx.beginPath();
  ctx.arc(map.hospitalPos.x, map.hospitalPos.y, 16, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 18px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('+', map.hospitalPos.x, map.hospitalPos.y);

  ctx.fillStyle = '#2563eb';
  ctx.beginPath();
  ctx.arc(map.policeStationPos.x, map.policeStationPos.y, 16, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 14px sans-serif';
  ctx.fillText('DP', map.policeStationPos.x, map.policeStationPos.y);

  if (map.fireStationPos) {
    ctx.fillStyle = '#ea580c';
    ctx.beginPath();
    ctx.arc(map.fireStationPos.x, map.fireStationPos.y, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText('BM', map.fireStationPos.x, map.fireStationPos.y);
  }

  ctx.restore();
  return { canvas, scale };
}

export function WorldMapModal({ map, hud, gps, onClose }: WorldMapModalProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const controllerRef = useRef<MapWaypointController | null>(null);
  const backdropRef = useRef<{ canvas: HTMLCanvasElement; scale: number } | null>(null);

  const [zoomPct, setZoomPct] = useState(100);
  const [hoverInfo, setHoverInfo] = useState<{
    x: number;
    y: number;
    streetName: string | null;
  } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [renderTick, setRenderTick] = useState(0);

  // Build quick-jump destination list from real OSM POIs + key city anchors
  const destinations = useMemo<QuickDestination[]>(() => {
    const list: QuickDestination[] = [
      {
        id: 'anchor_hospital',
        name: 'Hospital Municipal',
        categoryLabel: 'Saúde',
        x: map.hospitalPos.x,
        y: map.hospitalPos.y,
      },
      {
        id: 'anchor_police',
        name: 'Delegacia de Polícia',
        categoryLabel: 'Segurança',
        x: map.policeStationPos.x,
        y: map.policeStationPos.y,
      },
      ...(map.fireStationPos
        ? [
            {
              id: 'anchor_fire',
              name: 'Corpo de Bombeiros (193)',
              categoryLabel: 'Emergência',
              x: map.fireStationPos.x,
              y: map.fireStationPos.y,
            },
          ]
        : []),
    ];

    if (map.gasPumps.length > 0) {
      map.gasPumps.slice(0, 4).forEach((pump, idx) => {
        list.push({
          id: `pump_${pump.id}`,
          name: `Posto de Combustível ${idx + 1}`,
          categoryLabel: 'Posto',
          x: pump.x,
          y: pump.y,
        });
      });
    }

    const pois = map.osmVectorBase?.pois?.pois ?? [];
    const seenNames = new Set<string>();
    const catLabels: Record<string, string> = {
      bank: 'Banco',
      hospital: 'Hospital',
      police: 'Polícia',
      pharmacy: 'Farmácia',
      school: 'Escola',
      supermarket: 'Mercado',
      gas_station: 'Posto',
      religious: 'Igreja',
      public_service: 'Serviço Público',
      transport: 'Transporte',
      hotel: 'Hotel',
      restaurant: 'Restaurante',
      neighborhood: 'Bairro',
    };

    for (const p of pois) {
      if (!p.name || p.category === 'address' || p.category === 'traffic_infra') continue;
      const key = `${p.category}:${p.name}`;
      if (seenNames.has(key)) continue;
      seenNames.add(key);
      list.push({
        id: p.id,
        name: p.name,
        categoryLabel: catLabels[p.category] ?? 'Local',
        x: p.x,
        y: p.y,
      });
      if (list.length >= 60) break;
    }

    return list;
  }, [map]);

  const filteredDestinations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return destinations.slice(0, 24);
    return destinations
      .filter(
        (d) =>
          d.name.toLowerCase().includes(q) ||
          d.categoryLabel.toLowerCase().includes(q)
      )
      .slice(0, 24);
  }, [destinations, searchQuery]);

  // Initialize backdrop & camera controller
  useEffect(() => {
    backdropRef.current = buildMapBackdropCanvas(map);
    const ctrl = new MapWaypointController(map.width, map.height);
    controllerRef.current = ctrl;

    const host = viewportRef.current;
    if (host) {
      ctrl.setViewportSize(host.clientWidth, host.clientHeight, true);
      // Frame comfortably centered around the player on open
      const fitZoom = Math.min(
        (host.clientWidth - 48) / map.width,
        (host.clientHeight - 48) / map.height
      );
      const startZoom = Math.max(fitZoom, Math.min(0.62, fitZoom * 2.1));
      ctrl.camera.zoom = startZoom;
      ctrl.centerOn(hud.playerPos.x, hud.playerPos.y);
      setZoomPct(Math.round(ctrl.camera.zoom * 100));
    }
    setRenderTick((t) => t + 1);
  }, [map]); // eslint-disable-line react-hooks/exhaustive-deps

  // Resize observer
  useEffect(() => {
    const host = viewportRef.current;
    if (!host) return;
    const ro = new ResizeObserver(() => {
      const ctrl = controllerRef.current;
      const canvas = canvasRef.current;
      if (!ctrl || !canvas) return;
      const w = Math.max(100, host.clientWidth);
      const h = Math.max(100, host.clientHeight);
      canvas.width = w;
      canvas.height = h;
      ctrl.setViewportSize(w, h, false);
      setZoomPct(Math.round(ctrl.camera.zoom * 100));
      setRenderTick((t) => t + 1);
    });
    ro.observe(host);
    return () => ro.disconnect();
  }, []);

  // Keyboard shortcuts (M or Escape closes map modal cleanly)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape' || e.code === 'KeyM') {
        const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
        if (e.code === 'KeyM' && activeTag === 'INPUT') return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  // Draw map backdrop + live purple GPS route + waypoint + player + entities
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctrl = controllerRef.current;
    const backdrop = backdropRef.current;
    if (!canvas || !ctrl || !backdrop) return;

    if (canvas.width !== ctrl.viewportW || canvas.height !== ctrl.viewportH) {
      canvas.width = ctrl.viewportW;
      canvas.height = ctrl.viewportH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const zoom = ctrl.camera.zoom;

    ctx.fillStyle = '#090c12';
    ctx.fillRect(0, 0, w, h);

    // 1. Draw cached city backdrop canvas transformed by camera
    const topLeft = ctrl.worldToScreen(0, 0);
    const drawnW = map.width * zoom;
    const drawnH = map.height * zoom;

    ctx.save();
    ctx.imageSmoothingEnabled = zoom < 1.3;
    ctx.drawImage(backdrop.canvas, topLeft.x, topLeft.y, drawnW, drawnH);

    // Subtle world bounds border
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(topLeft.x, topLeft.y, drawnW, drawnH);

    // 1b. Police Search Zone (when police lost visual contact and are sweeping area)
    if (
      hud.police &&
      hud.police.wantedLevel > 0 &&
      hud.police.phase === 'SEARCH' &&
      hud.police.searchZone
    ) {
      const sz = hud.police.searchZone;
      const sc = ctrl.worldToScreen(sz.center.x, sz.center.y);
      const sr = sz.radius * zoom;
      ctx.save();
      ctx.fillStyle = 'rgba(239, 68, 68, 0.14)';
      ctx.beginPath();
      ctx.arc(sc.x, sc.y, sr, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.85)';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 6]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(253, 224, 71, 0.9)';
      ctx.font = 'bold 11px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('ÁREA DE BUSCA POLICIAL', sc.x, sc.y - sr - 8);
      ctx.restore();
    }

    // 2. Minimap entity dots (missions, police, roadblocks, last_known, enemies)
    for (const dot of hud.minimapDots) {
      const sp = ctrl.worldToScreen(dot.x, dot.y);
      if (dot.kind === 'mission_start') {
        ctx.fillStyle = '#facc15';
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      } else if (dot.kind === 'objective') {
        ctx.fillStyle = '#22d3ee';
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      } else if (dot.kind === 'police') {
        ctx.fillStyle = '#3b82f6';
        ctx.fillRect(sp.x - 4.5, sp.y - 3.5, 4.5, 7);
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(sp.x, sp.y - 3.5, 4.5, 7);
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 1;
        ctx.strokeRect(sp.x - 4.5, sp.y - 3.5, 9, 7);
      } else if (dot.kind === 'roadblock') {
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(sp.x - 5, sp.y - 5);
        ctx.lineTo(sp.x + 5, sp.y + 5);
        ctx.moveTo(sp.x + 5, sp.y - 5);
        ctx.lineTo(sp.x - 5, sp.y + 5);
        ctx.stroke();
      } else if (dot.kind === 'last_known') {
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 7, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 3, 0, Math.PI * 2);
        ctx.fill();
      } else if (dot.kind === 'ambulance') {
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(sp.x - 4.5, sp.y - 3.5, 9, 7);
        ctx.fillStyle = '#dc2626';
        ctx.fillRect(sp.x - 1.5, sp.y - 2.5, 3, 5);
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1;
        ctx.strokeRect(sp.x - 4.5, sp.y - 3.5, 9, 7);
      } else if (dot.kind === 'fire_truck') {
        ctx.fillStyle = '#dc2626';
        ctx.fillRect(sp.x - 5, sp.y - 3.5, 10, 7);
        ctx.fillStyle = '#facc15';
        ctx.fillRect(sp.x - 2, sp.y - 2, 4, 4);
      } else if (dot.kind === 'incident_medical') {
        ctx.strokeStyle = '#f87171';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(sp.x - 5, sp.y);
        ctx.lineTo(sp.x + 5, sp.y);
        ctx.moveTo(sp.x, sp.y - 5);
        ctx.lineTo(sp.x, sp.y + 5);
        ctx.stroke();
      } else if (dot.kind === 'incident_fire') {
        ctx.fillStyle = '#f97316';
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 2.5, 0, Math.PI * 2);
        ctx.fill();
      } else if (dot.kind === 'incident_police') {
        ctx.strokeStyle = '#60a5fa';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 6, 0, Math.PI * 2);
        ctx.stroke();
      } else if (dot.kind === 'target_vehicle') {
        ctx.fillStyle = '#f97316';
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 3. Active GTA V Purple/Magenta GPS Route Polyline
    if (gps && gps.active && gps.reachable && gps.routePoints.length >= 2) {
      const pts = gps.routePoints.map((p) => ctrl.worldToScreen(p.x, p.y));
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Dark outer casing
      ctx.strokeStyle = 'rgba(76, 29, 149, 0.78)';
      ctx.lineWidth = Math.max(7, Math.min(13, 18 * zoom));
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x, pts[i].y);
      }
      ctx.stroke();

      // Core GTA V purple/magenta line
      ctx.strokeStyle = '#d946ef';
      ctx.lineWidth = Math.max(4, Math.min(8, 10 * zoom));
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x, pts[i].y);
      }
      ctx.stroke();

      // Inner bright core highlight
      ctx.strokeStyle = 'rgba(253, 244, 255, 0.62)';
      ctx.lineWidth = Math.max(1.2, Math.min(2.4, 3 * zoom));
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x, pts[i].y);
      }
      ctx.stroke();
    }

    // 4. Waypoint Destination Pin
    if (gps && gps.active && gps.waypoint) {
      const wp = gps.waypoint;
      const sp = ctrl.worldToScreen(wp.x, wp.y);
      const curbSp = ctrl.worldToScreen(wp.snappedX, wp.snappedY);

      if (Math.hypot(sp.x - curbSp.x, sp.y - curbSp.y) > 8) {
        ctx.strokeStyle = 'rgba(232, 121, 249, 0.55)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(curbSp.x, curbSp.y);
        ctx.lineTo(sp.x, sp.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.strokeStyle = 'rgba(232, 121, 249, 0.85)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 14, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = '#c026d3';
      ctx.strokeStyle = '#fdf4ff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sp.x, sp.y - 10);
      ctx.lineTo(sp.x + 9, sp.y);
      ctx.lineTo(sp.x, sp.y + 10);
      ctx.lineTo(sp.x - 9, sp.y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      const tag = wp.label ?? wp.streetName;
      if (tag) {
        ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
        const tw = Math.min(200, ctx.measureText(tag).width + 14);
        ctx.fillStyle = 'rgba(13, 16, 23, 0.92)';
        ctx.fillRect(sp.x - tw * 0.5, sp.y - 34, tw, 20);
        ctx.strokeStyle = '#c026d3';
        ctx.lineWidth = 1;
        ctx.strokeRect(sp.x - tw * 0.5, sp.y - 34, tw, 20);
        ctx.fillStyle = '#fdf4ff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tag, sp.x, sp.y - 24, 186);
      }
    }

    // 5. Hover cursor target ring
    if (hoverInfo) {
      const hp = ctrl.worldToScreen(hoverInfo.x, hoverInfo.y);
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(hp.x, hp.y, 8, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 6. Player Directional Marker
    const ps = ctrl.worldToScreen(hud.playerPos.x, hud.playerPos.y);
    ctx.save();
    ctx.translate(ps.x, ps.y);
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, Math.PI * 2);
    ctx.stroke();

    ctx.rotate(hud.playerAngle);
    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#090c12';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(10, 0);
    ctx.lineTo(-7, -6.5);
    ctx.lineTo(-3.5, 0);
    ctx.lineTo(-7, 6.5);
    ctx.closePath();
    ctx.stroke();
    ctx.fill();
    ctx.restore();

    ctx.restore();
  }, [map, hud, gps, hoverInfo, renderTick]);

  const getLocalCoords = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      lx: e.clientX - rect.left,
      ly: e.clientY - rect.top,
    };
  };

  const handlePointerDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    const { lx, ly } = getLocalCoords(e);
    ctrl.onPointerDown(lx, ly);
  };

  const handlePointerMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    const { lx, ly } = getLocalCoords(e);
    const panned = ctrl.onPointerMove(lx, ly);
    const worldPt = ctrl.screenToWorld(lx, ly);
    if (
      worldPt.x >= 0 &&
      worldPt.x <= map.width &&
      worldPt.y >= 0 &&
      worldPt.y <= map.height
    ) {
      const info = gameBridge.lookupStreetAt(worldPt.x, worldPt.y);
      setHoverInfo({
        x: Math.round(worldPt.x),
        y: Math.round(worldPt.y),
        streetName: info.distPx < 120 ? info.streetName : null,
      });
    } else {
      setHoverInfo(null);
    }
    if (panned) {
      setRenderTick((t) => t + 1);
    }
  };

  const handlePointerUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    const wasClick = ctrl.onPointerUp();
    if (!wasClick) return;

    const { lx, ly } = getLocalCoords(e);
    const worldPt = ctrl.screenToWorld(lx, ly);
    if (
      worldPt.x < 0 ||
      worldPt.x > map.width ||
      worldPt.y < 0 ||
      worldPt.y > map.height
    ) {
      return;
    }
    gameBridge.setGpsWaypoint(worldPt.x, worldPt.y);
    setRenderTick((t) => t + 1);
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    gameBridge.clearGpsWaypoint();
    setRenderTick((t) => t + 1);
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    const { lx, ly } = getLocalCoords(e);
    const factor = e.deltaY < 0 ? 1.16 : 1 / 1.16;
    ctrl.zoomAt(factor, lx, ly);
    setZoomPct(Math.round(ctrl.camera.zoom * 100));
    setRenderTick((t) => t + 1);
  };

  const handleZoomBy = useCallback((factor: number) => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    ctrl.zoomAt(factor);
    setZoomPct(Math.round(ctrl.camera.zoom * 100));
    setRenderTick((t) => t + 1);
  }, []);

  const handleFitMap = useCallback(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    ctrl.fitMap();
    setZoomPct(Math.round(ctrl.camera.zoom * 100));
    setRenderTick((t) => t + 1);
  }, []);

  const handleCenterOnPlayer = useCallback(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    ctrl.centerOn(hud.playerPos.x, hud.playerPos.y, 0.45);
    setZoomPct(Math.round(ctrl.camera.zoom * 100));
    setRenderTick((t) => t + 1);
  }, [hud.playerPos.x, hud.playerPos.y]);

  const handlePickDestination = (dest: QuickDestination) => {
    gameBridge.setGpsWaypoint(dest.x, dest.y, dest.name);
    const ctrl = controllerRef.current;
    if (ctrl) {
      ctrl.centerOn(dest.x, dest.y, 0.35);
      setZoomPct(Math.round(ctrl.camera.zoom * 100));
    }
    setRenderTick((t) => t + 1);
  };

  const handleClearRoute = () => {
    gameBridge.clearGpsWaypoint();
    setRenderTick((t) => t + 1);
  };

  return (
    <div
      className="fixed inset-0 z-30 flex flex-col bg-[#090c12]/95 text-slate-100"
      data-ui-interactive="true"
    >
      {/* Top Bar */}
      <header className="flex items-center justify-between gap-4 border-b border-slate-800 bg-[#0d1017] px-5 py-2.5 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <Navigation className="h-5 w-5 text-fuchsia-400 shrink-0" />
          <div className="flex items-baseline gap-2.5 min-w-0">
            <h2 className="font-display text-xl font-bold tracking-wide text-slate-100 whitespace-nowrap">
              MAPA &amp; NAVEGAÇÃO GPS
            </h2>
            <span className="text-xs text-slate-400 truncate">
              {map.name ?? 'Frederico Westphalen'} · {hud.districtName}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => handleZoomBy(1 / 1.25)}
            title="Diminuir Zoom"
            className="flex h-8 w-8 items-center justify-center rounded border border-slate-700 bg-[#131822] text-slate-200 hover:border-slate-500 cursor-pointer"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <span className="font-mono-tabular text-xs text-slate-300 w-12 text-center">
            {zoomPct}%
          </span>
          <button
            type="button"
            onClick={() => handleZoomBy(1.25)}
            title="Aumentar Zoom"
            className="flex h-8 w-8 items-center justify-center rounded border border-slate-700 bg-[#131822] text-slate-200 hover:border-slate-500 cursor-pointer"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={handleFitMap}
            className="flex h-8 items-center gap-1.5 rounded border border-slate-700 bg-[#131822] px-2.5 text-xs font-medium text-slate-200 hover:border-slate-500 cursor-pointer whitespace-nowrap"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            <span>Ver Cidade</span>
          </button>
          <button
            type="button"
            onClick={handleCenterOnPlayer}
            className="flex h-8 items-center gap-1.5 rounded border border-slate-700 bg-[#131822] px-2.5 text-xs font-medium text-slate-200 hover:border-slate-500 cursor-pointer whitespace-nowrap"
          >
            <LocateFixed className="h-3.5 w-3.5" />
            <span>Jogador</span>
          </button>
          {gps?.active && (
            <button
              type="button"
              onClick={handleClearRoute}
              className="flex h-8 items-center gap-1.5 rounded border border-fuchsia-500/70 bg-fuchsia-500/15 px-3 text-xs font-semibold text-fuchsia-300 hover:bg-fuchsia-500/25 cursor-pointer whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Limpar Rota</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 items-center gap-1.5 rounded bg-amber-400 px-3.5 text-xs font-bold text-slate-950 hover:bg-amber-300 cursor-pointer whitespace-nowrap"
          >
            <X className="h-3.5 w-3.5" />
            <span>Voltar (M)</span>
          </button>
        </div>
      </header>

      {/* Main Map Area + Right GPS Inspector */}
      <div className="flex flex-1 min-h-0">
        {/* Interactive Map Canvas */}
        <div ref={viewportRef} className="relative flex-1 min-w-0 overflow-hidden bg-[#090c12]">
          <canvas
            ref={canvasRef}
            onMouseDown={handlePointerDown}
            onMouseMove={handlePointerMove}
            onMouseUp={handlePointerUp}
            onMouseLeave={() => {
              controllerRef.current?.onPointerUp();
              setHoverInfo(null);
            }}
            onContextMenu={handleContextMenu}
            onWheel={handleWheel}
            className="block h-full w-full cursor-crosshair"
          />

          {/* Bottom-Left Cursor Telemetry Strip */}
          <div className="pointer-events-none absolute bottom-3 left-3 flex items-center gap-3 rounded border border-slate-700/90 bg-[#0d1017]/92 px-3 py-1.5 text-xs text-slate-300">
            {hoverInfo ? (
              <>
                <span className="font-mono-tabular text-slate-400">
                  X:{hoverInfo.x} · Y:{hoverInfo.y}
                </span>
                <span aria-hidden="true" className="text-slate-600">|</span>
                <span className="font-medium text-slate-100">
                  {hoverInfo.streetName ?? 'Área urbana / Quarteirão'}
                </span>
              </>
            ) : (
              <span className="text-slate-400">
                Clique em qualquer ponto do mapa para traçar rota GPS
              </span>
            )}
          </div>
        </div>

        {/* Right GPS & Destinations Sidebar */}
        <aside className="flex w-80 shrink-0 flex-col border-l border-slate-800 bg-[#0d1017]">
          {/* Active Route Card */}
          <div className="border-b border-slate-800 p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold tracking-wide text-slate-300">
                ROTA ATIVA
              </h3>
              {gps?.active && (
                <button
                  type="button"
                  onClick={handleClearRoute}
                  className="text-xs font-medium text-fuchsia-400 hover:text-fuchsia-300 cursor-pointer"
                >
                  Remover marcador
                </button>
              )}
            </div>

            {gps?.active && gps.waypoint ? (
              <div className="mt-3 space-y-2.5 rounded border border-fuchsia-500/40 bg-[#131822] p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-100 truncate">
                      {gps.waypoint.label ?? gps.waypoint.streetName ?? 'Destino Marcado'}
                    </div>
                    {gps.waypoint.label && gps.waypoint.streetName && (
                      <div className="text-xs text-slate-400 truncate mt-0.5">
                        {gps.waypoint.streetName}
                      </div>
                    )}
                  </div>
                  <span className="font-mono-tabular text-sm font-bold text-fuchsia-300 shrink-0">
                    {formatDistance(gps.remainingDistanceM)}
                  </span>
                </div>

                <div className="border-t border-slate-800 pt-2 text-xs space-y-1">
                  <div className="flex items-center justify-between text-slate-400">
                    <span>Posição atual</span>
                    <span className="text-slate-200 truncate max-w-[165px]">
                      {gps.currentStreetName ?? 'Via urbana'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-slate-400">
                    <span>Orientação</span>
                    <span className="text-fuchsia-300 font-medium truncate max-w-[165px]">
                      {gps.reachable
                        ? gps.nextInstruction ?? 'Siga a rota roxa'
                        : 'Sem conexão viária'}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="mt-3 rounded border border-slate-800 bg-[#121620] p-3 text-xs text-slate-400 leading-relaxed">
                Nenhum destino selecionado. Clique em qualquer rua ou local no mapa para calcular a rota automática pelas vias.
              </div>
            )}
          </div>

          {/* Quick Destinations / Landmarks */}
          <div className="flex flex-1 min-h-0 flex-col p-4">
            <h3 className="text-xs font-bold tracking-wide text-slate-300 mb-2.5">
              PONTOS DE INTERESSE
            </h3>
            <div className="relative mb-3">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-500" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar local ou serviço..."
                className="w-full rounded border border-slate-700 bg-[#131822] py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-fuchsia-500 focus:outline-none"
              />
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-800/80 rounded border border-slate-800 bg-[#11151e]">
              {filteredDestinations.length === 0 ? (
                <div className="p-3 text-xs text-slate-500">
                  Nenhum ponto encontrado para &ldquo;{searchQuery}&rdquo;.
                </div>
              ) : (
                filteredDestinations.map((dest) => (
                  <button
                    key={dest.id}
                    type="button"
                    onClick={() => handlePickDestination(dest)}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-[#19202d] transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-100 truncate">
                        {dest.name}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {dest.categoryLabel}
                      </div>
                    </div>
                    <MapPin className="h-3.5 w-3.5 text-fuchsia-400 shrink-0" />
                  </button>
                ))
              )}
            </div>
          </div>

          {/* Controls Legend */}
          <div className="border-t border-slate-800 px-4 py-3 text-[11px] text-slate-400 space-y-1">
            <div className="flex items-center gap-1.5 text-slate-300 font-medium">
              <Crosshair className="h-3.5 w-3.5 text-fuchsia-400" />
              <span>Clique esquerdo: Marcar destino</span>
            </div>
            <div>Clique direito: Remover marcador atual</div>
            <div>Arrastar: Mover mapa · Scroll: Zoom · M / ESC: Fechar</div>
          </div>
        </aside>
      </div>
    </div>
  );
}
