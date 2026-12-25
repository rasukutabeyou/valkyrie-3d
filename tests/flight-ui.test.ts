import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { gunshot } from '../src/audio/gunshot';
import { ULT_SOUNDS } from '../src/audio/ult-sounds';
import { GUNS, RAY_GUN } from '../src/data/guns';
import { OPPONENTS } from '../src/data/opponents';
import { computeBuild, DEFAULT_LOADOUT, type Loadout } from '../src/data/parts';
import { STAGES } from '../src/data/stages';
import { ULTS } from '../src/data/ults';
import { neutralInput, type ControlInput } from '../src/sim/aircraft';
import { FlightSession } from '../src/sim/session';
import { missileCue, ultView } from '../src/ui/status';

const DT = 1 / 60;
/** 敵を dist m 前(負なら後ろ)に置いた空中戦。敵は、まっすぐ飛ぶだけ */
function scene(loadout: Partial<Loadout>, dist: number) {
  const s = new FlightSession({ ...STAGES[0], islands: [] }, computeBuild({ ...DEFAULT_LOADOUT, ...loadout }), { assist: true, sensitivity: 1 }, { smoke: 0, booster: 0 }, { ...OPPONENTS[0], hp: 1e6, missiles: 0, flares: 0 }, 3);
  s.skipLaunch();
  s.craft.place(new Vector3(0, 1500, 0), 0, 0, 300);
  s.update(neutralInput(), DT);
  const d = s.duel!;
  d.enemy.craft.place(new Vector3(0, 1500, -dist), 0, 0, 300);
  d.enemy.sync();
  Object.assign(d.pilot, { think: () => neutralInput() });
  return { d, run: (secs: number, inp: Partial<ControlInput> = {}) => { for (let t = 0; t < secs; t += DT) s.update({ ...neutralInput(), ...inp }, DT); } };
}

describe('ULT の見せ方', () => {
  it('たまるまで待ち、満タンなら押しどき、届かなければ「遠い」', () => {
    const { d } = scene({ ult: 'ult-emp', mod: 'emp-std' }, 600);
    d.ult.gauge = 0.5;
    expect(ultView(d)).toMatchObject({ state: 'wait', k: 0.5 });
    d.ult.gauge = 1;
    expect(ultView(d).state).toBe('ready');
    d.enemy.craft.pos.z = -5000;
    expect(ultView(d)).toMatchObject({ state: 'far', note: '遠い' });
  });
  it('麻痺網は、輪が広がる間は進みを、届いたあとは残りの秒数を出す', () => {
    const { d, run } = scene({ ult: 'ult-emp', mod: 'emp-wide' }, 2000);
    d.ult.gauge = 1;
    run(0.5, { ult: true });
    expect(ultView(d)).toMatchObject({ state: 'busy', left: 0, note: '発動' });
    run(1);
    expect(d.enemy.shocked).toBeGreaterThan(0);
    expect(ultView(d).left).toBe(Math.ceil(d.ult.left));
  });
  it('結界は残りの回数を、血の昂りは威力の倍率を、秒数の代わりに出す', () => {
    const a = scene({ ult: 'ult-shield', mod: 'shield-std' }, 600);
    a.d.ult.gauge = 1;
    a.run(0.1, { ult: true });
    expect(ultView(a.d)).toMatchObject({ state: 'busy', left: 0, note: 'あと3回' });
    a.d.damage(a.d.player, 9, new Vector3(), 'gun', []);
    expect(ultView(a.d).note).toBe('あと2回');
    const b = scene({ ult: 'ult-leech', mod: 'leech-rage' }, 600);
    b.d.ult.gauge = 1;
    b.run(0.4, { ult: true });
    b.d.damage(b.d.enemy, 1e3, new Vector3(), 'gun', []);
    expect(ultView(b.d)).toMatchObject({ left: 0, note: `威力×${b.d.ult.spec.size.toFixed(1)}` });
    // ほかの改造では、残りの秒数を出す
    const c = scene({ ult: 'ult-leech', mod: 'leech-std' }, 600);
    c.d.ult.gauge = 1;
    c.run(0.4, { ult: true });
    expect(ultView(c.d).left).toBe(c.d.ult.spec.time);
  });
  it('祝福の「呪い」は、届かない距離なら「遠い」', () => {
    const state = (mod: string) => {
      const { d } = scene({ ult: 'ult-bless', mod }, 4000);
      d.ult.gauge = 1;
      return ultView(d).state;
    };
    expect([state('bless-curse'), state('bless-std')]).toEqual(['far', 'ready']);
  });
  it('どの種類にも、発動か終わりの音がある', () => {
    for (const u of ULTS) expect(ULT_SOUNDS[u.kind].start ?? ULT_SOUNDS[u.kind].end, u.name).toBeTypeOf('function');
  });
});

describe('ミサイルの撃ちどき', () => {
  it('手綱は、捕捉しなくても敵が前にいれば撃てる。後ろにいる間は勧めない', () => {
    const front = scene({ missile: 'msl-rein' }, 900), back = scene({ missile: 'msl-rein' }, -900);
    front.run(0.1);
    back.run(0.1);
    expect(missileCue(front.d)).toBe('ok');
    expect(missileCue(back.d)).toBe(null);
  });
  it('残り火は、後ろの敵を捕捉したときだけ', () => {
    const front = scene({ missile: 'msl-ember' }, 900), back = scene({ missile: 'msl-ember' }, -900);
    front.run(1.5);
    back.run(1.5);
    expect(missileCue(front.d)).toBe(null);
    expect(missileCue(back.d)).toBe('ok');
  });
});

describe('機銃の音', () => {
  it('どの銃でも波形が作れて、大きすぎず、最後は無音になる', () => {
    for (const [id, g] of Object.entries({ ...GUNS, ray: RAY_GUN })) {
      const w = gunshot(g, 44100, 1), peak = w.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
      expect(w.every(Number.isFinite), id).toBe(true);
      expect(peak, id).toBeCloseTo(1, 3);
      expect(Math.abs(w[w.length - 1]), id).toBeLessThan(0.02);
    }
  });
  it('重い弾ほど、音が長い', () => {
    const len = (id: string) => gunshot(GUNS[id], 44100, 1).length;
    expect(len('gun-heavy')).toBeGreaterThan(len('gun-std') * 1.3);
    expect(len('gun-shot')).toBeGreaterThan(len('gun-heavy'));
  });
});
