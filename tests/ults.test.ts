import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { CLIMATES } from '../src/data/climate';
import { FOE_ULTS } from '../src/data/foe-ults';
import { RAY_GUN } from '../src/data/guns';
import { METEOR } from '../src/data/missiles';
import { OPPONENTS, squad, type OpponentDef } from '../src/data/opponents';
import { computeBuild, DEFAULT_LOADOUT, modsOf, type Loadout } from '../src/data/parts';
import { parseSave } from '../src/data/save';
import { STAGES } from '../src/data/stages';
import { ULTS } from '../src/data/ults';
import { neutralInput, type ControlInput } from '../src/sim/aircraft';
import { Battle } from '../src/sim/battle';
import type { DuelEvent } from '../src/sim/duel';
import type { Foe } from '../src/sim/foe';
import { Gauntlet } from '../src/sim/gauntlet';
import { FlightSession } from '../src/sim/session';
import { ultView } from '../src/ui/status';

const DT = 1 / 60;
const V = (x: number, y: number, z: number) => new Vector3(x, y, z);
const OPTS = { assist: true, sensitivity: 1, aimAssist: 1 };
type Load = Partial<Loadout>;
type Input = Partial<ControlInput>;

/** 島のない空で、敵を「機首から見た [右, 上, 前] (m)」に置いて始める。enemies は、まっすぐ飛ぶだけの、とても硬い的 */
function start(mod: string, at: [number, number, number][] = [[0, 0, 500]], o: { foe?: Partial<OpponentDef>; load?: Load; free?: boolean; run?: Gauntlet } = {}) {
  const ult = ULTS.find((u) => u.mods.some((m) => m.id === mod))!, def = { ...OPPONENTS[1], hp: 1e6, missiles: 0, flares: 0, ...o.foe };
  const s = new FlightSession({ ...STAGES[0], islands: [] }, computeBuild({ ...DEFAULT_LOADOUT, ...o.load, ult: ult.id, mod }), OPTS, { smoke: 0, booster: 0 }, at.map(() => def), 7, o.run ?? null);
  s.skipLaunch();
  s.craft.place(V(0, 1500, 0), 0, 0, 300);
  s.update(neutralInput(), DT);
  const d = s.duel!, seen: DuelEvent[] = [], me = d.player;
  d.foes.forEach((x, i) => {
    const [r, u, f] = at[i], c = s.craft;
    x.fighter.craft.place(c.pos.clone().addScaledVector(c.right, r).addScaledVector(c.up, u).addScaledVector(c.fwd, f), 0, 0, 300);
    x.fighter.sync();
    if (!o.free) Object.assign(x.pilot, { think: () => neutralInput() });
  });
  const go = (secs: number, input: Input = {}, stop?: () => boolean) => {
    for (let t = 0; t < secs - 1e-6 && !stop?.(); t += DT) {
      for (const e of s.update({ ...neutralInput(), ...input }, DT)) if (e.type === 'duel') seen.push(e.e);
      input = { ...input, next: false, missile: false, ult: false };
    }
  };
  const use = () => {
    d.ult.gauge = 1;
    go(DT, { ult: true });
    go(1, {}, () => d.ult.phase === 'active');
    return d.ult;
  };
  const of = <T extends DuelEvent['type']>(type: T) => seen.filter((e): e is Extract<DuelEvent, { type: T }> => e.type === type);
  /** 敵 i が、自機へ機銃を1発当てる */
  const shoot = (i = 0) => {
    const f = d.foes[i].fighter;
    d.shoot(f, me.craft.pos.clone().addScaledVector(me.craft.fwd, -30), me.craft.vel.clone().addScaledVector(me.craft.fwd, 1200), 5, 0);
    go(DT * 3);
  };
  return { s, d, me, seen, go, use, of, shoot, build: s.build, foe: d.foes[0].fighter };
}
type Scene = ReturnType<typeof start>;

/** 終わったあとに、何も残っていない */
function clean({ d, build }: Pick<Scene, 'd' | 'build'>) {
  const { player: me, ult } = d;
  expect([ult.phase, me.hidden, me.immune, me.cold, me.sheltered]).toEqual([null, false, false, false, false]);
  expect([me.power, me.rapid, me.agile, me.thrust, me.keen, me.frail]).toEqual([1, 1, 1, 1, 1, 1]);
  expect([me.gun === build.gun, me.missile === build.missile, me.sight === me.gun]).toEqual([true, true, true]);
  expect(me.missiles).toBeLessThanOrEqual(me.maxMissiles);
  expect(d.foes.every((x) => x.fighter.weak === 1)).toBe(true);
}
const NEW = ['ult-shield', 'ult-bless', 'ult-leech', 'ult-over'].flatMap((id) => modsOf(id).map((m) => [`${ULTS.find((u) => u.id === id)!.name}(${m.name})`, m.id] as const));

