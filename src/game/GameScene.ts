import Phaser from 'phaser';
import { track } from '../analytics';
import { showMapPicker, updateLocation, getSelection } from '../maps/mapPicker';
import { getYard, laneAt, destinations, SWITCH_LENGTH, type Yard } from './yard';
import { SHIFT_MS, SHIFT_STAGES, stageAt, canSpawn, MAX_REPUTATION, BONUS_EVERY, MAX_BONUSES, SLOW_MS, SLOW_FACTOR, nextReputation } from './shiftRules';

const PHASE_NOTICE_MS = 2400;
const COLLISION_NOTICE_MS = 550;
const PLATFORM_DWELL_MS = 3200;
const SIGNAL_RED = 0xb3261e;
const LOG_LIMIT = 40;
const SIGNAL_GREEN = 0x146b49;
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
  travelledMs: number;
  view: Phaser.GameObjects.Container;
  plate: Phaser.GameObjects.Text;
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
  private feedbackTimeout = 0;

  private signal!: Phaser.GameObjects.Graphics;
  private board!: Phaser.GameObjects.Container;
  private yard: Yard = getYard(getSelection());
  private settings: boolean[] = [];
  private selectedSwitch = 0;
  private lastDestination = -1;
  private active = false;
  private paused = false;
  private phase = 0;
  private elapsed = 0;
  private nextWagonAt = 0;
  private wagons: Wagon[] = [];
  private occupiedUntil = new Map<number, number>();
  private destinationStreak = 0;
  private score = 0;
  private mistakes = 0;
  private reputation = MAX_REPUTATION;
  private bonuses = 0;
  private slowRemaining = 0;
  private readonly reputationLabel = document.querySelector<HTMLElement>('#reputation')!;
  private readonly bonusButton = document.querySelector<HTMLButtonElement>('#bonus')!;
  private readonly bonusStatus = document.querySelector<HTMLElement>('#bonus-status')!;

  constructor() {
    super('GameScene');
  }

  create(): void {
    // Render at twice the logical size for crisp rails and labels on large screens.
    this.cameras.main.setOrigin(0, 0).setZoom(2).setScroll(0, -110);
    this.drawBoard();
    this.signal = this.add.graphics();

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
    this.bonusButton.addEventListener('click', () => this.activateBonus(), options);
    document.addEventListener('keydown', (event) => {
      if (this.instructions.open || document.querySelector<HTMLDialogElement>('#map-picker')!.open || !this.active || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.code === 'KeyB') {
        event.preventDefault();
        this.activateBonus();
      }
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
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => { events.abort(); resize.disconnect(); window.clearTimeout(this.feedbackTimeout); });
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

    const step = Math.min(delta, SHIFT_MS - this.elapsed);
    const slowed = Math.min(step, this.slowRemaining);
    const movement = slowed * SLOW_FACTOR + (step - slowed);
    this.slowRemaining = Math.max(0, this.slowRemaining - step);
    this.elapsed += step;
    this.updateBonusUI();
    this.updateClock();
    this.updateStageProgress();
    const stage = stageAt(this.elapsed);
    if (stage !== this.phase) this.enterStage(stage);
    for (const [lane, until] of this.occupiedUntil) {
      if (this.elapsed >= until) {
        this.occupiedUntil.delete(lane);
        this.drawSelectedRoute();
      }
    }
    for (const wagon of [...this.wagons]) {
      wagon.travelledMs += movement;
      this.moveWagon(wagon);
      if (!this.active) return;
    }
    this.updateEffects();
    if (this.elapsed >= SHIFT_MS) {
      this.endShift();
    } else if (this.elapsed >= this.nextWagonAt && canSpawn(this.elapsed, this.wagons.length)) {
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
    this.reputation = MAX_REPUTATION;
    this.bonuses = 0;
    this.slowRemaining = 0;
    this.updateBonusUI();
    this.trainCount = 0;
    this.clearWagons();
    this.occupiedUntil.clear();
    this.lastDestination = -1;
    this.destinationStreak = 0;
    this.phase = 0;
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
      const occupied = this.occupiedUntil.has(i);
      this.signal.fillStyle(occupied ? SIGNAL_RED : SIGNAL_GREEN).fillCircle(920, y, 7);
      if (occupied) {
        this.signal.fillStyle(0xf0e2c8).fillRoundedRect(842, y - 13, 48, 26, 3);
        this.signal.lineStyle(3, SIGNAL_RED).strokeRoundedRect(842, y - 13, 48, 26, 3);
      }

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
    const travelMs = SHIFT_STAGES[this.phase].travelMs;
    if (!canSpawn(this.elapsed, this.wagons.length)) return;

    // Avoid assigning a platform already expected to be occupied on arrival.
    const arrival = this.elapsed + travelMs;
    const available = destinations(this.yard).filter(lane =>
      (this.occupiedUntil.get(lane) ?? 0) <= arrival &&
      !this.wagons.some(w => w.destination === lane && w.startedAt + w.travelMs + PLATFORM_DWELL_MS > arrival));
    const options = available.length ? available : destinations(this.yard);
    const varied = options.filter(n => n !== this.lastDestination);
    const choices = this.destinationStreak >= 2 && varied.length ? varied : options;
    const destination = choices[Math.floor(Math.random() * choices.length)];
    this.destinationStreak = destination === this.lastDestination ? this.destinationStreak + 1 : 1;
    this.lastDestination = destination;
    const number = String(801 + this.trainCount++);
    const art = this.add.graphics();
    this.drawTrain(art);
    const plate = this.add.text(0, -38, `№ ${number} → ${destination + 1}`, {
      fontFamily: 'monospace', fontSize: '20px', resolution: 2, color: '#12202c',
    }).setOrigin(0.5, 1);
    const view = this.add.container(WAGON_START_X, this.yard.lanes[this.yard.entry], [art, plate]);
    this.wagons.push({ number, destination, settings: [...this.settings], locked: this.yard.switches.map(() => false), startedAt: this.elapsed, travelMs, travelledMs: 0, view, plate });
    const path = `Путь ${destination + 1}`;
    this.routeStatus.textContent = 'Переведи стрелку до проезда поезда';
    this.appendEvent(`Прибытие № ${number} · ${path}`);
    this.nextWagonAt = this.elapsed + SHIFT_STAGES[this.phase].gapMs;
    this.updateTrainStatus();
    this.drawSelectedRoute();
  }

  private updateTrainStatus(): void {
    const next = this.wagons[0];
    this.trainStatus.textContent = next
      ? `№ ${next.number} → Путь ${next.destination + 1} · в поле: ${this.wagons.length}`
      : 'Подход свободен';
  }

  private clearWagons(): void {
    for (const wagon of this.wagons) wagon.view.destroy();
    this.wagons = [];
  }

  private moveWagon(wagon: Wagon): void {
    const progress = Math.min(1, wagon.travelledMs / wagon.travelMs);
    const x = Phaser.Math.Linear(WAGON_START_X, WAGON_END_X, progress);

    this.yard.switches.forEach((sw, i) => {
      if (!wagon.locked[i]) {
        wagon.settings[i] = this.settings[i];
        if (x >= sw.x) wagon.locked[i] = true;
      }
    });
    const { y } = laneAt(this.yard, wagon.settings, x);
    wagon.view.setPosition(x, y);

    if (progress === 1) this.resolveWagon(wagon);
  }

  private resolveWagon(wagon: Wagon): void {
    this.wagons = this.wagons.filter(item => item !== wagon);
    wagon.view.destroy();
    this.routeStatus.textContent = this.wagons.length ? 'Переведи стрелку до проезда поезда' : 'Ожидание маршрута';
    this.updateTrainStatus();
    this.drawSelectedRoute();

    const lane = laneAt(this.yard, wagon.settings, WAGON_END_X).lane;
    const occupied = this.occupiedUntil.has(lane);
    if (lane === wagon.destination && !occupied) {
      this.occupiedUntil.set(lane, this.elapsed + PLATFORM_DWELL_MS);
      this.score += 1;
      this.reputation = nextReputation(this.reputation, true);
      if (this.score % BONUS_EVERY === 0 && this.bonuses < MAX_BONUSES) {
        this.bonuses++;
        this.appendEvent('Получен заряд замедления · B', 'attention');
      }
      this.setFeedback(`Поезд № ${wagon.number} пропущен · +1`, 'good');
      this.appendEvent(`№ ${wagon.number} пропущен · +1`, 'good');

    } else {
      this.mistakes += 1;
      this.reputation = nextReputation(this.reputation, false);
      const path = `Путь ${laneAt(this.yard, wagon.settings, WAGON_END_X).lane + 1}`;
      const message = `Столкновение № ${wagon.number} · ${path}${occupied ? ' занят' : ' · неверный маршрут'}`;
      this.setFeedback(message, 'bad');
      this.appendEvent(message, 'bad');
      this.collisionUntil = this.elapsed + COLLISION_NOTICE_MS;
      this.playfield.setAttribute('data-collision', '');
    }

    this.updateScore();
    this.updateBonusUI();
    this.drawSelectedRoute();
    if (this.reputation === 0) this.endShift(true);
  }

  private activateBonus(): void {
    if (!this.active || this.paused || this.bonuses === 0 || this.slowRemaining > 0) return;
    this.bonuses--;
    this.slowRemaining = SLOW_MS;
    this.appendEvent('Замедление · 30 секунд', 'attention');
    this.updateBonusUI();
  }

  private updateBonusUI(): void {
    this.reputationLabel.textContent = `${this.reputation}%`;
    const seconds = Math.ceil(this.slowRemaining / 1000);
    const status = seconds ? `Замедление: ${seconds} с` : `Заряды: ${this.bonuses}/${MAX_BONUSES}`;
    if (this.bonusStatus.textContent !== status) this.bonusStatus.textContent = status;
    this.bonusButton.disabled = !this.active || this.paused || !this.bonuses || seconds > 0;
  }

  private endShift(failed = false): void {
    this.active = false;
    this.slowRemaining = 0;
    this.collisionUntil = Math.max(0, this.collisionUntil - this.elapsed);
    this.phaseNotice.hidden = true;
    this.routeStatus.textContent = 'Смена окончена';
    this.trainStatus.textContent = 'Движение завершено';
    this.clearWagons();
    this.occupiedUntil.clear();
    this.drawSelectedRoute();
    const total = this.score + this.mistakes;
    const accuracy = total ? Math.round(this.score / total * 100) : 0;
    const grade = accuracy >= 95 ? 'Отлично' : accuracy >= 80 ? 'Хорошо' : 'Нужна практика';
    this.appendEvent(failed ? 'Смена провалена' : 'Смена завершена', failed ? 'bad' : 'good');
    this.setFeedback('');
    this.shiftSummary.textContent = `${failed ? 'Смена провалена' : 'Смена завершена'} · Репутация: ${this.reputation}% · ${grade} · Пропущено: ${this.score} · Столкновения: ${this.mistakes} · Точность: ${accuracy}% · Этап: ${this.phase + 1}/${SHIFT_STAGES.length}`;
    this.shiftSummary.hidden = false;
    this.syncShiftControls();
    this.startButton.focus();
  }

  private syncShiftControls(): void {
    this.pauseButton.hidden = !this.active;
    this.updateBonusUI();
    this.pauseIndicator.hidden = !this.paused;
    this.pauseButton.textContent = this.paused ? 'Продолжить' : 'Пауза · P / Esc';
  }

  private enterStage(stage: number): void {
    this.phase = stage;
    this.phaseNoticeUntil = this.elapsed + PHASE_NOTICE_MS;
    this.phaseNotice.textContent = `Этап ${stage + 1} · ${SHIFT_STAGES[stage].name}`;
    this.appendEvent(`Этап ${stage + 1} · ${SHIFT_STAGES[stage].name}`, 'attention');
    this.updatePhaseLabel();
    this.updateStageProgress();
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
    this.phaseLabel.textContent = `ЭТАП ${this.phase + 1} / ${SHIFT_STAGES.length}`;
    this.phaseLabel.dataset.phase = String(this.phase + 1);
  }

  private updateScore(): void {
    const score = String(this.score).padStart(2, '0');
    this.scoreLabel.textContent = score;
    this.passedLabel.textContent = score;
    this.livesLabel.textContent = String(this.mistakes).padStart(2, '0');
    this.livesLabel.toggleAttribute('data-has-errors', this.mistakes > 0);
    this.updateStageProgress();
  }

  private updateStageProgress(): void {
    const progress = Math.min(100, Math.floor(this.elapsed / SHIFT_MS * 100));
    const label = `${progress}%`;
    if (this.phaseProgressLabel.textContent !== label) {
      this.phaseProgressFill.style.width = label;
      this.phaseProgress.setAttribute('aria-valuenow', String(progress));
      this.phaseProgressLabel.textContent = label;
    }
    const name = SHIFT_STAGES[this.phase].name;
    if (this.phaseHint.textContent !== name) this.phaseHint.textContent = name;
  }

  private updateClock(): void {
    const seconds = Math.ceil((SHIFT_MS - this.elapsed) / 1000);
    const clock = this.formatClock(seconds);
    if (this.timerLabel.textContent !== clock) this.timerLabel.textContent = clock;
  }

  private formatClock(seconds: number): string {
    return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  }

  private setFeedback(text: string, tone = ''): void {
    this.feedback.textContent = text;
    this.feedback.dataset.tone = tone;
    window.clearTimeout(this.feedbackTimeout);
    this.feedback.dataset.visible = String(Boolean(text));
    if (text) this.feedbackTimeout = window.setTimeout(() => { this.feedback.dataset.visible = 'false'; }, 2600);
  }

  private drawTrain(train: Phaser.GameObjects.Graphics): void {
    train.fillStyle(0x17293a).fillRoundedRect(-42, -15, 84, 30, 3);
    train.lineStyle(2, ROUTE_COLOR).strokeRoundedRect(-42, -15, 84, 30, 3);
    train.fillStyle(ROUTE_COLOR).fillRect(34, -12, 6, 24);
    train.fillStyle(0xc5dbe7).fillRoundedRect(19, -9, 13, 10, 2);
    train.fillStyle(0x7797ad);
    for (let x = -32; x < 12; x += 15) train.fillRoundedRect(x, -9, 10, 9, 2);
    train.lineStyle(1, 0x7797ad).lineBetween(-36, 7, 30, 7);
    train.fillStyle(0x57666f).fillCircle(-26, 17, 4.5).fillCircle(26, 17, 4.5);
  }

  private drawBoard(): void {
    this.board?.destroy(true);
    this.board = this.add.container(0, 0);
    const board = this.add.graphics();
    this.board.add(board);
    // Dispatch-board frame follows the restrained schematic in the supplied design.
    board.fillStyle(0xf4f7f8, .78).fillRoundedRect(28, 38, 904, 494, 8);
    board.lineStyle(1, 0xbfcbd4, .9).strokeRoundedRect(28, 38, 904, 494, 8);
    // White outlines keep the playable tracks distinct from the mapped railway.
    board.lineStyle(10, 0xf4f7f8, .88);
    for (const y of this.yard.lanes) board.lineBetween(48, y, 888, y);
    for (const sw of this.yard.switches) {
      board.beginPath().moveTo(sw.x, this.yard.lanes[sw.from]);
      for (let dx = 2; dx <= SWITCH_LENGTH; dx += 2) {
        const t = dx / SWITCH_LENGTH;
        board.lineTo(sw.x + dx, this.yard.lanes[sw.from]
          + (this.yard.lanes[sw.to] - this.yard.lanes[sw.from]) * t * t * (3 - 2 * t));
      }
      board.strokePath();
    }
    // Platform strips and track labels follow each station's lane layout.
    this.yard.lanes.forEach((y, i) => {
      // Each destination has a restrained station platform and readable label.
      board.fillStyle(0xdbe3e8, .96).fillRoundedRect(748, y + 11, 132, 18, 3);
      board.lineStyle(1, 0xaebdc7, .95).strokeRoundedRect(748, y + 11, 132, 18, 3);
      board.lineStyle(2, 0xf4f7f8, .95).lineBetween(758, y + 14, 870, y + 14);
      // Sleepers sit below two parallel rails.
      board.lineStyle(2, 0x718594, .8);
      for (let x = 48; x <= 888; x += 12) board.lineBetween(x, y - 7, x, y + 7);
      board.lineStyle(2.5, 0x1d3346).lineBetween(48, y - 3, 888, y - 3);
      board.lineBetween(48, y + 3, 888, y + 3);
      const label = this.add.text(746, y - 28, `ПУТЬ ${String(i + 1).padStart(2, '0')}`, {
        fontFamily: 'monospace', resolution: 2, fontSize: '12px', color: '#37474f', letterSpacing: 1.5,
      }).setOrigin(0, 0);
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
    this.board.setDepth(-1);
  }
}
