import fs from 'node:fs';
import path from 'node:path';

const SAMPLE_RATE = 22050;
const OUT_ROOT = path.resolve(process.cwd(), 'public', 'audio');

type SampleFn = (t: number, i: number, total: number, sr: number) => number;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

// Deterministic PRNG for reproducible textures
function makeRng(seed: number): () => number {
  let s = seed | 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 0) / 4294967296);
  };
}

function generateBuffer(durationSec: number, fn: SampleFn): Float32Array {
  const total = Math.max(1, Math.floor(durationSec * SAMPLE_RATE));
  const buf = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    buf[i] = fn(i / SAMPLE_RATE, i, total, SAMPLE_RATE);
  }
  return buf;
}

function lowpass(buf: Float32Array, cutoffHz: number): Float32Array {
  const out = new Float32Array(buf.length);
  const rc = 1 / (2 * Math.PI * Math.max(20, cutoffHz));
  const dt = 1 / SAMPLE_RATE;
  const alpha = dt / (rc + dt);
  let y = 0;
  for (let i = 0; i < buf.length; i++) {
    y += alpha * (buf[i] - y);
    out[i] = y;
  }
  return out;
}

function highpass(buf: Float32Array, cutoffHz: number): Float32Array {
  const out = new Float32Array(buf.length);
  const rc = 1 / (2 * Math.PI * Math.max(20, cutoffHz));
  const dt = 1 / SAMPLE_RATE;
  const alpha = rc / (rc + dt);
  let y = 0;
  let prevX = 0;
  for (let i = 0; i < buf.length; i++) {
    y = alpha * (y + buf[i] - prevX);
    prevX = buf[i];
    out[i] = y;
  }
  return out;
}

function bandpass(buf: Float32Array, centerHz: number, bandwidthHz: number): Float32Array {
  const lo = Math.max(30, centerHz - bandwidthHz * 0.5);
  const hi = Math.min(SAMPLE_RATE * 0.46, centerHz + bandwidthHz * 0.5);
  return lowpass(highpass(buf, lo), hi);
}

function makeSeamlessLoop(buf: Float32Array, fadeSec = 0.08): Float32Array {
  const fadeSamples = Math.min(Math.floor(buf.length * 0.25), Math.floor(fadeSec * SAMPLE_RATE));
  if (fadeSamples <= 2) return buf;
  const out = new Float32Array(buf.length);
  out.set(buf);
  for (let i = 0; i < fadeSamples; i++) {
    const a = i / fadeSamples;
    const endIdx = buf.length - fadeSamples + i;
    out[i] = buf[i] * a + buf[endIdx] * (1 - a);
    out[endIdx] = buf[endIdx] * a + buf[i] * (1 - a);
  }
  return out;
}

function normalize(buf: Float32Array, targetPeak = 0.86): Float32Array {
  let max = 0;
  for (let i = 0; i < buf.length; i++) {
    const a = Math.abs(buf[i]);
    if (a > max) max = a;
  }
  if (max < 1e-6) return buf;
  const scale = targetPeak / max;
  const out = new Float32Array(buf.length);
  for (let i = 0; i < buf.length; i++) {
    out[i] = clamp(buf[i] * scale, -0.98, 0.98);
  }
  return out;
}

function writeWav(relPath: string, samples: Float32Array): void {
  const fullPath = path.join(OUT_ROOT, relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  const norm = normalize(samples, 0.85);
  const numSamples = norm.length;
  const dataSize = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20); // PCM format
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < numSamples; i++) {
    const s = Math.round(clamp(norm[i], -1, 1) * 32767);
    buffer.writeInt16LE(s, 44 + i * 2);
  }
  fs.writeFileSync(fullPath, buffer);
}

// ===== Physical Synthesis Builders =====

function synthEngineLoop(
  baseHz: number,
  harmonics: number[],
  grit: number,
  cutoffHz: number,
  seed: number
): Float32Array {
  const rng = makeRng(seed);
  // Choose duration as exact integer cycle count for seamless zero-pop looping
  const cycles = Math.max(24, Math.round(baseHz * 1.4));
  const dur = cycles / baseHz;
  const raw = generateBuffer(dur, (t) => {
    let val = 0;
    const flutter = 1 + 0.012 * Math.sin(2 * Math.PI * 3.5 * t);
    for (let h = 0; h < harmonics.length; h++) {
      val += harmonics[h] * Math.sin(2 * Math.PI * baseHz * (h + 1) * t * flutter);
    }
    const pulse = Math.tanh(val * 1.35);
    const noise = (rng() * 2 - 1) * grit;
    return pulse + noise;
  });
  return makeSeamlessLoop(lowpass(raw, cutoffHz), 0.06);
}

