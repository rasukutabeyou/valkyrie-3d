import { Vector3 } from 'three';
import { OPPONENTS } from '../src/data/opponents';
import { baseBuild } from '../src/data/parts';
import { STAGES } from '../src/data/stages';
import { neutralInput, type ControlInput } from '../src/sim/aircraft';
import { leadPoint } from '../src/sim/fighter';
import { FlightSession } from '../src/sim/session';
import { Human, type Device, type Skill } from './human';

const DT = 1 / 60;
const deg = 180 / Math.PI;
/** 的の動き */
export const MOVES: Record<string, (t: number) => Partial<ControlInput>> = {
  まっすぐ: () => ({}),
  軽く左右: (t) => ({ roll: 0.3 * Math.sign(Math.sin(t * 1.6)) }),
  切り返し: (t) => ({ roll: 0.75 * Math.sign(Math.sin(t * 1.9)), pitch: 0.3 * Math.sin(t * 1.1) }),
  急旋回: () => ({ roll: 1 }),
};

/** 後ろから的を10秒追いかけて撃つ。skill が null なら、手を離したまま */
export function chase(move: (t: number) => Partial<ControlInput>, skill: Skill | null, seed: number, aimAssist = 1, extra: object = {}, device: Device = 'keys', target: 'ring' | 'body' = 'ring') {
  const s = new FlightSession({ ...STAGES[0], islands: [] }, baseBuild(), { assist: true, sensitivity: 1, aimAssist, ...extra }, { smoke: 0, booster: 0 }, { ...OPPONENTS[0], hp: 1e6, missiles: 0, flares: 0 }, seed);
  s.skipLaunch();
  s.craft.place(new Vector3(0, 1500, 0), 0, 0, 300);
  s.update(neutralInput(), DT);
  const d = s.duel!, side = seed % 2 ? 1 : -1;
  d.enemy.craft.place(new Vector3(60 * side, 1520, -480 - (seed % 5) * 40), 0, 0, 300);
  d.enemy.sync();
  let t = 0;
  Object.assign(d.pilot, { think: () => ({ ...neutralInput(), ...move(t + seed)}) });
  d.player.missiles = 0;
  const human = skill ? new Human(skill, seed * 13 + 5, device, target) : null;
  let on = 0, near = 0, n = 0, err = 0;
  for (; t < 10; t += DT) {
    s.update({ ...(human ? human.drive(s, DT) : neutralInput()), missile: false, ult: false }, DT);
    const lead = leadPoint(d.player, d.enemy, new Vector3()).sub(s.craft.pos), dist = lead.length();
    const off = lead.normalize().angleTo(s.craft.fwd);
    n++;
    err += Math.min(off, 1);
    if (dist < d.player.gun.range && off < d.tolerance(dist)) on++;
    if (dist < d.player.gun.range && off < 0.18) near++;
  }
  return { on: on / n, near: near / n, err: (err / n) * deg, shots: d.shots, hits: d.hits };
}