describe('結界', () => {
  it('機銃もミサイルも体当たりもボスの大技も、決まった回数まで、耐久を減らさずに防ぐ', () => {
    const attacks: [string, (r: Scene) => void][] = [
      ['機銃', (r) => r.shoot()],
      ['ミサイル', (r) => {
        const c = r.me.craft;
        r.d.launch(r.foe, c.pos.clone().addScaledVector(c.fwd, -300), c.fwd, 700);
        r.go(3, {}, () => !r.d.missiles.length);
      }],
      ['体当たり', (r) => {
        r.foe.craft.place(r.me.craft.pos.clone(), 0, 0, 300);
        r.go(DT);
        r.foe.craft.place(V(0, 1500, -9000), 0, 0, 300);
      }],
      ['大技', (r) => r.d.damage(r.me, 42, r.foe.craft.pos, 'ult', r.seen, r.foe)],
    ];
    for (const [name, attack] of attacks) {
      const r = start('shield-std');
      r.use();
      attack(r);
      expect([r.me.hp, r.of('ward').length, r.d.ult.uses, r.of('hurt').length], name).toEqual([r.me.maxHp, 1, 2, 0]);
    }
  });
  it('3回防ぐと割れて終わる。割れたあとは、また傷つく', () => {
    const r = start('shield-std');
    r.use();
    for (let i = 0; i < 3; i++) {
      r.go(1);
      r.shoot();
    }
    expect(r.of('ward').map((e) => e.left)).toEqual([2, 1, 0]);
    expect(r.d.ult.phase).toBeNull();
    clean(r);
    // 割れた直後の、同じ攻撃の続きは通さない
    r.shoot();
    expect(r.me.hp).toBe(r.me.maxHp);
    r.go(1);
    r.shoot();
    expect(r.me.hp).toBe(r.me.maxHp - 5);
  });
  it('続けて当たる機銃は、ひとまとまりで1回だけ減る。長く当たり続けると、次の1回に入る', () => {
    const burst = (secs: number) => {
      const r = start('shield-std', [[0, 0, -350]], { foe: { gun: { damage: 3, spread: 0 } } });
      r.use();
      Object.assign(r.d.foes[0].pilot, { think: () => ({ ...neutralInput(), gun: r.d.ult.t < secs }) });
      r.go(secs + 1);
      expect(r.me.hp).toBe(r.me.maxHp);
      return 3 - r.d.ult.uses;
    };
    expect([burst(0.2), burst(1.2), burst(2.5)]).toEqual([1, 1, 2]);
  });
  it('一斉に撃たれた小型ミサイルも、まとめて1回か2回で防ぎきる', () => {
    const r = start('shield-std', [[0, 0, -900]], { foe: { ults: [FOE_ULTS.barrage] } }), { foe } = r, c = r.me.craft;
    r.use();
    for (let i = 0; i < 12; i++) r.d.launch(foe, c.pos.clone().addScaledVector(c.fwd, -500 - i * 30).addScaledVector(c.right, (i % 3) * 20), c.fwd, 640, r.d.foes[0].ult!.swarm!);
    r.go(5, {}, () => !r.d.missiles.length);
    expect(r.me.hp).toBe(r.me.maxHp);
    expect(r.d.ult.uses).toBeGreaterThanOrEqual(1);
  });
  it('使わなければ12秒で切れ、使い残した回数ぶん、次のゲージに回る。海への衝突は防がない', () => {
    const left = (shots: number) => {
      const r = start('shield-std', [[0, 0, 4000]]), u = r.use();
      expect(u.left).toBeCloseTo(12, 1);
      for (let i = 0; i < shots; i++, r.go(1)) r.shoot();
      r.go(u.left + DT);
      expect(r.seen.filter((e) => e.type === 'ult').map((e) => e.phase)).toEqual(['start', 'end']);
      clean(r);
      return u.gauge;
    };
    const [all, some, none] = [left(0), left(2), left(3)];
    expect([all, some]).toEqual([expect.closeTo(0.45, 1), expect.closeTo(0.15, 1)]);
    expect(none).toBeLessThan(0.05);
    const sea = start('shield-std', [[0, 0, 4000]]);
    sea.use();
    sea.s.craft.place(V(0, 8, 0), 0, -0.6, 300);
    sea.go(0.5);
    expect([sea.s.phase, sea.d.outcome]).toEqual(['crashed', 'lose']);
    clean(sea);
  });
  it('照り返し: 返したミサイルは、撃った相手に当たる。機銃と体当たりは、相手が傷つく', () => {
    const r = start('shield-mirror', [[0, 0, -900], [600, 0, -500]]), c = r.me.craft, [a, b] = r.d.foes.map((x) => x.fighter);
    r.use();
    r.d.launch(b, c.pos.clone().addScaledVector(c.fwd, -200), c.fwd, 760);
    r.go(2, {}, () => r.of('ward').length > 0);
    // 爆発せずに向きを変える
    expect(r.of('boom')).toHaveLength(0);
    const back = r.d.missiles.find((m) => m.side === 'player')!;
    expect([back.prey === b, back.owner === r.me, r.d.missiles.length]).toEqual([true, true, 1]);
    r.go(6, {}, () => !r.d.missiles.length);
    expect(a.maxHp - a.hp).toBe(0);
    expect(b.maxHp - b.hp).toBeCloseTo(b.missile.damage * 2, 3);
    r.go(1);
    r.shoot(0);
    expect(a.maxHp - a.hp).toBeCloseTo(5 * 2, 5);
    expect(r.me.hp).toBe(r.me.maxHp);
  });
  it('照り返し: 撃った相手がもう墜ちていれば、防ぐだけ', () => {
    const r = start('shield-mirror', [[0, 0, -900], [600, 0, -500]]), c = r.me.craft;
    r.use();
    r.d.launch(r.foe, c.pos.clone().addScaledVector(c.fwd, -200), c.fwd, 760);
    r.d.missiles[0].owner = Object.assign(Object.create(r.foe), { hp: 0 });
    r.go(2, {}, () => !r.d.missiles.length);
    expect([r.me.hp, r.of('ward').length, r.d.missiles.length]).toEqual([r.me.maxHp, 1, 0]);
  });
  it('恒温: 張っている間だけ、寒さや熱を受けつけない。割れても、時間が切れても、墜ちても元に戻る', () => {
    const ends: ((r: Scene) => void)[] = [
      (r) => r.go(20.2),
      (r) => { r.shoot(); r.go(1); r.shoot(); r.go(0.1); },
      (r) => { r.d.damage(r.me, 1e6, V(0, 0, 0), 'ground', r.seen); r.go(0.1); },
    ];
    for (const end of ends) {
      const r = start('shield-warm', [[0, 0, 3000]]);
      expect(r.me.sheltered).toBe(false);
      r.use();
      expect([r.me.sheltered, r.d.ult.uses]).toEqual([true, 2]);
      end(r);
      clean(r);
    }
    expect(start('shield-std').use().spec.extra).toBe(0);
    // 効き目のある空域が、実際にある
    expect(STAGES.length && Object.keys(CLIMATES)).toContain('frost');
  });
  it('守るのは自機だけ。母艦への攻撃は防がず、回数も減らない', () => {
    const w = fleet('guard', 'shield-std');
    w.use();
    const { hp } = w.b.ship;
    w.d.damage(w.b.ship, 100, V(0, 0, 0), 'missile', []);
    expect([hp - w.b.ship.hp, w.d.ult.uses]).toEqual([100, 3]);
  });
});