function synthNoiseLoop(durationSec: number, lowHz: number, highHz: number, dropletRate: number, seed: number): Float32Array {
  const rng = makeRng(seed);
  let pink = 0;
  const raw = generateBuffer(durationSec, () => {
    const w = rng() * 2 - 1;
    pink = (pink * 0.92 + w * 0.22);
    const drop = rng() < dropletRate ? (rng() * 2 - 1) * 1.65 : 0;
    return pink + drop;
  });
  return makeSeamlessLoop(bandpass(raw, (lowHz + highHz) * 0.5, highHz - lowHz), 0.12);
}

function synthFootstep(
  thudFreq: number,
  thudDecay: number,
  gritFreq: number,
  gritBw: number,
  gritDecay: number,
  gritMix: number,
  seed: number
): Float32Array {
  const rng = makeRng(seed);
  const raw = generateBuffer(0.22, (t) => {
    const f = thudFreq * Math.exp(-t * 22);
    const thud = Math.sin(2 * Math.PI * f * t) * Math.exp(-t * thudDecay);
    const grain = (rng() * 2 - 1) * Math.exp(-t * gritDecay);
    return thud + grain * gritMix;
  });
  const gritBand = bandpass(raw, gritFreq, gritBw);
  const out = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    out[i] = lowpass(raw, 420)[i] * 0.72 + gritBand[i] * 0.55;
  }
  return out;
}

function synthDoorLatch(heavy: boolean, seed: number): Float32Array {
  const rng = makeRng(seed);
  const raw = generateBuffer(heavy ? 0.28 : 0.2, (t) => {
    const latch = t < 0.025 ? (rng() * 2 - 1) * Math.exp(-t * 140) * 0.7 : 0;
    const thumpDelay = heavy ? 0.04 : 0.025;
    const td = Math.max(0, t - thumpDelay);
    const thump = t >= thumpDelay
      ? Math.sin(2 * Math.PI * (heavy ? 78 : 115) * td * Math.exp(-td * 8)) * Math.exp(-td * (heavy ? 24 : 32))
      : 0;
    const click = t >= thumpDelay ? (rng() * 2 - 1) * Math.exp(-td * 70) * 0.35 : 0;
    return latch + thump * 1.1 + click;
  });
  return lowpass(raw, heavy ? 1100 : 1800);
}

function synthHorn(freqs: number[], durationSec: number, roughness = 0.08): Float32Array {
  const rng = makeRng(91);
  const raw = generateBuffer(durationSec, (t) => {
    const env = clamp(t / 0.015, 0, 1) * clamp((durationSec - t) / 0.035, 0, 1);
    let s = 0;
    for (const f of freqs) {
      s += Math.sin(2 * Math.PI * f * t) * 0.55;
      s += Math.sin(2 * Math.PI * f * 2 * t) * 0.28;
      s += Math.sin(2 * Math.PI * f * 3 * t) * 0.14;
    }
    return Math.tanh(s * 0.7) * env + (rng() * 2 - 1) * roughness * env;
  });
  return lowpass(raw, 2400);
}

function synthBirdChirp(seed: number): Float32Array {
  const rng = makeRng(seed);
  const chirps = [
    { start: 0.02, dur: 0.11, f0: 2450, f1: 3150 },
    { start: 0.16, dur: 0.09, f0: 2950, f1: 2350 },
    { start: 0.31, dur: 0.14, f0: 2600, f1: 3450 },
    { start: 0.52, dur: 0.1, f0: 3100, f1: 2700 },
  ];
  return generateBuffer(0.72, (t) => {
    let out = 0;
    for (const c of chirps) {
      if (t >= c.start && t <= c.start + c.dur) {
        const u = (t - c.start) / c.dur;
        const env = Math.sin(Math.PI * u);
        const vib = 1 + 0.05 * Math.sin(2 * Math.PI * 34 * u);
        const freq = (c.f0 + (c.f1 - c.f0) * u) * vib;
        out += (Math.sin(2 * Math.PI * freq * t) + 0.25 * Math.sin(4 * Math.PI * freq * t)) * env;
      }
    }
    return out + (rng() * 2 - 1) * 0.004;
  });
}

