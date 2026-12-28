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

const DELIVERY_FEEDBACK_MS = 850;
const PHASE_NOTICE_MS = 2400;

const TRACK_Y = 160;
const WAGON_START_X = 115;
const SWITCH_X = 476;
const CURVE_END_X = 644;
const WAGON_END_X = 808;

const ROUTES = [
  { name: 'Бирюзовый путь', symbol: '◆', y: 82, color: 0x62e6c6 },
  { name: 'Янтарный путь', symbol: '●', y: 238, color: 0xffc475 },
] as const;

type Route = 0 | 1;

interface Wagon {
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
  private readonly livesLabel = document.querySelector<HTMLElement>('#lives')!;
  private readonly timerLabel = document.querySelector<HTMLElement>('#timer')!;
  private readonly pauseButton = document.querySelector<HTMLButtonElement>('#pause')!;
  private readonly pauseIndicator = document.querySelector<HTMLElement>('#pause-indicator')!;
  private readonly phaseLabel = document.querySelector<HTMLElement>('#phase')!;
  private readonly feedback = document.querySelector<HTMLElement>('#feedback')!;

  private readonly routeStatus = document.querySelector<HTMLElement>('#route-status')!;
  private readonly phaseNotice = document.querySelector<HTMLElement>('#phase-notice')!;
  private readonly deliveryNotice = document.querySelector<HTMLElement>('#delivery-notice')!;
  private readonly shiftSummary = document.querySelector<HTMLElement>('#shift-summary')!;
  private readonly startHint = document.querySelector<HTMLElement>('#start-hint')!;
  private deliveryUntil = 0;
  private phaseNoticeUntil = 0;
  private deliveryRoute: Route = 0;
  private deliveryGlow!: Phaser.GameObjects.Graphics;

  private signal!: Phaser.GameObjects.Graphics;
  private wagonArt!: Phaser.GameObjects.Graphics;
  private wagonView!: Phaser.GameObjects.Container;
  private wagonSymbol!: Phaser.GameObjects.Text;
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
    this.deliveryGlow = this.add.graphics();
    this.wagonArt = this.add.graphics();
    this.wagonSymbol = this.add.text(0, -2, '', {
      fontFamily: 'system-ui, sans-serif',
      fontSize: '28px',
      color: '#0f1b1e',
    }).setOrigin(0.5);
    this.wagonView = this.add.container(0, 0, [this.wagonArt, this.wagonSymbol]).setVisible(false);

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
    this.active = true;
    this.paused = false;
    this.elapsed = 0;
    this.nextWagonAt = 0;
    this.score = 0;
    this.mistakes = 0;
    this.wagon = null;
    this.destinationStreak = 0;
    this.phase = 1;
    this.clearEffects();
    this.shiftSummary.hidden = true;
    this.startHint.hidden = true;
    this.routeStatus.textContent = 'Выбери путь до стрелки';
    this.updatePhaseLabel();
    this.updateScore();
    this.updateClock();
    this.setFeedback('Первый вагон на подходе.');
    this.syncShiftControls();
    this.selectRoute(0);
    this.routeButtons[0].focus({ preventScroll: true });

