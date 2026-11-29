// Headless verification script for the 20-vehicle Brazilian/RS fleet
const noop = () => {};
const chainable = (): Record<string, unknown> => {
  const obj: Record<string, unknown> = {
    x: 0,
    y: 0,
    active: true,
    setDepth: () => obj,
    setRotation: () => obj,
    setPosition: (nx: number, ny: number) => {
      obj.x = nx;
      obj.y = ny;
      return obj;
    },
    setTexture: () => obj,
    setTint: () => obj,
    clearTint: () => obj,
    setAlpha: () => obj,
    setVisible: () => obj,
    setFillStyle: () => obj,
    setStrokeStyle: () => obj,
    add: () => obj,
    destroy: noop,
    scene: {
      time: { delayedCall: noop },
    },
  };
  return obj;
};

if (typeof (globalThis as Record<string, unknown>).window === 'undefined') {
  const g = globalThis as Record<string, unknown>;
  g.window = g;
  g.document = {
    createElement: () => ({
      getContext: () => ({
        fillRect: noop,
        drawImage: noop,
        putImageData: noop,
        createImageData: () => ({ data: new Uint8ClampedArray(4) }),
        getImageData: () => ({ data: new Uint8ClampedArray(4) }),
      }),
      style: {},
    }),
    documentElement: { style: {} },
    addEventListener: noop,
  };
  try {
    Object.defineProperty(g, 'navigator', {
      value: { userAgent: 'node' },
      configurable: true,
    });
  } catch {
    // ignore readonly in Node 22
  }
  g.Image = class {};
  g.HTMLCanvasElement = class {};
  g.Element = class {};
  g.HTMLElement = class {};
  g.requestAnimationFrame = noop;
}

import * as THREE from 'three';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`FAILED: ${msg}`);
}