describe('祝福', () => {
  it('標準: 1秒ごとに耐久が戻る。最大は超えない', () => {
    const r = start('bless-std', [[0, 0, 3000]]), { power, count } = r.build.ult;
    r.me.hp = 30;
    r.use();
    expect(r.me.hp).toBe(30 + power);
    r.go(4.5);
    expect(r.me.hp).toBe(30 + power * 5);
    r.go(6);
    expect([r.me.hp, r.of('bell').length]).toEqual([30 + power * count, count]);
    clean(r);
    const full = start('bless-std', [[0, 0, 3000]]);
    full.me.hp = full.me.maxHp - 6;
    full.use();
    full.go(10.2);
    expect(full.me.hp).toBe(full.me.maxHp);
    expect(full.of('bell').reduce((a, e) => a + e.healed, 0)).toBe(6);
  });
  it('呪い: 届く敵すべての舵・速さ・攻撃が弱まり、受ける損害が増える。切れると元に戻る', () => {
    const turned = (mod: string | null) => {
      const r = start(mod ?? 'bless-curse', [[0, 0, 900], [500, 0, 2000], [0, 0, 3500]]);
      if (mod) r.use();
      Object.assign(r.d.foes[0].pilot, { think: () => ({ ...neutralInput(), roll: 1 }) });
      const c = r.foe.craft, h = c.heading;
      r.go(1);
      r.d.damage(r.foe, 100, r.me.craft.pos, 'gun', []);
      r.shoot(0);
      return { r, turn: Math.abs(c.heading - h), dealt: r.foe.maxHp - r.foe.hp, hurt: r.me.maxHp - r.me.hp };
    };
    const on = turned('bless-curse'), off = turned(null), k = on.r.build.ult.extra;
    expect(on.r.d.foes.map((x) => x.fighter.weak)).toEqual([k, k, 1]);
    expect(on.r.of('curse')).toHaveLength(2);
    expect(on.turn).toBeLessThan(off.turn * 0.8);
    expect(on.dealt).toBeCloseTo(100 / k, 5);
    expect([on.hurt, off.hurt]).toEqual([expect.closeTo(5 * k, 5), 5]);
    // 自分は治らない
    on.r.go(10.2);
    expect(on.r.of('bell')).toHaveLength(0);
    clean(on.r);
    on.r.go(DT * 2);
    expect([on.r.foe.craft.turnMul, on.r.foe.craft.thrustMul]).toEqual([1, 1]);
  });
  it('呪い: あとから近づいた敵にもかかり、離れても、終わるまで解けない。だれにも届かなければ、効果なしで終わる', () => {
    const r = start('bless-curse', [[0, 0, 5000]]);
    r.use();
    r.go(1);
    expect([r.foe.weak, r.d.ult.hit]).toEqual([1, false]);
    r.foe.craft.place(r.me.craft.pos.clone().add(V(0, 0, -2000)), 0, 0, 300);
    r.go(DT * 2);
    expect(r.foe.weak).toBeLessThan(1);
    r.foe.craft.place(r.me.craft.pos.clone().add(V(0, 0, -6000)), 0, 0, 300);
    r.go(1);
    expect(r.foe.weak).toBeLessThan(1);
    const far = start('bless-curse', [[0, 0, 5000]]);
    far.use();
    expect(ultView(far.d).state).toBe('busy');
    far.go(10.2);
    expect(far.seen.filter((e) => e.type === 'ult').at(-1)).toMatchObject({ phase: 'end', hit: false });
  });
  it('施し: 3秒ごとにミサイルとフレアが1つ戻り、砲身も冷える。積める数は超えない', () => {
    const r = start('bless-alms', [[0, 0, 3000]]), { me } = r;
    me.hp = 40;
    me.missiles = 1;
    me.flares = 0;
    me.heat = 0.9;
    r.use();
    r.go(2.2);
    expect([me.missiles, me.flares, me.heat < 0.3]).toEqual([2, 1, true]);
    r.go(8);
    expect([me.hp, me.missiles, me.flares]).toEqual([60, 4, me.kit.flares]);
    expect(r.of('bell').filter((e) => e.gift)).toHaveLength(3);
    clean(r);
  });
});

