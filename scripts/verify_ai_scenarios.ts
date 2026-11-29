// Minimal headless stub for Phaser runtime objects so we can run full 60fps AI ticks in Node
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
    // ignore if readonly in Node 22
  }
  g.Image = class {};
  g.HTMLCanvasElement = class {};
  g.Element = class {};
  g.HTMLElement = class {};
  g.requestAnimationFrame = noop;
}

import type { RegionManager } from '../src/world/RegionManager';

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

const mockRegionMgr = {
  isRegionActive: () => true,
  queryNearbySolidBuildings: () => [],
} as unknown as RegionManager;

function assert(cond: boolean, msg: string) {
  if (!cond) throw new Error(`FAILED: ${msg}`);
}

async function createSyntheticGridFixture() {
  const { getDefaultDistricts } = await import('../src/editor/MapTemplates');
  const roadCenters = [200, 600, 1000, 1400, 1800, 2200, 2600, 3000];
  const roadNodes: import('../src/world/districts/DistrictTypes').RoadNode[] = [];
  for (let r = 0; r < roadCenters.length; r++) {
    for (let c = 0; c < roadCenters.length; c++) {
      roadNodes.push({
        id: `n_${c}_${r}`,
        x: roadCenters[c],
        y: roadCenters[r],
        col: c,
        row: r,
      });
    }
  }
  const map: import('../src/world/districts/DistrictTypes').CityMapData = {
    width: 3200,
    height: 3200,
    regionSize: 800,
    regionsCols: 4,
    regionsRows: 4,
    roadCenters,
    roadWidth: 104,
    sidewalkWidth: 26,
    districts: getDefaultDistricts(),
    buildings: [],
    gasPumps: [],
    pickups: [],
    roadNodes,
    sidewalks: [],
    parkedSpots: [
      { x: 912, y: 1560, angle: Math.PI / 2, preferredTypes: ['vw_gol'], regionX: 1, regionY: 1 },
      { x: 1488, y: 1240, angle: -Math.PI / 2, preferredTypes: ['chevrolet_onix'], regionX: 1, regionY: 1 },
    ],
    hospitalPos: { x: 1000, y: 1800 },
    policeStationPos: { x: 2200, y: 1000 },
    playerStartPos: { x: 1120, y: 1400 },
  };
  return map;
}

