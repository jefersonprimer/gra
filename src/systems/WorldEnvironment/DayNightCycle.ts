import type { LightingSnapshot, RgbColor, TimeScheduleConfig } from './EnvironmentTypes';

interface LightingKeyframe {
  minutes: number;
  globalIntensity: number;
  ambientColor: RgbColor;
  ambientIntensity: number;
  hemiSky: RgbColor;
  hemiGround: RgbColor;
  hemiIntensity: number;
  sunColor: RgbColor;
  sunIntensity: number;
  moonIntensity: number;
  shadowOpacity: number;
  skyColor: RgbColor;
  horizonTint: RgbColor;
  horizonTintAlpha: number;
  nightTint: RgbColor;
  nightTintAlpha: number;
  starVisibility: number;
  nightFactor: number;
  sunsetFactor: number;
  dawnFactor: number;
  exposure: number;
}

function rgb(hex: number): RgbColor {
  return {
    r: (hex >> 16) & 0xff,
    g: (hex >> 8) & 0xff,
    b: hex & 0xff,
  };
}

function rgbToHex(c: RgbColor): number {
  const r = Math.max(0, Math.min(255, Math.round(c.r)));
  const g = Math.max(0, Math.min(255, Math.round(c.g)));
  const b = Math.max(0, Math.min(255, Math.round(c.b)));
  return (r << 16) | (g << 8) | b;
}

function lerpNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpRgb(a: RgbColor, b: RgbColor, t: number): RgbColor {
  return {
    r: lerpNum(a.r, b.r, t),
    g: lerpNum(a.g, b.g, t),
    b: lerpNum(a.b, b.b, t),
  };
}

function smoothstep01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * Computes smooth continuous 24h lighting, sky, sun/moon arcs, stars,
 * sunset/dawn warmth, and midnight cool-blue grading.
 */