async function main(): Promise<void> {
  const {
    VEHICLE_CATALOG,
    ALL_VEHICLE_IDS,
    CIVILIAN_TRAFFIC_POOL,
    EMERGENCY_VEHICLE_IDS,
    getVehicleSpec,
    isPoliceVehicleId,
  } = await import('../src/systems/vehicles/VehicleCatalog');
  const { vehicleModelFactory } = await import('../src/systems/vehicles/VehicleModelFactory');
  const { VehicleEntity } = await import('../src/entities/vehicle/VehicleEntity');
  const { RoadGraph } = await import('../src/systems/traffic/RoadGraph');
  const { TrafficLightSystem } = await import('../src/systems/traffic/TrafficLightSystem');
  const { RegionManager } = await import('../src/world/RegionManager');
  const { PedestrianSystem } = await import('../src/systems/pedestrians/PedestrianSystem');
  const { EmergencyDispatchSystem } = await import('../src/systems/emergency/EmergencyDispatchSystem');
  const { getDefaultDistricts } = await import('../src/editor/MapTemplates');

  const expectedIds = [
    'vw_gol',
    'chevrolet_onix',
    'fiat_uno',
    'vw_saveiro',
    'fiat_strada',
    'toyota_hilux',
    'chevrolet_s10',
    'fiat_toro',
    'renault_master',
    'mb_atego_bau',
    'scania_r_carreta',
    'mb_atego_cacamba',
    'vw_constellation_tanque',
    'marcopolo_torino',
    'marcopolo_paradiso',
    'viatura_brigada_militar',
    'viatura_trailblazer',
    'caminhao_bombeiros',
    'ambulancia_samu',
    'honda_cg_160_titan',
  ];

  const legacyIds = [
    'sedan_classic',
    'taxi_cab',
    'muscle_v8',
    'sports_gt',
    'pickup_4x4',
    'van_cargo',
    'ambulance',
    'delivery_truck',
    'compact_hatch',
    'limo_vip',
    'police_cruiser',
    'supercar_f1',
    'urban_bus',
    'sedan_std',
  ];

  // 1. Catalog exactness
  assert(ALL_VEHICLE_IDS.length === 20, `Expected 20 vehicles, got ${ALL_VEHICLE_IDS.length}`);
  for (const id of expectedIds) {
    assert(Boolean(VEHICLE_CATALOG[id]), `Missing expected vehicle id: ${id}`);
  }
  for (const legacy of legacyIds) {
    assert(!VEHICLE_CATALOG[legacy], `Legacy vehicle still in catalog: ${legacy}`);
  }

  // 2. Emergency separation from civilian traffic pool
  assert(
    EMERGENCY_VEHICLE_IDS.length === 4,
    `Expected 4 emergency vehicles, got ${EMERGENCY_VEHICLE_IDS.length}`
  );
  assert(
    CIVILIAN_TRAFFIC_POOL.length === 16,
    `Expected 16 civilian traffic vehicles, got ${CIVILIAN_TRAFFIC_POOL.length}`
  );
  for (const emgId of EMERGENCY_VEHICLE_IDS) {
    const spec = getVehicleSpec(emgId);
    assert(spec.isEmergency === true, `${emgId} must have isEmergency = true`);
    assert(spec.spawnInCivilianTraffic === false, `${emgId} must NOT spawn in civilian traffic`);
    assert(!CIVILIAN_TRAFFIC_POOL.includes(emgId), `${emgId} leaked into CIVILIAN_TRAFFIC_POOL`);
  }
  assert(isPoliceVehicleId('viatura_brigada_militar'), 'viatura_brigada_militar must be police');
  assert(isPoliceVehicleId('viatura_trailblazer'), 'viatura_trailblazer must be police');
  assert(!isPoliceVehicleId('caminhao_bombeiros'), 'bombeiros must not be flagged as police');
  assert(!isPoliceVehicleId('ambulancia_samu'), 'samu must not be flagged as police');

  // 3. Validate specs + 3D models (near and far LODs) for all 20 vehicles
  for (const id of ALL_VEHICLE_IDS) {
    const spec = getVehicleSpec(id);
    assert(spec.dimensions.length > 0 && spec.dimensions.width > 0 && spec.dimensions.height > 0, `Invalid dimensions on ${id}`);
    assert(spec.weightKg >= 100, `Invalid weightKg on ${id}`);
    assert(spec.fuelTankLiters > 10 && spec.fuelConsumptionKmL > 1, `Invalid fuel stats on ${id}`);
    assert(spec.colorPalette.length >= 1, `Empty colorPalette on ${id}`);

    for (const lod of ['near', 'far'] as const) {
      const built = vehicleModelFactory.buildVehicleModel(id, spec.primaryColor, lod, lod === 'near');
      let meshCount = 0;
      let validGeoCount = 0;
      built.root.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          meshCount++;
          const mesh = obj as THREE.Mesh;
          const pos = mesh.geometry?.getAttribute('position');
          if (pos && pos.count > 0) {
            for (let i = 0; i < pos.count; i++) {
              assert(
                Number.isFinite(pos.getX(i)) && Number.isFinite(pos.getY(i)) && Number.isFinite(pos.getZ(i)),
                `Non-finite vertex in ${id} (${lod})`
              );
            }
            validGeoCount++;
          }
        }
      });

      assert(meshCount >= 4, `${id} (${lod}) has too few sub-meshes (${meshCount}); expected detailed multi-part geometry`);
      assert(validGeoCount === meshCount, `${id} (${lod}) has mesh without position attribute`);
      assert(built.headlightMeshes.length >= 1, `${id} (${lod}) missing headlight meshes`);
      assert(built.taillightMeshes.length >= 1, `${id} (${lod}) missing taillight meshes`);

      const box = new THREE.Box3().setFromObject(built.root);
      const size = new THREE.Vector3();
      box.getSize(size);
      assert(size.x > 10 && size.y > 6 && size.z > 5, `${id} (${lod}) bounding box collapsed: ${size.toArray().join(',')}`);

      if (spec.isArticulated) {
        assert(built.trailerGroup !== null, `${id} (${lod}) must have articulated trailerGroup`);
      }
      if (spec.hasLightbar) {
        assert(
          built.beaconLeftMeshes.length >= 1 && built.beaconRightMeshes.length >= 1,
          `${id} (${lod}) missing emergency lightbar beacons`
        );
      }
    }
  }

  // 4. Physics, articulated trailer, multi-circle collision, and headlights toggle
  const mockScene = {
    add: {
      image: () => chainable(),
      circle: () => chainable(),
      rectangle: () => chainable(),
      container: () => chainable(),
    },
    tweens: { add: noop },
    time: { delayedCall: noop },
  } as unknown as import('phaser').Scene;

  const gol = new VehicleEntity(mockScene, 'test_gol', getVehicleSpec('vw_gol'), 500, 500, 0, 'player');
  assert(gol.getCollisionCircles().length === 1, 'Compact car should use 1 collision circle');
  const hlInitial = gol.areHeadlightsOn(0);
  assert(hlInitial === false, 'Auto headlights should be off during bright day');
  const hlAfterToggle = gol.toggleHeadlights(0);
  assert(hlAfterToggle === true && gol.areHeadlightsOn(0) === true, 'KeyL toggle must force headlights ON');
  gol.toggleHeadlights(0);
  assert(gol.areHeadlightsOn(0) === false, 'Second KeyL toggle must turn headlights OFF');

  const carreta = new VehicleEntity(
    mockScene,
    'test_scania',
    getVehicleSpec('scania_r_carreta'),
    500,
    500,
    0,
    'player'
  );
  assert(carreta.getCollisionCircles().length === 3, 'Articulated carreta must have 3 collision circles');
  for (let i = 0; i < 90; i++) {
    carreta.updatePhysics(1 / 60, { throttle: 1, steer: 0.75, handbrake: false }, 4000, 4000);
  }
  const relTrailerAngle = Math.abs(carreta.trailerAngle - carreta.angle);
  assert(carreta.speed > 50, 'Scania carreta should accelerate forward');
  assert(relTrailerAngle > 0.02 && relTrailerAngle <= 0.97, `Trailer articulation invalid: ${relTrailerAngle}`);

  // 5. EmergencyDispatchSystem test (fire + medical)
  const roadCenters = [200, 600, 1000, 1400];
  const roadNodes: import('../src/world/districts/DistrictTypes').RoadNode[] = [];
  for (let r = 0; r < roadCenters.length; r++) {
    for (let c = 0; c < roadCenters.length; c++) {
      roadNodes.push({ id: `n_${c}_${r}`, x: roadCenters[c], y: roadCenters[r], col: c, row: r });
    }
  }
  const syntheticMap: import('../src/world/districts/DistrictTypes').CityMapData = {
    width: 1600,
    height: 1600,
    regionSize: 800,
    regionsCols: 2,
    regionsRows: 2,
    roadCenters,
    roadWidth: 104,
    sidewalkWidth: 26,
    districts: getDefaultDistricts(),
    buildings: [],
    gasPumps: [],
    pickups: [],
    roadNodes,
    sidewalks: [],
    parkedSpots: [],
    hospitalPos: { x: 200, y: 600 },
    policeStationPos: { x: 1400, y: 1400 },
    playerStartPos: { x: 200, y: 200 },
  };
  const regionMgr = new RegionManager(mockScene, syntheticMap);
  const roadGraph = new RoadGraph(syntheticMap);
  const trafficLights = new TrafficLightSystem(mockScene, syntheticMap);
  const pedSys = new PedestrianSystem(mockScene, syntheticMap, regionMgr, trafficLights);
  const emergency = new EmergencyDispatchSystem({
    scene: mockScene,
    map: syntheticMap,
    roadGraph,
    trafficLights,
    regionManager: regionMgr,
  });
  emergency.spontaneousSvc.enabled = false;

  const fireDispatched = emergency.reportFireIncident(1000, 1000, []);
  const medDispatched = emergency.reportMedicalIncident(1000, 600, []);
  assert(Boolean(fireDispatched), 'EmergencyDispatchSystem failed to dispatch fire truck');
  assert(Boolean(medDispatched), 'EmergencyDispatchSystem failed to dispatch SAMU ambulance');
  const emgUnits = emergency.getVehicles();
  assert(emgUnits.length === 2, `Expected 2 emergency units, got ${emgUnits.length}`);
  assert(
    emgUnits.some((v) => v.spec.id === 'caminhao_bombeiros' && v.sirenActive),
    'Dispatched fire unit must be caminhao_bombeiros with siren active'
  );
  assert(
    emgUnits.some((v) => v.spec.id === 'ambulancia_samu' && v.sirenActive),
    'Dispatched medical unit must be ambulancia_samu with siren active'
  );

  for (let i = 0; i < 60; i++) {
    emergency.update(1 / 60, 1000, 1000, emgUnits, pedSys);
  }
  assert(emgUnits.every((v) => v.speed > 5), 'Emergency units should drive toward incident');

  vehicleModelFactory.disposeAll();
  console.log('ALL 20-VEHICLE FLEET & EMERGENCY CHECKS PASSED!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
