import Phaser from 'phaser';
import { track } from '../analytics';
import { showMapPicker, updateLocation, getSelection } from '../maps/mapPicker';
import { getYard, laneAt, destinations, SWITCH_LENGTH, type Yard } from './yard';

const GAME_RULES = {
  shiftMs: 240_000,
  maxMistakes: 3,
  firstTravelMs: 7000,
  lastTravelMs: 4800,
  wagonGapMs: 900,
  phaseTwoScore: 10,
  phaseTwoSpeed: 1.35,
  phaseTwoGapMs: 350,
};

const PHASE_NOTICE_MS = 2400;
const COLLISION_NOTICE_MS = 550;
const LOG_LIMIT = 40;
const SIGNAL_GREEN = 0x146b49;
const SIGNAL_RED = 0xb3261e;
const ROUTE_COLOR = 0x1a54c8;
const FIELD_COLOR = 0xe6eaed;

const WAGON_START_X = 75;
const WAGON_END_X = 870;
interface Wagon {
  number: string;
  destination: number;
  settings: boolean[];
  locked: boolean[];
  startedAt: number;
  travelMs: number;
}

export class GameScene extends Phaser.Scene {
  private readonly startButton = document.querySelector<HTMLButtonElement>('#start')!;
  private readonly instructions = document.querySelector<HTMLDialogElement>('#instructions')!;
  private readonly instructionStart = document.querySelector<HTMLButtonElement>('#instruction-start')!;
  private pendingStart = true;
  private resumeAfterHelp = false;
  private readonly scoreLabel = document.querySelector<HTMLElement>('#score')!;
  private readonly passedLabel = document.querySelector<HTMLElement>('#passed')!;
  private readonly livesLabel = document.querySelector<HTMLElement>('#lives')!;
  private readonly timerLabel = document.querySelector<HTMLElement>('#timer')!;
  private readonly pauseButton = document.querySelector<HTMLButtonElement>('#pause')!;
  private readonly pauseIndicator = document.querySelector<HTMLElement>('#pause-indicator')!;
  private readonly phaseLabel = document.querySelector<HTMLElement>('#phase')!;
  private readonly phaseProgress = document.querySelector<HTMLElement>('#phase-progress')!;
  private readonly phaseProgressFill = document.querySelector<HTMLElement>('#phase-progress-fill')!;
  private readonly phaseProgressLabel = document.querySelector<HTMLElement>('#phase-progress-label')!;
  private readonly phaseHint = document.querySelector<HTMLElement>('#phase-hint')!;
  private readonly feedback = document.querySelector<HTMLElement>('#feedback')!;

  private readonly routeStatus = document.querySelector<HTMLElement>('#route-status')!;
  private readonly phaseNotice = document.querySelector<HTMLElement>('#phase-notice')!;
  private readonly trainStatus = document.querySelector<HTMLElement>('#train-status')!;
  private readonly switchState = document.querySelector<HTMLElement>('#switch-state')!;
  private readonly eventLog = document.querySelector<HTMLOListElement>('#event-log')!;
  private readonly playfield = document.querySelector<HTMLElement>('.playfield')!;
  private readonly shiftSummary = document.querySelector<HTMLElement>('#shift-summary')!;
  private collisionUntil = 0;
  private phaseNoticeUntil = 0;
  private trainCount = 0;

  private signal!: Phaser.GameObjects.Graphics;
  private wagonArt!: Phaser.GameObjects.Graphics;
  private wagonView!: Phaser.GameObjects.Container;
  private trainPlate!: Phaser.GameObjects.Text;
  private board!: Phaser.GameObjects.Container;
  private yard: Yard = getYard(getSelection());
  private settings: boolean[] = [];
  private selectedSwitch = 0;
  private lastDestination = -1;
  private active = false;
  private paused = false;
  private phase: 1 | 2 = 1;
  private elapsed = 0;
  private nextWagonAt = 0;
  private wagon: Wagon | null = null;
  private destinationStreak = 0;
  private score = 0;
  private mistakes = 0;

  constructor() {
    super('GameScene');
  }

