import type { MapSelection } from '../maps/cities';

// Each switch connects two lanes over a 64-pixel section. Switches are ordered west to east.
export interface Switch { x: number; from: number; to: number }
export interface Yard { lanes: number[]; entry: number; switches: Switch[]; environment: string }
const s = (x: number, from: number, to: number): Switch => ({ x, from, to });
const YARDS: Record<MapSelection['city'], Yard[]> = {
  moscow: [
    { lanes: [75, 170, 275], entry: 1, switches: [s(290,1,0), s(550,1,2)], environment: 'Городские кварталы' },
    { lanes: [65, 140, 215, 285], entry: 1, switches: [s(200,1,0), s(400,1,2), s(610,2,3)], environment: 'Товарная горловина' },
    { lanes: [75, 170, 275], entry: 0, switches: [s(210,0,1), s(420,1,2), s(640,0,2)], environment: 'Комсомольская площадь' },
  ],
  petersburg: [
    { lanes: [65, 140, 215, 285], entry: 0, switches: [s(210,0,1), s(420,1,2), s(630,0,3)], environment: 'Городской терминал' },
    { lanes: [75, 170, 275], entry: 1, switches: [s(260,1,0), s(460,1,2)], environment: 'Кварталы у Введенского канала' },
    { lanes: [65, 140, 215, 285], entry: 2, switches: [s(190,2,1), s(400,1,0), s(620,2,3)], environment: 'Подход к Неве' },
  ],
  vladivostok: [
    { lanes: [75, 170, 275], entry: 1, switches: [s(200,1,0), s(420,1,2), s(640,0,2)], environment: 'Берег Золотого Рога' },
    { lanes: [115, 245], entry: 0, switches: [s(290,0,1), s(590,1,0)], environment: 'Прибрежный коридор' },
    { lanes: [65, 140, 215, 285], entry: 0, switches: [s(160,0,1), s(330,1,2), s(500,2,3), s(670,0,3)], environment: 'Грузовые подходы' },
  ],
};
export const getYard = (selection: MapSelection): Yard => YARDS[selection.city][selection.station];
export const SWITCH_LENGTH = 64;
export function laneAt(yard: Yard, settings: boolean[], x: number): { lane: number; y: number } {
  let lane = yard.entry;
  for (let i = 0; i < yard.switches.length; i++) {
    const sw = yard.switches[i];
    if (x < sw.x || lane !== sw.from || !settings[i]) continue;
    if (x < sw.x + SWITCH_LENGTH) {
      const t = (x - sw.x) / SWITCH_LENGTH;
      return { lane, y: yard.lanes[lane] + (yard.lanes[sw.to] - yard.lanes[lane]) * t * t * (3 - 2 * t) };
    }
    lane = sw.to;
  }
  return { lane, y: yard.lanes[lane] };
}
export function destinations(yard: Yard): number[] {
  const reachable = new Set([yard.entry]);
  for (const sw of yard.switches) if (reachable.has(sw.from)) reachable.add(sw.to);
  return [...reachable].sort((a,b) => a-b);
}
