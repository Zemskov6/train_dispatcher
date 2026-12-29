import Phaser from 'phaser';
import { track } from '../analytics';
import { showMapPicker, updateLocation } from '../maps/mapPicker';

const GAME_RULES = {
  shiftMs: 240_000,
  maxMistakes: 3,
  firstTravelMs: 3800,
  lastTravelMs: 2250,
  wagonGapMs: 600,
  phaseTwoScore: 10,
  phaseTwoSpeed: 1.8,
  phaseTwoGapMs: 140,
};

const PHASE_NOTICE_MS = 2400;
const COLLISION_NOTICE_MS = 550;
const LOG_LIMIT = 40;
const SIGNAL_GREEN = 0x146b49;
const SIGNAL_RED = 0xb3261e;
const ROUTE_COLOR = 0x1a54c8;
const FIELD_COLOR = 0xe6eaed;

const TRACK_Y = 170;
const WAGON_START_X = 115;
const SWITCH_X = 476;
const CURVE_END_X = 644;
const WAGON_END_X = 818;

const ROUTES = [
  { name: 'Путь I', code: 'I', position: 'Нормальное', y: 70 },
  { name: 'Путь II', code: 'II', position: 'Переведена', y: 275 },
] as const;

type Route = 0 | 1;

interface Wagon {
  number: string;
  destination: Route;
  route: Route | null;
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
  private trackLabels: Phaser.GameObjects.Text[] = [];
  private active = false;
  private paused = false;
  private phase: 1 | 2 = 1;
  private elapsed = 0;
  private nextWagonAt = 0;
  private selectedRoute: Route = 0;
  private wagon: Wagon | null = null;
  private lastDestination: Route = 1;
  private destinationStreak = 0;
  private score = 0;
  private mistakes = 0;

  constructor() {
    super('GameScene');
  }

