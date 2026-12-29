// Run with npm test. Compile the real scene; replace only rendering and DOM output.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';

const output = mkdtempSync(join(tmpdir(), 'dispatcher-test-'));
try {
  execFileSync('npm', ['exec', '--', 'tsc', '--noEmit', 'false', '--outDir', output], { stdio: 'pipe' });
  const context = vm.createContext({ Phaser: { Scene: class {}, Math: {
    Linear: (a, b, t) => a + (b - a) * t,
  } }, track() {}, Math });
  const yardSource = readFileSync(join(output, 'src/game/yard.js'), 'utf8').replaceAll('export ', '');
  const rulesSource = readFileSync(join(output, 'src/game/shiftRules.js'), 'utf8').replaceAll('export ', '');
  vm.runInContext(yardSource + '\n' + rulesSource + '\nglobalThis.yards = { getYard, laneAt, destinations }; globalThis.rules = { SHIFT_MS, SHIFT_STAGES, MAX_ACTIVE_TRAINS, stageAt, canSpawn, MAX_REPUTATION, BONUS_EVERY, MAX_BONUSES, SLOW_MS, SLOW_FACTOR, nextReputation };', context);
  Object.assign(context, context.yards, context.rules);
  const source = readFileSync(join(output, 'src/game/GameScene.js'), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace('export class GameScene', 'class GameScene');
  vm.runInContext(source + '\nglobalThis.Scene = GameScene', context);
  const scene = Object.create(context.Scene.prototype);
  const chain = new Proxy({}, { get: (_, key) => key === 'destroy' ? () => {} : () => chain });
  const phases = new Set();
  let finished = 0, peak = 0;
  Object.assign(scene, {
    active: true, paused: false, elapsed: 0, collisionUntil: 0, phase: 0, phaseNoticeUntil: 0,
    score: 0, mistakes: 0, reputation: 100, bonuses: 0, slowRemaining: 0, reputationLabel: {}, bonusButton: {}, bonusStatus: {}, wagons: [], occupiedUntil: new Map(), nextWagonAt: 0,
    trainCount: 0, destinationStreak: 0, lastDestination: -1,
    yard: context.getYard({ city: 'moscow', station: 0 }), settings: [false, false], selectedSwitch: 0,
    add: { graphics: () => chain, text: () => chain, container: () => ({ ...{}, setPosition() { return this; }, destroy() {} }) },
    trainStatus: {}, routeStatus: {}, phaseNotice: {}, shiftSummary: {}, pauseButton: { focus() {} }, startButton: { focus() {} },
    playfield: { removeAttribute() {}, setAttribute() {} },
    updateClock() {}, updateStageProgress() {}, updatePhaseLabel() {}, updateScore() {}, setFeedback() {},
    appendEvent() {}, syncShiftControls() {}, drawSelectedRoute() {}, drawBoard() {}, updateEffects() {},
  });
  assert.equal(context.SHIFT_MS, 720000);
  for (const [i, stage] of context.SHIFT_STAGES.entries()) {
    assert.equal(context.stageAt(stage.at), i);
    if (i) assert.equal(context.stageAt(stage.at - 1), i - 1);
    assert.equal(context.canSpawn(stage.at, stage.capacity), false);
  }
  assert.equal(context.canSpawn(context.SHIFT_MS - 1, 0), false);
  scene.paused = true;
  scene.update(0, 1000);
  assert.equal(scene.elapsed, 0);
  scene.selectRoute(true);
  assert.equal(scene.settings[0], false);
  scene.paused = false;
  scene.selectRoute(true);
  assert.equal(scene.settings[0], true);
  for (const city of ['moscow', 'petersburg', 'vladivostok']) {
    for (let station = 0; station < 3; station++) {
      scene.yard = context.getYard({ city, station });
      scene.settings = scene.yard.switches.map(() => false);
      for (const [index, sw] of scene.yard.switches.entries()) {
        scene.selectedSwitch = index;
        scene.selectVerticalRoute(true);
        assert.equal(scene.settings[index], scene.yard.lanes[sw.to] < scene.yard.lanes[sw.from]);
        scene.selectVerticalRoute(false);
        assert.equal(scene.settings[index], scene.yard.lanes[sw.to] > scene.yard.lanes[sw.from]);
      }
    }
  }
  scene.yard = context.getYard({ city: 'moscow', station: 0 });
  scene.settings = [true, false]; scene.selectedSwitch = 0;
  const wagon = { number: '801', destination: 0, settings: [false, false], locked: [false, false], startedAt: 0, travelMs: 3800, travelledMs: 2000, view: chain };
  scene.elapsed = 2000;
  scene.moveWagon(wagon);
  assert.equal(wagon.locked[0], true);
  scene.settings[0] = false;
  scene.elapsed = 2100;
  wagon.travelledMs = 2100;
  scene.moveWagon(wagon);
  assert.equal(wagon.settings[0], true, 'Passed switch keeps its setting');
  scene.elapsed = 0;
  const endShift = scene.endShift.bind(scene);
  scene.endShift = () => { finished++; endShift(); };
  for (let t = 0; t < context.SHIFT_MS; t += 50) {
    // Choose a reachable route for the nearest approaching train.
    const next = scene.wagons[0];
    if (next) {
      for (let mask = 0; mask < 2 ** scene.yard.switches.length; mask++) {
        const settings = scene.yard.switches.map((_, i) => Boolean(mask & (1 << i)));
        if (context.laneAt(scene.yard, settings, 870).lane === next.destination) {
          scene.settings = settings;
          break;
        }
      }
    }
    scene.reputation = 100; // Isolate progression from the failure condition.
    scene.update(t, 50);
    phases.add(scene.phase);
    peak = Math.max(peak, scene.wagons.length);
    assert.ok(scene.wagons.length <= context.MAX_ACTIVE_TRAINS);
  }
  assert.equal(finished, 1);
  assert.equal(scene.active, false);
  assert.equal(scene.elapsed, context.SHIFT_MS);
  assert.equal(phases.size, 5);
  assert.ok(peak >= 2 && scene.score > 0);
  assert.equal(scene.wagons.length, 0);
  assert.equal(scene.occupiedUntil.size, 0);
  scene.active = true; scene.phase = 4; scene.elapsed = context.SHIFT_MS - 1;
  scene.spawnWagon();
  assert.equal(scene.wagons.length, 0, 'No late trains');
  for (const city of ['moscow', 'petersburg', 'vladivostok']) {
    for (let station = 0; station < 3; station++) {
      const yard = context.getYard({ city, station });
      const actual = new Set();
      for (let mask = 0; mask < 2 ** yard.switches.length; mask++) {
        const settings = yard.switches.map((_, i) => Boolean(mask & (1 << i)));
        actual.add(context.laneAt(yard, settings, 870).lane);
      }
      assert.equal(actual.size, yard.lanes.length);
    }
  }

  // A correct arrival occupies its platform; a second arrival there is a collision.
  scene.active = true; scene.elapsed = 10000; scene.score = 0; scene.mistakes = 0;
  const arrival = { number: '999', destination: scene.yard.entry, settings: [false, false], view: chain };
  scene.wagons = [arrival];
  scene.resolveWagon(arrival);
  assert.equal(scene.score, 1);
  assert.ok(scene.occupiedUntil.has(scene.yard.entry));
  scene.wagons = [arrival];
  scene.resolveWagon(arrival);
  assert.equal(scene.mistakes, 1);
  assert.equal(scene.active, true, 'A nonfatal collision does not end a shift');
  scene.update(0, 3201);
  assert.equal(scene.occupiedUntil.has(scene.yard.entry), false);

  assert.equal(context.nextReputation(99, true), 100);
  assert.equal(context.nextReputation(10, false), 0);
  scene.bonuses = 1; scene.slowRemaining = 0; scene.paused = false;
  scene.activateBonus();
  assert.equal(scene.bonuses, 0);
  assert.equal(scene.slowRemaining, 30000);
  const moving = { ...wagon, travelledMs: 0, travelMs: 100000, view: chain };
  scene.wagons = [moving];
  scene.update(0, 1000);
  assert.equal(moving.travelledMs, 600);
  scene.paused = true;
  scene.update(0, 1000);
  assert.equal(scene.slowRemaining, 29000);
  scene.paused = false; scene.wagons = []; scene.reputation = 25;
  scene.resolveWagon({ ...arrival, destination: -1 });
  assert.equal(scene.reputation, 0);
  assert.equal(scene.active, false, 'Zero reputation ends the shift');
  scene.active = true; scene.reputation = 100; scene.score = 4;
  scene.occupiedUntil.clear();
  scene.resolveWagon(arrival);
  assert.equal(scene.bonuses, 1, 'Every fifth delivery awards a charge');

  scene.instructions = { open: false, showModal() { this.open = true; } };
  scene.instructionStart = {};
  scene.showInstructions(false);
  assert.equal(scene.paused, true);
  assert.equal(scene.resumeAfterHelp, true);
  const frozen = scene.elapsed;
  scene.update(0, 1000);
  assert.equal(scene.elapsed, frozen);
  scene.instructions.open = false;
  scene.showInstructions(false);
  assert.equal(scene.resumeAfterHelp, false);
  context.getSelection = () => ({ city: 'moscow', station: 0 });
  let acceptMap, cancelMap;
  context.showMapPicker = (accept, cancel) => { acceptMap = accept; cancelMap = cancel; };
  scene.paused = false;
  scene.chooseMap();
  assert.equal(scene.paused, true);
  cancelMap();
  assert.equal(scene.paused, false);
  scene.instructions.open = false;
  scene.chooseMap();
  acceptMap();
  assert.equal(scene.pendingStart, true);

  const maps = vm.createContext({ raw: readFileSync('src/maps/geography.json', 'utf8') });
  const cities = readFileSync(join(output, 'src/maps/cities.js'), 'utf8').replaceAll('export ', '');
  const geo = readFileSync(join(output, 'src/maps/geography.js'), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replaceAll('export ', '');
  vm.runInContext(`${cities}\n${geo}\nglobalThis.cities = CITIES; globalThis.project = projection`, maps);
  assert.equal(Object.keys(maps.cities).length, 3);
  for (const city of Object.values(maps.cities)) {
    assert.equal(city.stations.length, 3);
    const locations = city.stations.map(s => [s.lon, s.lat]);
    const project = maps.project(locations, 760, 400);
    for (const location of locations) {
      const [x, y] = project(location);
      assert.ok(Number.isFinite(x) && x >= 36 - 1e-6 && x <= 724 + 1e-6);
      assert.ok(Number.isFinite(y) && y >= 36 - 1e-6 && y <= 364 + 1e-6);
    }
    const north = [...locations[0]]; north[1] += .01;
    assert.ok(project(north)[1] < project(locations[0])[1], 'North must stay up');
  }
  for (const city of Object.values(maps.cities)) {
    for (const station of city.stations) {
      const image = readFileSync(`src/maps/yard-maps/${station.kind}.svg`, 'utf8');
      assert.ok(image.includes('viewBox="0 -110 960 570"') && image.includes('<path'),
        `Missing geographic map for ${station.name}`);
    }
  }
  const handlers = {}, attributes = {};
  const svg = {
    addEventListener(name, fn) { handlers[name] = fn; },
    setAttribute(name, value) { attributes[name] = value; },
    getScreenCTM() { return null; }, setPointerCapture() {},
  };
  const navContext = vm.createContext({ DOMPoint: class { constructor(x, y) { this.x = x; this.y = y; } } });
  const navSource = readFileSync(join(output, 'src/maps/mapNavigation.js'), 'utf8').replaceAll('export ', '');
  vm.runInContext(`${navSource}\nglobalThis.makeNavigation = mapNavigation`, navContext);
  const nav = navContext.makeNavigation(svg);
  handlers.pointerdown({ button: 0, pointerId: 1, clientX: 100, clientY: 100 });
  handlers.pointermove({ pointerId: 1, clientX: 140, clientY: 100 });
  assert.equal(attributes.viewBox.split(' ')[0], '-40', 'Overview must also be draggable');
  handlers.pointerup();
  nav.reset();
  nav.zoom(2);
  assert.notEqual(attributes.viewBox, '0 0 760 400');
  handlers.pointerdown({ button: 0, pointerId: 1, clientX: 100, clientY: 100 });
  handlers.pointermove({ pointerId: 1, clientX: 140, clientY: 100 });
  assert.equal(attributes.viewBox.split(' ')[0], '150', 'Dragging must pan the zoomed map');
  handlers.pointerup();
  nav.reset();
  assert.equal(attributes.viewBox, '0 0 760 400');
  console.log('PASS: 12-minute simulated shift, five stages, bounded trains, pause, route locking, yard reachability and maps');
} finally {
  rmSync(output, { recursive: true, force: true });
}
