import { describe, expect, it } from 'vitest';
import { Adapt } from '../src/render/adapt';

/** 解像度 r のときの1コマの時間を cost(r) として、secs 秒動かす */
const play = (a: Adapt, cost: (r: number) => number, secs = 30) => {
  const seen = [a.ratio];
  for (let t = 0; t < secs; ) {
    const dt = cost(a.ratio);
    if (a.tick(dt)) seen.push(a.ratio);
    t += dt;
  }
  return seen;
};
/** 60Hz の画面では、間に合わなかったコマは次の表示まで待つ */
const at60 = (ms: number) => Math.max(1, Math.ceil(ms / 16.7)) / 60;

describe('解像度の自動調整', () => {
  it('間に合っていれば、下げない', () => {
    expect(play(new Adapt([2, 1.5, 1]), () => 1 / 60)).toEqual([2]);
    // ときどき1コマ遅れる程度でも、下げない
    let n = 0;
    expect(play(new Adapt([2, 1.5, 1]), () => (n++ % 12 ? 1 / 60 : 1 / 30))).toEqual([2]);
  });
  it('間に合わなければ、間に合うところまで1段ずつ下げる', () => {
    expect(play(new Adapt([2, 1.5, 1]), (r) => at60(5 + r * r * 3.5))).toEqual([2, 1.5]);
    expect(play(new Adapt([2, 1.5, 1]), (r) => at60(4 + r * r * 9))).toEqual([2, 1.5, 1]);
  });
  it('1段では効き目が見えなくても、いちばん下で間に合うなら、そこまで下げる', () => {
    expect(play(new Adapt([2, 1.5, 1.2, 1]), (r) => at60(8 + r * r * 5.5))).toEqual([2, 1.5, 1]);
  });
  it('いちばん下でも速くならなければ(省電力の30fpsなど)、元の細かさに戻して、もう変えない', () => {
    const a = new Adapt([2, 1.5, 1.2, 1]);
    expect(play(a, () => 1 / 30, 120)).toEqual([2, 1.5, 1, 2]);
    expect(a.retry()).toBe(false);
  });
  it('一時的に重かっただけなら、出撃のたびに1段ずつ戻る', () => {
    const a = new Adapt([2, 1.5, 1.2, 1]);
    // 少しの間だけ重くなり、また 60fps に戻る、を3回
    for (let i = 0; i < 3; i++) {
      while (!a.tick(1 / 40));
      play(a, () => 1 / 60, 6);
    }
    expect(a.ratio).toBe(1);
    const seen = [];
    for (let i = 0; i < 8; i++) {
      play(a, () => 1 / 60, 40);
      a.retry();
      seen.push(a.ratio);
    }
    expect(seen).toEqual([1, 1.2, 1.2, 1.5, 1.5, 2, 2, 2]);
  });
  it('戻してみて間に合わなければ、また下げ、次に試すまでの間を空ける', () => {
    const a = new Adapt([2, 1]), cost = (r: number) => at60(6 + r * r * 5);
    const tries: number[] = [];
    let t = 0;
    for (let i = 0; i < 60; i++) {
      play(a, cost, 30);
      t += 30;
      expect(a.ratio).toBe(1);
      if (a.retry()) tries.push(t);
    }
    // 15秒 → 60秒 → 240秒 と待つので、30分遊んでも数回しか試さない
    expect(tries.length).toBeLessThan(5);
    expect(tries[1] - tries[0]).toBeGreaterThan(100);
  });
  it('一時停止や、長く止まったコマでは変えない', () => {
    const a = new Adapt([2, 1]);
    for (let i = 0; i < 500; i++) expect(a.tick(i % 2 ? 0 : 0.5)).toBe(false);
    expect(a.ratio).toBe(2);
  });
});
