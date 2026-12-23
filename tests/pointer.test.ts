import { Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { BASE_SPEC, baseBuild } from '../src/data/parts';
import { OPPONENTS } from '../src/data/opponents';
import { STAGES } from '../src/data/stages';
import { ChaseRig } from '../src/render/chase';
import { neutralInput, type ControlInput } from '../src/sim/aircraft';
import { FlightSession } from '../src/sim/session';
import { chase, MOVES } from '../tools/chase';
import { Human, SKILLS, type Device } from '../tools/human';

const D = 180 / Math.PI;
const fly = (opts: { assist?: boolean } = {}) => {
  const s = new FlightSession({ ...STAGES[0], islands: [] }, baseBuild(), { assist: opts.assist ?? true, sensitivity: 1 }, { smoke: 0, booster: 0 });
  s.skipLaunch();
  s.craft.place(new Vector3(0, 1500, 0), 0, 0, 300);
  return s;
};
const run = (s: FlightSession, secs: number, inp: Partial<ControlInput> = {}, hz = 60, each?: () => void) => {
  for (let i = 0; i < Math.round(secs * hz); i++) {
    s.update({ ...neutralInput(), look: { x: 0, y: 0 }, ...inp }, 1 / hz);
    each?.();
  }
};
/** マウスを secs 秒かけて、右へ x 度、上へ y 度ぶん動かす */
const swipe = (s: FlightSession, x: number, y: number, secs = 0.08, hz = 60, each?: () => void) => {
  const n = Math.max(1, Math.round(secs * hz));
  run(s, n / hz, { look: { x: x / D / n, y: y / D / n } }, hz, each);
};

describe('マウス操縦', () => {
  it.each([30, 60, 144, 240])('%iHz: 動かしたぶんだけ機首が向き、行きすぎない', (hz) => {
    for (const [x, y] of [[2, 0], [-5, 0], [0, 5], [15, 10], [-40, 0], [70, -20]]) {
      const s = fly();
      let over = 0;
      const watch = () => (over = Math.max(over, Math.abs(s.craft.heading * D) - Math.abs(x), Math.abs(s.craft.pitch * D) - Math.abs(y)));
      swipe(s, x, y, 0.08, hz, watch);
      run(s, 1.4, {}, hz, watch);
      expect(s.craft.heading * D, `右 ${x}`).toBeCloseTo(x, 0);
      expect(s.craft.pitch * D, `上 ${y}`).toBeCloseTo(y, 0);
      expect(over, `${x},${y} の行きすぎ`).toBeLessThan(0.3);
    }
  });
  it('細かな調整は一瞬で済み、敵を追って動かし続けても機首が遅れない', () => {
    const s = fly();
    swipe(s, 4, 0);
    run(s, 0.06);
    expect(s.craft.heading * D).toBeGreaterThan(3.5);
    let lag = 0;
    const t = fly();
    run(t, 0.6, { look: { x: 0.3 / 60, y: 0.1 / 60 } });
    run(t, 1, { look: { x: 0.3 / 60, y: 0.1 / 60 } }, 60, () => (lag = Math.max(lag, t.pointer.dir.angleTo(t.craft.fwd) * D)));
    expect(lag).toBeLessThan(0.35);
  });
  it('マウスに触れなければ、キーの操縦は前とまったく同じ', () => {
    const [a, b] = [fly(), fly()];
    const keys = (t: number) => ({ roll: t < 1 ? 0.47 : 0, pitch: t > 1.5 && t < 2 ? 1 : 0 });
    for (let t = 0; t < 4; t += 1 / 60) {
      a.update({ ...neutralInput(), ...keys(t) }, 1 / 60);
      // 机に触れた程度の動きは無視する
      b.update({ ...neutralInput(), ...keys(t), look: { x: t < 0.02 ? 0.002 : 0, y: 0 } }, 1 / 60);
    }
    expect(b.pointer.active).toBe(false);
    expect(b.craft.pos.distanceTo(a.craft.pos)).toBe(0);
  });
  it('キーを使うと譲り、離すとそのときの向きから引き継ぐ。しばらくキーだけで飛ぶと、キーの操縦に戻る', () => {
    const s = fly();
    swipe(s, 10, 5);
    run(s, 0.5);
    run(s, 0.6, { roll: -0.6 });
    expect(s.pointer.active).toBe(false);
    const h = s.craft.heading;
    run(s, 0.5);
    expect(s.pointer.active).toBe(true);
    expect(Math.abs(s.craft.heading - h) * D).toBeLessThan(6);
    run(s, 5);
    run(s, 0.3, { roll: 0.6 });
    run(s, 0.5);
    expect(s.pointer.active).toBe(false);
  });
  it('機体の性能を超えて曲がらず、指した向きは機首から離れすぎない', () => {
    const s = fly();
    let max = 0, lead = 0, before = s.craft.fwd.clone();
    for (let i = 0; i < 6; i++) swipe(s, 60, 0, 0.1, 60, () => {
      max = Math.max(max, before.angleTo(s.craft.fwd) * 60);
      before = s.craft.fwd.clone();
      lead = Math.max(lead, s.pointer.dir.angleTo(s.craft.fwd));
    });
    expect(max).toBeLessThan(BASE_SPEC.pitchRate * 1.02);
    expect(lead * D).toBeLessThan(81);
  });
  it('手動操縦では働かない', () => {
    const s = fly({ assist: false });
    swipe(s, 30, 0);
    run(s, 0.5);
    expect(s.pointer.active).toBe(false);
    expect(Math.abs(s.craft.heading)).toBeLessThan(1e-3);
  });
  it('海へ向けても、アシストが引き起こす', () => {
    const s = fly();
    s.craft.pos.y = 400;
    for (let i = 0; i < 8; i++) {
      swipe(s, 0, -40);
      run(s, 1);
    }
    expect(s.phase).toBe('flight');
  });
});

describe('操作の方法ごとの遊びやすさ', () => {
  it.each(['keys', 'thumb', 'mouse'] as const)('%s: 軽く左右に動く敵にも、切り返す敵にも当てられる', (device) => {
    const score = (move: keyof typeof MOVES, skill = SKILLS.beginner) => {
      let hits = 0, shots = 0;
      for (let i = 0; i < 16; i++) {
        const r = chase(MOVES[move], skill, i + 1, 1, {}, device);
        hits += r.hits;
        shots += r.shots;
      }
      return hits / shots;
    };
    const easy = score('軽く左右'), hard = score('切り返し', SKILLS.average);
    console.log(`${device}: 軽く左右(初心者) ${easy.toFixed(2)}  切り返し(普通) ${hard.toFixed(2)}`);
    expect(easy).toBeGreaterThan(0.85);
    expect(hard).toBeGreaterThan(0.8);
  });
  it('マウスでも、画面の動きはキーやスマホと同じくらいに収まる(酔い対策)', () => {
    const motion = (device: Device) => {
      const rates: number[] = [];
      for (let i = 0; i < 8; i++) {
        const s = new FlightSession(STAGES[0], baseBuild(), { assist: true, sensitivity: 1, aimAssist: 1 }, { smoke: 0, booster: 0 }, OPPONENTS[1], 700 + i * 7);
        s.skipLaunch();
        const h = new Human(SKILLS.average, i * 13 + 5, device), rig = new ChaseRig();
        const target = () => ({ pos: s.viewPos, quat: s.viewQuat, speed: s.craft.speed, boosting: s.craft.boosting, brake: s.craft.surf.brake, rolling: s.craft.rolling, assist: true });
        rig.snap(target());
        const q = new Quaternion().copy(rig.quat);
        for (let t = 0; t < 30 && !s.duel!.outcome; t += 1 / 60) {
          s.update(h.drive(s, 1 / 60), 1 / 60);
          rig.update(target(), 1 / 60);
          rates.push(q.angleTo(rig.quat) * 60 * D);
          q.copy(rig.quat);
        }
      }
      rates.sort((a, b) => a - b);
      return { mean: rates.reduce((a, b) => a + b, 0) / rates.length, top: rates[Math.floor(rates.length * 0.95)], max: rates[rates.length - 1] };
    };
    const [keys, mouse] = [motion('keys'), motion('mouse')];
    console.log(`画面の回転(度/秒) キー 平均${keys.mean.toFixed(0)} 上位5%${keys.top.toFixed(0)} 最大${keys.max.toFixed(0)}   マウス 平均${mouse.mean.toFixed(0)} 上位5%${mouse.top.toFixed(0)} 最大${mouse.max.toFixed(0)}`);
    expect(mouse.top).toBeLessThan(keys.top * 1.25);
    expect(mouse.max).toBeLessThan(170);
  });
});
