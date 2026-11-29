import type { EditorSnapshot } from '../../editor/EditorTypes';
import type { CityViewerSnapshot } from '../../games/city/CityScene';
import type { AudioSettingsState, InteriorState } from '../../systems/audio/AudioTypes';
import type {
  EmergencyHudSnapshot,
  EmergencyIncident,
} from '../../systems/emergency/EmergencyTypes';
import type { GpsHudSnapshot } from '../../systems/gps/GpsTypes';
import type { ProceduralWorldPerformanceStats } from '../../systems/ProceduralWorldGenerator/ProceduralWorldTypes';
import type { EnvironmentHudSnapshot } from '../../systems/WorldEnvironment/EnvironmentTypes';
import type {
  AppMode,
  GameOverPayload,
  GameState,
  HudSnapshot,
  MissionResultPayload,
} from './Types';

export interface EngineEvents {
  game_state_changed: GameState;
  app_mode_changed: AppMode;
  loading_progress: { progress: number; label: string };
  hud_updated: HudSnapshot;
  toast_message: { text: string; tone?: 'info' | 'warning' | 'danger' | 'success' };
  district_entered: { id: string; name: string };
  vehicle_entered: { name: string };
  mission_result: MissionResultPayload;
  game_over: GameOverPayload;
  save_completed: { savedAt: string };
  audio_muted_changed: boolean;
  audio_settings_changed: AudioSettingsState;
  interior_state_changed: InteriorState;
  editor_state_changed: EditorSnapshot;
  city_viewer_state_changed: CityViewerSnapshot;
  world_map_open_changed: boolean;
  gps_state_changed: GpsHudSnapshot;
  procedural_world_stats: ProceduralWorldPerformanceStats;
  environment_updated: EnvironmentHudSnapshot;
  emergency_snapshot_updated: EmergencyHudSnapshot;
  emergency_incident_updated: EmergencyIncident;
}

type Listener<T> = (payload: T) => void;

class TypedEventBus {
  private listeners = new Map<keyof EngineEvents, Set<Listener<unknown>>>();

  on<K extends keyof EngineEvents>(event: K, fn: Listener<EngineEvents[K]>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(fn as Listener<unknown>);
    return () => {
      set?.delete(fn as Listener<unknown>);
    };
  }

  emit<K extends keyof EngineEvents>(event: K, payload: EngineEvents[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    set.forEach((fn) => {
      try {
        (fn as Listener<EngineEvents[K]>)(payload);
      } catch (err) {
        console.error(`EventBus error on "${String(event)}":`, err);
      }
    });
  }
}

export const eventBus = new TypedEventBus();