  create(): void {
    this.drawBoard();
    this.signal = this.add.graphics();
    this.wagonArt = this.add.graphics();
    this.drawTrain();
    this.trainPlate = this.add.text(0, -38, '', {
      fontFamily: 'monospace',
      fontSize: '20px',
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
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault();
        this.selectRoute(event.key === 'ArrowUp' ? 0 : 1);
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
    showMapPicker(() => this.showInstructions(true), () => {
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
    this.lastDestination = 1;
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
    this.selectedRoute = 0;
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

  private selectRoute(route: Route): void {
    if (!this.active || this.paused || this.selectedRoute === route) return;
    this.selectedRoute = route;
    this.drawSelectedRoute();
    this.appendEvent(`Стрелка 01 → ${ROUTES[route].name}`);
  }

  private drawSelectedRoute(): void {
    const route = this.selectedRoute;
    this.switchState.textContent = ROUTES[route].position;

    this.signal.clear();
    this.signal.lineStyle(4.5, ROUTE_COLOR);
    this.signal.lineBetween(48, TRACK_Y, SWITCH_X, TRACK_Y);
    this.strokeBranch(this.signal, route, SWITCH_X, 888);
    this.signal.fillStyle(FIELD_COLOR).fillCircle(SWITCH_X, TRACK_Y, 10);
    this.signal.lineStyle(3, ROUTE_COLOR).strokeCircle(SWITCH_X, TRACK_Y, 10);

    for (const index of [0, 1] as const) {
      const { y } = ROUTES[index];
      const occupied = this.wagon !== null && index !== this.wagon.destination;
      this.signal.fillStyle(occupied ? SIGNAL_RED : SIGNAL_GREEN).fillCircle(916, y, 8);
      this.trackLabels[index].setText(occupied ? 'ЗАНЯТО' : 'СВОБОДНО')
        .setColor(occupied ? '#b3261e' : '#146b49');
      if (occupied) this.drawStandingWagon(y);
    }
  }

  private spawnWagon(): void {
    const speed = this.phase === 2 ? GAME_RULES.phaseTwoSpeed : 1;
    const travelMs = Phaser.Math.Linear(GAME_RULES.firstTravelMs, GAME_RULES.lastTravelMs, this.elapsed / GAME_RULES.shiftMs) / speed;
    if (this.elapsed + travelMs > GAME_RULES.shiftMs) {
      this.nextWagonAt = GAME_RULES.shiftMs;
      return;
    }

    // Два одинаковых вагона подряд возможны, третий получит другой маршрут.
    const destination: Route = this.destinationStreak === 2
      ? (this.lastDestination === 0 ? 1 : 0)
      : (Math.random() < 0.5 ? 0 : 1);
    this.destinationStreak = destination === this.lastDestination ? this.destinationStreak + 1 : 1;
    this.lastDestination = destination;
    const number = String(801 + this.trainCount++);
    this.wagon = { number, destination, route: null, startedAt: this.elapsed, travelMs };
    const path = ROUTES[destination].name;
    this.routeStatus.textContent = 'Переведи стрелку до проезда поезда';
    this.trainStatus.textContent = `Поезд № ${number} → ${path}`;
    this.trainPlate.setText(`№ ${number} → ${ROUTES[destination].code}`);
    this.appendEvent(`Прибытие № ${number} · ${path}`);
    this.drawSelectedRoute();
    this.wagonView.setPosition(WAGON_START_X, TRACK_Y).setVisible(true);
  }

  private moveWagon(wagon: Wagon): void {
    const progress = Math.min(1, (this.elapsed - wagon.startedAt) / wagon.travelMs);
    const x = Phaser.Math.Linear(WAGON_START_X, WAGON_END_X, progress);

    // Колёса уже на выбранной ветке. Стрелка теперь влияет на следующий вагон.
    if (x >= SWITCH_X && wagon.route === null) {
      wagon.route = this.selectedRoute;
      this.routeStatus.textContent = `Маршрут установлен · ${ROUTES[wagon.route].name}`;
    }
    const y = wagon.route === null ? TRACK_Y : this.branchY(x, wagon.route);
    this.wagonView.setPosition(x, y);

    if (progress === 1) this.resolveWagon(wagon);
  }

  private resolveWagon(wagon: Wagon): void {
    this.wagon = null;
    this.routeStatus.textContent = 'Ожидание маршрута';
    this.trainStatus.textContent = 'Подход свободен';
    this.wagonView.setVisible(false);
    this.drawSelectedRoute();

    if (wagon.route === wagon.destination) {
      this.score += 1;
      this.setFeedback(`Поезд № ${wagon.number} пропущен · +1`, 'good');
      this.appendEvent(`№ ${wagon.number} пропущен · +1`, 'good');
      if (this.phase === 1 && this.score >= GAME_RULES.phaseTwoScore) this.enterPhaseTwo();
    } else {
      this.mistakes += 1;
      const path = ROUTES[wagon.route ?? 0].name;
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
    this.phaseHint.textContent = this.phase === 2 ? 'Ускоренный пропуск · скорость ×1,8' : `До ускорения осталось: ${GAME_RULES.phaseTwoScore - progress}`;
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

  private branchY(x: number, route: Route): number {
    const t = Phaser.Math.Clamp((x - SWITCH_X) / (CURVE_END_X - SWITCH_X), 0, 1);
    return Phaser.Math.Linear(TRACK_Y, ROUTES[route].y, t * t * (3 - 2 * t));
  }

  private strokeBranch(graphics: Phaser.GameObjects.Graphics, route: Route, from: number, to: number): void {
    graphics.beginPath();
    graphics.moveTo(from, this.branchY(from, route));
    for (let x = from + 8; x < to; x += 8) graphics.lineTo(x, this.branchY(x, route));
    graphics.lineTo(to, this.branchY(to, route));
    graphics.strokePath();
  }

  private drawTrain(): void {
    const train = this.wagonArt;
    train.fillStyle(0x17293a).fillRoundedRect(-42, -15, 84, 30, 3);
    train.lineStyle(2, ROUTE_COLOR).strokeRoundedRect(-42, -15, 84, 30, 3);
    train.fillStyle(ROUTE_COLOR).fillRect(34, -12, 6, 24);
    train.fillStyle(0xc5dbe7).fillRoundedRect(19, -9, 16, 11, 1);
    train.fillStyle(0x57666f).fillCircle(-26, 17, 4.5).fillCircle(26, 17, 4.5);
  }

  private drawStandingWagon(y: number): void {
    this.signal.fillStyle(0xf0e2c8).fillRect(842, y - 13, 48, 26);
    this.signal.lineStyle(3, SIGNAL_RED).strokeRect(842, y - 13, 48, 26);
  }

  private drawBoard(): void {
    const board = this.add.graphics();
    board.fillStyle(FIELD_COLOR).fillRect(0, 0, 960, 350);
    for (let x = 0; x <= 960; x += 20) {
      board.lineStyle(1, 0xbfcbd4, x % 100 ? .25 : .55).lineBetween(x, 0, x, 350);
    }
    for (let y = 0; y <= 350; y += 20) {
      board.lineStyle(1, 0xbfcbd4, y % 100 ? .25 : .55).lineBetween(0, y, 960, y);
    }
    board.fillStyle(0xd5dde3).fillRoundedRect(647, 38, 245, 20, 3).fillRoundedRect(647, 287, 245, 20, 3);
    board.lineStyle(6, 0x1d3346);
    board.lineBetween(48, TRACK_Y, SWITCH_X, TRACK_Y);
    for (const route of [0, 1] as const) this.strokeBranch(board, route, SWITCH_X, 888);
    const label = { fontFamily: 'monospace', color: '#12202c', fontSize: '19px' };
    this.add.text(SWITCH_X, TRACK_Y + 28, 'С01', { ...label, color: '#57666f', fontSize: '17px' }).setOrigin(0.5, 0);
    for (const route of [0, 1] as const) {
      const { name, y } = ROUTES[route];
      this.add.text(888, y - 44, name.toUpperCase(), label).setOrigin(1, 0);
      this.trackLabels[route] = this.add.text(888, y + 31, 'СВОБОДНО', {
        ...label, fontSize: '16px', color: '#146b49',
      }).setOrigin(1, 0);
    }
  }
}
