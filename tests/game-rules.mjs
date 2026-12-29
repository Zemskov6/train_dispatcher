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
  vm.runInContext(`${source}\nglobalThis.Scene = GameScene`, context);
  const scene = Object.create(context.Scene.prototype);
  const view = { setVisible() { return this; }, setPosition() { return this; } };
  Object.assign(scene, {
    active: true, paused: false, elapsed: 0, collisionUntil: 0, phase: 1,
    score: 0, mistakes: 0, wagon: null, nextWagonAt: 999999, selectedRoute: 0,
    routeStatus: {}, trainStatus: {}, wagonView: view, pauseButton: { focus() {} },
    updateClock() {}, updateEffects() {}, drawSelectedRoute() {},
    updateScore() {}, setFeedback() {}, appendEvent() {}, syncShiftControls() {},
  });
  scene.paused = true;
  scene.update(0, 1000);
  assert.equal(scene.elapsed, 0, 'Pause must stop game time');
  scene.selectRoute(1);
  assert.equal(scene.selectedRoute, 0, 'Pause must block route changes');
  scene.paused = false;
  scene.selectRoute(1);
  assert.equal(scene.selectedRoute, 1, 'Route must change while playing');

  const wagon = { number: '801', destination: 1, route: null, startedAt: 0, travelMs: 3800 };
  scene.elapsed = 2000;
  scene.moveWagon(wagon);
  assert.equal(wagon.route, 1);
  scene.selectedRoute = 0;
  scene.elapsed = 2100;
  scene.moveWagon(wagon);
  assert.equal(wagon.route, 1, 'A train past the switch must keep its route');

  let scoreAtEnd;
  scene.endShift = completed => { scoreAtEnd = scene.score; assert.equal(completed, true); };
  scene.elapsed = 239999;
  scene.wagon = { ...wagon, route: 1, startedAt: 236200 };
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
  console.log('PASS: pause, keyboard routes, route lock, timer boundary, late spawn, help, map cancellation and geographic projection');
} finally {
  rmSync(output, { recursive: true, force: true });
}