  create(): void {
    // Render at twice the logical size for crisp rails and labels on large screens.
    this.cameras.main.setOrigin(0, 0).setZoom(2);
    this.drawBoard();
    this.signal = this.add.graphics();
    this.wagonArt = this.add.graphics();
    this.drawTrain();
    this.trainPlate = this.add.text(0, -38, '', {
      fontFamily: 'monospace',
      fontSize: '20px',
      resolution: 2,
      color: '#12202c',
    }).setOrigin(0.5, 1);
    this.wagonView = this.add.container(0, 0, [this.wagonArt, this.trainPlate]).setVisible(false);

    const events = new AbortController();
    const options = { signal: events.signal };
    this.startButton.addEventListener('click', () => this.showInstructions(true), options);
    document.querySelector('#choose-map')!.addEventListener('click', () => this.chooseMap(), options);
    document.querySelector('#help')!.addEventListener('click', () => this.showInstructions(false), options);
    this.instructions.addEventListener('cancel', (event) => {
      if (this.pendingStart) event.preventDefault();
    }, options);
    this.instructions.addEventListener('close', () => {
      if (this.pendingStart && this.instructions.returnValue === 'start') this.startShift();
      else if (this.resumeAfterHelp) this.togglePause();
      this.resumeAfterHelp = false;
    }, options);
    this.pauseButton.addEventListener('click', () => this.togglePause(), options);
    document.addEventListener('keydown', (event) => {
      if (this.instructions.open || document.querySelector<HTMLDialogElement>('#map-picker')!.open || !this.active || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
      if (/^[1-4]$/.test(event.key)) {
        const index = Number(event.key) - 1;
        if (index < this.yard.switches.length && !this.paused) {
          this.selectedSwitch = index;
          this.drawSelectedRoute();
        }
      }
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault();
        this.selectRoute(event.key === 'ArrowDown');
      }
      if (event.code === 'KeyP' || event.key === 'Escape') {
        event.preventDefault();
        this.togglePause();
      }
    }, options);
    const resize = new ResizeObserver(() => this.scale.refresh());
    resize.observe(document.querySelector('#game')!);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => { events.abort(); resize.disconnect(); });
    this.syncShiftControls();
    this.updateClock();
    this.drawSelectedRoute();
    updateLocation();
    this.chooseMap();
  }

  private chooseMap(): void {
    const resume = this.active && !this.paused;
    if (resume) this.togglePause();
    showMapPicker(() => {
      this.yard = getYard(getSelection());
      this.settings = this.yard.switches.map(() => false);
      this.selectedSwitch = 0;
      this.drawBoard();
      this.drawSelectedRoute();
      this.showInstructions(true);
    }, () => {
      if (resume) this.togglePause();
    });
  }

  private showInstructions(start: boolean): void {
    if (this.instructions.open) return;
    this.pendingStart = start || !this.active;
    this.resumeAfterHelp = this.active && !this.paused;
    if (this.resumeAfterHelp) this.togglePause();
    // A restart starts a fresh shift, so it must not resume the old one on close.
    if (this.pendingStart) this.resumeAfterHelp = false;
    this.instructionStart.textContent = this.pendingStart ? 'Понятно, начать смену →' : 'Вернуться к смене →';
    this.instructions.returnValue = '';
    this.instructions.showModal();
  }

  update(_time: number, delta: number): void {
    if (!this.active && this.collisionUntil) {
      this.collisionUntil = Math.max(0, this.collisionUntil - delta);
      this.playfield.toggleAttribute('data-collision', this.collisionUntil > 0);
    }
    if (!this.active || this.paused) return;

    this.elapsed = Math.min(GAME_RULES.shiftMs, this.elapsed + delta);
    this.updateClock();

    if (this.wagon) this.moveWagon(this.wagon);
    if (!this.active) return;
    this.updateEffects();

    if (this.elapsed >= GAME_RULES.shiftMs) {
      this.endShift(true);
    } else if (!this.wagon && this.elapsed >= this.nextWagonAt) {
      this.spawnWagon();
    }
  }

  private startShift(): void {
    this.startButton.textContent = 'Начать заново';
    this.active = true;
    this.paused = false;
    this.elapsed = 0;
    this.nextWagonAt = 0;
    this.score = 0;
    this.mistakes = 0;
    this.trainCount = 0;
    this.wagon = null;
    this.wagonView.setVisible(false);
    this.lastDestination = -1;
    this.destinationStreak = 0;
    this.phase = 1;
    this.collisionUntil = 0;
    this.phaseNoticeUntil = 0;
    this.playfield.removeAttribute('data-collision');
    this.phaseNotice.hidden = true;
    this.eventLog.replaceChildren();
    this.appendEvent('Смена открыта');
    this.shiftSummary.hidden = true;
    this.trainStatus.textContent = 'Ожидание поезда';
    this.routeStatus.textContent = 'Стрелка № 01 · нормальное положение';
    this.updatePhaseLabel();
    this.updateScore();
    this.updateClock();
    this.setFeedback('Первый поезд на подходе.');
    this.syncShiftControls();
    this.settings = this.yard.switches.map(() => false);
    this.selectedSwitch = 0;
    this.drawSelectedRoute();
    this.pauseButton.focus({ preventScroll: true });

    const runId = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    track('game_start', { run_id: runId });
  }

  private togglePause(): void {
    if (!this.active) return;

    this.paused = !this.paused;
    this.appendEvent(this.paused ? 'Пауза' : 'Движение возобновлено');
    this.syncShiftControls();
    if (this.paused) this.pauseButton.focus({ preventScroll: true });
  }

  private selectRoute(divert: boolean): void {
    if (!this.active || this.paused || this.settings[this.selectedSwitch] === divert) return;
    this.settings[this.selectedSwitch] = divert;
    this.drawSelectedRoute();
    this.appendEvent(`Стрелка ${this.selectedSwitch + 1} · ${divert ? 'ответвление' : 'прямо'}`);
  }

  private drawSelectedRoute(): void {
    const index = this.selectedSwitch;
    this.switchState.textContent = `№ ${index + 1} · ${this.settings[index] ? 'Ответвление' : 'Прямо'}`;
    this.signal.clear();
    this.signal.lineStyle(3, ROUTE_COLOR, .9);
    this.trace(this.signal, this.settings);
    this.yard.switches.forEach((sw, i) => {
      this.signal.fillStyle(i === index ? ROUTE_COLOR : FIELD_COLOR).fillCircle(sw.x, this.yard.lanes[sw.from], 8);
      this.signal.lineStyle(2, ROUTE_COLOR).strokeCircle(sw.x, this.yard.lanes[sw.from], 8);
    });
    this.yard.lanes.forEach((y, i) => {
      const occupied = this.wagon !== null && this.wagon.destination !== i;
      this.signal.fillStyle(occupied ? SIGNAL_RED : SIGNAL_GREEN).fillCircle(920, y, 7);
      if (occupied) this.drawStandingWagon(y);
    });
  }

  private trace(graphics: Phaser.GameObjects.Graphics, settings: boolean[]): void {
    graphics.beginPath();
    graphics.moveTo(48, this.yard.lanes[this.yard.entry]);
    for (let x = 52; x < 888; x += 4) graphics.lineTo(x, laneAt(this.yard, settings, x).y);
    graphics.lineTo(888, laneAt(this.yard, settings, 888).y);
    graphics.strokePath();
  }

  private spawnWagon(): void {
    const speed = this.phase === 2 ? GAME_RULES.phaseTwoSpeed : 1;
    const travelMs = Phaser.Math.Linear(GAME_RULES.firstTravelMs, GAME_RULES.lastTravelMs, this.elapsed / GAME_RULES.shiftMs) / speed;
    if (this.elapsed + travelMs > GAME_RULES.shiftMs) {
      this.nextWagonAt = GAME_RULES.shiftMs;
      return;
    }

    const options = destinations(this.yard);
    const choices = this.destinationStreak === 2 ? options.filter(n => n !== this.lastDestination) : options;
    const destination = choices[Math.floor(Math.random() * choices.length)];
    this.destinationStreak = destination === this.lastDestination ? this.destinationStreak + 1 : 1;
    this.lastDestination = destination;
    const number = String(801 + this.trainCount++);
    this.wagon = { number, destination, settings: [...this.settings], locked: this.yard.switches.map(() => false), startedAt: this.elapsed, travelMs };
    const path = `Путь ${destination + 1}`;
    this.routeStatus.textContent = 'Переведи стрелку до проезда поезда';
    this.trainStatus.textContent = `Поезд № ${number} → ${path}`;
    this.trainPlate.setText(`№ ${number} → ${destination + 1}`);
    this.appendEvent(`Прибытие № ${number} · ${path}`);
    this.drawSelectedRoute();
    this.wagonView.setPosition(WAGON_START_X, this.yard.lanes[this.yard.entry]).setVisible(true);
  }

  private moveWagon(wagon: Wagon): void {
    const progress = Math.min(1, (this.elapsed - wagon.startedAt) / wagon.travelMs);
    const x = Phaser.Math.Linear(WAGON_START_X, WAGON_END_X, progress);

    this.yard.switches.forEach((sw, i) => {
      if (!wagon.locked[i]) {
        wagon.settings[i] = this.settings[i];
        if (x >= sw.x) wagon.locked[i] = true;
      }
    });
    const { y } = laneAt(this.yard, wagon.settings, x);
    this.wagonView.setPosition(x, y);

    if (progress === 1) this.resolveWagon(wagon);
  }

  private resolveWagon(wagon: Wagon): void {
    this.wagon = null;
    this.routeStatus.textContent = 'Ожидание маршрута';
    this.trainStatus.textContent = 'Подход свободен';
    this.wagonView.setVisible(false);
    this.drawSelectedRoute();

    if (laneAt(this.yard, wagon.settings, WAGON_END_X).lane === wagon.destination) {
      this.score += 1;
      this.setFeedback(`Поезд № ${wagon.number} пропущен · +1`, 'good');
      this.appendEvent(`№ ${wagon.number} пропущен · +1`, 'good');
      if (this.phase === 1 && this.score >= GAME_RULES.phaseTwoScore) this.enterPhaseTwo();
    } else {
      this.mistakes += 1;
      const path = `Путь ${laneAt(this.yard, wagon.settings, WAGON_END_X).lane + 1}`;
      const message = `Столкновение № ${wagon.number} · ${path}`;
      this.setFeedback(message, 'bad');
      this.appendEvent(message, 'bad');
      this.collisionUntil = this.elapsed + COLLISION_NOTICE_MS;
      this.playfield.setAttribute('data-collision', '');
    }

    this.nextWagonAt = this.elapsed + (this.phase === 2 ? GAME_RULES.phaseTwoGapMs : GAME_RULES.wagonGapMs);
    this.updateScore();
    if (this.mistakes >= GAME_RULES.maxMistakes) this.endShift(false);
  }

  private endShift(completed: boolean): void {
    this.active = false;
    this.collisionUntil = Math.max(0, this.collisionUntil - this.elapsed);
    this.phaseNotice.hidden = true;
    this.routeStatus.textContent = 'Смена окончена';
    this.trainStatus.textContent = 'Движение завершено';
    this.wagon = null;
    this.wagonView.setVisible(false);
    this.drawSelectedRoute();
    const result = completed ? 'Смена завершена' : 'Смена прервана после трёх столкновений';
    this.appendEvent(result, completed ? 'good' : 'bad');
    this.setFeedback('');
    this.shiftSummary.textContent = `${result} · Пропущено ${this.score} · Столкновения ${this.mistakes} / ${GAME_RULES.maxMistakes}`;
    this.shiftSummary.hidden = false;
    this.syncShiftControls();
    this.startButton.focus();
  }

  private syncShiftControls(): void {
    this.pauseButton.hidden = !this.active;
    this.pauseIndicator.hidden = !this.paused;
    this.pauseButton.textContent = this.paused ? 'Продолжить' : 'Пауза · P / Esc';
  }

  private enterPhaseTwo(): void {
    this.phase = 2;
    this.phaseNoticeUntil = this.elapsed + PHASE_NOTICE_MS;
    this.appendEvent('Фаза 2 · ускоренный пропуск', 'attention');
    this.updatePhaseLabel();
  }

  private updateEffects(): void {
    this.phaseNotice.hidden = this.elapsed >= this.phaseNoticeUntil;
    if (this.collisionUntil && this.elapsed >= this.collisionUntil) {
      this.collisionUntil = 0;
      this.playfield.removeAttribute('data-collision');
    }
  }

  private appendEvent(message: string, tone = ''): void {
    const row = document.createElement('li');
    const time = document.createElement('time');
    time.textContent = this.formatClock(Math.floor(this.elapsed / 1000));
    const content = document.createElement('span');
    content.textContent = message;
    row.dataset.tone = tone;
    row.append(time, content);
    this.eventLog.prepend(row);
    if (this.eventLog.childElementCount > LOG_LIMIT) this.eventLog.lastElementChild?.remove();
  }

  private updatePhaseLabel(): void {
    this.phaseLabel.textContent = `ФАЗА ${this.phase}`;
    this.phaseLabel.dataset.phase = String(this.phase);
  }

  private updateScore(): void {
    const score = String(this.score).padStart(2, '0');
    this.scoreLabel.textContent = score;
    this.passedLabel.textContent = score;
    this.livesLabel.textContent = `${String(this.mistakes).padStart(2, '0')} / ${String(GAME_RULES.maxMistakes).padStart(2, '0')}`;
    this.livesLabel.toggleAttribute('data-has-errors', this.mistakes > 0);
    const progress = Math.min(this.score, GAME_RULES.phaseTwoScore);
    this.phaseProgressFill.style.width = `${progress / GAME_RULES.phaseTwoScore * 100}%`;
    this.phaseProgress.setAttribute('aria-valuenow', String(progress));
    this.phaseProgress.setAttribute('aria-valuemax', String(GAME_RULES.phaseTwoScore));
    this.phaseProgressLabel.textContent = `${String(progress).padStart(2, '0')} / ${GAME_RULES.phaseTwoScore}`;
    this.phaseHint.textContent = this.phase === 2 ? 'Ускоренный пропуск · скорость ×1,35' : `До ускорения осталось: ${GAME_RULES.phaseTwoScore - progress}`;
  }

  private updateClock(): void {
    const seconds = Math.ceil((GAME_RULES.shiftMs - this.elapsed) / 1000);
    const clock = this.formatClock(seconds);
    if (this.timerLabel.textContent !== clock) this.timerLabel.textContent = clock;
  }

  private formatClock(seconds: number): string {
    return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  }

  private setFeedback(text: string, tone = ''): void {
    this.feedback.textContent = text;
    this.feedback.dataset.tone = tone;
  }

  private drawTrain(): void {
    const train = this.wagonArt;
    train.fillStyle(0x17293a).fillRoundedRect(-42, -15, 84, 30, 3);
    train.lineStyle(2, ROUTE_COLOR).strokeRoundedRect(-42, -15, 84, 30, 3);
    train.fillStyle(ROUTE_COLOR).fillRect(34, -12, 6, 24);
    train.fillStyle(0xc5dbe7).fillRoundedRect(19, -9, 13, 10, 2);
    train.fillStyle(0x7797ad);
    for (let x = -32; x < 12; x += 15) train.fillRoundedRect(x, -9, 10, 9, 2);
    train.lineStyle(1, 0x7797ad).lineBetween(-36, 7, 30, 7);
    train.fillStyle(0x57666f).fillCircle(-26, 17, 4.5).fillCircle(26, 17, 4.5);
  }

  private drawStandingWagon(y: number): void {
    this.signal.fillStyle(0xf0e2c8).fillRect(842, y - 13, 48, 26);
    this.signal.lineStyle(3, SIGNAL_RED).strokeRect(842, y - 13, 48, 26);
  }

  private drawEnvironment(board: Phaser.GameObjects.Graphics): void {
    const { city, station } = getSelection();
    // Scenery sits outside the track area. These are stylized surroundings.
    if (city === 'moscow') {
      const spacing = [45, 58, 36][station];
      for (let x = 8; x < 930; x += spacing) {
        const h = 8 + ((x * (station + 5)) % 19);
        board.fillStyle(0xc3cdd5, .85).fillRoundedRect(x, 2, spacing - 8, h, 2);
        if (station === 2) board.fillStyle(0xaebbc6).fillRect(x + 5, 6, 3, 5);
      }
      if (station === 1) {
        for (let x = 12; x < 920; x += 34) board.fillStyle(0xb6c4ce).fillRect(x, 313, 24, 8);
      }
    } else if (city === 'petersburg') {
      for (let x = 8; x < 930; x += [62, 42, 78][station]) {
        board.fillStyle(0xb9cbd4).fillRoundedRect(x, 3, 30 + station * 5, 12 + x % 12, 2);
      }
      board.fillStyle(0xaecbd9, .85).fillRect(0, 309, 960, 12);
      for (let x = 20; x < 950; x += 70 - station * 12) {
        board.fillStyle(0x9bb7c7).fillRect(x, 307, 7, 16);
      }
    } else {
      for (let x = 0; x < 960; x += 38 + station * 8) {
        board.fillStyle(0xb9c8bd, .8).fillTriangle(x, 26, x + 24, 2 + x % 9, x + 48, 26);
      }
      board.fillStyle(0xaac9da, .85).fillRect(0, 308, 960, 15);
      if (station === 2) {
        for (let x = 10; x < 940; x += 42) board.fillStyle(0xa1b1b8).fillRect(x, 299, 32, 7);
      }
    }
  }

  private drawBoard(): void {
    this.board?.destroy(true);
    this.board = this.add.container(0, 0);
    const board = this.add.graphics();
    this.board.add(board);
    board.fillStyle(FIELD_COLOR).fillRect(0, 0, 960, 350);
    for (let x = 0; x <= 960; x += 20) {
      board.lineStyle(1, 0xbfcbd4, x % 100 ? .25 : .55).lineBetween(x, 0, x, 350);
    }
    for (let y = 0; y <= 350; y += 20) {
      board.lineStyle(1, 0xbfcbd4, y % 100 ? .25 : .55).lineBetween(0, y, 960, y);
    }
    this.drawEnvironment(board);
    // Platform strips and track labels follow each station's lane layout.
    this.yard.lanes.forEach((y, i) => {
      board.fillStyle(0xd0d9df).fillRoundedRect(730, y + 9, 155, 12, 3);
      // Sleepers sit below two parallel rails.
      board.lineStyle(2, 0x718594, .8);
      for (let x = 48; x <= 888; x += 12) board.lineBetween(x, y - 7, x, y + 7);
      board.lineStyle(2.5, 0x1d3346).lineBetween(48, y - 3, 888, y - 3);
      board.lineBetween(48, y + 3, 888, y + 3);
      const label = this.add.text(890, y - 25, `П${i + 1}`, { fontFamily: 'monospace', resolution: 2, fontSize: '16px', color: '#12202c' }).setOrigin(1, 0);
      this.board.add(label);
    });
    this.yard.switches.forEach((sw, i) => {
      const curveY = (t: number) => this.yard.lanes[sw.from]
        + (this.yard.lanes[sw.to] - this.yard.lanes[sw.from]) * t * t * (3 - 2 * t);
      board.lineStyle(2, 0x718594, .8);
      for (let dx = 0; dx <= SWITCH_LENGTH; dx += 8) {
        const y = curveY(dx / SWITCH_LENGTH);
        board.lineBetween(sw.x + dx - 4, y - 4, sw.x + dx + 4, y + 4);
      }
      for (const offset of [-3, 3]) {
        board.lineStyle(2.5, 0x1d3346).beginPath().moveTo(sw.x, curveY(0) + offset);
        for (let dx = 2; dx <= SWITCH_LENGTH; dx += 2) board.lineTo(sw.x + dx, curveY(dx / SWITCH_LENGTH) + offset);
        board.strokePath();
      }
      this.board.add(this.add.text(sw.x, this.yard.lanes[sw.from] - 25, String(i + 1), {
        fontFamily: 'monospace', resolution: 2, fontSize: '16px', color: '#1a54c8',
      }).setOrigin(.5, 0));
    });
    this.board.add(this.add.text(12, 326, this.yard.environment.toUpperCase(), {
      fontFamily: 'monospace', resolution: 2, fontSize: '13px', color: '#57666f',
    }));
    this.board.setDepth(-1);
  }
}
