import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { eventBus } from '../src/engine/core/EventBus';
import type { Rect } from '../src/engine/core/Types';
import { AUDIO_ASSETS } from '../src/systems/audio/AudioAssetCatalog';
import { audioSettings } from '../src/systems/audio/AudioSettings';
import type { InteriorState, VehicleAudioProfileId } from '../src/systems/audio/AudioTypes';
import {
  classifyEnvironmentZone,
  detectSurfaceAt,
} from '../src/systems/audio/EnvironmentSoundscape';
import { resolveInteriorSize, soundManager3D } from '../src/systems/audio/SoundManager3D';
import {
  computeBuildingOcclusion,
  computeDopplerPitch,
} from '../src/systems/audio/SpatialAudioEngine';
import {
  computeVehicleRpmState,
  resolveVehicleAudioProfile,
  VEHICLE_AUDIO_PROFILES,
} from '../src/systems/audio/VehicleAudioSystem';
import type { InteractiveAccessPoint } from '../src/systems/ProceduralWorldGenerator/ProceduralWorldTypes';
import { VEHICLE_CATALOG } from '../src/systems/vehicles/VehicleCatalog';
import type { CityMapData } from '../src/world/districts/DistrictTypes';

// 1. Validate every generated WAV asset & LICENSES.md on disk
const rootDir = process.cwd();
const licensesPath = path.join(rootDir, 'public', 'audio', 'LICENSES.md');
assert.ok(fs.existsSync(licensesPath), 'Missing public/audio/LICENSES.md');

let totalAssets = 0;
for (const [category, entries] of Object.entries(AUDIO_ASSETS)) {
  for (const [key, relUrl] of Object.entries(entries)) {
    totalAssets++;
    const fullPath = path.join(rootDir, 'public', relUrl.replace(/^\/+/, ''));
    assert.ok(fs.existsSync(fullPath), `Missing audio asset ${category}.${key}: ${fullPath}`);
    const buf = fs.readFileSync(fullPath);
    assert.ok(buf.byteLength > 44, `Audio asset too small (${buf.byteLength}B): ${relUrl}`);
    assert.equal(buf.toString('ascii', 0, 4), 'RIFF', `Invalid RIFF header in ${relUrl}`);
    assert.equal(buf.toString('ascii', 8, 12), 'WAVE', `Invalid WAVE header in ${relUrl}`);
  }
}
assert.ok(totalAssets >= 56, `Expected at least 56 audio assets, found ${totalAssets}`);

// 2. AudioSettings: independent channels, muting, master multiplication, reset
audioSettings.resetDefaults();
assert.equal(audioSettings.isMasterMuted(), false);
const baseVehGain = audioSettings.getEffectiveBusGain('vehicles');
assert.ok(baseVehGain > 0);

audioSettings.setVolume('vehicles', 0.5);
audioSettings.setVolume('master', 0.8);
assert.ok(
  Math.abs(audioSettings.getEffectiveBusGain('vehicles') - 0.4) < 1e-6,
  'vehicles effective gain should equal master * vehicles'
);

audioSettings.setChannelMuted('sirens', true);
assert.equal(audioSettings.getEffectiveBusGain('sirens'), 0);
assert.ok(audioSettings.getEffectiveBusGain('vehicles') > 0, 'Muting sirens must not mute vehicles');

audioSettings.setChannelMuted('master', true);
assert.equal(audioSettings.getEffectiveBusGain('vehicles'), 0, 'Master mute zeroes all buses');
assert.equal(audioSettings.getEffectiveBusGain('environment'), 0);
audioSettings.resetDefaults();
assert.equal(audioSettings.isMasterMuted(), false);

// 3. Surface detection across all 6 surfaces (asphalt, sidewalk, grass, dirt, concrete, interior)
const mockMap = {
  width: 1000,
  height: 1000,
  regionSize: 500,
  regionsCols: 2,
  regionsRows: 2,
  roadCenters: [500],
  roadWidth: 60,
  sidewalkWidth: 20,
  gridCols: 4,
  gridRows: 4,
  tileSize: 100,
  terrainGrid: [
    'road', 'sidewalk', 'grass', 'plaza',
    'empty', 'empty', 'empty', 'empty',
    'empty', 'empty', 'empty', 'empty',
    'empty', 'empty', 'empty', 'empty',
  ],
  districts: {} as CityMapData['districts'],
  buildings: [
    { x: 50, y: 500, w: 80, h: 80, kind: 'house' },
    { x: 200, y: 500, w: 80, h: 80, kind: 'shop' },
  ],
  gasPumps: [],
  pickups: [],
  roadNodes: [],
  sidewalks: [],
  parkedSpots: [],
  hospitalPos: { x: 100, y: 100 },
  policeStationPos: { x: 200, y: 200 },
  playerStartPos: { x: 50, y: 50 },
  osmVectorBase: {
    roads: {
      roads: [
        {
          id: 'dirt_1',
          name: 'Estrada de Terra',
          highway: 'track',
          category: 'local',
          surface: 'unpaved',
          widthPixels: 24,
          lines: [[[600, 600], [800, 600]]],
        },
        {
          id: 'arterial_1',
          name: 'Av. Principal',
          highway: 'primary',
          category: 'arterial',
          surface: 'asphalt',
          widthPixels: 32,
          lines: [[[500, 100], [500, 900]]],
        },
      ],
    },
    areas: {
      areas: [
        {
          id: 'park_1',
          category: 'park',
          name: 'Praça Central',
          polygons: [
            {
              outer: [
                [700, 150],
                [900, 150],
                [900, 350],
                [700, 350],
              ],
            },
          ],
        },
      ],
    },
  } as unknown as CityMapData['osmVectorBase'],
} as unknown as CityMapData;