describe('魂喰い', () => {
  const fire = (mod: string, o: { hp?: number; load?: Load; at?: [number, number, number][] } = {}) => {
    const r = start(mod, o.at ?? [[0, 0, 350]], { load: o.load });
    r.me.hp = o.hp ?? 30;
    r.me.craft.ab = 0.2;
    r.use();
    r.go(2, { gun: true });
    return { r, dealt: r.foe.maxHp - r.foe.hp };
  };
  it('標準: 与えた損害の半分が耐久に戻る。最大は超えない', () => {
    const { r, dealt } = fire('leech-std');
    expect(dealt).toBeGreaterThan(40);
    expect(r.me.hp).toBeCloseTo(30 + dealt * 0.5, 3);
    expect(r.of('drain').reduce((a, e) => a + e.amount, 0)).toBeCloseTo(dealt, 3);
    r.go(1);
    const { hp } = r.me;
    r.go(8);
    expect(r.me.hp).toBe(hp);
    clean(r);
    // 終わったあとは、当てても戻らない
    r.go(1, { gun: true });
    expect(r.me.hp).toBe(hp);
    expect(fire('leech-std', { hp: 95 }).r.me.hp).toBe(100);
  });
  it('当てられなければ、何も戻らない', () => {
    const { r } = fire('leech-std', { at: [[900, 0, 350]] });
    expect([r.me.hp, r.d.ult.hit]).toEqual([30, false]);
  });
  it('相打ちになっても、墜ちた自機が生き返らない', () => {
    const r = start('leech-std', [[0, 0, 300]], { foe: { hp: 30 } });
    r.use();
    r.d.shoot('player', r.foe.craft.pos.clone(), r.foe.craft.vel.clone(), 1e3, 0);
    r.d.damage(r.me, 1e6, V(0, 0, 0), 'gun', r.seen, r.foe);
    r.go(0.2);
    expect([r.me.hp, r.foe.hp, r.d.outcome]).toEqual([0, 0, 'lose']);
  });
  it('血の昂り: 治らないかわりに、与えた損害のぶんだけ強くなり続ける。上限があり、終わると戻る', () => {
    const r = start('leech-rage', [[0, 0, 350]]), { me } = r, { size, reach } = r.build.ult;
    me.hp = 30;
    r.use();
    const steps: number[] = [];
    for (let i = 0; i < 6; i++) {
      r.d.damage(r.foe, reach / 5 / me.power, me.craft.pos, 'gun', r.seen);
      steps.push(me.power);
    }
    for (let i = 1; i < 5; i++) expect(steps[i]).toBeGreaterThan(steps[i - 1]);
    expect(steps[4]).toBeCloseTo(size, 5);
    expect(steps[5]).toBeCloseTo(size, 5);
    r.go(DT);
    expect([me.hp, me.rapid > 1.2, me.craft.turnMul > 1.1]).toEqual([30, true, true]);
    r.go(10);
    clean(r);
    expect(me.craft.turnMul).toBeCloseTo(1, 1);
  });
  it('貪り: 当てるたびに、砲身が冷え、加速のタンクも戻る', () => {
    const a = fire('leech-feast').r.me, b = fire('leech-std').r.me;
    expect(a.heat).toBeLessThan(b.heat * 0.6);
    expect(a.craft.ab).toBeGreaterThan(b.craft.ab + 0.3);
    expect(a.hp).toBeLessThan(b.hp);
  });
});

