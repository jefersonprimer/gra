import fs from 'node:fs';
import path from 'node:path';
import type { GeoJsonObject } from 'geojson';
import type { RegionManager } from '../src/world/RegionManager';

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
    // ignore if readonly
  }
  g.Image = class {};
  g.HTMLCanvasElement = class {};
  g.Element = class {};
  g.HTMLElement = class {};
  g.requestAnimationFrame = noop;
}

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

function assert(cond: boolean, msg: string) {
  if (!cond) {
    throw new Error(`FAILED: ${msg}`);
  }
}

async function loadRealFredericoMap() {
  const { FREDERICO_WESTPHALEN_CONFIG, OSM_LAYER_DEFINITIONS } = await import(
    '../src/systems/city/CityTypes'
  );
  const { convertLayeredGeoJsonToCityBundle } = await import(
    '../src/systems/city/GeoJsonConverter'
  );
  const { BUILTIN_FREDERICO_MAP_ID, convertImportedCityToPlayableMap } = await import(
    '../src/systems/city/OsmToPlayableMap'
  );

  const dir = path.resolve(process.cwd(), 'public/maps/frederico');
  const layers: Array<{ layerId: (typeof OSM_LAYER_DEFINITIONS)[number]['id']; geojson: GeoJsonObject }> = [];
  for (const def of OSM_LAYER_DEFINITIONS) {
    const fp = path.join(dir, def.fileName);
    if (!fs.existsSync(fp)) continue;
    const raw = fs.readFileSync(fp, 'utf-8');
    const geojson = JSON.parse(raw) as GeoJsonObject;
    layers.push({ layerId: def.id, geojson });
  }
  assert(layers.length > 0, 'Loaded Frederico Westphalen GeoJSON layers from disk');

  const bundle = convertLayeredGeoJsonToCityBundle(layers, FREDERICO_WESTPHALEN_CONFIG);
  return convertImportedCityToPlayableMap(bundle, {
    id: BUILTIN_FREDERICO_MAP_ID,
    worldScale: 2.0,
    tileSize: 50,
  });
}