assert.equal(detectSurfaceAt(50, 50, mockMap, false), 'asphalt');
assert.equal(detectSurfaceAt(150, 50, mockMap, false), 'sidewalk');
assert.equal(detectSurfaceAt(250, 50, mockMap, false), 'grass');
assert.equal(detectSurfaceAt(350, 50, mockMap, false), 'concrete');
assert.equal(detectSurfaceAt(700, 600, mockMap, false), 'dirt');
assert.equal(detectSurfaceAt(700, 600, mockMap, true), 'interior');

// 4. Environment zone classification (park, residential, commercial, avenue)
const parkZones = classifyEnvironmentZone(800, 250, mockMap, 0);
assert.ok(parkZones.park > parkZones.commercial && parkZones.park > parkZones.avenue);

const residentialZones = classifyEnvironmentZone(90, 540, mockMap, 0);
assert.ok(residentialZones.residential > residentialZones.park);

const commercialZones = classifyEnvironmentZone(240, 540, mockMap, 0);
assert.ok(commercialZones.commercial > commercialZones.park);

const avenueZones = classifyEnvironmentZone(500, 500, mockMap, 6);
assert.ok(avenueZones.avenue > avenueZones.park && avenueZones.avenue > 0.5);

// 5. Vehicle audio profiles (all 9 distinct categories mapped cleanly) & RPM gear progression
const seenProfiles = new Set<VehicleAudioProfileId>();
for (const spec of Object.values(VEHICLE_CATALOG)) {
  const profileId = resolveVehicleAudioProfile(spec);
  assert.ok(VEHICLE_AUDIO_PROFILES[profileId], `Missing profile config for ${profileId}`);
  seenProfiles.add(profileId);
}
assert.equal(seenProfiles.size, 9, `Expected all 9 vehicle audio profiles to be used, got ${seenProfiles.size}`);

const rpmIdle = computeVehicleRpmState(0, 400, 6);
const rpmMid = computeVehicleRpmState(190, 400, 6);
const rpmTop = computeVehicleRpmState(385, 400, 6);
assert.equal(rpmIdle.gear, 1);
assert.ok(rpmMid.gear > 1 && rpmMid.gear < 6);
assert.equal(rpmTop.gear, 6);
assert.ok(rpmTop.rpmNorm > 0.8);

// 6. Spatial Doppler pitch & building wall occlusion
const approachingPitch = computeDopplerPitch(0, 0, 220, 0, 120, 0, 0, 0);
const recedingPitch = computeDopplerPitch(0, 0, -220, 0, 120, 0, 0, 0);
assert.ok(approachingPitch > 1.04, `Approaching Doppler pitch should rise (${approachingPitch})`);
assert.ok(recedingPitch < 0.96, `Receding Doppler pitch should drop (${recedingPitch})`);

const blockingWalls: Rect[] = [
  { x: 90, y: -40, w: 30, h: 80 },
  { x: 150, y: -40, w: 30, h: 80 },
];
const clearOcc = computeBuildingOcclusion(0, 0, 250, 0, () => []);
const blockedOcc = computeBuildingOcclusion(0, 0, 250, 0, () => blockingWalls);
assert.equal(clearOcc.wallCount, 0);
assert.equal(clearOcc.gainMult, 1);
assert.equal(blockedOcc.wallCount, 2);
assert.ok(blockedOcc.lowpassHz < 1200, '2 blocking walls should strongly muffle high frequencies');
assert.ok(blockedOcc.gainMult < 0.5, '2 blocking walls should attenuate gain');

// 7. Interior size resolution & enter/exit state lifecycle + EventBus notification
assert.equal(resolveInteriorSize('hospital'), 'large');
assert.equal(resolveInteriorSize('market'), 'large');
assert.equal(resolveInteriorSize('shop'), 'small');
assert.equal(resolveInteriorSize('house_small'), 'small');

const interiorEvents: InteriorState[] = [];
const offInterior = eventBus.on('interior_state_changed', (st) => {
  interiorEvents.push(st);
});

const accessPoint: InteractiveAccessPoint = {
  id: 'ap_test_hospital',
  buildingId: 'b_hosp_1',
  archetype: 'hospital',
  label: 'Hospital Municipal',
  x: 320,
  y: 440,
  radius: 36,
  actionKind: 'heal',
  regionX: 0,
  regionY: 0,
};

soundManager3D.enterInterior(accessPoint);
assert.equal(soundManager3D.getInteriorState().inside, true);
assert.equal(soundManager3D.getInteriorState().size, 'large');
assert.equal(soundManager3D.getSurfaceAt(320, 440, mockMap), 'interior');

soundManager3D.exitInterior(true);
assert.equal(soundManager3D.getInteriorState().inside, false);
assert.equal(interiorEvents.length, 2);
assert.equal(interiorEvents[0].inside, true);
assert.equal(interiorEvents[1].inside, false);
offInterior();

console.log(
  `AudioSystem verification passed: ${totalAssets} WAV assets verified, 9 vehicle profiles, 6 ground surfaces, 4 zone profiles, Doppler/occlusion, and interior acoustics OK.`
);