describe('超化', () => {
  it('標準: すべての力が上がり、守りも固くなる。終わると元に戻る', () => {
    const r = start('over-std', [[0, 0, 700]]), { me } = r;
    r.use();
    r.go(DT);
    for (const k of [me.power, me.rapid, me.agile, me.thrust, me.keen, me.craft.turnMul, me.craft.thrustMul]) expect(k).toBeGreaterThan(1.05);
    r.shoot();
    expect(me.maxHp - me.hp).toBeCloseTo(5 / r.build.ult.power, 5);
    expect(me.craft.abFree).toBe(true);
    r.go(7.2);
    clean(r);
    r.go(DT);
    expect([me.craft.thrustMul, me.craft.abFree]).toEqual([1, false]);
  });
  it('捕捉が早くなる', () => {
    const locked = (use: boolean) => {
      const r = start('over-std', [[60, 0, 900]]);
      r.go(0.5, { roll: -1 });
      if (use) r.use();
      r.me.lock = 0;
      r.foe.craft.place(r.me.craft.pos.clone().addScaledVector(r.me.craft.fwd, 900), r.me.craft.heading, 0, 300);
      r.go(0.3);
      return r.me.lock;
    };
    expect(locked(true)).toBeGreaterThan(locked(false) * 1.15);
  });
  it('光弾: 機銃が替わり、並んだ敵を突き抜ける。同じ敵には1発で1回だけ当たる', () => {
    const r = start('over-ray', [[0, 0, 400], [0, 0, 700]]), { me } = r, [a, b] = r.d.foes.map((x) => x.fighter);
    r.use();
    expect([me.gun, me.sight]).toEqual([RAY_GUN, RAY_GUN]);
    r.d.shoot('player', a.craft.pos.clone().add(V(0, 0, 60)), me.craft.vel.clone().addScaledVector(me.craft.fwd, RAY_GUN.speed), 10, 0);
    r.go(0.3);
    const hits = r.of('hit').map((e) => e.foe.fighter);
    expect(hits).toEqual([a, b]);
    expect([a.maxHp - a.hp, b.maxHp - b.hp]).toEqual([expect.closeTo(10 * me.power, 5), expect.closeTo(10 * me.power, 5)]);
  });
  it('光弾: 替わる前に過熱していても撃てる。撃った弾は、機銃が戻ったあともそのまま飛んで当たる', () => {
    const r = start('over-ray', [[0, 0, 1700]], { load: { gun: 'gun-temper' } }), { me } = r;
    me.heat = 1;
    me.overheated = true;
    r.use();
    r.go(r.d.ult.left - 0.1, { gun: true });
    expect(r.d.shots).toBeGreaterThan(60);
    const { hits } = r.d;
    r.go(0.3, {}, () => !r.d.ult.phase);
    clean(r);
    expect(r.d.bullets.some((b) => b.gun === RAY_GUN)).toBe(true);
    r.go(1);
    expect(r.d.hits).toBeGreaterThan(hits);
    expect(me.gun.temper).toBeDefined();
  });
  it('流星: 敵が後ろにいても、捕捉を待たずに次々と撃てる。終わると、弾数も捕捉も元に戻る', () => {
    const r = start('over-meteor', [[60, 0, -900]]), { me } = r, count = r.build.ult.count;
    me.missiles = 1;
    me.reload = 5;
    r.use();
    r.go(DT * 2);
    expect([me.missile, me.missiles, me.lock]).toEqual([METEOR, count, 1]);
    for (let i = 0; i < 60 && r.d.ult.phase; i++) r.go(0.1, { missile: true });
    expect(r.of('missile').filter((e) => e.side === 'player')).toHaveLength(count / METEOR.salvo);
    r.go(3, {}, () => !r.d.ult.phase);
    clean(r);
    expect([me.missiles, me.maxMissiles, me.lock < 1]).toEqual([1, r.build.missile.count, true]);
    expect(me.reload).toBeCloseTo(5, 0);
    expect(r.foe.maxHp - r.foe.hp).toBeGreaterThan(METEOR.damage * 4);
  });
  it('流星: 撃ったミサイルは、替えたものが戻ったあとも飛び続けて当たる', () => {
    const r = start('over-meteor', [[0, 0, 2600]]);
    r.use();
    r.go(r.d.ult.left - 0.3);
    r.go(DT, { missile: true });
    const [m] = r.d.missiles;
    r.go(1, {}, () => !r.d.ult.phase);
    expect([r.me.missile === METEOR, r.d.missiles.includes(m), m.spec]).toEqual([false, true, METEOR]);
    r.go(6, {}, () => !r.d.missiles.length);
    expect(r.foe.maxHp - r.foe.hp).toBeGreaterThan(METEOR.damage);
  });
});

