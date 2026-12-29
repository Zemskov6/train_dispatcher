// Practice 4: all times are active game time; pauses do not advance the shift.
export const SHIFT_MS = 12 * 60_000;
export const MAX_ACTIVE_TRAINS = 4;
export const SHIFT_STAGES = [
  { at: 0, name: 'Инструктаж на линии', travelMs: 8500, gapMs: 9500, capacity: 1 },
  { at: 60_000, name: 'Обычная смена', travelMs: 8000, gapMs: 6500, capacity: 2 },
  { at: 180_000, name: 'Разные направления', travelMs: 7600, gapMs: 4600, capacity: 2 },
  { at: 300_000, name: 'Час пик', travelMs: 7200, gapMs: 3000, capacity: 3 },
  { at: 600_000, name: 'Финальный поток', travelMs: 6600, gapMs: 2200, capacity: 4 },
] as const;

export function stageAt(elapsed: number): number {
  let index = 0;
  for (let i = 1; i < SHIFT_STAGES.length; i++) {
    if (elapsed < SHIFT_STAGES[i].at) break;
    index = i;
  }
  return index;
}

export function canSpawn(elapsed: number, active: number): boolean {
  const stage = SHIFT_STAGES[stageAt(elapsed)];
  return active < Math.min(stage.capacity, MAX_ACTIVE_TRAINS) && elapsed + stage.travelMs <= SHIFT_MS;
}

export const MAX_REPUTATION = 100;
export const COLLISION_PENALTY = 25;
export const DELIVERY_REWARD = 2;
export const BONUS_EVERY = 5;
export const MAX_BONUSES = 2;
export const SLOW_MS = 30_000;
export const SLOW_FACTOR = 0.6;

export function nextReputation(current: number, success: boolean): number {
  return Math.max(0, Math.min(MAX_REPUTATION, current + (success ? DELIVERY_REWARD : -COLLISION_PENALTY)));
}
