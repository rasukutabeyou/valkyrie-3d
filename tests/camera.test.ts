import { Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { KeyAxis } from '../src/app/keyaxis';
import { BASE_SPEC, modsOf, PARTS } from '../src/data/parts';
import { ChaseRig } from '../src/render/chase';
import { Aircraft, MAX_BANK, neutralInput } from '../src/sim/aircraft';
import { range as spar } from '../tools/arms';
import { MOVES } from '../tools/chase';

const DT = 1 / 60;
const DEG = 180 / Math.PI;
type Keys = { roll?: number; pitch?: number; boost?: boolean; brake?: boolean; full?: boolean; barrel?: number };

/** キー操作を再生し、機体とカメラの動きを記録する */
function play(keys: (t: number) => Keys, secs: number, opts: { assist?: boolean; tilt?: number } = {}) {
  const a = new Aircraft({ ...BASE_SPEC });
  a.assist = opts.assist ?? true;
  a.place(new Vector3(0, 1500, 0), 0, 0, 320);
  const rig = new ChaseRig();
  rig.tilt = opts.tilt ?? 0.3;
  const target = () => ({ pos: a.pos, quat: a.quat, speed: a.speed, boosting: a.boosting, brake: a.surf.brake, rolling: a.rolling, assist: a.assist });
  rig.snap(target());
  const ax = new KeyAxis(0.24), ay = new KeyAxis(0.32);
  const log = { t: [] as number[], yawRate: [] as number[], turned: [] as number[], bank: [] as number[], camRoll: [] as number[], spin: [] as number[], jerk: [] as number[], off: [] as number[] };
  const pq = new Quaternion().copy(rig.quat), pw = new Vector3();
  let ph = a.heading, turned = 0;
  for (let t = 0; t < secs; t += DT) {
    const k = keys(t);
    const input = { ...neutralInput(), roll: ax.update(k.roll ?? 0, DT, 35 / (MAX_BANK * DEG), k.brake || k.full), pitch: ay.update(k.pitch ?? 0, DT, 1, k.brake || k.full), boost: !!k.boost, brake: !!k.brake, barrel: k.barrel ?? 0 };
    a.step(input, DT / 2);
    a.step({ ...input, barrel: 0 }, DT / 2);
    rig.update(target(), DT);
    let d = a.heading - ph;
    d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2;
    ph = a.heading;
    turned += d;
    const dq = rig.quat.clone().multiply(pq.invert());
    const w = new Vector3(dq.x, dq.y, dq.z).multiplyScalar((2 * Math.sign(dq.w || 1)) / DT);
    const r = new Vector3(1, 0, 0).applyQuaternion(rig.quat), u = new Vector3(0, 1, 0).applyQuaternion(rig.quat), f = new Vector3(0, 0, -1).applyQuaternion(rig.quat);
    log.t.push(t + DT);
    log.yawRate.push((d / DT) * DEG);
    log.turned.push(turned * DEG);
    log.bank.push(a.bank * DEG);
    log.camRoll.push(Math.atan2(-r.y, u.y) * DEG);
    log.spin.push(w.length() * DEG);
    if (log.spin.length > 1) log.jerk.push((w.clone().sub(pw).length() / DT) * DEG);
    log.off.push(f.angleTo(a.fwd) * DEG);
    pw.copy(w);
    pq.copy(rig.quat);
  }
  return log;
}
const rms = (x: number[]) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
const range = (x: number[]) => Math.max(...x) - Math.min(...x);
const when = (l: { t: number[] }, x: number[], ok: (v: number) => boolean) => l.t[x.findIndex(ok)] ?? Infinity;

describe('キーの組み合わせによる強弱', () => {
  const steady = (k: Keys) => {
    const l = play(() => k, 5);
    return { bank: Math.max(...l.bank), rate: l.yawRate.at(-1)!, t90: when(l, l.turned, (v) => v >= 90), l };
  };
  it('A/D だけなら、押し続けても浅い傾きを超えない', () => {
    const r = steady({ roll: 1 });
    console.log(`D: 傾き ${r.bank.toFixed(0)}度  ${r.rate.toFixed(0)}度/秒  90度 ${r.t90.toFixed(2)}秒`);
    expect(r.bank).toBeGreaterThan(33);
    expect(r.bank).toBeLessThan(37);
  });
  it('Space を足すと深く傾き、すぐ急旋回する', () => {
    const r = steady({ roll: 1, full: true });
    console.log(`D+Space: 傾き ${r.bank.toFixed(0)}度  ${r.rate.toFixed(0)}度/秒  90度 ${r.t90.toFixed(2)}秒`);
    expect(r.bank).toBeGreaterThan(70);
    expect(r.t90).toBeLessThan(1.4);
  });
  it('C を足すと、さらに小さく回る', () => {
    const r = steady({ roll: 1, brake: true });
    console.log(`D+C: 傾き ${r.bank.toFixed(0)}度  90度 ${r.t90.toFixed(2)}秒`);
    expect(r.t90).toBeLessThan(1.1);
  });
  it('曲がっている途中で Space を押し引きすると、深さが切り替わる', () => {
    const l = play((t) => ({ roll: 1, full: t > 1.5 && t < 2.5 }), 4);
    const bankAt = (s: number) => l.bank[l.t.findIndex((t) => t >= s)];
    console.log('Space 前', bankAt(1.4).toFixed(0), ' 押している間', bankAt(2.4).toFixed(0), ' 離した後', bankAt(3.4).toFixed(0));
    expect(bankAt(1.4)).toBeLessThan(37);
    expect(bankAt(2.4)).toBeGreaterThan(70);
    expect(bankAt(3.4)).toBeLessThan(37);
  });
  it('短く叩くと、進路が少しだけ変わる', () => {
    const l = play((t) => ({ roll: t < 0.2 ? 1 : 0 }), 2);
    console.log('0.2秒:', l.turned.at(-1)!.toFixed(1), '度');
    expect(l.turned.at(-1)!).toBeLessThan(6);
  });
});

describe('カメラの酔い対策', () => {
  const wiggle = (brake: boolean) => (t: number) => ({ brake, roll: Math.floor(t / 0.25) % 2 ? -1 : 1, pitch: Math.floor(t / 0.35) % 2 ? -0.6 : 0.6 });
  const show = (name: string, l: ReturnType<typeof play>) =>
    console.log(`${name}: 機体の傾き幅 ${range(l.bank).toFixed(0)}度  画面の傾き幅 ${range(l.camRoll).toFixed(1)}度  画面の回転 ${rms(l.spin).toFixed(1)}度/秒`);
  it('普段の細かい操作では、画面がほとんど動かない', () => {
    const l = play(wiggle(false), 6);
    show('普段の切り返し', l);
    expect(range(l.camRoll)).toBeLessThan(5);
    expect(rms(l.spin)).toBeLessThan(12);
  });
  it('C併用の全力の切り返しでも、画面はほとんど傾かない', () => {
    const l = play(wiggle(true), 6);
    show('全力の切り返し', l);
    expect(range(l.bank)).toBeGreaterThan(60);
    expect(range(l.camRoll)).toBeLessThan(12);
    expect(rms(l.spin)).toBeLessThan(30);
  });
  it('バレルロール中も水平線が回らない', () => {
    const l = play((t) => ({ barrel: t < DT ? 1 : 0 }), 2);
    expect(range(l.camRoll)).toBeLessThan(6);
  });
  it('全力で旋回し続けても、進む先が画面から外れない', () => {
    const l = play(() => ({ roll: 1, full: true }), 4);
    console.log('旋回中、機首と画面中央のずれ 最大', Math.max(...l.off).toFixed(1), '度');
    expect(Math.max(...l.off)).toBeLessThan(18);
  });
  it('手動の宙返りやロールで、画面が急に反転しない', () => {
    for (const k of [() => ({ pitch: 1, boost: true }), () => ({ roll: 1, full: true }), (t: number) => ({ full: true, roll: t < 0.55 ? 1 : 0, pitch: t > 0.8 ? 1 : 0 })]) {
      const l = play(k, 9, { assist: false });
      console.log('手動: 画面の回転 最大', Math.max(...l.spin).toFixed(0), '度/秒');
      expect(Math.max(...l.spin)).toBeLessThan(260);
    }
  });
});

describe('ULT の間の画面', () => {
  const ALL = PARTS.filter((p) => p.slot === 'ult').flatMap((u) => modsOf(u.id).map((m) => [`${u.name}(${m.name})`, u.id, m.id] as const));
  /** ULT を使っている間に、画面が回った速さの最大(度/秒) */
  const spin = (ult: string, mod: string, dist: number, side: number, aspect: number) => {
    const r = spar({ ult, mod }, dist, MOVES['切り返し'], { side, aspect }), s = r.s, rig = new ChaseRig();
    const target = () => ({ pos: s.viewPos, quat: s.viewQuat, speed: s.craft.speed, boosting: s.craft.boosting, brake: s.craft.surf.brake, rolling: s.craft.rolling, assist: true });
    r.run(0.3, {}, true);
    rig.snap(target());
    r.d.ult.gauge = 1;
    let max = 0;
    const q = new Quaternion().copy(rig.quat);
    for (let i = 0; i < 60 * 9 && (i < 5 || r.d.ult.phase); i++) {
      const n = r.events.length;
      r.run(1 / 60, { ult: i === 0 }, r.d.ult.spec.kind !== 'bird');
      // 燕返しでは、カメラも一緒に跳ぶ(World.onDuel)。跳んだコマは数えない
      if (r.events.slice(n).some((e) => e.type === 'blink')) {
        rig.snap(target());
        q.copy(rig.quat);
        continue;
      }
      rig.update(target(), 1 / 60);
      max = Math.max(max, (q.angleTo(rig.quat) * 60 * 180) / Math.PI);
      q.copy(rig.quat);
    }
    return max;
  };
  it.each(ALL)('%s: どの向きの敵に使っても、画面が回る速さは急旋回と同じくらいに収まる', (_, ult, mod) => {
    const v = [[800, 40, 0], [600, 500, 1.5], [-500, 60, 0], [1800, 200, Math.PI]].map(([d, x, a]) => spin(ult, mod, d, x, a));
    if (ult === 'ult-bird') console.log(`${mod}: 画面の回転 最大 ${v.map((x) => x.toFixed(0)).join(' / ')} 度/秒(前 / 横 / 後ろ / 正面)`);
    for (const x of v) expect(x).toBeLessThan(150);
  });
});

describe('敵の注視', () => {
  /** a を見続けている途中で b に切り替え、画面の回り方を調べる */
  const swing = (a: Vector3, b: Vector3) => {
    const rig = new ChaseRig(), t = { pos: new Vector3(), quat: new Quaternion(), speed: 300, boosting: false, brake: 0, rolling: false, assist: true };
    const fwd = () => new Vector3(0, 0, -1).applyQuaternion(rig.quat), goal = b.clone().normalize();
    rig.snap(t);
    for (let i = 0; i < 180; i++) rig.update(t, DT, false, a);
    let fast = 0, over = 0, near = false;
    for (let i = 0; i < 180; i++) {
      rig.update(t, DT, false, b);
      fast = Math.max(fast, rig.turn);
      const off = fwd().angleTo(goal);
      if (off < 0.2) near = true;
      // 一度そちらを向いたあとの、行き過ぎ
      if (near) over = Math.max(over, off);
    }
    return { fast, over, off: fwd().angleTo(goal) };
  };
  it('注視したまま狙う敵が替わっても、決めた速さより速くは回らず、行き過ぎない', () => {
    for (const b of [new Vector3(900, 0, 0), new Vector3(-600, 200, 700), new Vector3(300, 0, -900)]) {
      const r = swing(new Vector3(-200, 0, -900), b);
      expect(r.fast).toBeLessThanOrEqual(3.41);
      expect(r.over).toBeLessThan(0.26);
      expect(r.off).toBeLessThan(0.15);
    }
  });
});