describe('幻影の「疾影」', () => {
  it('消えている間は速く、よく曲がり、加速のタンクも減らない。耐久は戻らない', () => {
    const run = (mod: string) => {
      const r = start(mod, [[0, 0, 4000]]), c = r.me.craft;
      r.me.hp = 50;
      r.use();
      r.go(1, { boost: true });
      const { speed } = c, h = c.heading;
      r.go(0.5, { boost: true, roll: 1 });
      const turn = Math.abs(c.heading - h);
      r.go(2.5, { boost: true });
      const { ab } = c;
      r.go(1);
      clean(r);
      r.go(DT);
      return { speed, turn, ab, hp: r.me.hp, mul: [c.turnMul, c.thrustMul, c.abFree] };
    };
    const swift = run('stealth-swift'), std = run('stealth-ambush');
    expect(swift.speed).toBeGreaterThan(std.speed + 10);
    expect(swift.turn).toBeGreaterThan(std.turn * 1.15);
    expect([swift.ab, std.ab < 0.6]).toEqual([1, true]);
    expect([swift.hp, swift.mul]).toEqual([50, [1, 1, false]]);
  });
  it('古いセーブの「潜伏修復」は、持ち物も、3機の装備も、選んだ改造も「疾影」に替わる', () => {
    const old = { ult: 'ult-stealth', mod: 'stealth-mend' }, raw = { version: 2, owned: ['ult-stealth', 'stealth-mend'], loadout: { ...DEFAULT_LOADOUT, ...old }, planes: [{ ...DEFAULT_LOADOUT, ...old }, { ...DEFAULT_LOADOUT }, { ...DEFAULT_LOADOUT, ...old }], mods: { 'ult-stealth': 'stealth-mend' } };
    const d = parseSave(JSON.stringify(raw));
    expect(d.owned).toContain('stealth-swift');
    expect(d.owned).not.toContain('stealth-mend');
    expect(d.planes.map((p) => p.mod)).toEqual(['stealth-swift', 'laser-std', 'stealth-swift']);
    expect([d.loadout.mod, d.mods['ult-stealth']]).toEqual(['stealth-swift', 'stealth-swift']);
    // 「全パーツを試す」の前の装備も同じ
    const kept = parseSave(JSON.stringify({ ...raw, settings: { unlockAll: true }, kept: { loadout: raw.loadout, mods: raw.mods, planes: raw.planes } })).kept!;
    expect([kept.loadout.mod, kept.mods['ult-stealth'], kept.planes![2].mod]).toEqual(['stealth-swift', 'stealth-swift', 'stealth-swift']);
  });
});

