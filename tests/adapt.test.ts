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
  it('下げても速くならなければ(省電力の30fpsなど)、元の細かさに戻して、もう変えない', () => {
    expect(play(new Adapt([2, 1.5, 1]), () => 1 / 30, 120)).toEqual([2, 1.5, 2]);
  });
  it('一時停止や、長く止まったコマでは変えない', () => {
    const a = new Adapt([2, 1]);
    for (let i = 0; i < 500; i++) expect(a.tick(i % 2 ? 0 : 0.5)).toBe(false);
    expect(a.ratio).toBe(2);
  });
});
