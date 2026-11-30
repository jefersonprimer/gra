import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { mapStorage, type SavedCitySummary } from './editor/MapSerializer';
import { audioSynth } from './engine/audio/AudioSynth';
import { eventBus } from './engine/core/EventBus';
import { gameBridge } from './engine/core/GameBridge';
import type {
  AppMode,
  GameOverPayload,
  GameState,
  HudSnapshot,
  MissionResultPayload,
} from './engine/core/Types';
import { saveManager } from './engine/save/SaveManager';
import {
  BUILTIN_FREDERICO_MAP_ID,
  loadFredericoPlayableMap,
} from './systems/city/OsmToPlayableMap';
import { CityViewerUI } from './ui/city/CityViewerUI';
import { MapEditorUI } from './ui/editor/MapEditorUI';
import { GameHud } from './ui/hud/GameHud';
import { extractMapPois } from './ui/map/PoiMapIcons';
import { WorldMapModal } from './ui/map/WorldMapModal';
import { LoadingScreen } from './ui/menus/LoadingScreen';
import { MissionResultModal } from './ui/menus/MissionResultModal';
import { PauseMenu } from './ui/menus/PauseMenu';
import { TitleScreen } from './ui/menus/TitleScreen';
import type { GpsHudSnapshot } from './systems/gps/GpsTypes';
import type { EnvironmentHudSnapshot } from './systems/WorldEnvironment/EnvironmentTypes';
import { worldEnvironment } from './systems/WorldEnvironment/WorldEnvironmentManager';
import { WorldDebugPanel } from './ui/debug/WorldDebugPanel';
import { EmergencyDebugPanel } from './ui/debug/EmergencyDebugPanel';

const INITIAL_HUD: HudSnapshot = {
  health: 100,
  maxHealth: 100,
  armor: 0,
  money: 500,
  wantedLevel: 0,
  wantedCooldownRatio: 0,
  isEvadingPolice: false,
  districtName: 'Centro',
  mapName: 'Frederico Westphalen',
  mapWidth: 6000,
  mapHeight: 6000,
  isPlaytest: false,
  activeWeapon: 'pistol',
  activeWeaponName: 'Pistola 9mm',
  activeWeaponAmmo: 48,
  inVehicle: false,
  vehicleName: null,
  vehicleHealthPct: 0,
  vehicleSpeedKmh: 0,
  missionTitle: null,
  missionObjective: null,
  missionTimerSec: null,
  missionType: null,
  objectiveDirectionAngle: null,
  objectiveDistanceM: null,
  nearbyInteractPrompt: null,
  playerPos: { x: 1120, y: 1400 },
  playerAngle: 0,
  minimapDots: [],
  activeRegionsCount: 9,
  completedMissions: [],
  availableMissions: [],
};