/** 島のない海の、母艦戦 */
function fleet(op: 'guard' | 'raid', mod: string) {
  const ult = ULTS.find((u) => u.mods.some((m) => m.id === mod))!.id, planes = [0, 1, 2].map(() => ({ ...DEFAULT_LOADOUT, ult, mod })), b = new Battle(op, 2, planes);
  const s = new FlightSession({ ...STAGES[0], islands: [] }, computeBuild(planes[0]), OPTS, { smoke: 0, booster: 0 }, null, 5, null, b);
  s.skipLaunch();
  s.craft.place(V(0, 2600, 0), 0, 0, 260);
  const d = s.duel!, seen: DuelEvent[] = [];
  const go = (secs: number, input: Input = {}, stop?: () => boolean) => {
    for (let t = 0; t < secs - 1e-6 && !stop?.(); t += DT) {
      for (const e of s.update({ ...neutralInput(), ...input }, DT)) if (e.type === 'duel') seen.push(e.e);
      input = { ...input, ult: false, missile: false };
    }
  };
  /** 操縦に慣れるまでの猶予と、敵の登場を待ってから使う */
  const use = () => {
    go(20, {}, () => s.phaseTime > 1.6 && d.enemy.alive);
    d.ult.gauge = 1;
    go(DT, { ult: true });
    go(1, {}, () => d.ult.phase === 'active');
  };
  return { s, d, b, go, use, seen };
}

describe('途中で止まっても、元に戻る', () => {
  /** 発動して、少し戦う */
  const active = (r: Scene) => {
    r.use();
    r.go(0.6, { gun: true, missile: true });
    expect(r.d.ult.phase).toBe('active');
  };
  it.each(NEW)('%s: 撃墜されたとき、敵を倒したとき', (_, mod) => {
    for (const who of ['player', 'enemy'] as const) {
      const r = start(mod, [[0, 0, 400]]);
      active(r);
      r.d.damage(r.d[who], 1e9, V(0, 0, 0), 'ground', r.seen);
      r.go(0.1);
      expect(r.d.outcome).toBe(who === 'enemy' ? 'win' : 'lose');
      clean(r);
    }
  });
  it.each(NEW)('%s: 連戦で、次の相手に移るとき', (_, mod) => {
    const r = start(mod, [[0, 0, 400]], { run: new Gauntlet(3) });
    active(r);
    r.d.damage(r.foe, 1e9, V(0, 0, 0), 'ground', r.seen);
    r.go(0.1);
    clean(r);
    r.go(8, {}, () => r.s.run!.n > 1);
    expect(r.d.enemy.alive).toBe(true);
    clean(r);
  });
  it.each(NEW)('%s: 母艦戦で墜とされ、別の機体に乗り換えるとき', (_, mod) => {
    const w = fleet('guard', mod);
    w.use();
    w.go(0.5, { gun: true, missile: true });
    expect(w.d.ult.phase).toBe('active');
    const { ult } = w.d;
    w.d.player.hp = 0;
    w.go(DT);
    expect(w.s.phase).toBe('crashed');
    // 間を置かずに乗り換えても、呪いは残らない
    expect(w.s.sortie(1)).toHaveLength(1);
    expect(w.d.ult).not.toBe(ult);
    clean({ d: w.d, build: w.s.build });
    w.go(1);
    clean({ d: w.d, build: w.s.build });
  });
});

it('麻痺網: 敵がしびれている間に墜とされ、別の ULT の機体に乗り換えても、敵の動きが壊れない', () => {
  const w = fleet('guard', 'emp-wide'), other = w.b.planes[1];
  Object.assign(other, { build: computeBuild({ ...DEFAULT_LOADOUT, ult: 'ult-barrage', mod: 'barrage-keen' }) });
  w.go(30, {}, () => w.d.live.some((x) => x.hunter));
  const x = w.d.live.find((v) => v.hunter)!, f = x.fighter;
  f.craft.place(w.s.craft.pos.clone().add(V(0, 0, -900)), 0, 0, 300);
  w.use();
  w.go(3, {}, () => f.shocked > 0);
  expect(f.shocked).toBeGreaterThan(0);
  w.d.player.hp = 0;
  w.go(DT);
  w.s.sortie(1);
  w.go(1);
  expect([f.shocked <= 0, f.craft.turnMul > 0.5, Number.isFinite(f.craft.pos.x + f.craft.vel.x)]).toEqual([true, true, true]);
});