function synthDogBark(seed: number): Float32Array {
  const rng = makeRng(seed);
  const barks = [0.02, 0.29];
  const raw = generateBuffer(0.65, (t) => {
    let out = 0;
    for (const b of barks) {
      const td = t - b;
      if (td >= 0 && td < 0.19) {
        const env = Math.sin(Math.PI * (td / 0.19)) * Math.exp(-td * 6);
        const pitch = 210 - td * 420;
        const glottal = Math.tanh(Math.sin(2 * Math.PI * Math.max(95, pitch) * td) * 2.4);
        const barkFormant = Math.sin(2 * Math.PI * 620 * td) * 0.5 + (rng() * 2 - 1) * 0.32;
        out += (glottal * 0.7 + barkFormant * 0.45) * env;
      }
    }
    return out;
  });
  return bandpass(raw, 560, 820);
}

function synthCrickets(seed: number): Float32Array {
  const rng = makeRng(seed);
  return generateBuffer(1.1, (t) => {
    let out = 0;
    const bursts = [0.05, 0.12, 0.19, 0.55, 0.62, 0.69];
    for (const st of bursts) {
      const td = t - st;
      if (td >= 0 && td < 0.042) {
        const env = Math.sin(Math.PI * (td / 0.042));
        const mod = 0.5 + 0.5 * Math.sin(2 * Math.PI * 90 * td);
        out += (Math.sin(2 * Math.PI * 4280 * td) * 0.7 + Math.sin(2 * Math.PI * 8560 * td) * 0.2) * env * mod;
      }
    }
    return out + (rng() * 2 - 1) * 0.005;
  });
}

function synthThunder(close: boolean, seed: number): Float32Array {
  const rng = makeRng(seed);
  const dur = close ? 2.4 : 2.8;
  let rumble = 0;
  const raw = generateBuffer(dur, (t) => {
    const attack = close ? clamp(t / 0.03, 0, 1) : clamp(t / 0.25, 0, 1);
    const decay = Math.exp(-t * (close ? 1.55 : 1.05));
    const mod = 0.65 + 0.35 * Math.sin(2 * Math.PI * (close ? 4.2 : 2.4) * t + Math.sin(t * 7));
    const crack = close && t < 0.22 ? (rng() * 2 - 1) * Math.exp(-t * 16) * 1.4 : 0;
    rumble = rumble * 0.88 + (rng() * 2 - 1) * 0.35;
    const sub = close ? Math.sin(2 * Math.PI * 52 * t) * Math.exp(-t * 3.5) * 0.5 : 0;
    return (rumble * mod + crack + sub) * attack * decay;
  });
  return lowpass(raw, close ? 750 : 280);
}

function synthSpeechBurst(pitchHz: number, angryOrPanic: boolean, seed: number): Float32Array {
  const rng = makeRng(seed);
  const dur = angryOrPanic ? 0.52 : 0.78;
  const raw = generateBuffer(dur, (t) => {
    const syllables = angryOrPanic ? 2 : 4;
    const u = (t / dur) * syllables;
    const idx = Math.floor(u);
    const frac = u - idx;
    const env = Math.sin(Math.PI * frac);
    const fMod = angryOrPanic ? 1 + 0.35 * Math.sin(frac * Math.PI) : 0.92 + 0.14 * Math.sin(idx * 2.1 + frac * 4);
    const f0 = pitchHz * fMod;
    const glottal = Math.tanh(Math.sin(2 * Math.PI * f0 * t) * 2.1);
    const formant1 = Math.sin(2 * Math.PI * (520 + (idx % 3) * 140) * t) * 0.4;
    const breath = (rng() * 2 - 1) * (angryOrPanic ? 0.32 : 0.14);
    return (glottal * 0.6 + formant1 + breath) * env;
  });
  return bandpass(raw, angryOrPanic ? 1050 : 720, angryOrPanic ? 1500 : 950);
}

