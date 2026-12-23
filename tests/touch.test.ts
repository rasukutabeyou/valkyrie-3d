import { describe, expect, it } from 'vitest';
import { Buttons, pick, Stick, type Pad } from '../src/ui/thumbs';

const pad = (id: string, x: number, y: number, r: number, ring: Pad['ring'], hold: boolean): Pad => ({ id, x, y, r, ring, hold });
/** 機銃の上に加速、左にミサイル、離れてフレア */
const PADS = [pad('gun', 300, 300, 46, 'hub', true), pad('boost', 300, 208, 31, 'inner', true), pad('missile', 208, 300, 31, 'inner', false), pad('flare', 300, 130, 26, 'outer', false)];
const make = () => {
  const taps: string[] = [], b = new Buttons((id, slid) => taps.push(slid ? `${id}(滑らせて)` : id));
  b.pads = PADS;
  return { b, taps, on: () => [...b.touched].sort().join('+') };
};

describe('右手のボタン', () => {
  it('円から少し外れても効き、間に触れたら近いほうになる', () => {
    expect(pick(PADS, 300, 300 + 46 + 10)?.id).toBe('gun');
    expect(pick(PADS, 300, 300 + 46 + 14)).toBe(null);
    expect(pick(PADS, 300, 300 - 46 - 3)?.id).toBe('gun');
    expect(pick(PADS, 300, 208 + 31 + 3)?.id).toBe('boost');
  });
  it('機銃を押したまま加速へ滑らせると両方効き、戻すと機銃だけになる。逆からでも同じ', () => {
    const { b, on } = make();
    b.down(1, 300, 300);
    expect(on()).toBe('gun');
    b.move(1, 300, 215);
    expect(on()).toBe('boost+gun');
    b.move(1, 300, 290);
    expect(on()).toBe('gun');
    b.up(1);
    expect(on()).toBe('');
    b.down(2, 300, 208);
    b.move(2, 300, 300);
    expect(on()).toBe('boost+gun');
  });
  it('ボタンの境目で指が揺れても、細かく切り替わらない', () => {
    const { b, on } = make();
    b.down(1, 300, 300);
    b.move(1, 300, 238);
    for (const y of [241, 246, 240, 248]) {
      b.move(1, 300, y);
      expect(on(), `y=${y}`).toBe('boost+gun');
    }
  });
  it('ミサイルは、滑らせて乗った瞬間に1回だけ。乗ったまま動かしても増えない', () => {
    const { b, taps } = make();
    b.down(1, 300, 300);
    b.move(1, 215, 300);
    b.move(1, 205, 296);
    b.move(1, 210, 302);
    expect(taps).toEqual(['missile(滑らせて)']);
    b.move(1, 300, 300);
    b.move(1, 210, 300);
    expect(taps).toHaveLength(2);
  });
  it('外側の輪は滑らせても効かず、外側から戻す途中でミサイルも撃たない', () => {
    const { b, taps, on } = make();
    b.down(1, 300, 208);
    b.move(1, 300, 130);
    expect(taps).toEqual([]);
    b.up(1);
    b.down(2, 300, 130);
    b.move(2, 208, 300);
    expect(taps).toEqual(['flare']);
    b.move(2, 300, 300);
    expect(on()).toBe('flare+gun');
  });
  it('2本の指を別々に扱い、取り消すと何も残らない', () => {
    const { b, taps, on } = make();
    b.down(1, 300, 300);
    b.down(2, 300, 130);
    expect(on()).toBe('flare+gun');
    b.up(2);
    expect(on()).toBe('gun');
    b.clear();
    expect(on()).toBe('');
    b.move(1, 300, 208);
    expect(on()).toBe('');
    expect(taps).toEqual(['flare']);
  });
});

describe('操縦桿', () => {
  it('触れた所が中心になり、触れただけでは傾かない', () => {
    const s = new Stick(50);
    s.down(1, 120, 400);
    expect([s.x, s.y]).toEqual([0, 0]);
    s.move(1, 145, 400, true);
    expect(s.x).toBeCloseTo(0.5);
  });
  it('端より外へ引いてから逆へ切り返すと、すぐ反対へ効き始める', () => {
    const run = (follow: boolean) => {
      const s = new Stick(50);
      s.down(1, 100, 400);
      s.move(1, 220, 400, follow);
      expect(s.x).toBe(1);
      s.move(1, 160, 400, follow);
      return s.x;
    };
    expect(run(true)).toBeCloseTo(-0.2);
    expect(run(false)).toBe(1);
  });
  it('倒しきった先では、向きだけが変わる', () => {
    const s = new Stick(50);
    s.down(1, 0, 0);
    s.move(1, 300, 400, false);
    expect(Math.hypot(s.x, s.y)).toBeCloseTo(1);
    expect(s.x).toBeCloseTo(0.6);
  });
  it('ほかの指では動かず、離すと戻る', () => {
    const s = new Stick(50);
    s.down(1, 100, 100);
    s.move(2, 200, 100, true);
    expect(s.x).toBe(0);
    s.move(1, 130, 100, true);
    s.up(2);
    expect(s.x).toBeCloseTo(0.6);
    s.up(1);
    expect([s.id, s.x, s.y]).toEqual([null, 0, 0]);
  });
});
