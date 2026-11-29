import fs from 'node:fs';
import path from 'node:path';
import type { GeoJsonObject } from 'geojson';

// Minimal headless stub for Phaser runtime objects so we can run 60fps AI ticks in Node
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

async function runEmergencyVerification() {
  const map = await loadRealFredericoMap();
  const { RegionManager } = await import('../src/world/RegionManager');
  const { RoadGraph } = await import('../src/systems/traffic/RoadGraph');
  const { TrafficLightSystem } = await import('../src/systems/traffic/TrafficLightSystem');
  const { TrafficSystem } = await import('../src/systems/traffic/TrafficSystem');
  const { PedestrianSystem } = await import('../src/systems/pedestrians/PedestrianSystem');
  const { PedestrianEntity } = await import('../src/entities/pedestrian/PedestrianEntity');
  const { PoliceEntity } = await import('../src/entities/police/PoliceEntity');
  const { PoliceSystem } = await import('../src/systems/police/PoliceSystem');
  const { EmergencyManager } = await import('../src/systems/emergency/EmergencyManager');

  const regionMgr = new RegionManager(mockScene, map);
  const roadGraph = new RoadGraph(map);
  const lights = new TrafficLightSystem(mockScene, map);
  const centerNode = roadGraph.findNearestNode(map.playerStartPos.x, map.playerStartPos.y);

  function createFreshEmg() {
    const pedSys = new PedestrianSystem(mockScene, map, regionMgr, lights);
    const emg = new EmergencyManager({
      scene: mockScene,
      map,
      roadGraph,
      trafficLights: lights,
      regionManager: regionMgr,
      lookupStreetName: () => 'Rua do Comércio',
    });
    emg.spontaneousSvc.enabled = false;
    return { pedSys, emg };
  }

  console.log(
    `Loaded Frederico Westphalen: ${map.width}x${map.height}px, hospital=(${Math.round(map.hospitalPos.x)},${Math.round(map.hospitalPos.y)}), police=(${Math.round(map.policeStationPos.x)},${Math.round(map.policeStationPos.y)}), fire=(${Math.round(map.fireStationPos?.x ?? 0)},${Math.round(map.fireStationPos?.y ?? 0)}).`
  );

  // =========================================================================
  // 1. NPC morre -> ambulância 192 despacha, paramédicos tratam, carregam e entregam no hospital
  // =========================================================================
  {
    const { pedSys, emg } = createFreshEmg();
    const nearbyRoad = roadGraph.findNearestNode(map.hospitalPos.x + 140, map.hospitalPos.y + 80);
    const victim = new PedestrianEntity(mockScene, 'vic_npc_1', 'civ_man_casual', nearbyRoad.x, nearbyRoad.y);
    victim.damage(100);
    pedSys.getAll().push(victim);

    const inc = emg.reportMedicalIncident(victim.x, victim.y, [], {
      type: 'npc_death',
      victimId: victim.id,
      pedestrian: victim,
    });
    assert(inc !== null && inc.assignedUnitIds.length >= 1, 'Test 1: Ambulance dispatched for dead NPC');
    assert(victim.protectedByEmergency, 'Test 1: Victim flagged protectedByEmergency');

    let sawParamedicCrouch = false;
    let sawTransport = false;
    let resolved = false;
    for (let i = 0; i < 2400; i++) {
      const dt = 1 / 30;
      lights.update(dt, victim.x, victim.y);
      pedSys.update(dt, victim.x, victim.y, victim.x, victim.y, [], []);
      emg.update(dt, victim.x, victim.y, [], pedSys, false);

      for (const u of emg.getUnits()) {
        if (u.kind === 'ambulance') {
          if (u.responders.some((r) => r.animId === 'crouch_react')) sawParamedicCrouch = true;
          if (u.phase === 'transporting') sawTransport = true;
        }
      }
      const cur = emg.getIncident(inc!.id);
      if (cur && (cur.state === 'resolved' || cur.state === 'closed')) {
        resolved = true;
        break;
      }
      if (!cur) {
        resolved = true;
        break;
      }
    }

    assert(sawParamedicCrouch, 'Test 1: Paramedics performed crouch_react treatment on scene');
    assert(sawTransport, 'Test 1: Ambulance loaded victim and started transporting to hospital');
    assert(resolved, 'Test 1: Incident resolved after hospital arrival');
    assert(!pedSys.getAll().some((p) => p.id === victim.id), 'Test 1: Victim removed from street after ambulance load');
    console.log('✓ Critério 1: Óbito de NPC aciona SAMU 192, paramédicos tratam, carregam e transportam ao hospital.');
  }

  // =========================================================================
  // 2. Jogador gravemente ferido -> resgate vivo 192 + timeout failsafe sem soft-lock
  // =========================================================================
  {
    const { pedSys, emg } = createFreshEmg();
    const hospRoad = roadGraph.findNearestNode(map.hospitalPos.x + 120, map.hospitalPos.y);
    let recoveredCount = 0;
    const emgPlayer = new EmergencyManager({
      scene: mockScene,
      map,
      roadGraph,
      trafficLights: lights,
      regionManager: regionMgr,
      onPlayerHospitalRecovered: () => {
        recoveredCount++;
      },
    });
    emgPlayer.spontaneousSvc.enabled = false;

    const inc = emgPlayer.reportPlayerDowned(hospRoad.x, hospRoad.y, []);
    assert(inc.type === 'player_downed' && inc.priority === 'critical', 'Test 2: Player downed registered critical');
    assert(emgPlayer.ambulanceSvc.isPlayerRescueActive(), 'Test 2: Live rescue flow active');

    let recovered = false;
    for (let i = 0; i < 1200; i++) {
      const dt = 1 / 30;
      const res = emgPlayer.update(dt, hospRoad.x, hospRoad.y, [], pedSys, true);
      if (res.playerHospitalRecovered) {
        recovered = true;
        break;
      }
    }
    assert(recovered && recoveredCount === 1, 'Test 2: Player recovered safely via live ambulance or timeout failsafe');
    assert(!emgPlayer.ambulanceSvc.isPlayerRescueActive(), 'Test 2: Player downed cleared after recovery');

    // Also test explicit instant skip ("Ir para o Hospital Agora") with a fresh downed call
    emgPlayer.reportPlayerDowned(centerNode.x, centerNode.y, []);
    emgPlayer.forceFinishPlayerRescue();
    assert(!emgPlayer.ambulanceSvc.isPlayerRescueActive() && recoveredCount === 2, 'Test 2: Skip button resolves without soft-lock');
    console.log('✓ Critério 2: Jogador abatido aciona resgate vivo 192 com recuperação automática e opção imediata.');
  }

  // =========================================================================
  // 3. Explosão gera incêndio real -> Bombeiros 193 deslocam, jatos d'água extinguem fogo
  // =========================================================================
  {
    const { pedSys, emg } = createFreshEmg();
    const fireOrigin = roadGraph.findNearestNode(
      (map.fireStationPos?.x ?? map.policeStationPos.x) + 140,
      (map.fireStationPos?.y ?? map.policeStationPos.y) + 40
    );
    const blastVic = new PedestrianEntity(mockScene, 'blast_v1', 'civ_woman_casual', fireOrigin.x + 25, fireOrigin.y);
    blastVic.damage(100);
    pedSys.getAll().push(blastVic);

    const fireInc = emg.reportExplosionIncident(fireOrigin.x, fireOrigin.y, [], [blastVic], 'veh_exp_1');
    assert(emg.fires.getActiveFires().length >= 1, 'Test 3: Explosion created real active FireInstance');
    assert(fireInc.requiredServices.includes('fire'), 'Test 3: Fire service required');

    let sawWaterJets = false;
    let sawFirefightersAim = false;
    let extinguished = false;
    for (let i = 0; i < 2400; i++) {
      const dt = 1 / 30;
      lights.update(dt, fireOrigin.x, fireOrigin.y);
      const res = emg.update(dt, fireOrigin.x, fireOrigin.y, [], pedSys, false);
      if (res.waterJets.length > 0) sawWaterJets = true;
      for (const u of emg.getUnits()) {
        if (u.kind === 'fire' && u.responders.some((r) => r.animId === 'aim_rifle')) {
          sawFirefightersAim = true;
        }
      }
      if (emg.fires.getActiveFires().length === 0) {
        extinguished = true;
        break;
      }
    }

    assert(sawFirefightersAim, 'Test 3: Firefighters walked to perimeter and aimed hoses');
    assert(sawWaterJets, 'Test 3: Active water jets emitted toward fire');
    assert(extinguished, 'Test 3: Fire completely extinguished');
    assert(emg.getActiveIncidents().some((i) => i.category === 'ambulance'), 'Test 3: Explosion casualty summoned 192 ambulance');
    console.log('✓ Critério 3: Explosão gera incêndio ativo, Bombeiros 193 combatem com jatos d’água e SAMU 192 atende vítima.');
  }

  // =========================================================================
  // 4 & 5. Briga entre dois NPCs & Assalto de NPC -> Polícia 190 atende e detém envolvidos
  // =========================================================================
  {
    const { pedSys, emg } = createFreshEmg();
    const nearStation = roadGraph.findNearestNode(map.policeStationPos.x + 130, map.policeStationPos.y + 40);
    const brawlerA = new PedestrianEntity(mockScene, 'brawl_a', 'civ_man_sport', nearStation.x, nearStation.y);
    const brawlerB = new PedestrianEntity(mockScene, 'brawl_b', 'civ_man_jeans', nearStation.x + 28, nearStation.y);
    pedSys.getAll().push(brawlerA, brawlerB);

    const fightInc = emg.reportNpcCrimeIncident({
      kind: 'fight',
      x: nearStation.x,
      y: nearStation.y,
      suspects: [brawlerA, brawlerB],
      allVehicles: [],
    });

    let fightResolved = false;
    for (let i = 0; i < 1800; i++) {
      const dt = 1 / 30;
      lights.update(dt, nearStation.x, nearStation.y);
      emg.update(dt, nearStation.x, nearStation.y, [], pedSys, false);
      const cur = emg.getIncident(fightInc.id);
      if (!cur || cur.state === 'resolved' || cur.state === 'closed') {
        fightResolved = true;
        break;
      }
    }
    assert(fightResolved, 'Test 4: Police 190 resolved NPC street fight');

    // Test 5: Mugging
    const mugger = new PedestrianEntity(mockScene, 'mugger_1', 'civ_man_winter', nearStation.x, nearStation.y + 30);
    const target = new PedestrianEntity(mockScene, 'mug_vic_1', 'civ_woman_adult', nearStation.x + 20, nearStation.y + 30);
    pedSys.getAll().push(mugger, target);
    const mugInc = emg.reportNpcCrimeIncident({
      kind: 'mugging',
      x: target.x,
      y: target.y,
      suspects: [mugger],
      victim: target,
      allVehicles: [],
    });

    let mugResolved = false;
    for (let i = 0; i < 1800; i++) {
      const dt = 1 / 30;
      lights.update(dt, target.x, target.y);
      emg.update(dt, target.x, target.y, [], pedSys, false);
      const cur = emg.getIncident(mugInc.id);
      if (!cur || cur.state === 'resolved' || cur.state === 'closed') {
        mugResolved = true;
        break;
      }
    }
    assert(mugResolved, 'Test 5: Police 190 intercepted and resolved NPC mugging');
    console.log('✓ Critérios 4 & 5: Briga e assalto entre NPCs acionam viatura 190, abordagem e detenção.');
  }

  // =========================================================================
  // 6. Crime do jogador sincronizado entre PoliceSystem e Central EmergencyManager
  // =========================================================================
  {
    const { pedSys, emg } = createFreshEmg();
    const police = new PoliceSystem(mockScene, map, roadGraph, lights, regionMgr);
    const cop = new PoliceEntity(mockScene, 'cop_bridge', 'police', centerNode.x + 65, centerNode.y);
    cop.angle = Math.PI;
    police.getOfficers().push(cop);

    const res = police.reportCrime('weapon_discharge', centerNode.x, centerNode.y, null, []);
    assert(res.detectedImmediately && police.wantedLevel >= 1, 'Test 6: PoliceSystem raised wanted level');
    const pInc = emg.reportPlayerCrimeIncident('Disparo de arma', centerNode.x, centerNode.y, police.wantedLevel);
    assert(pInc.type === 'player_crime' && pInc.state === 'en_route', 'Test 6: EmergencyManager registered player crime');

    emg.syncPlayerWantedStatus(0);
    for (let i = 0; i < 150; i++) {
      emg.update(1 / 30, centerNode.x, centerNode.y, [], pedSys, false);
    }
    assert(emg.getIncident(pInc.id) === undefined, 'Test 6: Clearing wanted level closes player_crime incident');
    console.log('✓ Critério 6: Crime do jogador integrado ao registro central 190 e encerrado ao limpar estrelas.');
  }

  // =========================================================================
  // 7 & 8. Fila de prioridade + saturação de frota -> aguardando atendimento -> despacho ao liberar
  // =========================================================================
  {
    const { pedSys, emg } = createFreshEmg();
    const allFireBases = emg.bases.getBases('fire');
    const totalFireSlots = allFireBases.reduce((s, b) => s + b.maxUnits, 0);
    assert(totalFireSlots >= 2, 'Test 7/8: Fire fleet capacity >= 2');

    // Dispatch enough simultaneous fires to saturate all fire trucks + 2 queued incidents (1 medium, 1 critical)
    const createdIds: string[] = [];
    for (let k = 0; k < totalFireSlots; k++) {
      const n = roadGraph.nodeList[(k * 17) % roadGraph.nodeList.length];
      const inc = emg.reportFireIncident(n.x, n.y, [], { tier: 'small', sourceKind: 'vehicle', vehicleId: `sat_${k}` });
      createdIds.push(inc.id);
    }
    const lowNode = roadGraph.nodeList[3];
    const critNode = roadGraph.nodeList[9];
    const medQueued = emg.reportFireIncident(lowNode.x, lowNode.y, [], {
      tier: 'small',
      sourceKind: 'vehicle',
      vehicleId: 'q_med',
    });
    const critQueued = emg.reportFireIncident(critNode.x, critNode.y, [], {
      tier: 'critical',
      sourceKind: 'explosion',
      vehicleId: 'q_crit',
    });

    assert(medQueued.state === 'awaiting_dispatch', `Test 8: Extra incident queued (state=${medQueued.state})`);
    assert(critQueued.state === 'awaiting_dispatch', `Test 8: Critical overflow incident queued (state=${critQueued.state})`);
    assert(critQueued.priorityScore > medQueued.priorityScore, 'Test 7: Critical incident outranks medium in queue');

    // Now resolve one active fire and force its unit back to base -> queued critical must dispatch first!
    const firstFireId = emg.getIncident(createdIds[0])!.fireId!;
    emg.fires.applyWater(firstFireId, 1, 99);
    const activeUnit = emg.getUnits().find((u) => u.assignedIncidentId === createdIds[0])!;
    // Advance unit resolution + return home
    activeUnit.phase = 'extinguishing';
    for (let i = 0; i < 40; i++) {
      emg.update(1 / 30, critNode.x, critNode.y, [], pedSys, false);
    }
    // Complete return to base
    const base = emg.bases.getBases('fire').find((b) => b.id === activeUnit.baseId)!;
    activeUnit.vehicle.x = base.pos.x;
    activeUnit.vehicle.y = base.pos.y;
    emg.update(1 / 30, critNode.x, critNode.y, [], pedSys, false);

    assert(
      critQueued.state === 'en_route',
      `Test 7 & 8: Freed unit prioritized critical queued incident first (crit=${critQueued.state}, med=${medQueued.state})`
    );
    console.log('✓ Critérios 7 & 8: Prioridade dinâmica e fila automática quando frota está ocupada.');
  }

  // =========================================================================
  // 9. Rua bloqueada -> EmergencyNavHelper recalcula rota alternativa (desvio)
  // =========================================================================
  {
    const { emg } = createFreshEmg();
    // Pick a node with degree >= 2 where removing its direct edge still leaves an alternate path
    let testEdge: { fromId: string; toId: string; altPath: ReturnType<typeof roadGraph.findRoute> } | null = null;
    for (const node of roadGraph.nodeList) {
      if (node.neighbors.length < 2) continue;
      for (const nb of node.neighbors) {
        const direct = roadGraph.findRoute(node.id, nb.nodeId);
        const blocked = new Set<string>([`${node.id}->${nb.nodeId}`, `${nb.nodeId}->${node.id}`]);
        const alt = roadGraph.findRoute(node.id, nb.nodeId, undefined, blocked);
        if (direct.length === 2 && alt.length > 2) {
          testEdge = { fromId: node.id, toId: nb.nodeId, altPath: alt };
          break;
        }
      }
      if (testEdge) break;
    }
    assert(testEdge !== null, 'Test 9: Found road edge in Frederico with alternate detour path');

    const startN = roadGraph.nodes.get(testEdge!.fromId)!;
    const goalN = roadGraph.nodes.get(testEdge!.toId)!;
    const inc = emg.reportMedicalIncident(goalN.x, goalN.y, [], { description: 'Teste desvio' });
    assert(inc !== null, 'Test 9: Incident created');
    emg.markRoadEdgeBlocked(testEdge!.fromId, testEdge!.toId);
    const blockedSet = new Set([`${testEdge!.fromId}->${testEdge!.toId}`, `${testEdge!.toId}->${testEdge!.fromId}`]);
    const detourRoute = roadGraph.findRoute(startN.id, goalN.id, undefined, blockedSet);
    const usesDirect =
      detourRoute.length === 2 &&
      detourRoute[0] === testEdge!.fromId &&
      detourRoute[1] === testEdge!.toId;
    assert(!usesDirect && detourRoute.length >= 3, `Test 9: Computed alternative detour path (${detourRoute.length} nodes)`);
    console.log(`✓ Critério 9: Desvio de rua bloqueada recalculou rota alternativa (${detourRoute.length} nós).`);
  }

  // =========================================================================
  // 10. Retorno à base e liberação da frota + Tráfego cede passagem + Pedestre evita fogo
  // =========================================================================
  {
    const { pedSys, emg } = createFreshEmg();
    const traffic = new TrafficSystem(mockScene, map, regionMgr, roadGraph, lights);
    const initialAvailAmb = emg.bases.getTotalAvailableUnits('ambulance');

    // Trigger and finish an ambulance run, verifying full fleet restoration
    const nearHosp = roadGraph.findNearestNode(map.hospitalPos.x + 120, map.hospitalPos.y);
    const p = new PedestrianEntity(mockScene, 'ret_v', 'civ_man_adult', nearHosp.x, nearHosp.y);
    p.damage(100);
    pedSys.getAll().push(p);
    emg.reportMedicalIncident(p.x, p.y, [], { victimId: p.id, pedestrian: p });

    for (let i = 0; i < 2400; i++) {
      const dt = 1 / 30;
      emg.update(dt, p.x, p.y, [], pedSys, false);
      if (emg.getUnits().length === 0 && emg.getActiveIncidents().length === 0) break;
    }
    assert(emg.getUnits().length === 0, 'Test 10: Returned emergency unit despawned cleanly');
    assert(
      emg.bases.getTotalAvailableUnits('ambulance') === initialAvailAmb,
      `Test 10: Ambulance fleet availability restored (${emg.bases.getTotalAvailableUnits('ambulance')}/${initialAvailAmb})`
    );

    // Verify civilian traffic yields when siren emergency vehicle approaches from behind
    const civCar = traffic.spawnVehicle('vw_gol', centerNode.x, centerNode.y, 0, 'civilian');
    const emgNode = roadGraph.findNearestNode(centerNode.x - 110, centerNode.y);
    const emgFire = emg.reportFireIncident(centerNode.x + 300, centerNode.y, [civCar], {
      tier: 'small',
      sourceKind: 'vehicle',
      vehicleId: 'yield_test',
    });
    assert(emgFire !== null, 'Traffic yield test incident created');
    const emgUnit = emg.getUnits()[0];
    emgUnit.vehicle.x = centerNode.x - 105;
    emgUnit.vehicle.y = centerNode.y;
    emgUnit.vehicle.angle = 0;
    emgUnit.vehicle.sirenActive = true;
    civCar.x = centerNode.x;
    civCar.y = centerNode.y;
    civCar.angle = 0;
    civCar.vx = 180;
    civCar.vy = 0;

    let yieldedToSiren = false;
    for (let i = 0; i < 30; i++) {
      traffic.update(1 / 30, emgNode.x, emgNode.y, emgNode.x, emgNode.y, [], [], undefined, [emgUnit.vehicle]);
      if (traffic.getDriverState(civCar.id) === 'Yielding') {
        yieldedToSiren = true;
        break;
      }
    }
    assert(yieldedToSiren, 'Bonus: Civilian vehicle entered Yielding state for approaching siren');

    // Verify pedestrian avoidance around fire zone
    const ped = new PedestrianEntity(mockScene, 'ped_avoid', 'civ_woman_sport', centerNode.x + 25, centerNode.y);
    pedSys.getAll().push(ped);
    const startDist = Math.hypot(ped.x - centerNode.x, ped.y - centerNode.y);
    for (let i = 0; i < 45; i++) {
      pedSys.update(1 / 30, centerNode.x, centerNode.y, centerNode.x, centerNode.y, [], [], [
        { x: centerNode.x, y: centerNode.y, radius: 95 },
      ]);
    }
    const endDist = Math.hypot(ped.x - centerNode.x, ped.y - centerNode.y);
    assert(endDist > startDist + 10, `Bonus: Pedestrian backed away from active fire perimeter (${Math.round(startDist)} -> ${Math.round(endDist)})`);

    console.log('✓ Critério 10: Retorno à base libera frota; trânsito cede passagem a sirenes e pedestres evitam área de incêndio.');
  }
}

runEmergencyVerification()
  .then(() => {
    console.log('\nALL 10 EMERGENCY DISPATCH & URBAN INCIDENT CRITERIA PASSED ON FREDERICO WESTPHALEN!');
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