async function runWantedVerification() {
  const map = await loadRealFredericoMap();
  const { RegionManager } = await import('../src/world/RegionManager');
  const { RoadGraph } = await import('../src/systems/traffic/RoadGraph');
  const { TrafficLightSystem } = await import('../src/systems/traffic/TrafficLightSystem');
  const { TrafficSystem } = await import('../src/systems/traffic/TrafficSystem');
  const { PedestrianSystem } = await import('../src/systems/pedestrians/PedestrianSystem');
  const { PedestrianEntity } = await import('../src/entities/pedestrian/PedestrianEntity');
  const { PoliceEntity } = await import('../src/entities/police/PoliceEntity');
  const { PoliceSystem } = await import('../src/systems/police/PoliceSystem');
  const { hasLineOfSight } = await import('../src/systems/police/LineOfSight');

  const regionMgr = new RegionManager(mockScene, map);
  const roadGraph = new RoadGraph(map);
  const lights = new TrafficLightSystem(mockScene, map);
  const wallQuery = (x: number, y: number, r: number) => regionMgr.queryNearbySolidBuildings(x, y, r);

  console.log(
    `Loaded Frederico Westphalen: ${map.width}x${map.height}px, ${roadGraph.nodeList.length} road nodes, ${map.collisions?.length ?? 0} building collision boxes, police station at (${Math.round(map.policeStationPos.x)}, ${Math.round(map.policeStationPos.y)}).`
  );

  // Pick a real solid building box away from security cameras for line-of-sight & hiding tests
  const centerNode = roadGraph.findNearestNode(map.playerStartPos.x, map.playerStartPos.y);
  const camsAll = new PoliceSystem(mockScene, map, roadGraph, lights, regionMgr).witnessSys.getCameras();
  const allBoxes = map.collisions ?? [];
  assert(allBoxes.length > 0, 'Frederico map has real solid building boxes');
  const wideCamFreeBoxes = allBoxes.filter(
    (b) =>
      b.w >= 48 &&
      camsAll.every((c) => Math.hypot(c.x - (b.x + b.w * 0.5), c.y - (b.y + b.h * 0.5)) > 440)
  );
  const testBuilding =
    wideCamFreeBoxes[0] ??
    allBoxes.slice().sort((a, b) => b.w * b.h - a.w * a.h)[0];

  // =========================================================================
  // 1. Jogador agride um NPC sem testemunhas -> zero procurado
  // =========================================================================
  {
    const police = new PoliceSystem(mockScene, map, roadGraph, lights, regionMgr);
    const cams = police.witnessSys.getCameras();
    let quietX = centerNode.x;
    let quietY = centerNode.y;
    for (const n of roadGraph.nodeList) {
      if (cams.every((c) => Math.hypot(c.x - n.x, c.y - n.y) > 360)) {
        quietX = n.x;
        quietY = n.y;
        break;
      }
    }
    const res = police.reportCrime('assault_npc', quietX, quietY, null, []);
    assert(!res.detectedImmediately && res.pendingWitnessCount === 0, 'Criterion 1: No immediate or pending witness detection');
    assert(police.wantedLevel === 0, `Criterion 1: Silent assault yields 0 stars (got ${police.wantedLevel})`);
    console.log('✓ Critério 1: Agressão sem testemunhas/câmeras/polícia não gera nível de procurado.');
  }

  // =========================================================================
  // 2. Jogador comete crime na frente de um policial -> procurado imediato + perseguição
  // =========================================================================
  {
    const police = new PoliceSystem(mockScene, map, roadGraph, lights, regionMgr);
    const cop = new PoliceEntity(mockScene, 'test_cop_1', 'police', centerNode.x + 80, centerNode.y);
    cop.angle = Math.PI; // looking directly at centerNode
    police.getOfficers().push(cop);

    const res = police.reportCrime('assault_npc', centerNode.x, centerNode.y, null, []);
    assert(res.detectedImmediately, 'Criterion 2: Police officer spotted crime in vision cone');
    assert(police.wantedLevel >= 1 && police.dispatch.phase === 'PURSUIT', 'Criterion 2: Immediate wanted level and PURSUIT');
    console.log('✓ Critério 2: Crime na frente de policial gera procurado imediato e perseguição ativa.');
  }

  // =========================================================================
  // 3 & 4. NPC testemunha um roubo sem polícia/câmera por perto, denuncia ao 190 e viatura recebe ocorrência
  // =========================================================================
  {
    const police = new PoliceSystem(mockScene, map, roadGraph, lights, regionMgr);
    const cams = police.witnessSys.getCameras();
    let witCrimeX = centerNode.x;
    let witCrimeY = centerNode.y;
    for (const n of roadGraph.nodeList) {
      if (cams.every((c) => Math.hypot(c.x - n.x, c.y - n.y) > 360)) {
        witCrimeX = n.x;
        witCrimeY = n.y;
        break;
      }
    }
    const witness = new PedestrianEntity(mockScene, 'wit_1', 'ped_a', witCrimeX + 70, witCrimeY);
    witness.angle = Math.PI; // facing witCrimeX, witCrimeY

    const evalRes = police.reportCrime('robbery_establishment', witCrimeX, witCrimeY, null, [witness], 'Comércio Local');
    assert(evalRes.pendingWitnessCount >= 1, 'Criterion 3: Witness initiated 190 call even with zero police nearby');
    assert(police.wantedLevel === 0, 'Criterion 3: Wanted level waits until witness finishes 190 call');

    // Advance simulation 4.5s so witness finishes dialing 190 and dispatch assigns cruiser
    for (let i = 0; i < 270; i++) {
      const dt = 1 / 60;
      lights.update(dt, witCrimeX, witCrimeY);
      police.update(dt, witCrimeX, witCrimeY, false, [...police.getCruisers()], noop, {
        pedestrians: [witness],
      });
    }

    assert(police.wantedLevel >= 2, `Criterion 3: Robbery report from witness triggered wantedLevel (${police.wantedLevel})`);
    assert(police.dispatch.activeIncident !== null, 'Criterion 4: Dispatch registered active incident');
    assert(police.dispatch.activeIncident!.assignedUnits.length >= 1, 'Criterion 4: Dispatch assigned cruiser units');
    assert(police.dispatch.radioFeed.length >= 1, 'Criterion 4: Dispatch broadcasted police radio alert');
    console.log('✓ Critérios 3 & 4: Testemunha denuncia ao 190, Central registra ocorrência e despacha viatura.');
  }

  // =========================================================================
  // 5 & 6. Perseguição veicular na rede de ruas + abandono/troca de veículo fora da visão
  // =========================================================================
  {
    const police = new PoliceSystem(mockScene, map, roadGraph, lights, regionMgr);
    const traffic = new TrafficSystem(mockScene, map, regionMgr, roadGraph, lights);
    const carA = traffic.spawnVehicle('sedan_classic', centerNode.x, centerNode.y, 0, 'none');
    carA.occupant = 'player';
    const hideX = testBuilding.x - 28;
    const hideY = testBuilding.y + testBuilding.h * 0.5;
    const carB = traffic.spawnVehicle('compact_hatch', hideX - 24, hideY, 0, 'none');

    const cop = new PoliceEntity(mockScene, 'cop_car_chase', 'police', centerNode.x - 90, centerNode.y);
    cop.angle = 0;
    police.getOfficers().push(cop);

    police.reportCrime('vehicle_theft', carA.x, carA.y, carA, []);
    assert(police.wantedLevel >= 1, 'Criterion 5: Vehicle theft reported');

    let cruiserSirenOn = false;
    let cruiserMoved = false;
    let initialCruiserPos: { x: number; y: number } | null = null;
    for (let i = 0; i < 240; i++) {
      const dt = 1 / 60;
      carA.x += 1.4;
      lights.update(dt, carA.x, carA.y);
      police.update(dt, carA.x, carA.y, true, [carA, carB, ...police.getCruisers()], noop, {
        playerVehicle: carA,
        playerVelocity: { x: 84, y: 0 },
      });
      if (police.getCruisers().length > 0) {
        const c0 = police.getCruisers()[0];
        if (!initialCruiserPos) initialCruiserPos = { x: c0.x, y: c0.y };
        if (c0.sirenActive) cruiserSirenOn = true;
        if (Math.hypot(c0.x - initialCruiserPos.x, c0.y - initialCruiserPos.y) > 25) {
          cruiserMoved = true;
        }
      }
    }
    assert(cruiserSirenOn, 'Criterion 5: Cruiser activated emergency sirens during pursuit');
    assert(cruiserMoved, 'Criterion 5: Cruiser navigated Frederico streets during pursuit');
    assert(police.dispatch.lastKnownVehicleId === carA.id, 'Criterion 5: Dispatch recorded stolen vehicle ID');

    // Now abandon carA and duck behind testBuilding away from cameras & police
    for (let i = 0; i < 180; i++) {
      const dt = 1 / 60;
      for (const c of police.getCruisers()) {
        c.x = testBuilding.x + testBuilding.w + 260;
        c.y = hideY;
        c.angle = 0;
      }
      for (const o of police.getOfficers()) {
        o.x = testBuilding.x + testBuilding.w + 260;
        o.y = hideY;
        o.angle = 0;
      }
      police.update(dt, hideX, hideY, false, [carA, carB, ...police.getCruisers()], noop, {
        playerVehicle: null,
      });
    }
    assert(police.dispatch.phase === 'SEARCH', `Criterion 6: Entered SEARCH after abandoning car & breaking LOS (phase=${police.dispatch.phase})`);

    // Swap to carB unseen while still occluded
    carB.occupant = 'player';
    police.update(1 / 60, carB.x, carB.y, true, [carA, carB, ...police.getCruisers()], noop, {
      playerVehicle: carB,
    });
    assert(
      police.dispatch.lastKnownVehicleId === carA.id && police.dispatch.lastKnownVehicleId !== carB.id,
      'Criterion 6: Unseen vehicle swap preserves old vehicle profile in dispatch'
    );
    console.log('✓ Critérios 5 & 6: Perseguição veicular com sirenes e abandono/troca de veículo fora de visão.');
  }

  // =========================================================================
  // 7, 8, 9 & 10. Perda de contato visual atrás de construção real, busca na LKP, reaquisição e fuga total
  // =========================================================================
  {
    const police = new PoliceSystem(mockScene, map, roadGraph, lights, regionMgr);
    const copX = testBuilding.x + testBuilding.w + 90;
    const copY = testBuilding.y + testBuilding.h * 0.5;
    const cop = new PoliceEntity(mockScene, 'cop_los', 'police', copX, copY);
    cop.angle = 0;
    police.getOfficers().push(cop);

    // Start in front of cop on right side of building
    const visibleX = copX + 75;
    const visibleY = copY;
    police.reportCrime('weapon_discharge', visibleX, visibleY, null, []);
    assert(police.wantedLevel >= 1 && police.dispatch.phase === 'PURSUIT', 'Criterion 7: Pursuit active while visible');

    // Now move player behind the REAL Frederico building (opposite side) and keep moving away slightly
    const hiddenX = testBuilding.x - 45;
    const hiddenY = copY;
    assert(!hasLineOfSight(copX, copY, hiddenX, hiddenY, wallQuery), 'Criterion 7: Real Frederico building occludes LOS');

    let lkpAtTransition: { x: number; y: number } | null = null;
    for (let i = 0; i < 210; i++) {
      // Keep cop on right side looking away/into building
      cop.x = copX;
      cop.y = copY;
      for (const c of police.getCruisers()) {
        c.x = copX + 120;
        c.y = copY;
      }
      const px = hiddenX - i * 0.35; // player sneaks further away behind cover
      const res = police.update(1 / 60, px, hiddenY, false, [...police.getCruisers()], noop);
      if (res.enteredSearch) {
        lkpAtTransition = police.dispatch.lastKnownPos ? { ...police.dispatch.lastKnownPos } : null;
      }
    }

    assert(police.dispatch.phase === 'SEARCH', `Criterion 7: Lost visual contact triggers SEARCH (got ${police.dispatch.phase})`);
    assert(police.dispatch.searchZone !== null, 'Criterion 8: SearchZone created around Last Known Position');
    assert(lkpAtTransition !== null, 'Criterion 7: LKP recorded on search transition');
    // Verify LKP did NOT cheat and follow player's hidden sneaking position!
    const currentPx = hiddenX - 209 * 0.35;
    assert(
      Math.hypot(police.dispatch.lastKnownPos!.x - currentPx, police.dispatch.lastKnownPos!.y - hiddenY) > 40,
      'Criterion 7 & 8: Police LKP does NOT track player current position through walls'
    );
    assert(
      cop.state === 'search_alley' && cop.searchWaypoints.length > 0,
      `Criterion 8: Officer entered search_alley sweep (${cop.state}, waypoints=${cop.searchWaypoints.length})`
    );
    console.log('✓ Critérios 7 & 8: Perda de contato visual real, LKP congelada e busca em área/becos.');

    // Criterion 9: Player steps into unobstructed officer FOV -> re-acquires pursuit
    cop.x = hiddenX - 180;
    cop.y = hiddenY;
    cop.angle = 0;
    const spotRes = police.update(1 / 60, hiddenX - 70, hiddenY, false, [...police.getCruisers()], noop);
    assert(spotRes.regainedVisual && police.dispatch.phase === 'PURSUIT', 'Criterion 9: Officer vision cone spotted player and resumed PURSUIT');
    console.log('✓ Critério 9: Policial reencontra jogador pelo campo de visão e retoma perseguição.');

    // Criterion 10: Hide behind building for search duration -> gradual star decay -> fully evaded
    let fullyEvaded = false;
    for (let i = 0; i < 1600; i++) {
      // Keep cruisers & officers on opposite side of testBuilding far away
      for (const c of police.getCruisers()) {
        c.x = testBuilding.x + testBuilding.w + 480;
        c.y = copY;
      }
      for (const o of police.getOfficers()) {
        o.x = testBuilding.x + testBuilding.w + 480;
        o.y = copY;
      }
      const res = police.update(1 / 30, hiddenX, hiddenY, false, [...police.getCruisers()], noop);
      if (res.fullyEvaded) {
        fullyEvaded = true;
        break;
      }
    }
    assert(fullyEvaded && police.wantedLevel === 0, 'Criterion 10: Staying hidden clears wanted stars completely');
    console.log('✓ Critério 10: Esconderijo prolongado reduz estrelas gradualmente até despistar.');
  }

  // =========================================================================
  // 11. Sistema de prisão: abordagem, ordem de rendição [R], multa e apreensão
  // =========================================================================
  {
    const police = new PoliceSystem(mockScene, map, roadGraph, lights, regionMgr);
    const traffic = new TrafficSystem(mockScene, map, regionMgr, roadGraph, lights);
    const stolenCar = traffic.spawnVehicle('sports_gt', centerNode.x, centerNode.y, 0, 'none');
    stolenCar.occupant = 'player';
    const cop = new PoliceEntity(mockScene, 'cop_arrest', 'police', centerNode.x + 55, centerNode.y);
    cop.angle = Math.PI;
    police.getOfficers().push(cop);

    police.reportCrime('vehicle_theft', centerNode.x, centerNode.y, stolenCar, []);
    let ordered = false;
    let bustedResult = null;
    for (let i = 0; i < 120; i++) {
      const res = police.update(1 / 60, centerNode.x, centerNode.y, true, [stolenCar, ...police.getCruisers()], noop, {
        playerVehicle: stolenCar,
        playerVelocity: { x: 0, y: 0 },
        surrenderPressed: i === 2,
      });
      if (police.surrenderOrdered) ordered = true;
      if (res.busted) {
        bustedResult = res.busted;
        break;
      }
    }
    assert(ordered, 'Criterion 11: Police issued surrender order when close & stopped');
    assert(bustedResult !== null, 'Criterion 11: Surrender [R] completed arrest');
    assert(bustedResult!.fine > 0, `Criterion 11: Fine charged (${bustedResult!.fine})`);
    assert(bustedResult!.impoundedVehicleName === stolenCar.spec.name, 'Criterion 11: Vehicle impounded on arrest');
    assert(police.wantedLevel === 0, 'Criterion 11: Wanted cleared after arrest');
    console.log('✓ Critério 11: Abordagem, ordem de rendição, prisão, multa e apreensão de veículo.');
  }

  // =========================================================================
  // 12. Escalada de 1 a 6 estrelas, reforços, bloqueios (★3+) e desempenho em Frederico
  // =========================================================================
  {
    const police = new PoliceSystem(mockScene, map, roadGraph, lights, regionMgr);
    const cop = new PoliceEntity(mockScene, 'cop_escalate', 'police', centerNode.x + 70, centerNode.y);
    cop.angle = Math.PI;
    police.getOfficers().push(cop);

    // Escalate via repeated severe crimes in view
    for (let k = 0; k < 6; k++) {
      police.reportCrime('attack_police', centerNode.x, centerNode.y, null, []);
    }
    assert(police.wantedLevel >= 4, `Criterion 12: Severe crimes escalate wanted level (got ★${police.wantedLevel})`);

    const startMs = Date.now();
    for (let i = 0; i < 360; i++) {
      const dt = 1 / 60;
      lights.update(dt, centerNode.x, centerNode.y);
      police.update(dt, centerNode.x, centerNode.y, false, [...police.getCruisers()], noop);
    }
    const elapsedMs = Date.now() - startMs;

    assert(police.getCruisers().length >= 3, `Criterion 12: High wanted deploys multiple cruisers (got ${police.getCruisers().length})`);
    assert(police.getRoadblocks().length >= 1, `Criterion 12: High wanted deploys roadblocks (got ${police.getRoadblocks().length})`);
    assert(elapsedMs < 2500, `Criterion 12: 360 frames on full Frederico map ran fast (${elapsedMs}ms)`);
    console.log(
      `✓ Critério 12: Escalada ★${police.wantedLevel}, ${police.getCruisers().length} viaturas, ${police.getRoadblocks().length} bloqueio(s) em ${elapsedMs}ms.`
    );
  }
}

runWantedVerification()
  .then(() => {
    console.log('\nALL 12 WANTED & POLICE AI CRITERIA PASSED ON FREDERICO WESTPHALEN!');
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
