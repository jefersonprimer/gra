import assert from 'node:assert/strict';
import { DayNightCycle } from '../src/systems/WorldEnvironment/DayNightCycle';
import { NPCWeatherSystem } from '../src/systems/WorldEnvironment/NPCWeatherSystem';
import { StormSystem } from '../src/systems/WorldEnvironment/StormSystem';
import { StreetLightSystem } from '../src/systems/WorldEnvironment/StreetLightSystem';
import {
  DEFAULT_TIME_SCHEDULE,
  TimeSystem,
  VALID_SPEED_MULTIPLIERS,
} from '../src/systems/WorldEnvironment/TimeSystem';
import { VehicleWeatherSystem } from '../src/systems/WorldEnvironment/VehicleWeatherSystem';
import { WEATHER_ORDER, WeatherSystem } from '../src/systems/WorldEnvironment/WeatherSystem';

// 1. TimeSystem: periods, speed multipliers, pause, rollover
const ts = new TimeSystem();
const expectedPeriods: Array<[number, number, string]> = [
  [0, 0, 'madrugada'],
  [4, 30, 'amanhecer'],
  [6, 0, 'amanhecer'],
  [8, 30, 'manha'],
  [12, 0, 'meio_dia'],
  [15, 30, 'tarde'],
  [17, 30, 'por_do_sol'],
  [19, 0, 'anoitecer'],
  [21, 0, 'noite'],
];

for (const [h, m, expected] of expectedPeriods) {
  ts.setTime(h, m);
  assert.equal(ts.getPeriod(), expected, `Expected ${expected} at ${h}:${m}`);
}

ts.setTime(23, 55);
ts.setSpeedMultiplier(60);
ts.update(1); // 60 * 0.5 = 30 game minutes
assert.equal(ts.getDayCount(), 2);
assert.equal(ts.getSnapshot().hours, 0);

ts.setPaused(true);
const frozen = ts.getMinutesOfDay();
ts.update(10);
assert.equal(ts.getMinutesOfDay(), frozen);
ts.setPaused(false);
assert.equal(VALID_SPEED_MULTIPLIERS.length, 6);

// 2. DayNightCycle: smooth progression, sunset orange, madrugada blue, stars
const dnc = new DayNightCycle();
const noon = dnc.evaluate(12 * 60, DEFAULT_TIME_SCHEDULE);
const sunset = dnc.evaluate(17 * 60 + 30, DEFAULT_TIME_SCHEDULE);
const madrugada = dnc.evaluate(1 * 60, DEFAULT_TIME_SCHEDULE);

assert.ok(noon.sunIntensity > 1.3, 'Noon sun should be bright');
assert.equal(noon.starVisibility, 0, 'No stars at noon');
assert.ok(sunset.sunsetFactor > 0.9, 'Sunset factor peaks at 17:30');
assert.ok(sunset.horizonTintAlpha > 0.15, 'Warm horizon tint at sunset');
assert.ok(madrugada.starVisibility > 0.85, 'Stars visible during madrugada');
assert.ok(madrugada.nightFactor > 0.9, 'Night factor near 1 in madrugada');

// 3. WeatherSystem: all 9 states + transitions + wetness buildup & drying
const ws = new WeatherSystem('sunny');
assert.equal(WEATHER_ORDER.length, 9);
for (const w of WEATHER_ORDER) {
  ws.applyImmediate(w);
  assert.equal(ws.getSnapshot().current, w);
}

ws.applyImmediate('heavy_rain');
ws.setWetness(0);
for (let i = 0; i < 20; i++) {
  ws.update(1, false, 'tarde', 0);
}
assert.ok(ws.getSnapshot().wetness > 0.9, 'Heavy rain should soak roads');

ws.transitionTo('sunny', 5);
for (let i = 0; i < 90; i++) {
  ws.update(1, false, 'meio_dia', 0);
}
assert.equal(ws.getSnapshot().current, 'sunny');
assert.ok(ws.getSnapshot().wetness < 0.25, 'Sun should gradually dry asphalt');

// 4. StormSystem: lightning flash + delayed thunder proportional to distance
const storm = new StormSystem();
let thunderCount = 0;
let lastDist = 0;
storm.triggerStrike(686, 1.0); // ~2.0s delay at 343 m/s
const f0 = storm.update(0.05, 1.0, true, (ev) => {
  thunderCount++;
  lastDist = ev.distanceMeters;
});
assert.ok(f0 > 0.2, 'Lightning flash should illuminate immediately');
assert.equal(thunderCount, 0, 'Thunder should be delayed by distance');
for (let i = 0; i < 25; i++) {
  storm.update(0.1, 1.0, true, (ev) => {
    thunderCount++;
    lastDist = ev.distanceMeters;
  });
}
assert.equal(thunderCount, 1, 'Thunder should arrive after ~2s');
assert.equal(lastDist, 686);

// 5. Automatic night lighting & fog headlights
const noonLights = StreetLightSystem.computeLightFactors(12 * 60, DEFAULT_TIME_SCHEDULE, {
  fogDensity: 0,
  stormIntensity: 0,
  cloudCoverage: 0,
});
const duskLights = StreetLightSystem.computeLightFactors(18 * 60 + 30, DEFAULT_TIME_SCHEDULE, {
  fogDensity: 0,
  stormIntensity: 0,
  cloudCoverage: 0,
});
const nightLights = StreetLightSystem.computeLightFactors(22 * 60, DEFAULT_TIME_SCHEDULE, {
  fogDensity: 0,
  stormIntensity: 0,
  cloudCoverage: 0,
});
const denseFogDay = StreetLightSystem.computeLightFactors(12 * 60, DEFAULT_TIME_SCHEDULE, {
  fogDensity: 0.85,
  stormIntensity: 0,
  cloudCoverage: 0.5,
});

assert.equal(noonLights.streetLightFactor, 0);
assert.ok(duskLights.streetLightFactor > 0.2 && duskLights.streetLightFactor < 0.95);
assert.equal(nightLights.streetLightFactor, 1);
assert.ok(denseFogDay.vehicleHeadlightFactor > 0.7, 'Headlights turn on in dense fog');

// 6. Vehicle & NPC weather modifiers
const dryVeh = VehicleWeatherSystem.computeModifiers({
  rainIntensity: 0,
  wetness: 0,
  fogDensity: 0,
  vehicleHeadlightFactor: 0,
});
const stormVeh = VehicleWeatherSystem.computeModifiers({
  rainIntensity: 1,
  wetness: 1,
  fogDensity: 0.4,
  vehicleHeadlightFactor: 1,
});
assert.ok(stormVeh.maxSpeedMult < dryVeh.maxSpeedMult);
assert.ok(stormVeh.brakingMult < dryVeh.brakingMult);
assert.ok(stormVeh.gripMult < dryVeh.gripMult);
assert.ok(stormVeh.wiperSpeedHz > 2);
assert.equal(stormVeh.headlightsOn, true);

const stormNpc = NPCWeatherSystem.computeBehavior(1, 1, 0);
assert.ok(stormNpc.crowdDensityFactor < 0.45);
assert.ok(stormNpc.walkSpeedMult > 1.2);
assert.equal(stormNpc.skipIdlePauses, true);

console.log('WorldEnvironment verification passed: all time, lighting, weather, storm, vehicle, and NPC checks OK.');