describe('母艦戦の、機体ではない敵', () => {
  const near = (w: ReturnType<typeof fleet>, x: Foe, dist: number) => {
    const p = x.fighter.craft.pos;
    w.s.craft.place(V(p.x, p.y + 260, p.z + dist), 0, 0, 260);
  };
  it('呪いは、対艦ミサイルを遅くして威力も下げ、砲台の弾も弱める', () => {
    const w = fleet('guard', 'bless-curse');
    w.b.flak.off = 1e9;
    w.go(60, {}, () => w.d.foes.some((x) => x.def.role === 'torpedo'));
    const t = w.d.foes.find((x) => x.def.role === 'torpedo')!;
    w.go(2);
    const { speed } = t.fighter.craft;
    near(w, t, 900);
    w.use();
    w.go(2);
    expect(t.fighter.weak).toBeLessThan(1);
    expect(t.fighter.craft.speed).toBeLessThan(speed * 0.8);
    const { hp } = w.b.ship;
    // 当たるところまで進める。呪いが解けていれば、もとの威力に戻る
    w.go(40, {}, () => !t.alive || !w.d.ult.phase);
    if (!t.alive) expect(hp - w.b.ship.hp).toBeCloseTo(t.def.torpedo!.damage * 0.7, 3);
    const raid = fleet('raid', 'bless-curse'), gun = raid.b.target!.parts.find((x) => x.def.role === 'gun')!;
    near(raid, gun, 700);
    raid.use();
    raid.go(DT * 2);
    expect(gun.fighter.weak).toBeLessThan(1);
    const { hp: before } = raid.d.player;
    raid.d.player.grace = 0;
    raid.d.damage(raid.d.player, 10, gun.fighter.craft.pos, 'gun', [], gun.fighter);
    expect(before - raid.d.player.hp).toBeCloseTo(7, 5);
  });
  it('照り返しは、発射機のミサイルと砲台の弾を、撃った部位へ返す', () => {
    const w = fleet('raid', 'shield-mirror'), parts = w.b.target!.parts, sam = parts.find((x) => x.def.role === 'sam')!, gun = parts.find((x) => x.def.role === 'gun')!;
    near(w, sam, 900);
    w.use();
    const me = w.d.player, c = me.craft, hp = [sam.fighter.hp, gun.fighter.hp];
    me.grace = 0;
    w.d.launch(sam.fighter, c.pos.clone().addScaledVector(c.fwd, 200), c.fwd.clone().negate(), 700);
    w.go(8, {}, () => sam.fighter.hp < hp[0]);
    expect(sam.fighter.hp).toBeLessThan(hp[0]);
    w.d.damage(me, 3, gun.fighter.craft.pos, 'gun', [], gun.fighter);
    expect(hp[1] - gun.fighter.hp).toBeCloseTo(6, 5);
    expect(me.hp).toBe(me.maxHp);
  });
  it('光弾も、閉じた装甲にははじかれる。魂喰いは、部位や対艦ミサイルに当てても治る', () => {
    const w = fleet('raid', 'over-ray'), bridge = w.b.target!.parts.find((x) => x.def.role === 'bridge')!, p = bridge.fighter.craft.pos;
    near(w, bridge, 900);
    w.use();
    w.d.shoot('player', p.clone().add(V(0, 0, 60)), V(0, 0, -RAY_GUN.speed), 10, 0);
    w.go(0.1);
    expect([w.seen.some((e) => e.type === 'block'), bridge.fighter.hp]).toEqual([true, bridge.fighter.maxHp]);
    const l = fleet('raid', 'leech-std'), gun = l.b.target!.parts.find((x) => x.def.role === 'gun')!;
    near(l, gun, 900);
    l.use();
    l.d.player.hp = 40;
    l.d.damage(gun.fighter, 50, V(0, 0, 0), 'gun', []);
    expect(l.d.player.hp).toBeCloseTo(65, 5);
  });
  it('施しは、母艦も少し直す。最大は超えない', () => {
    const w = fleet('guard', 'bless-alms');
    w.go(2);
    w.b.ship.hp = 500;
    w.use();
    w.go(10.2);
    expect(w.b.ship.hp).toBe(530);
    const full = fleet('guard', 'bless-alms');
    full.use();
    full.go(10.2);
    expect(full.b.ship.hp).toBeLessThanOrEqual(full.b.ship.maxHp);
  });
});

it('敵が何機いても、4種類とも数値が壊れない', () => {
  for (const [name, mod] of NEW) {
    const r = start(mod, [[0, 0, 500], [300, 0, 700], [-300, 50, 600]], { free: true, foe: { ...squad(OPPONENTS[2], 3)[0] } });
    for (let i = 0; i < 25; i++) {
      r.d.ult.gauge = 1;
      r.go(1, { ult: true, gun: i % 2 === 0, missile: true, roll: Math.sin(i) * 0.6 });
      const { me } = r;
      expect(me.hp >= 0 && me.hp <= me.maxHp && me.heat >= 0 && me.heat <= 1 && me.craft.ab >= 0 && me.craft.ab <= 1 && me.missiles >= 0 && me.missiles <= me.maxMissiles, name).toBe(true);
    }
  }
});
