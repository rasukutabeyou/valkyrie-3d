import { Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { KeyAxis } from '../src/app/keyaxis';
import { BASE_SPEC } from '../src/data/parts';
import { ChaseRig } from '../src/render/chase';
import { Aircraft, MAX_BANK, neutralInput } from '../src/sim/aircraft';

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