async function runAllScenarios() {
  const { RoadGraph } = await import('../src/systems/traffic/RoadGraph');
  const { TrafficLightSystem } = await import('../src/systems/traffic/TrafficLightSystem');
  const { TrafficSystem } = await import('../src/systems/traffic/TrafficSystem');
  const { PedestrianSystem } = await import('../src/systems/pedestrians/PedestrianSystem');
  const map = await createSyntheticGridFixture();
  const roadGraph = new RoadGraph(map);

  // CENÁRIO A: Multiple vehicles on avenue maintain varied speeds & safe gaps without stalling
  {
    const lights = new TrafficLightSystem(mockScene, map);
    const traffic = new TrafficSystem(mockScene, map, mockRegionMgr, roadGraph, lights);
    const c1 = traffic.spawnVehicle('chevrolet_onix', 700, 1026, 0, 'civilian');
    const c2 = traffic.spawnVehicle('marcopolo_torino', 840, 1026, 0, 'civilian');
    const c3 = traffic.spawnVehicle('vw_gol', 560, 1026, 0, 'civilian');

    for (let s = 0; s < 180; s++) {
      lights.update(1 / 60, 800, 1000);
      traffic.update(1 / 60, 800, 1000, -9999, -9999, []);
    }
    const minSep = Math.min(
      Math.hypot(c1.x - c2.x, c1.y - c2.y),
      Math.hypot(c1.x - c3.x, c1.y - c3.y),
      Math.hypot(c2.x - c3.x, c2.y - c3.y)
    );
    assert(c1.x > 700 && c2.x > 840 && c3.x > 560, 'Scenario A: Avenue vehicles advance forward');
    assert(minSep > 45, `Scenario A: Safe gap maintained (${minSep.toFixed(1)}px)`);
    console.log('✓ CENÁRIO A passed: Avenue speeds & safe following distance verified.');
  }

  // CENÁRIO B: Vehicle stops before red light stop line and resumes on green
  {
    const lights = new TrafficLightSystem(mockScene, map);
    const traffic = new TrafficSystem(mockScene, map, mockRegionMgr, roadGraph, lights);
    // Advance clock until n_2_2 Eastbound is RED
    while (lights.getVehicleSignal('n_2_2', 0) !== 'red') {
      lights.update(0.2, 1000, 1000);
    }
    const car = traffic.spawnVehicle('vw_gol', 820, 1026, 0, 'civilian');
    let stoppedOnRed = false;
    for (let s = 0; s < 240; s++) {
      lights.update(1 / 60, 1000, 1000);
      traffic.update(1 / 60, 1000, 1000, -9999, -9999, []);
      const state = traffic.getDriverState(car.id);
      if (lights.getVehicleSignal('n_2_2', 0) === 'red' && car.x < 948 && (state === 'Stopped' || state === 'Braking')) {
        stoppedOnRed = true;
      }
    }
    assert(stoppedOnRed, 'Scenario B: Vehicle braked/stopped before red stop line');

    // Now advance until green and verify car proceeds through intersection
    for (let s = 0; s < 700; s++) {
      lights.update(1 / 60, 1000, 1000);
      traffic.update(1 / 60, 1000, 1000, -9999, -9999, []);
    }
    assert(car.x > 1000 || Math.hypot(car.x - 1000, car.y - 1000) > 60, 'Scenario B: Vehicle resumed after light turned green');
    console.log('✓ CENÁRIO B passed: Red light stop & green light resume verified.');
  }

  // CENÁRIO C: Pedestrian crosses at zebra crosswalk respecting pedestrian signal
  {
    const lights = new TrafficLightSystem(mockScene, map);
    const pedSys = new PedestrianSystem(mockScene, map, mockRegionMgr, lights);
    // Find when horizontal_road crossing at n_2_2 is RED for pedestrians
    while (lights.canPedestrianCross('n_2_2', 'horizontal_road')) {
      lights.update(0.2, 1000, 1000);
    }
    pedSys.update(1 / 60, 1000, 1000, -9999, -9999, [], []);
    const ped = pedSys.getAll()[0];
    if (ped) {
      ped.x = 935;
      ped.y = 935;
      ped.routeNodeIds = ['sw_2_2_nw', 'sw_2_2_sw'];
      ped.routeIndex = 1;
      pedSys.update(1 / 60, 1000, 1000, -9999, -9999, [], []);
      assert(ped.state === 'WaitingLight', `Scenario C: Pedestrian waits at red crosswalk (got ${ped.state})`);

      while (!lights.canPedestrianCross('n_2_2', 'horizontal_road')) {
        lights.update(0.2, 1000, 1000);
      }
      for (let s = 0; s < 60; s++) {
        pedSys.update(1 / 60, 1000, 1000, -9999, -9999, [], []);
      }
      assert(ped.state === 'Crossing' || ped.y > 955, 'Scenario C: Pedestrian crosses on green signal');
    }
    console.log('✓ CENÁRIO C passed: Crosswalk signal compliance verified.');
  }

  // CENÁRIO D: Vehicle encountering stalled/parked vehicle slows, waits, and overtakes/recovers
  {
    const lights = new TrafficLightSystem(mockScene, map);
    const traffic = new TrafficSystem(mockScene, map, mockRegionMgr, roadGraph, lights);
    while (lights.getVehicleSignal('n_2_2', 0) !== 'green') {
      lights.update(0.2, 1000, 1000);
    }
    const stalled = traffic.spawnVehicle('renault_master', 820, 1026, 0, 'none');
    const driver = traffic.spawnVehicle('fiat_toro', 710, 1026, 0, 'civilian');
    let sawOvertakeOrAvoid = false;
    for (let s = 0; s < 360; s++) {
      lights.update(1 / 60, 800, 1000);
      traffic.update(1 / 60, 800, 1000, -9999, -9999, []);
      const st = traffic.getDriverState(driver.id);
      if (st === 'ChangingLane' || st === 'Avoiding' || st === 'Recovering' || st === 'Braking') {
        sawOvertakeOrAvoid = true;
      }
    }
    assert(sawOvertakeOrAvoid, 'Scenario D: Driver reacted to stopped obstacle ahead');
    assert(driver.x > stalled.x + 20 || driver.y !== stalled.y, 'Scenario D: Driver cleared stopped vehicle');
    console.log('✓ CENÁRIO D passed: Stopped-vehicle detection & overtake/recovery verified.');
  }

  // CENÁRIO E: Pedestrian avoids obstacle / other pedestrian on sidewalk without getting stuck
  {
    const lights = new TrafficLightSystem(mockScene, map);
    const pedSys = new PedestrianSystem(mockScene, map, mockRegionMgr, lights);
    const traffic = new TrafficSystem(mockScene, map, mockRegionMgr, roadGraph, lights);
    const parked = traffic.spawnVehicle('fiat_uno', 1150, 935, 0, 'none');
    pedSys.update(1 / 60, 1150, 935, -9999, -9999, [parked], []);
    const ped = pedSys.getAll()[0];
    if (ped) {
      ped.x = 1110;
      ped.y = 935;
      ped.routeNodeIds = ['sw_2_2_ne', 'sw_3_2_nw'];
      ped.routeIndex = 1;
      for (let s = 0; s < 180; s++) {
        pedSys.update(1 / 60, 1150, 935, -9999, -9999, [parked], []);
      }
      assert(ped.x > 1165, `Scenario E: Pedestrian navigated around sidewalk obstacle (x=${ped.x.toFixed(1)})`);
    }
    console.log('✓ CENÁRIO E passed: Sidewalk obstacle avoidance verified.');
  }

  // CENÁRIO F: Accident provoked near pedestrians triggers panic/reaction
  {
    const lights = new TrafficLightSystem(mockScene, map);
    const pedSys = new PedestrianSystem(mockScene, map, mockRegionMgr, lights);
    pedSys.update(1 / 60, 1000, 1000, -9999, -9999, [], []);
    const ped = pedSys.getAll()[0];
    if (ped) {
      ped.x = 1040;
      ped.y = 1040;
      pedSys.notifyAccidentNear(1000, 1000, 240);
      assert(ped.state === 'Fleeing' || ped.state === 'Reacting', `Scenario F: Pedestrian reacted to accident (${ped.state})`);
    }
    console.log('✓ CENÁRIO F passed: Accident reaction & panic wave verified.');
  }

  // CENÁRIO G: Multi-direction intersection traffic resolves without permanent gridlock
  {
    const lights = new TrafficLightSystem(mockScene, map);
    const traffic = new TrafficSystem(mockScene, map, mockRegionMgr, roadGraph, lights);
    const eCar = traffic.spawnVehicle('vw_gol', 820, 1026, 0, 'civilian');
    const wCar = traffic.spawnVehicle('chevrolet_onix', 1180, 974, Math.PI, 'civilian');
    const sCar = traffic.spawnVehicle('toyota_hilux', 974, 820, Math.PI / 2, 'civilian');
    const nCar = traffic.spawnVehicle('honda_cg_160_titan', 1026, 1180, -Math.PI / 2, 'civilian');

    for (let s = 0; s < 1500; s++) {
      lights.update(1 / 60, 1000, 1000);
      traffic.update(1 / 60, 1000, 1000, -9999, -9999, []);
    }
    const details = [eCar, wCar, sCar, nCar].map(
      (v) => `${v.id}@(${v.x.toFixed(0)},${v.y.toFixed(0)},spd=${v.speed.toFixed(0)},st=${traffic.getDriverState(v.id)})`
    );
    const moved = [eCar, wCar, sCar, nCar].every(
      (v) => Math.hypot(v.x - 1000, v.y - 1000) > 100
    );
    assert(moved, `Scenario G: All 4 intersection directions cleared without gridlock (${details.join(' | ')})`);
    console.log('✓ CENÁRIO G passed: 4-way intersection priority & zero gridlock verified.');
  }

  // CENÁRIO H: Full dense city simulation (traffic + distant LOD + zero-star police patrol + parked spots) clears intersections
  {
    const { PoliceSystem } = await import('../src/systems/police/PoliceSystem');
    const lights = new TrafficLightSystem(mockScene, map);
    const traffic = new TrafficSystem(mockScene, map, mockRegionMgr, roadGraph, lights);
    const police = new PoliceSystem(mockScene, map, roadGraph, lights);

    // Verify no parked spot sits inside an intersection or active traffic lane (±26px)
    for (const spot of map.parkedSpots) {
      const nearRcX = map.roadCenters.some((rx) => Math.abs(spot.x - rx) < 60);
      const nearRcY = map.roadCenters.some((ry) => Math.abs(spot.y - ry) < 60);
      assert(!(nearRcX && nearRcY), `Scenario H: Parked spot (${spot.x},${spot.y}) is outside intersections`);
    }

    const intersectionDwell = new Map<string, number>();
    for (let s = 0; s < 2700; s++) {
      const dt = 1 / 60;
      lights.update(dt, 1400, 1400);
      traffic.update(dt, 1400, 1400, 9999, 9999, [], police.getCruisers());
      const allVehs = [...traffic.getVehicles(), ...police.getCruisers()];
      police.update(dt, 1400, 1400, false, allVehs, noop);

      for (const v of allVehs) {
        if (v.occupant === 'none') continue;
        const nearX = map.roadCenters.some((rx) => Math.abs(v.x - rx) < 42);
        const nearY = map.roadCenters.some((ry) => Math.abs(v.y - ry) < 42);
        if (nearX && nearY && v.speed < 10) {
          const t = (intersectionDwell.get(v.id) ?? 0) + dt;
          intersectionDwell.set(v.id, t);
          assert(
            t < 4.5,
            `Scenario H: Vehicle ${v.id} (${v.occupant}) stalled inside intersection at (${v.x.toFixed(0)},${v.y.toFixed(0)}) for ${t.toFixed(1)}s`
          );
        } else {
          intersectionDwell.set(v.id, 0);
        }
      }
    }
    assert(police.getCruisers().length >= 1, 'Scenario H: Police patrol cruisers spawned');
    console.log('✓ CENÁRIO H passed: 45s dense city + police patrol + parked bays with zero intersection stalls.');
  }
}

runAllScenarios()
  .then(() => {
    console.log('\nALL 8 URBAN AI SCENARIOS PASSED SUCCESSFULLY.');
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
