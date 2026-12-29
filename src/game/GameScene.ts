import Phaser from 'phaser';
import { track } from '../analytics';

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
const SIGNAL_GREEN = 0x8cc8af;
const SIGNAL_RED = 0xef9b8a;
const ROUTE_COLOR = 0xc5aff0;
const FIELD_COLOR = 0x172b37;

const TRACK_Y = 250;
const WAGON_START_X = 115;
const SWITCH_X = 476;
const CURVE_END_X = 644;
const WAGON_END_X = 818;

const ROUTES = [
  { name: 'Путь I', code: 'I', position: 'Нормальное', y: 128 },
  { name: 'Путь II', code: 'II', position: 'Переведена', y: 372 },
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
    this.trainPlate = this.add.text(-15, -58, '', {
      fontFamily: 'IBM Plex Mono, monospace',
      fontSize: '18px',
      color: '#f0eafa',
      backgroundColor: '#202e40',
      padding: { x: 8, y: 4 },
    }).setOrigin(0.5, 1);
    this.wagonView = this.add.container(0, 0, [this.wagonArt, this.trainPlate]).setVisible(false);

    const events = new AbortController();
    const options = { signal: events.signal };
    this.startButton.addEventListener('click', () => this.showInstructions(true), options);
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
      if (this.instructions.open || !this.active || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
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
    this.showInstructions(true);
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
    this.signal.lineStyle(2, ROUTE_COLOR, 0.8);
    this.signal.lineBetween(38, TRACK_Y, SWITCH_X, TRACK_Y);
    this.strokeBranch(this.signal, route, SWITCH_X, 930);
    this.signal.lineStyle(3, ROUTE_COLOR);
    this.signal.lineBetween(SWITCH_X - 15, TRACK_Y + (route === 0 ? -5 : 5), SWITCH_X + 19, this.branchY(SWITCH_X + 19, route));
    this.signal.fillStyle(0x49606c).fillRoundedRect(SWITCH_X - 10, TRACK_Y + 23, 24, 11, 2);
    this.signal.lineStyle(1, 0x9cafba).lineBetween(SWITCH_X + 2, TRACK_Y + 6, SWITCH_X + 2, TRACK_Y + 23);
    this.signal.fillStyle(ROUTE_COLOR).fillRect(SWITCH_X - 5, TRACK_Y + 26, 6, 4);

    for (const index of [0, 1] as const) {
      const { y } = ROUTES[index];
      const occupied = this.wagon !== null && index !== this.wagon.destination;
      const color = occupied ? SIGNAL_RED : SIGNAL_GREEN;
      this.signal.fillStyle(color, 0.08).fillCircle(854, y - 30, 13);
      this.signal.fillStyle(occupied ? SIGNAL_RED : 0x344c56).fillCircle(854, y - 35, 3);
      this.signal.fillStyle(occupied ? 0x344c56 : SIGNAL_GREEN).fillCircle(854, y - 26, 3);
      this.trackLabels[index].setText(occupied ? 'ЗАНЯТО' : 'СВОБОДНО').setColor(occupied ? '#ef9b8a' : '#8cc8af');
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
    this.trainPlate.setText(`${number} → ${ROUTES[destination].code}`);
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

  private strokeBranch(graphics: Phaser.GameObjects.Graphics, route: Route, from: number, to: number, offset = 0): void {
    graphics.beginPath();
    graphics.moveTo(from, this.branchY(from, route) + offset);
    for (let x = from + 8; x < to; x += 8) graphics.lineTo(x, this.branchY(x, route) + offset);
    graphics.lineTo(to, this.branchY(to, route) + offset);
    graphics.strokePath();
  }

  private drawTrain(): void {
    const train = this.wagonArt;
    // Красно-серебристая электричка по референсу, кабиной по направлению движения.
    // Габарит носа +58 сохранён: графика не сдвигает прежнюю точку контакта.
    train.fillStyle(0x080f16, 0.3).fillEllipse(-17, 15, 157, 17);
    train.fillStyle(0xffdfa0, 0.035).fillTriangle(57, -8, 118, 7, 57, 8);
    train.fillStyle(0x202c34).fillRect(-93, -3, 144, 13);
    for (const x of [-74, -63, 24, 35]) {
      train.fillStyle(0x111b23).fillCircle(x, 10, 5);
      train.lineStyle(1, 0x71818b).strokeCircle(x, 10, 4);
      train.fillStyle(0x9ca7ac).fillCircle(x, 10, 1.4);
    }
    train.fillStyle(0x4c5a64).fillRect(-83, 3, 32, 5).fillRect(14, 3, 32, 5);
    train.fillStyle(0x293941).fillRect(-43, 4, 22, 8).fillRect(-17, 4, 16, 7);
    train.lineStyle(1, 0x75808a).lineBetween(-41, 5, -41, 11).lineBetween(-27, 5, -27, 11);
    // Silver body with the red cab, doors and sweeping livery of the supplied train.
    train.fillStyle(0xb9c0c6).fillRoundedRect(-94, -29, 137, 31, 3);
    train.fillStyle(0xd0d5d9).fillRect(-89, -25, 117, 3);
    train.fillStyle(0x78838c).fillRect(-94, -2, 143, 4);
    train.fillStyle(0xd83e3f).fillRect(-94, -28, 17, 30).fillRect(7, -28, 12, 31);
    train.fillStyle(0xc93538);
    train.beginPath();
    train.moveTo(20, -29); train.lineTo(45, -29); train.lineTo(58, -10);
    train.lineTo(54, 2); train.lineTo(15, 2); train.lineTo(15, -3);
    train.lineTo(25, -9); train.closePath(); train.fillPath();
    train.fillStyle(0xeb4944).fillRect(-94, -28, 136, 3);
    train.fillStyle(0x414c56).fillRoundedRect(-91, -34, 131, 7, 3);
    train.lineStyle(1, 0xa2adb5).lineBetween(-88, -34, 36, -34);
    // Windows, double doors and the cab windshield.
    for (const x of [-72, -52, -32, -12]) {
      train.fillStyle(0x202c36).fillRoundedRect(x, -22, 15, 17, 3);
      train.fillStyle(0x485a6b).fillRect(x + 2, -20, 11, 6);
      train.fillStyle(0x65788b, 0.6).fillRect(x + 2, -12, 11, 4);
      train.lineStyle(1, 0x26343e).lineBetween(x + 1, -13, x + 14, -13);
    }
    for (const x of [-91, -84, 9, 14]) {
      train.fillStyle(0x26333d).fillRoundedRect(x, -22, 3, 12, 1);
    }
    train.lineStyle(0.7, 0x991d2b).lineBetween(-83, -26, -83, 1).lineBetween(13, -26, 13, 1);
    train.fillStyle(0x263744).fillRoundedRect(28, -24, 11, 13, 2);
    train.fillStyle(0x7890a0).fillRect(30, -22, 7, 4);
    train.fillStyle(0x233440);
    train.beginPath();
    train.moveTo(42, -26); train.lineTo(46, -25); train.lineTo(54, -13); train.lineTo(44, -13);
    train.closePath(); train.fillPath();
    train.lineStyle(1, 0xa9bbc8).lineBetween(43, -24, 51, -14);
    train.fillStyle(0x2d353d).fillRect(46, -8, 11, 5);
    train.fillStyle(0xf6d8a2).fillRect(54, -10, 3, 2);
    train.fillStyle(0xeb8b47).fillTriangle(45, 3, 55, 3, 50, 9);
    train.lineStyle(2, 0x73818b).lineBetween(54, 4, 58, 4);
    // Roof-mounted electrical equipment and a folded pantograph.
    train.fillStyle(0x6d7b85).fillRoundedRect(-77, -40, 29, 6, 1);
    train.fillStyle(0x9daab3).fillRect(-73, -42, 18, 3);
    train.fillStyle(0x6c7881).fillRect(7, -39, 20, 5);
    train.lineStyle(1, 0x1e2a35);
    train.lineBetween(-32, -35, -22, -46).lineBetween(-22, -46, -9, -35);
    train.lineStyle(1, 0xb5b7ad).lineBetween(-28, -46, -15, -46);
    train.lineStyle(0.7, 0x87959e).lineBetween(-28, -35, -16, -43);
    train.lineStyle(0.6, 0xe2e4e6, 0.7).lineBetween(-93, -1, 44, -1);
  }

  private drawStandingWagon(y: number): void {
    const g = this.signal;
    const x = WAGON_END_X + 58;
    g.fillStyle(0x0d1b25, 0.5).fillEllipse(x + 25, y + 13, 55, 12);
    g.fillStyle(0x6d6563).fillRoundedRect(x, y - 18, 47, 26, 2);
    g.fillStyle(0x8c8077).fillRect(x + 2, y - 18, 43, 3);
    g.lineStyle(1, 0x394550).strokeRect(x, y - 18, 47, 26);
    for (let offset = 7; offset < 44; offset += 7) g.lineBetween(x + offset, y - 14, x + offset, y + 5);
    g.fillStyle(0x1d2c37).fillRect(x - 2, y + 7, 51, 4);
    for (const offset of [7, 14, 33, 40]) g.fillCircle(x + offset, y + 12, 3);
    g.fillStyle(SIGNAL_RED).fillRect(x + 1, y - 6, 3, 3);
  }

  private drawStationLamp(board: Phaser.GameObjects.Graphics, x: number, y: number): void {
    for (let radius = 42; radius > 4; radius -= 8) {
      board.fillStyle(0xffdc90, 0.015).fillCircle(x + 8, y + 15, radius);
    }
    board.lineStyle(2, 0x667987).lineBetween(x, y + 14, x, y - 22);
    board.lineBetween(x, y - 22, x + 12, y - 22);
    board.fillStyle(0xffdc90).fillRoundedRect(x + 7, y - 24, 12, 4, 1);
    board.fillStyle(0x324855).fillRect(x - 3, y + 13, 6, 3);
  }

  private drawBoard(): void {
    const board = this.add.graphics();
    board.fillStyle(FIELD_COLOR).fillRect(0, 0, 960, 500);
    // Fixed decorative pattern: it must not consume the route generator's random values.
    board.fillStyle(0x213b43, 0.7).fillEllipse(179, 420, 395, 100);
    board.fillStyle(0x213944, 0.7).fillEllipse(857, 279, 260, 100);
    board.lineStyle(12, 0x34464b, 0.35);
    board.beginPath(); board.moveTo(0, 474); board.lineTo(175, 438); board.lineTo(327, 454); board.lineTo(403, 499); board.strokePath();
    board.lineStyle(1, 0x61817d, 0.12);
    for (let i = 0; i < 160; i++) {
      const x = (i * 73 + 19) % 960;
      const y = (i * 47 + 13) % 500;
      if (Math.abs(y - TRACK_Y) < 33 || Math.abs(y - ROUTES[0].y) < 34 || Math.abs(y - ROUTES[1].y) < 34) continue;
      board.lineBetween(x, y, x + 3, y - 3);
    }
    const small = { fontFamily: 'IBM Plex Mono, monospace', color: '#91a9b5', fontSize: '12px' };
    const label = { ...small, color: '#dce7ed', fontSize: '18px' };
    this.add.text(30, 25, 'ЗАПАДНЫЙ ПОДХОД →', small);
    this.add.text(930, 25, 'СТ. НОЧНАЯ / ПОСТ 01', small).setOrigin(1, 0);

    // Platform, station building, glowing windows and roof equipment.
    board.fillStyle(0x0d1f29, 0.5).fillRect(681, 60, 154, 34);
    board.fillStyle(0x657b82).fillRect(677, 54, 148, 29);
    board.fillStyle(0x405a68).fillRoundedRect(671, 45, 160, 15, 2);
    board.lineStyle(1, 0x82929a, 0.45);
    for (let x = 682; x < 824; x += 16) board.lineBetween(x, 48, x, 58);
    board.fillStyle(0xdcc991);
    for (let x = 686; x < 816; x += 23) board.fillRect(x, 65, 12, 10);
    board.fillStyle(0x2c4553).fillRect(747, 63, 14, 20);
    board.fillStyle(0x526974).fillRoundedRect(649, 102, 188, 10, 1);
    board.lineStyle(1, 0xcbbf96, 0.7).lineBetween(649, 111, 837, 111);
    this.drawStationLamp(board, 841, 84);
    this.drawStationLamp(board, 704, 432);
    this.add.text(657, 84, 'НОЧНАЯ', { ...small, fontSize: '10px', color: '#c4c6b8' });
    // Low equipment hut and service cabinets outside the decision area.
    board.fillStyle(0x263e4c).fillRect(423, 353, 48, 29);
    board.fillStyle(0x3e5966).fillRect(419, 347, 56, 10);
    board.fillStyle(0xb9bb91).fillRect(451, 361, 10, 11);
    this.add.text(422, 390, 'ПОСТ ЭЦ', { ...small, fontSize: '10px' });
    board.fillStyle(0x4b616c).fillRect(825, 450, 27, 16);
    board.lineStyle(1, 0x718590).strokeRect(825, 450, 27, 16);
    board.lineBetween(839, 450, 839, 466);
    for (const [x, y, radius] of [[58, 407, 17], [93, 433, 24], [131, 418, 18], [242, 94, 14]]) {
      board.fillStyle(0x0c2029, 0.35).fillEllipse(x + 6, y + 7, radius * 2.2, radius * 1.3);
      board.fillStyle(0x294a43).fillCircle(x, y, radius);
      board.fillStyle(0x35584a, 0.7).fillCircle(x - 5, y - 5, radius * 0.65);
    }

    // Ballast, sleepers and paired steel rails. Geometry remains identical to the original.
    board.lineStyle(25, 0x354b53).lineBetween(38, TRACK_Y, SWITCH_X, TRACK_Y);
    for (const route of [0, 1] as const) this.strokeBranch(board, route, SWITCH_X, 930);
    board.lineStyle(3, 0x60706c);
    for (let x = 42; x < SWITCH_X; x += 12) board.lineBetween(x, TRACK_Y - 10, x, TRACK_Y + 10);
    for (const route of [0, 1] as const) {
      for (let x = SWITCH_X; x < 930; x += 12) {
        const y = this.branchY(x, route);
        const slope = (this.branchY(x + 1, route) - this.branchY(x - 1, route)) / 2;
        const normal = Math.sqrt(1 + slope * slope);
        const dx = -slope / normal * 10;
        const dy = 1 / normal * 10;
        board.lineBetween(x - dx, y - dy, x + dx, y + dy);
      }
    }
    for (const offset of [-5, 5]) {
      board.lineStyle(3, 0x152c38).lineBetween(38, TRACK_Y + offset, SWITCH_X, TRACK_Y + offset);
      for (const route of [0, 1] as const) this.strokeBranch(board, route, SWITCH_X, 930, offset);
      board.lineStyle(1, 0xa5b8c2).lineBetween(38, TRACK_Y + offset, SWITCH_X, TRACK_Y + offset);
      for (const route of [0, 1] as const) this.strokeBranch(board, route, SWITCH_X, 930, offset);
    }
    this.add.text(SWITCH_X + 2, TRACK_Y + 42, 'С01', label).setOrigin(0.5, 0);
    for (const route of [0, 1] as const) {
      const { name, y } = ROUTES[route];
      board.lineStyle(2, 0x627783).lineBetween(854, y - 15, 854, y - 21);
      board.fillStyle(0x11232e).fillRoundedRect(848, y - 42, 12, 23, 5);
      board.lineStyle(3, 0x596f7d).lineBetween(931, y - 11, 931, y + 11);
      board.lineStyle(2, 0xc98579).lineBetween(925, y - 10, 937, y - 10);
      this.add.text(930, y - 61, name.toUpperCase(), label).setOrigin(1, 0);
      this.trackLabels[route] = this.add.text(930, y + 27, 'СВОБОДНО', { ...small, color: '#8cc8af' }).setOrigin(1, 0);
    }
    this.add.text(30, 470, 'ПК 0 / ВХОД', { ...small, fontSize: '10px' });
    this.add.text(930, 470, 'ПРИЁМО-ОТПРАВОЧНЫЕ ПУТИ', { ...small, fontSize: '10px' }).setOrigin(1, 0);
  }
}