function synthCollision(heavy: boolean, glass: boolean, seed: number): Float32Array {
  const rng = makeRng(seed);
  const dur = heavy ? 0.55 : 0.3;
  const raw = generateBuffer(dur, (t) => {
    const thud = Math.sin(2 * Math.PI * (heavy ? 68 : 110) * t * Math.exp(-t * 9)) * Math.exp(-t * 14);
    const crunch = (rng() * 2 - 1) * Math.exp(-t * (heavy ? 7 : 15));
    let shards = 0;
    if (glass) {
      const fList = [2650, 3420, 4180, 5300];
      for (let k = 0; k < fList.length; k++) {
        const dt = Math.max(0, t - k * 0.028);
        if (t >= k * 0.028) {
          shards += Math.sin(2 * Math.PI * fList[k] * dt) * Math.exp(-dt * 26) * 0.35;
        }
      }
    }
    return thud * (heavy ? 1.1 : 0.75) + crunch * 0.8 + shards;
  });
  return lowpass(raw, glass ? 6800 : heavy ? 1600 : 1200);
}

function synthSirenLoop(fMin: number, fMax: number, cycleHz: number, hiLo: boolean): Float32Array {
  const dur = hiLo ? 1.0 : 1.5;
  let phase = 0;
  const raw = generateBuffer(dur, (t, _i, _tot, sr) => {
    let freq: number;
    if (hiLo) {
      freq = ((t * cycleHz) % 1) < 0.5 ? fMin : fMax;
    } else {
      const lfo = 0.5 - 0.5 * Math.cos(2 * Math.PI * cycleHz * t);
      freq = fMin + (fMax - fMin) * lfo;
    }
    phase += (2 * Math.PI * freq) / sr;
    const tone = Math.sin(phase) * 0.65 + Math.sin(phase * 2) * 0.25 + Math.sin(phase * 3) * 0.1;
    return Math.tanh(tone * 1.15);
  });
  return makeSeamlessLoop(lowpass(raw, 2800), 0.03);
}