    const runId = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    track('game_start', { run_id: runId });
  }

  private togglePause(): void {
    if (!this.active) return;

    this.paused = !this.paused;
    this.syncShiftControls();
    if (this.paused) this.pauseButton.focus({ preventScroll: true });
  }

  private selectRoute(route: Route): void {
    if (!this.active || this.paused) return;
    this.selectedRoute = route;
    this.drawSelectedRoute();
  }

  private drawSelectedRoute(): void {
    const route = this.selectedRoute;
    this.routeButtons.forEach((button, index) => {
      button.setAttribute('aria-pressed', String(index === route));
    });

    this.signal.clear();
    this.signal.lineStyle(4, ROUTES[route].color, 0.9);
    this.strokeBranch(this.signal, route, SWITCH_X, WAGON_END_X);
    this.signal.fillStyle(0x122126);
    this.signal.fillCircle(SWITCH_X, TRACK_Y, 12);
    this.signal.fillStyle(ROUTES[route].color);
    this.signal.fillCircle(SWITCH_X, TRACK_Y, 6);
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
    this.wagon = { destination, route: null, startedAt: this.elapsed, travelMs };
    this.routeStatus.textContent = 'Выбери путь до стрелки';

    const { color, symbol } = ROUTES[destination];
    this.wagonArt.clear();
    this.wagonArt.fillStyle(0x090f14, 0.55).fillRoundedRect(-39, -15, 80, 38, 7);
    this.wagonArt.fillStyle(0x9ca9aa).fillRect(-24, -23, 12, 6).fillRect(13, -23, 12, 6);
    this.wagonArt.fillStyle(0x9ca9aa).fillRect(-24, 17, 12, 6).fillRect(13, 17, 12, 6);
    this.wagonArt.fillStyle(color).fillRoundedRect(-38, -18, 76, 36, 7);
    this.wagonArt.fillStyle(0xffffff, 0.45).fillRect(-29, -13, 55, 2);
    this.wagonArt.fillStyle(0xffffff, 0.9).fillCircle(33, 0, 2);
    this.wagonSymbol.setText(symbol);
    this.wagonView.setPosition(WAGON_START_X, TRACK_Y).setVisible(true);
  }

  private moveWagon(wagon: Wagon): void {
    const progress = Math.min(1, (this.elapsed - wagon.startedAt) / wagon.travelMs);
    const x = Phaser.Math.Linear(WAGON_START_X, WAGON_END_X, progress);

    // Колёса уже на выбранной ветке. Стрелка теперь влияет на следующий вагон.
    if (x >= SWITCH_X && wagon.route === null) {
      wagon.route = this.selectedRoute;
      this.routeStatus.textContent = `Маршрут выбран · ${ROUTES[wagon.route].symbol}. Стрелка — для следующего вагона`;
    }
    const y = wagon.route === null ? TRACK_Y : this.branchY(x, wagon.route);
    this.wagonView.setPosition(x, y);

    if (progress === 1) this.resolveWagon(wagon.route === wagon.destination);
  }

  private resolveWagon(correct: boolean): void {
    const arrivedRoute = this.wagon!.route!;
    this.wagon = null;
    this.routeStatus.textContent = 'Следующий вагон на подходе';
    this.wagonView.setVisible(false);

    if (correct) {
      this.score += 1;
      this.deliveryRoute = arrivedRoute;
      this.deliveryUntil = this.elapsed + DELIVERY_FEEDBACK_MS;
      this.deliveryNotice.style.top = `${ROUTES[arrivedRoute].y / 320 * 100}%`;
      this.deliveryNotice.style.color = `#${ROUTES[arrivedRoute].color.toString(16)}`;
      this.setFeedback('✓ Вагон на нужном пути. +1 к счёту.', 'good');
      if (this.phase === 1 && this.score >= GAME_RULES.phaseTwoScore) this.enterPhaseTwo();
    } else {
      this.mistakes += 1;
      this.setFeedback('× Вагон ушёл на чужой путь. −1 жизнь.', 'bad');
    }

    this.nextWagonAt = this.elapsed + (this.phase === 2 ? GAME_RULES.phaseTwoGapMs : GAME_RULES.wagonGapMs);
    this.updateScore();
    if (this.mistakes >= GAME_RULES.maxMistakes) this.endShift(false);
  }

  private endShift(completed: boolean): void {
    this.active = false;
    this.clearEffects();
    this.routeStatus.textContent = 'Смена окончена';
    this.wagon = null;
    this.wagonView.setVisible(false);
    const result = completed ? 'Смена завершена!' : 'Смена прервана. Три ошибки.';
    this.setFeedback(`${result} Счёт: ${this.score}.`, completed ? 'good' : 'bad');
    this.shiftSummary.textContent = `${result} Доставлено вагонов: ${this.score}. Ошибки: ${this.mistakes} / ${GAME_RULES.maxMistakes}.`;
    this.shiftSummary.hidden = false;
    this.startButton.textContent = 'Начать заново';
    this.syncShiftControls();
    this.startButton.focus({ preventScroll: true });
  }

  private syncShiftControls(): void {
    this.startButton.hidden = this.active;
    this.pauseButton.hidden = !this.active;
    this.pauseIndicator.hidden = !this.paused;
    this.pauseButton.textContent = this.paused ? 'Продолжить' : 'Пауза · P / Esc';
    this.routeButtons.forEach((button) => { button.disabled = !this.active || this.paused; });
  }

  private enterPhaseTwo(): void {
    this.phase = 2;
    this.phaseNoticeUntil = this.elapsed + PHASE_NOTICE_MS;
    this.updatePhaseLabel();
  }

  private updateEffects(): void {
    this.phaseNotice.hidden = this.elapsed >= this.phaseNoticeUntil;
    this.deliveryGlow.clear();
    const remaining = Math.max(0, (this.deliveryUntil - this.elapsed) / DELIVERY_FEEDBACK_MS);
    this.deliveryNotice.hidden = remaining === 0;
    if (remaining === 0) return;

    const route = ROUTES[this.deliveryRoute];
    this.deliveryGlow.fillStyle(route.color, remaining * 0.4);
    this.deliveryGlow.fillRoundedRect(748, route.y - 37, 166, 74, 9);
    this.deliveryNotice.style.opacity = String(remaining);
    this.deliveryNotice.style.transform = `translateY(${-12 - (1 - remaining) * 24}px)`;
  }

  private clearEffects(): void {
    this.deliveryUntil = 0;
    this.phaseNoticeUntil = 0;
    this.deliveryNotice.hidden = true;
    this.phaseNotice.hidden = true;
    this.deliveryGlow.clear();
  }

  private updatePhaseLabel(): void {
    this.phaseLabel.textContent = `ФАЗА ${this.phase}`;
    this.phaseLabel.dataset.phase = String(this.phase);
  }

  private updateScore(): void {
    this.scoreLabel.textContent = String(this.score);
    this.livesLabel.textContent = `${GAME_RULES.maxMistakes - this.mistakes} / ${GAME_RULES.maxMistakes}`;
  }

  private updateClock(): void {
    const seconds = Math.ceil((GAME_RULES.shiftMs - this.elapsed) / 1000);
    const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    if (this.timerLabel.textContent !== clock) this.timerLabel.textContent = clock;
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

  private drawBoard(): void {
    const board = this.add.graphics();
    board.fillStyle(0x101c23).fillRect(0, 0, 960, 320);
    board.lineStyle(1, 0x20323a, 0.65);
    for (let x = 0; x < 960; x += 24) board.lineBetween(x, 0, x, 320);
    for (let y = 0; y < 320; y += 24) board.lineBetween(0, y, 960, y);

    board.fillStyle(0x152b33).fillRoundedRect(39, TRACK_Y - 36, 412, 72, 10);
    board.fillStyle(0x3e555b);
    for (let x = 56; x < SWITCH_X; x += 16) board.fillRect(x, TRACK_Y - 14, 4, 28);
    board.lineStyle(3, 0x718689);
    for (const offset of [-9, 9]) board.lineBetween(48, TRACK_Y + offset, SWITCH_X, TRACK_Y + offset);

    for (const route of [0, 1] as const) {
      const { name, symbol, y, color } = ROUTES[route];
      board.fillStyle(color, 0.10).fillRoundedRect(748, y - 37, 166, 74, 9);
      board.lineStyle(1, color, 0.4).strokeRoundedRect(748, y - 37, 166, 74, 9);

      board.fillStyle(0x3e555b);
      for (let x = SWITCH_X; x < WAGON_END_X + 25; x += 16) {
        board.fillRect(x, this.branchY(x, route) - 14, 4, 28);
      }
      board.lineStyle(3, 0x718689);
      for (const offset of [-9, 9]) this.strokeBranch(board, route, SWITCH_X, WAGON_END_X + 24, offset);

      board.fillStyle(color).fillRoundedRect(844, y - 24, 54, 48, 7);
      this.add.text(871, y, symbol, {
        fontFamily: 'system-ui, sans-serif',
        fontSize: '31px',
        color: '#101c23',
      }).setOrigin(0.5);
      this.add.text(914, y - 44, name, {
        fontFamily: 'system-ui, sans-serif',
        fontSize: '20px',
        color: '#e5f1ee',
      }).setOrigin(1, 1);
    }

    const labelStyle = { fontFamily: 'system-ui, sans-serif', fontSize: '19px', color: '#aabdbd' };
    this.add.text(48, TRACK_Y - 47, 'Прибытие', labelStyle).setOrigin(0, 1);
    this.add.text(SWITCH_X, TRACK_Y + 45, 'Стрелка', labelStyle).setOrigin(0.5, 0);
  }
}
