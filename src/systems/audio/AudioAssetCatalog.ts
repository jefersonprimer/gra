export const AUDIO_ASSETS = {
  vehicles: {
    engine_popular: '/audio/vehicles/engine_popular.wav',
    engine_sport: '/audio/vehicles/engine_sport.wav',
    engine_pickup: '/audio/vehicles/engine_pickup.wav',
    engine_truck: '/audio/vehicles/engine_truck.wav',
    engine_bus: '/audio/vehicles/engine_bus.wav',
    engine_moto: '/audio/vehicles/engine_moto.wav',
    tire_skid: '/audio/vehicles/tire_skid.wav',
    door_open: '/audio/vehicles/door_open.wav',
    door_close: '/audio/vehicles/door_close.wav',
    horn_car: '/audio/vehicles/horn_car.wav',
    horn_truck: '/audio/vehicles/horn_truck.wav',
    horn_moto: '/audio/vehicles/horn_moto.wav',
    suspension_bump: '/audio/vehicles/suspension_bump.wav',
  },
  pedestrians: {
    chatter_m: '/audio/pedestrians/chatter_m.wav',
    chatter_f: '/audio/pedestrians/chatter_f.wav',
    scream_panic: '/audio/pedestrians/scream_panic.wav',
    gasp_surprise: '/audio/pedestrians/gasp_surprise.wav',
    breath_run: '/audio/pedestrians/breath_run.wav',
    kids_play: '/audio/pedestrians/kids_play.wav',
  },
  police: {
    siren_police_wail: '/audio/police/siren_police_wail.wav',
    siren_police_yelp: '/audio/police/siren_police_yelp.wav',
    radio_chirp: '/audio/police/radio_chirp.wav',
    radio_dispatch: '/audio/police/radio_dispatch.wav',
    police_halt: '/audio/police/police_halt.wav',
  },
  emergency: {
    siren_ambulance: '/audio/emergency/siren_ambulance.wav',
    siren_fire: '/audio/emergency/siren_fire.wav',
    radio_emergency: '/audio/emergency/radio_emergency.wav',
  },
  environment: {
    birds_day: '/audio/environment/birds_day.wav',
    dog_bark: '/audio/environment/dog_bark.wav',
    crickets_night: '/audio/environment/crickets_night.wav',
    wind_trees: '/audio/environment/wind_trees.wav',
    leaves_rustle: '/audio/environment/leaves_rustle.wav',
    park_fountain: '/audio/environment/park_fountain.wav',
    city_traffic_hum: '/audio/environment/city_traffic_hum.wav',
  },
  weather: {
    rain_light: '/audio/weather/rain_light.wav',
    rain_heavy: '/audio/weather/rain_heavy.wav',
    rain_roof: '/audio/weather/rain_roof.wav',
    thunder_close: '/audio/weather/thunder_close.wav',
    thunder_distant: '/audio/weather/thunder_distant.wav',
    wind_gust: '/audio/weather/wind_gust.wav',
  },
  footsteps: {
    step_asphalt: '/audio/footsteps/step_asphalt.wav',
    step_sidewalk: '/audio/footsteps/step_sidewalk.wav',
    step_grass: '/audio/footsteps/step_grass.wav',
    step_dirt: '/audio/footsteps/step_dirt.wav',
    step_concrete: '/audio/footsteps/step_concrete.wav',
    step_interior: '/audio/footsteps/step_interior.wav',
  },
  collisions: {
    crash_light: '/audio/collisions/crash_light.wav',
    crash_heavy: '/audio/collisions/crash_heavy.wav',
    pole_hit: '/audio/collisions/pole_hit.wav',
    glass_break: '/audio/collisions/glass_break.wav',
    ped_impact: '/audio/collisions/ped_impact.wav',
    body_fall: '/audio/collisions/body_fall.wav',
    brake_screech: '/audio/collisions/brake_screech.wav',
    explosion: '/audio/collisions/explosion.wav',
  },
  buildings: {
    gate_metallic: '/audio/buildings/gate_metallic.wav',
    construction_hammer: '/audio/buildings/construction_hammer.wav',
    machinery_hum: '/audio/buildings/machinery_hum.wav',
    ac_unit: '/audio/buildings/ac_unit.wav',
    shop_bell: '/audio/buildings/shop_bell.wav',
  },
  interiors: {
    room_tone_small: '/audio/interiors/room_tone_small.wav',
    room_tone_large: '/audio/interiors/room_tone_large.wav',
    door_enter: '/audio/interiors/door_enter.wav',
    door_exit: '/audio/interiors/door_exit.wav',
  },
  ui: {
    pickup: '/audio/ui/pickup.wav',
    mission_complete: '/audio/ui/mission_complete.wav',
    mission_fail: '/audio/ui/mission_fail.wav',
    busted: '/audio/ui/busted.wav',
    menu_click: '/audio/ui/menu_click.wav',
  },
} as const;

export type AudioCategoryKey = keyof typeof AUDIO_ASSETS;

export class AudioAssetLoader {
  private cache = new Map<string, AudioBuffer>();
  private inFlight = new Map<string, Promise<AudioBuffer | null>>();
  private failedUrls = new Set<string>();
  private maxCachedBuffers = 84;

  getBuffer(url: string): AudioBuffer | null {
    return this.cache.get(url) ?? null;
  }

  /**
   * Lazy-loads and caches an AudioBuffer on demand. Returns immediately if already decoded,
   * or kicks off an async fetch+decode in the browser so subsequent plays use the WAV buffer.
   */
  requestBuffer(ctx: AudioContext | null, url: string): AudioBuffer | null {
    const existing = this.cache.get(url);
    if (existing) return existing;
    if (!ctx || typeof fetch === 'undefined' || this.failedUrls.has(url)) {
      return null;
    }
    if (!this.inFlight.has(url)) {
      const p = fetch(url)
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.arrayBuffer();
        })
        .then((arr) => ctx.decodeAudioData(arr))
        .then((decoded) => {
          if (this.cache.size >= this.maxCachedBuffers) {
            const oldestKey = this.cache.keys().next().value;
            if (oldestKey) this.cache.delete(oldestKey);
          }
          this.cache.set(url, decoded);
          this.inFlight.delete(url);
          return decoded;
        })
        .catch(() => {
          this.failedUrls.add(url);
          this.inFlight.delete(url);
          return null;
        });
      this.inFlight.set(url, p);
    }
    return null;
  }

  preloadCategory(ctx: AudioContext | null, category: AudioCategoryKey): void {
    if (!ctx) return;
    const map = AUDIO_ASSETS[category] as Record<string, string>;
    for (const url of Object.values(map)) {
      this.requestBuffer(ctx, url);
    }
  }

  clear(): void {
    this.cache.clear();
    this.inFlight.clear();
    this.failedUrls.clear();
  }
}

export const audioAssetLoader = new AudioAssetLoader();