export default function App() {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const [appMode, setAppMode] = useState<AppMode>('GAME');
  const [gameState, setGameState] = useState<GameState>('LOADING');
  const [loading, setLoading] = useState({ progress: 5, label: 'Inicializando motor 2D...' });
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [muted, setMuted] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: string } | null>(null);
  const [missionResult, setMissionResult] = useState<MissionResultPayload | null>(null);
  const [gameOver, setGameOver] = useState<GameOverPayload | null>(null);
  const [selectedCityId, setSelectedCityId] = useState<string>(() =>
    mapStorage.getSelectedPlayMapId()
  );
  const [savedCities, setSavedCities] = useState<SavedCitySummary[]>(() =>
    mapStorage.listMaps()
  );
  const [isLoadingCity, setIsLoadingCity] = useState(false);
  const [worldMapOpen, setWorldMapOpen] = useState(false);
  const [liveGps, setLiveGps] = useState<GpsHudSnapshot | undefined>(undefined);
  const [liveEnv, setLiveEnv] = useState<EnvironmentHudSnapshot>(() =>
    worldEnvironment.getHudSnapshot()
  );

  const savedSnapshot = saveManager.load();

  const refreshSavedCities = useCallback(() => {
    setSavedCities(mapStorage.listMaps());
    setSelectedCityId(mapStorage.getSelectedPlayMapId());
  }, []);

  useEffect(() => {
    if (!canvasHostRef.current) return;
    gameBridge.mount(canvasHostRef.current);

    const unsubs = [
      eventBus.on('loading_progress', (payload) => setLoading(payload)),
      eventBus.on('app_mode_changed', (nextMode) => {
        setAppMode(nextMode);
        if (nextMode === 'GAME') {
          refreshSavedCities();
        }
      }),
      eventBus.on('game_state_changed', (next) => {
        setGameState(next);
        if (next === 'PLAYING') {
          setMissionResult(null);
          setGameOver(null);
        } else if (next === 'TITLE_MENU') {
          refreshSavedCities();
        }
      }),
      eventBus.on('hud_updated', (snapshot) => {
        setHud(snapshot);
        setLiveGps(snapshot.gps);
        if (snapshot.environment) {
          setLiveEnv(snapshot.environment);
        }
      }),
      eventBus.on('environment_updated', (envSnap) => setLiveEnv(envSnap)),
      eventBus.on('world_map_open_changed', (open) => setWorldMapOpen(open)),
      eventBus.on('gps_state_changed', (gps) => setLiveGps(gps)),
      eventBus.on('audio_muted_changed', (m) => setMuted(m)),
      eventBus.on('mission_result', (res) => setMissionResult(res)),
      eventBus.on('game_over', (go) => setGameOver(go)),
      eventBus.on('toast_message', ({ text, tone = 'info' }) => {
        setToast({ text, tone });
        if (toastTimerRef.current !== null) {
          window.clearTimeout(toastTimerRef.current);
        }
        toastTimerRef.current = window.setTimeout(() => {
          setToast(null);
        }, 3200);
      }),
    ];

    return () => {
      unsubs.forEach((u) => u());
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      gameBridge.destroy();
    };
  }, [refreshSavedCities]);

  const handleToggleMute = useCallback(() => {
    audioSynth.toggleMute();
  }, []);

  const handleSelectCity = useCallback((id: string) => {
    setSelectedCityId(id);
    mapStorage.setSelectedPlayMapId(id);
  }, []);

  const handleStartNew = useCallback(async () => {
    if (isLoadingCity) return;
    if (selectedCityId === BUILTIN_FREDERICO_MAP_ID) {
      const existing = gameBridge.getActivePlayMap();
      if (existing?.id === BUILTIN_FREDERICO_MAP_ID) {
        gameBridge.startNewGame(existing);
        return;
      }
      setIsLoadingCity(true);
      try {
        const fredericoMap = await loadFredericoPlayableMap();
        gameBridge.startNewGame(fredericoMap);
      } catch (err) {
        eventBus.emit('toast_message', {
          text: err instanceof Error ? err.message : 'Erro ao carregar Frederico Westphalen.',
          tone: 'danger',
        });
      } finally {
        setIsLoadingCity(false);
      }
      return;
    }
    const custom = mapStorage.loadMap(selectedCityId);
    if (custom) {
      gameBridge.startNewGame(custom);
      return;
    }
    gameBridge.startNewGame();
  }, [isLoadingCity, selectedCityId]);

  const handleContinue = useCallback(async () => {
    if (isLoadingCity) return;
    if (selectedCityId === BUILTIN_FREDERICO_MAP_ID) {
      const existing = gameBridge.getActivePlayMap();
      if (existing?.id === BUILTIN_FREDERICO_MAP_ID) {
        gameBridge.continueSavedGame(existing);
        return;
      }
      setIsLoadingCity(true);
      try {
        const fredericoMap = await loadFredericoPlayableMap();
        gameBridge.continueSavedGame(fredericoMap);
      } catch (err) {
        eventBus.emit('toast_message', {
          text: err instanceof Error ? err.message : 'Erro ao carregar Frederico Westphalen.',
          tone: 'danger',
        });
      } finally {
        setIsLoadingCity(false);
      }
      return;
    }
    gameBridge.continueSavedGame();
  }, [isLoadingCity, selectedCityId]);

  const handleOpenEditor = useCallback(async () => {
    if (isLoadingCity) return;
    if (selectedCityId === BUILTIN_FREDERICO_MAP_ID) {
      const existing = gameBridge.getActivePlayMap();
      if (existing?.id === BUILTIN_FREDERICO_MAP_ID) {
        gameBridge.openEditor(existing);
        return;
      }
      setIsLoadingCity(true);
      try {
        const fredericoMap = await loadFredericoPlayableMap();
        gameBridge.openEditor(fredericoMap);
      } catch (err) {
        eventBus.emit('toast_message', {
          text: err instanceof Error ? err.message : 'Erro ao carregar Frederico no editor.',
          tone: 'danger',
        });
      } finally {
        setIsLoadingCity(false);
      }
      return;
    }
    const custom = mapStorage.loadMap(selectedCityId);
    gameBridge.openEditor(custom ?? undefined);
  }, [isLoadingCity, selectedCityId]);

  const handleExitEditorToTitle = useCallback(() => {
    refreshSavedCities();
    gameBridge.closeEditorToTitle();
  }, [refreshSavedCities]);

  const handleTestEditorMap = useCallback(() => {
    gameBridge.testEditorMapInGameplay();
  }, []);

  const handleReturnToEditor = useCallback(() => {
    gameBridge.returnToEditorFromPlaytest();
  }, []);

  const handleOpenCityViewer = useCallback(() => {
    gameBridge.openCityViewer('/maps/frederico');
  }, []);

  const handleExitCityViewerToTitle = useCallback(() => {
    gameBridge.closeCityViewerToTitle();
  }, []);

  const handlePlaySavedCityFromEditor = useCallback((cityId: string) => {
    const map = mapStorage.loadMap(cityId);
    if (!map) return;
    mapStorage.setSelectedPlayMapId(cityId);
    setSelectedCityId(cityId);
    gameBridge.closeEditorToTitle();
    gameBridge.startNewGame(map);
  }, []);

  const handleResume = useCallback(() => {
    gameBridge.resumeGame();
  }, []);

  const handleSave = useCallback(() => {
    gameBridge.saveGame();
  }, []);

  const handleReturnToTitle = useCallback(() => {
    gameBridge.returnToTitle();
  }, []);

  const handleStartMission = useCallback((id: string) => {
    gameBridge.startMission(id);
  }, []);

  const handleAbortMission = useCallback(() => {
    gameBridge.abortMission();
  }, []);

  const handleContinueMissionResult = useCallback(() => {
    setMissionResult(null);
    gameBridge.continueAfterMissionModal();
  }, []);

  const handleRecoverGameOver = useCallback(() => {
    setGameOver(null);
    gameBridge.recoverFromGameOver();
  }, []);

  const handleOpenWorldMap = useCallback(() => {
    gameBridge.openWorldMap();
  }, []);

  const handleCloseWorldMap = useCallback(() => {
    gameBridge.closeWorldMap();
  }, []);

  const handleClearGps = useCallback(() => {
    gameBridge.clearGpsWaypoint();
  }, []);

  const activePlayMap = worldMapOpen ? gameBridge.getActivePlayMap() : null;
  const activePlayMapPois = useMemo(() => {
    if (gameState !== 'PLAYING' && gameState !== 'PAUSED' && gameState !== 'MISSION_RESULT') {
      return [];
    }
    const m = gameBridge.getActivePlayMap();
    return m ? extractMapPois(m) : [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameState, hud.mapName, hud.mapWidth, hud.mapHeight]);

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#0b0d12]">
      {/* Isolated Phaser 3 Viewport Container */}
      <div ref={canvasHostRef} className="h-full w-full" />

      {gameState === 'LOADING' && (
        <LoadingScreen progress={loading.progress} label={loading.label} />
      )}

      {appMode === 'EDITOR' && (
        <MapEditorUI
          onExitToTitle={handleExitEditorToTitle}
          onTestPlay={handleTestEditorMap}
          onPlaySavedCity={handlePlaySavedCityFromEditor}
        />
      )}

      {appMode === 'CITY_VIEWER' && (
        <CityViewerUI onExitToTitle={handleExitCityViewerToTitle} />
      )}

      {appMode !== 'EDITOR' && appMode !== 'CITY_VIEWER' && gameState === 'TITLE_MENU' && (
        <TitleScreen
          hasSave={savedSnapshot !== null}
          savedMoney={savedSnapshot ? savedSnapshot.money : null}
          muted={muted}
          selectedCityId={selectedCityId}
          savedCities={savedCities}
          isBusy={isLoadingCity}
          onSelectCity={handleSelectCity}
          onStartNew={handleStartNew}
          onContinue={handleContinue}
          onOpenEditor={handleOpenEditor}
          onOpenCityViewer={handleOpenCityViewer}
          onToggleMute={handleToggleMute}
        />
      )}

      {appMode !== 'EDITOR' &&
        appMode !== 'CITY_VIEWER' &&
        (gameState === 'PLAYING' || gameState === 'PAUSED' || gameState === 'MISSION_RESULT') && (
          <GameHud
            hud={{ ...hud, gps: liveGps ?? hud.gps, environment: liveEnv }}
            pois={activePlayMapPois}
            toast={toast}
            onOpenMap={handleOpenWorldMap}
            onClearGps={handleClearGps}
            onReturnToEditor={handleReturnToEditor}
            onSkipEmergencyHospital={() => gameBridge.skipEmergencyHospitalWait()}
          />
        )}

      {appMode !== 'EDITOR' &&
        appMode !== 'CITY_VIEWER' &&
        (gameState === 'PLAYING' || gameState === 'PAUSED') && (
          <WorldDebugPanel env={liveEnv} />
        )}

      {appMode !== 'EDITOR' &&
        appMode !== 'CITY_VIEWER' &&
        (gameState === 'PLAYING' || gameState === 'PAUSED') && (
          <EmergencyDebugPanel emergency={hud.emergency} />
        )}

      {appMode !== 'EDITOR' &&
        appMode !== 'CITY_VIEWER' &&
        worldMapOpen &&
        activePlayMap &&
        gameState === 'PLAYING' && (
          <WorldMapModal
            map={activePlayMap}
            hud={hud}
            gps={liveGps ?? hud.gps}
            onClose={handleCloseWorldMap}
          />
        )}

      {appMode !== 'EDITOR' && appMode !== 'CITY_VIEWER' && gameState === 'PAUSED' && (
        <PauseMenu
          hud={hud}
          muted={muted}
          onResume={handleResume}
          onSave={handleSave}
          onToggleMute={handleToggleMute}
          onOpenMap={handleOpenWorldMap}
          onStartMission={handleStartMission}
          onAbortMission={handleAbortMission}
          onReturnToTitle={handleReturnToTitle}
          onReturnToEditor={handleReturnToEditor}
        />
      )}

      {appMode !== 'EDITOR' &&
        appMode !== 'CITY_VIEWER' &&
        (gameState === 'MISSION_RESULT' || gameState === 'GAME_OVER') && (
          <MissionResultModal
            missionResult={missionResult}
            gameOver={gameOver}
            onContinueMission={handleContinueMissionResult}
            onRecoverGameOver={handleRecoverGameOver}
          />
        )}
    </div>
  );
}