function main(): void {
  // 1. Vehicles
  writeWav('vehicles/engine_popular.wav', synthEngineLoop(54, [1.0, 0.7, 0.35, 0.2, 0.1], 0.06, 520, 11));
  writeWav('vehicles/engine_sport.wav', synthEngineLoop(78, [0.9, 0.85, 0.55, 0.4, 0.25], 0.09, 1100, 12));
  writeWav('vehicles/engine_pickup.wav', synthEngineLoop(46, [1.0, 0.8, 0.5, 0.28, 0.14], 0.11, 680, 13));
  writeWav('vehicles/engine_truck.wav', synthEngineLoop(34, [1.0, 0.9, 0.65, 0.38, 0.22], 0.14, 460, 14));
  writeWav('vehicles/engine_bus.wav', synthEngineLoop(38, [1.0, 0.78, 0.48, 0.24, 0.12], 0.11, 420, 15));
  writeWav('vehicles/engine_moto.wav', synthEngineLoop(92, [1.0, 0.85, 0.65, 0.45, 0.32], 0.12, 1450, 16));
  writeWav('vehicles/tire_skid.wav', synthNoiseLoop(0.9, 950, 2600, 0.0, 17));
  writeWav('vehicles/door_open.wav', synthDoorLatch(false, 18));
  writeWav('vehicles/door_close.wav', synthDoorLatch(true, 19));
  writeWav('vehicles/horn_car.wav', synthHorn([370, 466], 0.32, 0.04));
  writeWav('vehicles/horn_truck.wav', synthHorn([185, 233], 0.48, 0.08));
  writeWav('vehicles/horn_moto.wav', synthHorn([520], 0.2, 0.03));
  writeWav('vehicles/suspension_bump.wav', synthFootstep(68, 16, 190, 180, 22, 0.3, 20));

  // 2. Pedestrians
  writeWav('pedestrians/chatter_m.wav', synthSpeechBurst(128, false, 21));
  writeWav('pedestrians/chatter_f.wav', synthSpeechBurst(218, false, 22));
  writeWav('pedestrians/scream_panic.wav', synthSpeechBurst(360, true, 23));
  writeWav('pedestrians/gasp_surprise.wav', synthSpeechBurst(270, true, 24));
  writeWav('pedestrians/breath_run.wav', synthNoiseLoop(0.55, 280, 1250, 0.0, 25));
  writeWav('pedestrians/kids_play.wav', synthSpeechBurst(330, false, 26));

  // 3. Police
  writeWav('police/siren_police_wail.wav', synthSirenLoop(620, 1080, 0.66, false));
  writeWav('police/siren_police_yelp.wav', synthSirenLoop(680, 1180, 2.0, false));
  writeWav('police/radio_chirp.wav', generateBuffer(0.14, (t) => {
    const f = t < 0.055 ? 1680 : 2120;
    const env = Math.exp(-t * 18);
    return (Math.sin(2 * Math.PI * f * t) * 0.7 + (t < 0.03 ? 0.3 : 0)) * env;
  }));
  writeWav('police/radio_dispatch.wav', bandpass(synthSpeechBurst(155, false, 31), 1150, 950));
  writeWav('police/police_halt.wav', bandpass(synthSpeechBurst(142, true, 32), 1100, 1000));

  // 4. Emergency
  writeWav('emergency/siren_ambulance.wav', synthSirenLoop(670, 920, 1.5, true));
  writeWav('emergency/siren_fire.wav', synthSirenLoop(440, 587, 1.0, true));
  writeWav('emergency/radio_emergency.wav', bandpass(synthSpeechBurst(190, false, 35), 1250, 950));

  // 5. Environment
  writeWav('environment/birds_day.wav', synthBirdChirp(41));
  writeWav('environment/dog_bark.wav', synthDogBark(42));
  writeWav('environment/crickets_night.wav', synthCrickets(43));
  writeWav('environment/wind_trees.wav', synthNoiseLoop(1.6, 180, 920, 0.0, 44));
  writeWav('environment/leaves_rustle.wav', synthNoiseLoop(1.1, 1400, 4200, 0.002, 45));
  writeWav('environment/park_fountain.wav', synthNoiseLoop(1.2, 650, 3200, 0.008, 46));
  writeWav('environment/city_traffic_hum.wav', synthNoiseLoop(1.5, 65, 310, 0.0, 47));

  // 6. Weather
  writeWav('weather/rain_light.wav', synthNoiseLoop(1.4, 900, 4200, 0.005, 51));
  writeWav('weather/rain_heavy.wav', synthNoiseLoop(1.4, 320, 3600, 0.012, 52));
  writeWav('weather/rain_roof.wav', synthNoiseLoop(1.2, 700, 2600, 0.018, 53));
  writeWav('weather/thunder_close.wav', synthThunder(true, 54));
  writeWav('weather/thunder_distant.wav', synthThunder(false, 55));
  writeWav('weather/wind_gust.wav', synthNoiseLoop(1.4, 140, 680, 0.0, 56));

  // 7. Footsteps (6 distinct surfaces)
  writeWav('footsteps/step_asphalt.wav', synthFootstep(108, 34, 1400, 1200, 42, 0.65, 61));
  writeWav('footsteps/step_sidewalk.wav', synthFootstep(138, 40, 2100, 1400, 55, 0.72, 62));
  writeWav('footsteps/step_grass.wav', synthFootstep(62, 24, 2900, 2200, 24, 0.95, 63));
  writeWav('footsteps/step_dirt.wav', synthFootstep(84, 28, 2400, 1900, 32, 0.88, 64));
  writeWav('footsteps/step_concrete.wav', synthFootstep(155, 42, 1850, 1100, 48, 0.68, 65));
  writeWav('footsteps/step_interior.wav', synthFootstep(118, 30, 950, 650, 38, 0.45, 66));

  // 8. Collisions
  writeWav('collisions/crash_light.wav', synthCollision(false, false, 71));
  writeWav('collisions/crash_heavy.wav', synthCollision(true, true, 72));
  writeWav('collisions/pole_hit.wav', generateBuffer(0.45, (t) => {
    const clang =
      Math.sin(2 * Math.PI * 392 * t) * 0.55 +
      Math.sin(2 * Math.PI * 695 * t) * 0.42 +
      Math.sin(2 * Math.PI * 1185 * t) * 0.25;
    const thud = Math.sin(2 * Math.PI * 95 * t) * Math.exp(-t * 18) * 0.6;
    return clang * Math.exp(-t * 7.5) + thud;
  }));
  writeWav('collisions/glass_break.wav', synthCollision(false, true, 74));
  writeWav('collisions/ped_impact.wav', synthFootstep(88, 16, 480, 420, 24, 0.65, 75));
  writeWav('collisions/body_fall.wav', synthFootstep(64, 14, 340, 320, 18, 0.55, 76));
  writeWav('collisions/brake_screech.wav', synthNoiseLoop(0.45, 1300, 2700, 0.0, 77));
  writeWav('collisions/explosion.wav', synthThunder(true, 78));

  // 9. Buildings
  writeWav('buildings/gate_metallic.wav', generateBuffer(0.55, (t) => {
    const f = 260 + Math.sin(t * 24) * 55;
    return (Math.sin(2 * Math.PI * f * t) * 0.5 + Math.sin(2 * Math.PI * 640 * t) * 0.25) * Math.sin(Math.PI * (t / 0.55));
  }));
  writeWav('buildings/construction_hammer.wav', generateBuffer(0.6, (t) => {
    let out = 0;
    for (const st of [0.02, 0.34]) {
      const td = t - st;
      if (td >= 0 && td < 0.14) {
        out += (Math.sin(2 * Math.PI * 880 * td) * 0.5 + Math.sin(2 * Math.PI * 1740 * td) * 0.3) * Math.exp(-td * 28);
      }
    }
    return out;
  }));
  writeWav('buildings/machinery_hum.wav', synthEngineLoop(42, [0.9, 0.6, 0.4, 0.25], 0.08, 480, 83));
  writeWav('buildings/ac_unit.wav', synthNoiseLoop(1.0, 95, 420, 0.0, 84));
  writeWav('buildings/shop_bell.wav', generateBuffer(0.42, (t) => {
    return (
      Math.sin(2 * Math.PI * 1568 * t) * 0.65 +
      Math.sin(2 * Math.PI * 2349 * t) * 0.35 +
      Math.sin(2 * Math.PI * 3136 * t) * 0.2
    ) * Math.exp(-t * 9.5);
  }));

  // 10. Interiors
  writeWav('interiors/room_tone_small.wav', synthNoiseLoop(1.0, 60, 260, 0.0, 91));
  writeWav('interiors/room_tone_large.wav', synthNoiseLoop(1.2, 55, 340, 0.0, 92));
  writeWav('interiors/door_enter.wav', synthDoorLatch(false, 93));
  writeWav('interiors/door_exit.wav', synthDoorLatch(true, 94));

  // 11. UI
  writeWav('ui/pickup.wav', generateBuffer(0.22, (t) => {
    const f = t < 0.08 ? 587.33 : 880;
    return Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 14);
  }));
  writeWav('ui/mission_complete.wav', generateBuffer(0.65, (t) => {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    const idx = Math.min(3, Math.floor(t / 0.12));
    const dt = t - idx * 0.12;
    return Math.sin(2 * Math.PI * notes[idx] * t) * Math.exp(-dt * 8);
  }));
  writeWav('ui/mission_fail.wav', generateBuffer(0.6, (t) => {
    const notes = [311.13, 277.18, 220];
    const idx = Math.min(2, Math.floor(t / 0.16));
    const dt = t - idx * 0.16;
    return Math.tanh(Math.sin(2 * Math.PI * notes[idx] * t) * 1.5) * Math.exp(-dt * 7);
  }));
  writeWav('ui/busted.wav', generateBuffer(0.55, (t) => {
    const notes = [392, 349.23, 293.66, 220];
    const idx = Math.min(3, Math.floor(t / 0.12));
    const dt = t - idx * 0.12;
    return Math.sin(2 * Math.PI * notes[idx] * t) * Math.exp(-dt * 7);
  }));
  writeWav('ui/menu_click.wav', generateBuffer(0.06, (t) => Math.sin(2 * Math.PI * 1120 * t) * Math.exp(-t * 65)));

  const licenseDoc = `# Audio Asset Licenses

All WAV files under \`/public/audio/\` are 100% original procedural physical-modeling audio assets generated for this project by \`scripts/generate-audio-assets.ts\`.

- License: **CC0 1.0 Universal (Public Domain Dedication)**
- Author: Project Procedural Audio Synthesizer
- Commercial & Modification Rights: Unrestricted (no third-party copyrighted samples used).
`;
  fs.writeFileSync(path.join(OUT_ROOT, 'LICENSES.md'), licenseDoc, 'utf8');
  console.log('Generated all categorized WAV audio assets in public/audio/');
}

main();