export class DayNightCycle {
  private buildKeyframes(schedule: TimeScheduleConfig): LightingKeyframe[] {
    return [
      {
        // 00:00 — Madrugada (dark cool blue, bright stars, crisp moonlight)
        minutes: schedule.midnightMinutes,
        globalIntensity: 0.24,
        ambientColor: rgb(0x16274f),
        ambientIntensity: 0.34,
        hemiSky: rgb(0x1e3a6e),
        hemiGround: rgb(0x0c1324),
        hemiIntensity: 0.42,
        sunColor: rgb(0x7aa2f7),
        sunIntensity: 0.0,
        moonIntensity: 0.48,
        shadowOpacity: 0.14,
        skyColor: rgb(0x060b18),
        horizonTint: rgb(0x0c1b3a),
        horizonTintAlpha: 0.16,
        nightTint: rgb(0x0c1c42),
        nightTintAlpha: 0.46,
        starVisibility: 1.0,
        nightFactor: 1.0,
        sunsetFactor: 0,
        dawnFactor: 0,
        exposure: 0.86,
      },
      {
        // 04:30 — Começa a clarear (pre-dawn slate-blue shifting softly)
        minutes: schedule.firstLightMinutes,
        globalIntensity: 0.34,
        ambientColor: rgb(0x283862),
        ambientIntensity: 0.4,
        hemiSky: rgb(0x3b4d7e),
        hemiGround: rgb(0x1a2030),
        hemiIntensity: 0.48,
        sunColor: rgb(0xd97745),
        sunIntensity: 0.22,
        moonIntensity: 0.22,
        shadowOpacity: 0.16,
        skyColor: rgb(0x141d38),
        horizonTint: rgb(0x5b3b69),
        horizonTintAlpha: 0.2,
        nightTint: rgb(0x172447),
        nightTintAlpha: 0.34,
        starVisibility: 0.55,
        nightFactor: 0.78,
        sunsetFactor: 0,
        dawnFactor: 0.55,
        exposure: 0.9,
      },
      {
        // 06:00 — Amanhecer (warm golden-rose sunrise)
        minutes: schedule.dawnMinutes,
        globalIntensity: 0.68,
        ambientColor: rgb(0xd8a898),
        ambientIntensity: 0.54,
        hemiSky: rgb(0xfda4af),
        hemiGround: rgb(0x47413c),
        hemiIntensity: 0.68,
        sunColor: rgb(0xff9e66),
        sunIntensity: 1.05,
        moonIntensity: 0.0,
        shadowOpacity: 0.22,
        skyColor: rgb(0x7c5a67),
        horizonTint: rgb(0xf97316),
        horizonTintAlpha: 0.2,
        nightTint: rgb(0x3a2e46),
        nightTintAlpha: 0.12,
        starVisibility: 0.06,
        nightFactor: 0.25,
        sunsetFactor: 0,
        dawnFactor: 1.0,
        exposure: 0.98,
      },
      {
        // 08:00 — Manhã (fresh clear morning light)
        minutes: schedule.morningMinutes,
        globalIntensity: 0.94,
        ambientColor: rgb(0xeef5ff),
        ambientIntensity: 0.58,
        hemiSky: rgb(0xcbe6ff),
        hemiGround: rgb(0x4d5561),
        hemiIntensity: 0.84,
        sunColor: rgb(0xfff1dc),
        sunIntensity: 1.58,
        moonIntensity: 0.0,
        shadowOpacity: 0.36,
        skyColor: rgb(0x8bc8f8),
        horizonTint: rgb(0xbae6fd),
        horizonTintAlpha: 0.05,
        nightTint: rgb(0x000000),
        nightTintAlpha: 0.0,
        starVisibility: 0.0,
        nightFactor: 0.0,
        sunsetFactor: 0,
        dawnFactor: 0.15,
        exposure: 1.06,
      },
      {
        // 12:00 — Meio-dia (zenith bright daylight)
        minutes: schedule.noonMinutes,
        globalIntensity: 1.05,
        ambientColor: rgb(0xffffff),
        ambientIntensity: 0.62,
        hemiSky: rgb(0xdbeafe),
        hemiGround: rgb(0x525b68),
        hemiIntensity: 0.92,
        sunColor: rgb(0xfff8ed),
        sunIntensity: 1.74,
        moonIntensity: 0.0,
        shadowOpacity: 0.39,
        skyColor: rgb(0x60a5fa),
        horizonTint: rgb(0xe0f2fe),
        horizonTintAlpha: 0.02,
        nightTint: rgb(0x000000),
        nightTintAlpha: 0.0,
        starVisibility: 0.0,
        nightFactor: 0.0,
        sunsetFactor: 0,
        dawnFactor: 0,
        exposure: 1.08,
      },
      {
        // 15:00 — Tarde (warm golden afternoon)
        minutes: schedule.afternoonMinutes,
        globalIntensity: 0.98,
        ambientColor: rgb(0xfff2e0),
        ambientIntensity: 0.56,
        hemiSky: rgb(0xd7e3f7),
        hemiGround: rgb(0x524c48),
        hemiIntensity: 0.86,
        sunColor: rgb(0xffdfb0),
        sunIntensity: 1.62,
        moonIntensity: 0.0,
        shadowOpacity: 0.41,
        skyColor: rgb(0x6ea9ea),
        horizonTint: rgb(0xfdba74),
        horizonTintAlpha: 0.08,
        nightTint: rgb(0x000000),
        nightTintAlpha: 0.0,
        starVisibility: 0.0,
        nightFactor: 0.0,
        sunsetFactor: 0.14,
        dawnFactor: 0,
        exposure: 1.07,
      },
      {
        // 17:30 — Pôr do sol (rich orange/red sunset atmosphere)
        minutes: schedule.sunsetMinutes,
        globalIntensity: 0.72,
        ambientColor: rgb(0xfb923c),
        ambientIntensity: 0.5,
        hemiSky: rgb(0xf97316),
        hemiGround: rgb(0x432828),
        hemiIntensity: 0.72,
        sunColor: rgb(0xff6b3d),
        sunIntensity: 1.28,
        moonIntensity: 0.0,
        shadowOpacity: 0.34,
        skyColor: rgb(0x7c2d12),
        horizonTint: rgb(0xea580c),
        horizonTintAlpha: 0.26,
        nightTint: rgb(0x7c2d12),
        nightTintAlpha: 0.16,
        starVisibility: 0.08,
        nightFactor: 0.24,
        sunsetFactor: 1.0,
        dawnFactor: 0,
        exposure: 1.02,
      },
      {
        // 19:00 — Anoitecer (deep twilight purple-blue, lights ramping ON)
        minutes: schedule.duskMinutes,
        globalIntensity: 0.36,
        ambientColor: rgb(0x3b3d7a),
        ambientIntensity: 0.4,
        hemiSky: rgb(0x3730a3),
        hemiGround: rgb(0x181b2c),
        hemiIntensity: 0.5,
        sunColor: rgb(0xc2410c),
        sunIntensity: 0.18,
        moonIntensity: 0.25,
        shadowOpacity: 0.15,
        skyColor: rgb(0x17183b),
        horizonTint: rgb(0x9a3412),
        horizonTintAlpha: 0.14,
        nightTint: rgb(0x171f45),
        nightTintAlpha: 0.34,
        starVisibility: 0.62,
        nightFactor: 0.78,
        sunsetFactor: 0.32,
        dawnFactor: 0,
        exposure: 0.9,
      },
      {
        // 21:00 — Noite (urban night, moonlit blue-slate)
        minutes: schedule.nightMinutes,
        globalIntensity: 0.26,
        ambientColor: rgb(0x192a54),
        ambientIntensity: 0.36,
        hemiSky: rgb(0x223d73),
        hemiGround: rgb(0x0d1324),
        hemiIntensity: 0.44,
        sunColor: rgb(0x7aa2f7),
        sunIntensity: 0.0,
        moonIntensity: 0.45,
        shadowOpacity: 0.14,
        skyColor: rgb(0x070d1d),
        horizonTint: rgb(0x0f1f42),
        horizonTintAlpha: 0.15,
        nightTint: rgb(0x0d1c40),
        nightTintAlpha: 0.44,
        starVisibility: 0.96,
        nightFactor: 1.0,
        sunsetFactor: 0,
        dawnFactor: 0,
        exposure: 0.87,
      },
    ].sort((a, b) => a.minutes - b.minutes);
  }

