import { eventBus } from '../core/EventBus';
import type { SaveData } from '../core/Types';

const STORAGE_KEY = 'gta_classic_liberty_bay_v1';

export class SaveManager {
  createDefault(startX: number, startY: number, startDistrictId: string): SaveData {
    return {
      version: 1,
      money: 500,
      health: 100,
      armor: 0,
      completedMissions: [],
      weapons: [
        { id: 'fists', ammo: -1 },
        { id: 'pistol', ammo: 48 },
      ],
      activeWeapon: 'pistol',
      lastDistrictId: startDistrictId,
      lastPosition: { x: startX, y: startY },
      stats: {
        vehiclesStolen: 0,
        missionsCompleted: 0,
        crimesCommitted: 0,
        policeEvaded: 0,
        totalEarned: 500,
      },
      savedAt: new Date().toISOString(),
    };
  }

  hasSave(): boolean {
    try {
      return localStorage.getItem(STORAGE_KEY) !== null;
    } catch {
      return false;
    }
  }

  load(): SaveData | null {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as SaveData;
      if (!parsed || parsed.version !== 1 || typeof parsed.money !== 'number') {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  save(data: SaveData): void {
    try {
      const payload: SaveData = {
        ...data,
        savedAt: new Date().toISOString(),
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      eventBus.emit('save_completed', { savedAt: payload.savedAt });
    } catch (err) {
      console.warn('Failed to write save data to localStorage:', err);
    }
  }

  clear(): void {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage failures
    }
  }
}

export const saveManager = new SaveManager();
