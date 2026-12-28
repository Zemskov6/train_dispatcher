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
const SIGNAL_GREEN = 0x83c98e;
const SIGNAL_RED = 0xdf706a;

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
  private readonly routeButtons = [
    document.querySelector<HTMLButtonElement>('#upper-route')!,
    document.querySelector<HTMLButtonElement>('#lower-route')!,
  ];
  private readonly scoreLabel = document.querySelector<HTMLElement>('#score')!;
  private readonly passedLabel = document.querySelector<HTMLElement>('#passed')!;
  private readonly livesLabel = document.querySelector<HTMLElement>('#lives')!;
  private readonly timerLabel = document.querySelector<HTMLElement>('#timer')!;
  private readonly pauseButton = document.querySelector<HTMLButtonElement>('#pause')!;
  private readonly pauseIndicator = document.querySelector<HTMLElement>('#pause-indicator')!;
  private readonly phaseLabel = document.querySelector<HTMLElement>('#phase')!;
  private readonly feedback = document.querySelector<HTMLElement>('#feedback')!;

  private readonly routeStatus = document.querySelector<HTMLElement>('#route-status')!;
  private readonly phaseNotice = document.querySelector<HTMLElement>('#phase-notice')!;
  private readonly trainStatus = document.querySelector<HTMLElement>('#train-status')!;
  private readonly switchState = document.querySelector<HTMLElement>('#switch-state')!;
  private readonly eventLog = document.querySelector<HTMLOListElement>('#event-log')!;
  private readonly playfield = document.querySelector<HTMLElement>('.playfield')!;
  private readonly shiftSummary = document.querySelector<HTMLElement>('#shift-summary')!;
  private readonly startHint = document.querySelector<HTMLElement>('#start-hint')!;
  private collisionUntil = 0;
  private phaseNoticeUntil = 0;
  private trainCount = 0;

  private signal!: Phaser.GameObjects.Graphics;
  private wagonArt!: Phaser.GameObjects.Graphics;
  private wagonView!: Phaser.GameObjects.Container;
  private trainPlate!: Phaser.GameObjects.Text;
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
    this.trainPlate = this.add.text(0, -29, '', {
      fontFamily: 'IBM Plex Mono, monospace',
      fontSize: '16px',
      color: '#e0e7eb',
      backgroundColor: '#171d22',
      padding: { x: 5, y: 2 },
    }).setOrigin(0.5, 1);
    this.wagonView = this.add.container(0, 0, [this.wagonArt, this.trainPlate]).setVisible(false);

    const events = new AbortController();
    const options = { signal: events.signal };
    this.startButton.addEventListener('click', () => this.startShift(), options);
    this.pauseButton.addEventListener('click', () => this.togglePause(), options);
    document.addEventListener('keydown', (event) => {
      if (!this.active || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.code === 'KeyP' || event.key === 'Escape') {
        event.preventDefault();
        this.togglePause();
      }
    }, options);
    this.routeButtons[0].addEventListener('click', () => this.selectRoute(0), options);
    this.routeButtons[1].addEventListener('click', () => this.selectRoute(1), options);
    this.input.keyboard?.addCapture(['UP', 'DOWN']);
    this.input.keyboard?.on('keydown-UP', () => this.selectRoute(0));
    this.input.keyboard?.on('keydown-DOWN', () => this.selectRoute(1));
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => events.abort());
    this.syncShiftControls();
    this.updateClock();
    this.drawSelectedRoute();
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
    this.startHint.hidden = true;
    this.trainStatus.textContent = 'Ожидание поезда';
    this.routeStatus.textContent = 'Стрелка № 01 · нормальное положение';
    this.updatePhaseLabel();
    this.updateScore();
    this.updateClock();
    this.setFeedback('Первый поезд на подходе.');
    this.syncShiftControls();
    this.selectedRoute = 0;
    this.drawSelectedRoute();
    this.routeButtons[0].focus({ preventScroll: true });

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
    this.routeButtons.forEach((button, index) => {
      button.setAttribute('aria-pressed', String(index === route));
    });
    this.switchState.textContent = ROUTES[route].position;

    this.signal.clear();
    this.signal.lineStyle(2, 0xe5bf68);
    this.strokeBranch(this.signal, route, SWITCH_X, CURVE_END_X);
    this.signal.fillStyle(0x12161a).fillRect(SWITCH_X - 4, TRACK_Y - 4, 8, 8);
    this.signal.lineStyle(1, 0xe5bf68).strokeRect(SWITCH_X - 4, TRACK_Y - 4, 8, 8);

    for (const index of [0, 1] as const) {
      const { y } = ROUTES[index];
      const occupied = this.wagon !== null && index !== this.wagon.destination;
      this.signal.fillStyle(occupied ? SIGNAL_RED : SIGNAL_GREEN).fillCircle(854, y - 28, 4);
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
    this.routeButtons.forEach((button) => { button.disabled = !this.active || this.paused; });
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
    // Вагоны и кабина в боковой проекции. Передний край кабины — точка контакта.
    train.fillStyle(0x53646f).fillRect(-69, -11, 61, 20);
    train.fillStyle(0x788993).fillRect(-66, -13, 55, 2);
    train.lineStyle(1, 0x94a2aa).strokeRect(-69, -11, 61, 20);
    train.lineBetween(-55, -10, -55, 7).lineBetween(-23, -10, -23, 7);
    train.fillStyle(0x9ba9ad).fillRect(-7, 3, 10, 4);
    train.fillStyle(0x76848d).fillRect(2, -15, 55, 24);
    train.fillStyle(0xb6645e).fillRect(2, -7, 55, 13);
    train.fillStyle(0xa6b2b9).fillRect(9, -18, 38, 3);
    train.fillStyle(0x202c34).fillRect(40, -13, 13, 7);
    train.fillStyle(0x394751).fillRect(8, -11, 9, 3);
    train.fillRect(22, -11, 9, 3);
    train.fillStyle(0xf4dfa3).fillRect(55, -3, 3, 3);
    train.lineStyle(1, 0xb5c0c6).strokeRect(2, -15, 55, 24);
    train.fillStyle(0x27323b);
    for (const x of [-60, -53, -24, -17, 10, 17, 42, 49]) train.fillCircle(x, 10, 3);
  }

  private drawStandingWagon(y: number): void {
    const x = WAGON_END_X + 58;
    this.signal.fillStyle(0x34282a).fillRect(x, y - 10, 47, 19);
    this.signal.lineStyle(1, SIGNAL_RED).strokeRect(x, y - 10, 47, 19);
    for (let offset = 8; offset < 43; offset += 8) {
      this.signal.lineBetween(x + offset, y - 8, x + offset, y + 7);
    }
    this.signal.fillStyle(SIGNAL_RED).fillRect(x + 2, y + 10, 8, 3).fillRect(x + 36, y + 10, 8, 3);
  }

  private drawBoard(): void {
    const board = this.add.graphics();
    board.fillStyle(0x12161a).fillRect(0, 0, 960, 500);
    board.lineStyle(1, 0x252f37);
    for (let x = 0; x <= 960; x += 24) board.lineBetween(x, 0, x, 500);
    for (let y = 0; y <= 500; y += 24) board.lineBetween(0, y, 960, y);

    const small = { fontFamily: 'IBM Plex Mono, monospace', color: '#91a4b0', fontSize: '13px' };
    const label = { ...small, color: '#d8e2e8', fontSize: '19px' };
    board.lineStyle(1, 0x51616c);
    board.lineBetween(38, 49, 923, 49);
    board.lineBetween(38, 451, 923, 451);
    this.add.text(38, 23, 'ЗАПАДНЫЙ ПОДХОД', small);
    this.add.text(923, 23, 'ПРИЁМО-ОТПРАВОЧНЫЕ ПУТИ', small).setOrigin(1, 0);
    for (let mark = 0; mark <= 5; mark++) {
      const x = 38 + mark * 177;
      board.lineBetween(x, 451, x, 461);
      this.add.text(x, 468, `ПК ${mark}`, small).setOrigin(mark / 5, 0);
    }

    board.fillStyle(0x41515d);
    for (let x = 41; x < SWITCH_X; x += 12) board.fillRect(x, TRACK_Y - 9, 1, 18);
    board.lineStyle(1, 0x8c9da7);
    for (const offset of [-5, 5]) board.lineBetween(38, TRACK_Y + offset, SWITCH_X, TRACK_Y + offset);

    this.add.text(38, TRACK_Y - 57, 'ВХОДНОЙ СИГНАЛ Н', label);
    board.lineStyle(1, 0x51616c).lineBetween(38, TRACK_Y - 25, 115, TRACK_Y - 25);
    board.fillStyle(0xe5bf68).fillRect(38, TRACK_Y - 31, 5, 5);
    this.add.text(SWITCH_X - 4, TRACK_Y + 18, 'С01', label).setOrigin(0.5, 0);
    board.lineBetween(SWITCH_X, TRACK_Y + 7, SWITCH_X, TRACK_Y + 15);

    for (const route of [0, 1] as const) {
      const { name, code, y } = ROUTES[route];
      board.lineStyle(1, 0x394750).strokeRect(715, y - 49, 222, 81);
      board.fillStyle(0x41515d);
      for (let x = SWITCH_X; x < 930; x += 12) board.fillRect(x, this.branchY(x, route) - 9, 1, 18);
      board.lineStyle(1, 0x8c9da7);
      for (const offset of [-5, 5]) this.strokeBranch(board, route, SWITCH_X, 930, offset);
      board.lineBetween(930, y - 9, 930, y + 9);
      board.lineStyle(1, 0x51616c).strokeRect(845, y - 35, 18, 14);
      this.add.text(727, y - 39, name.toUpperCase(), label);
      this.add.text(872, y - 36, `Ч${code}`, small);
      this.add.text(725, y + 12, route === 0 ? 'ПРИЁМ / ГЛАВНЫЙ' : 'ПРИЁМ / БОКОВОЙ', small);
    }
  }
}
