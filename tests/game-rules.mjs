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
  const source = readFileSync(join(output, 'src/game/GameScene.js'), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace('export class GameScene', 'class GameScene');
  const context = vm.createContext({ Phaser: { Scene: class {}, Math: {
    Linear: (a, b, t) => a + (b - a) * t,
    Clamp: (n, lo, hi) => Math.min(hi, Math.max(lo, n)),
  } } });
  const yardSource = readFileSync(join(output, 'src/game/yard.js'), 'utf8').replaceAll('export ', '');
  vm.runInContext(`${yardSource}\nglobalThis.yards = { getYard, laneAt, destinations };`, context);
  Object.assign(context, context.yards);
  context.getSelection = () => ({ city: "moscow", station: 0 });
  vm.runInContext(`${source}\nglobalThis.Scene = GameScene`, context);
  const scene = Object.create(context.Scene.prototype);
  const view = { setVisible() { return this; }, setPosition() { return this; } };
  Object.assign(scene, {
    active: true, paused: false, elapsed: 0, collisionUntil: 0, phase: 1,
    score: 0, mistakes: 0, wagon: null, nextWagonAt: 999999,
    yard: context.getYard({ city: "moscow", station: 0 }), settings: [false, false], selectedSwitch: 0,
    routeStatus: {}, trainStatus: {}, wagonView: view, pauseButton: { focus() {} },
    updateClock() {}, updateEffects() {}, drawSelectedRoute() {},
    updateScore() {}, setFeedback() {}, appendEvent() {}, syncShiftControls() {}, drawBoard() {},
  });
  scene.paused = true;
  scene.update(0, 1000);
  assert.equal(scene.elapsed, 0, 'Pause must stop game time');
  scene.selectRoute(true);
  assert.equal(scene.settings[0], false, 'Pause must block route changes');
  scene.paused = false;
  scene.selectRoute(true);
  assert.equal(scene.settings[0], true, 'Route must change while playing');

  const wagon = { number: '801', destination: 0, settings: [false, false], locked: [false, false], startedAt: 0, travelMs: 3800 };
  scene.elapsed = 2000;
  scene.moveWagon(wagon);
  assert.equal(wagon.locked[0], true);
  assert.equal(wagon.settings[0], true);
  scene.settings[0] = false;
  scene.elapsed = 2100;
  scene.moveWagon(wagon);
  assert.equal(wagon.settings[0], true, 'A passed switch must keep its setting');

  for (const city of ['moscow', 'petersburg', 'vladivostok']) {
    for (let station = 0; station < 3; station++) {
      const yard = context.getYard({ city, station });
      assert.ok(yard.switches.length >= 2 && yard.switches.length <= 4);
      const actual = new Set();
      for (let mask = 0; mask < 2 ** yard.switches.length; mask++) {
        const settings = yard.switches.map((_, i) => Boolean(mask & (1 << i)));
        actual.add(context.laneAt(yard, settings, 870).lane);
      }
      assert.deepEqual([...actual].sort(), [...context.destinations(yard)].sort());
      assert.equal(actual.size, yard.lanes.length, `${city} ${station}: every track must be reachable`);
    }
  }
  scene.settings = [true, false];
  let scoreAtEnd;
  scene.wagonView.setVisible = function () { return this; };
  scene.endShift = completed => { scoreAtEnd = scene.score; assert.equal(completed, true); };
  scene.elapsed = 239999;
  scene.wagon = { ...wagon, destination: 0, settings: [true, false], locked: [true, true], startedAt: 236200 };
  scene.update(0, 1);
  assert.equal(scene.elapsed, 240000);
  assert.equal(scoreAtEnd, 1, 'The last delivery must count before the shift ends');
  scene.elapsed = 239900;
  scene.wagon = null;
  scene.spawnWagon();
  assert.equal(scene.wagon, null, 'Do not spawn a train that cannot finish');
  assert.equal(scene.nextWagonAt, 240000);

  scene.instructions = { open: false, showModal() { this.open = true; } };
  scene.instructionStart = {};
  scene.elapsed = 12345;
  scene.showInstructions(false);
  assert.equal(scene.paused, true, 'Help must pause an active shift');
  assert.equal(scene.resumeAfterHelp, true);
  scene.update(0, 1000);
  assert.equal(scene.elapsed, 12345);
  scene.instructions.open = false;
  scene.showInstructions(false);
  assert.equal(scene.resumeAfterHelp, false, 'Help opened on pause must preserve pause');
  let acceptMap, cancelMap;
  context.showMapPicker = (accept, cancel) => { acceptMap = accept; cancelMap = cancel; };
  scene.paused = false;
  scene.chooseMap();
  assert.equal(scene.paused, true, 'Map selection must freeze an active shift');
  scene.update(0, 1000);
  assert.equal(scene.elapsed, 12345);
  cancelMap();
  assert.equal(scene.paused, false, 'Cancel must resume a previously running shift');
  scene.paused = true;
  scene.chooseMap();
  cancelMap();
  assert.equal(scene.paused, true, 'Cancel must keep a previously paused shift paused');
  scene.instructions.open = false;
  scene.chooseMap();
  acceptMap();
  assert.equal(scene.instructions.open, true, 'A selected map must lead to instructions');
  assert.equal(scene.pendingStart, true, 'A selected map must prepare a new shift');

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
  console.log('PASS: pause, keyboard routes, route lock, timer boundary, late spawn, help, map cancellation and geographic projection');
} finally {
  rmSync(output, { recursive: true, force: true });
}