  evaluate(
    minutesOfDay: number,
    schedule: TimeScheduleConfig,
    opts?: {
      cloudCoverage?: number;
      rainIntensity?: number;
      stormIntensity?: number;
      fogDensity?: number;
      lightningFlash?: number;
      lightingIntensityScale?: number;
    }
  ): LightingSnapshot {
    const frames = this.buildKeyframes(schedule);
    const m = ((minutesOfDay % 1440) + 1440) % 1440;

    let k0 = frames[frames.length - 1];
    let k1 = frames[0];
    let span = 1440 - k0.minutes + k1.minutes;
    let offset = m >= k0.minutes ? m - k0.minutes : 1440 - k0.minutes + m;

    for (let i = 0; i < frames.length - 1; i++) {
      if (m >= frames[i].minutes && m < frames[i + 1].minutes) {
        k0 = frames[i];
        k1 = frames[i + 1];
        span = Math.max(1, k1.minutes - k0.minutes);
        offset = m - k0.minutes;
        break;
      }
    }

    const t = smoothstep01(offset / span);

    // Sun & Moon directional arcs across 24h
    const dayStart = schedule.firstLightMinutes; // ~4:30
    const dayEnd = schedule.duskMinutes + 15; // ~19:15
    const dayProgress = Math.max(0, Math.min(1, (m - dayStart) / Math.max(60, dayEnd - dayStart)));
    const sunAzimuth = (dayProgress - 0.5) * Math.PI * 0.9; // East (+X) to West (-X)
    const sunElev = Math.max(0.14, Math.sin(dayProgress * Math.PI) * 0.88);
    const sunDir = {
      x: -Math.sin(sunAzimuth) * 320,
      y: Math.max(110, sunElev * 480),
      z: 170 + Math.cos(dayProgress * Math.PI) * 70,
    };

    const nightProgress =
      m >= schedule.duskMinutes
        ? (m - schedule.duskMinutes) / (1440 - schedule.duskMinutes + schedule.dawnMinutes)
        : (1440 - schedule.duskMinutes + m) /
          (1440 - schedule.duskMinutes + schedule.dawnMinutes);
    const moonAzimuth = (nightProgress - 0.5) * Math.PI * 0.8;
    const moonElev = Math.max(0.24, Math.sin(nightProgress * Math.PI) * 0.8);
    const moonDir = {
      x: Math.sin(moonAzimuth) * 280,
      y: Math.max(160, moonElev * 440),
      z: 140,
    };

    const clouds = opts?.cloudCoverage ?? 0;
    const rain = opts?.rainIntensity ?? 0;
    const storm = opts?.stormIntensity ?? 0;
    const fog = opts?.fogDensity ?? 0;
    const lightning = opts?.lightningFlash ?? 0;
    const scale = opts?.lightingIntensityScale ?? 1.0;

    // Weather dampening: overcast/rain/storm reduces direct sun & darkens sky
    const sunDamp = Math.max(0.14, 1 - clouds * 0.55 - rain * 0.35 - storm * 0.25);
    const ambientDamp = Math.max(0.55, 1 - clouds * 0.18 - storm * 0.25);
    const shadowDamp = Math.max(0.18, 1 - clouds * 0.65 - fog * 0.45);

    const nightFactor = lerpNum(k0.nightFactor, k1.nightFactor, t);
    const sunsetFactor = lerpNum(k0.sunsetFactor, k1.sunsetFactor, t);
    const dawnFactor = lerpNum(k0.dawnFactor, k1.dawnFactor, t);

    // Storm & heavy cloud tint shift toward cool dark slate
    const stormDarkness = Math.min(0.42, storm * 0.34 + rain * 0.12 + clouds * 0.08);
    const stormTint = rgb(0x1e293b);

    let ambientCol = lerpRgb(k0.ambientColor, k1.ambientColor, t);
    let hemiSkyCol = lerpRgb(k0.hemiSky, k1.hemiSky, t);
    let hemiGroundCol = lerpRgb(k0.hemiGround, k1.hemiGround, t);
    let sunCol = lerpRgb(k0.sunColor, k1.sunColor, t);
    let skyCol = lerpRgb(k0.skyColor, k1.skyColor, t);
    const horizonCol = lerpRgb(k0.horizonTint, k1.horizonTint, t);
    let nightTintCol = lerpRgb(k0.nightTint, k1.nightTint, t);

    if (stormDarkness > 0.01) {
      ambientCol = lerpRgb(ambientCol, rgb(0x64748b), stormDarkness * 0.7);
      hemiSkyCol = lerpRgb(hemiSkyCol, rgb(0x475569), stormDarkness * 0.85);
      skyCol = lerpRgb(skyCol, stormTint, stormDarkness * 1.1);
      nightTintCol = lerpRgb(nightTintCol, rgb(0x0f172a), 0.55);
    }

    // Lightning illumination spike
    if (lightning > 0.01) {
      const boltCol = rgb(0xe0f2fe);
      ambientCol = lerpRgb(ambientCol, boltCol, Math.min(0.85, lightning * 0.75));
      hemiSkyCol = lerpRgb(hemiSkyCol, boltCol, Math.min(0.9, lightning * 0.8));
      sunCol = lerpRgb(sunCol, boltCol, Math.min(0.95, lightning));
    }

    const baseGlobal = lerpNum(k0.globalIntensity, k1.globalIntensity, t) * ambientDamp * scale;
    const globalIntensity = Math.min(1.4, baseGlobal + lightning * 0.85);

    const sunIntensity =
      (lerpNum(k0.sunIntensity, k1.sunIntensity, t) * sunDamp + lightning * 2.2) * scale;
    const moonIntensity = lerpNum(k0.moonIntensity, k1.moonIntensity, t) * (1 - clouds * 0.5) * scale;
    const ambientIntensity =
      (lerpNum(k0.ambientIntensity, k1.ambientIntensity, t) * ambientDamp + lightning * 0.9) * scale;
    const hemiIntensity =
      (lerpNum(k0.hemiIntensity, k1.hemiIntensity, t) * ambientDamp + lightning * 0.8) * scale;

    const nightTintAlpha = Math.min(
      0.66,
      Math.max(0, lerpNum(k0.nightTintAlpha, k1.nightTintAlpha, t) + stormDarkness * 0.36 - lightning * 0.32)
    );

    const starVisibility = Math.max(
      0,
      lerpNum(k0.starVisibility, k1.starVisibility, t) * (1 - clouds * 0.92) * (1 - fog * 0.85)
    );

    return {
      globalIntensity,
      ambientColorHex: rgbToHex(ambientCol),
      ambientIntensity,
      hemiSkyColorHex: rgbToHex(hemiSkyCol),
      hemiGroundColorHex: rgbToHex(hemiGroundCol),
      hemiIntensity,
      sunColorHex: rgbToHex(sunCol),
      sunIntensity,
      sunDirection: sunDir,
      moonIntensity,
      moonDirection: moonDir,
      shadowOpacity: lerpNum(k0.shadowOpacity, k1.shadowOpacity, t) * shadowDamp,
      skyColorHex: rgbToHex(skyCol),
      horizonTintHex: rgbToHex(horizonCol),
      horizonTintAlpha:
        lerpNum(k0.horizonTintAlpha, k1.horizonTintAlpha, t) * (1 - storm * 0.55) * (1 - fog * 0.4),
      nightTintHex: rgbToHex(nightTintCol),
      nightTintAlpha,
      starVisibility,
      nightFactor,
      sunsetFactor,
      dawnFactor,
      exposure: lerpNum(k0.exposure, k1.exposure, t) * Math.max(0.75, 1 - storm * 0.14) + lightning * 0.25,
    };
  }
}
