import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { OPPONENTS, TARGET } from '../src/data/opponents';
import { baseBuild, computeBuild, DEFAULT_LOADOUT, modsOf, partById, PARTS, type Loadout } from '../src/data/parts';
import { STAGES } from '../src/data/stages';
import { Aircraft, neutralInput, type ControlInput } from '../src/sim/aircraft';
import type { DuelEvent } from '../src/sim/duel';
import { FlightSession } from '../src/sim/session';
import { MOVES } from '../tools/chase';
import { range } from '../tools/arms';

const DT = 1 / 60;
const straight = () => ({});
type Range = ReturnType<typeof range>;
const dealt = (r: Range) => r.d.enemy.maxHp - r.d.enemy.hp;
const names = (r: Range) => r.events.map((e) => e.type);
const count = (r: Range, type: DuelEvent['type']) => r.events.filter((e) => e.type === type).length;

/** 装備を1つ替えた機体を、水平に飛ばす */
const craft = (l: Partial<Loadout> = {}, speed = 300) => {
  const a = new Aircraft(computeBuild({ ...DEFAULT_LOADOUT, ...l }).stats);
  a.place(new Vector3(0, 1000, 0), 0, 0, speed);
  return a;
};
const fly = (a: Aircraft, secs: number, inp: Partial<ControlInput> = {}) => {
  for (let t = 0; t < secs - 1e-6; t += DT / 2) a.step({ ...neutralInput(), ...inp }, DT / 2);
  return a;
};
/** 1秒間に回った角度 */
const turned = (a: Aircraft, inp: Partial<ControlInput> = { roll: 1 }) => {
  const h = a.heading;
  fly(a, 0.8, inp);
  return Math.abs(a.heading - h);
};

describe('機関銃', () => {
  /** dist m 後ろに付いて、狙い続けて4秒撃ったときの損害 */
  const burst = (gun: string, dist: number, o: Partial<Loadout> = {}) => {
    const r = range({ gun, ...o }, dist, MOVES['軽く左右']);
    r.run(0.6, {}, true);
    r.run(4, () => {
      const c = r.s.craft;
      c.speed = r.d.enemy.craft.speed + (c.pos.distanceTo(r.d.enemy.craft.pos) - dist) * 0.8;
      return { gun: true };
    }, true);
    return { dmg: dealt(r), r };
  };

  it.each(PARTS.filter((p) => p.slot === 'gun').map((p) => [p.name, p.id] as const))('%s: 得意な距離で当てられ、標準の半分から2倍の損害に収まる', (_, id) => {
    const near = id === 'gun-shot' ? 160 : 450, k = burst(id, near).dmg / burst('gun-std', near).dmg;
    expect(k).toBeGreaterThan(0.5);
    expect(k).toBeLessThan(2);
  });
  it('散弾砲は近くで強く、離れると当たらない。長砲身砲だけは遠くへ届く', () => {
    expect(burst('gun-shot', 160).dmg).toBeGreaterThan(burst('gun-std', 160).dmg * 1.15);
    expect(burst('gun-shot', 700).dmg).toBeLessThan(burst('gun-std', 700).dmg * 0.2);
    expect(burst('gun-long', 1550).dmg).toBeGreaterThan(60);
    expect(burst('gun-std', 1550).dmg).toBe(0);
  });
  it('性能どおりの速さで弾が出て、撃ち続けると過熱して止まり、冷えるとまた撃てる', () => {
    for (const p of PARTS.filter((x) => x.slot === 'gun')) {
      const r = range({ gun: p.id }, 3000, straight), g = r.d.player.gun;
      const secs = g.hold * 0.9;
      r.run(secs, { gun: true });
      const want = g.rate * secs * g.pellets;
      expect(r.d.shots, p.name).toBeGreaterThan(want * 0.9 - g.pellets);
      expect(r.d.shots, p.name).toBeLessThan(want * 1.05 + g.pellets * 1.01);
      r.run(1, { gun: true });
      expect(r.d.player.overheated, p.name).toBe(true);
      const n = r.d.shots;
      r.run(g.cool, {});
      r.run(0.5, { gun: true });
      expect(r.d.shots, p.name).toBeGreaterThan(n);
    }
  });
  it('撹乱弾は、当てるほど敵の舵を鈍らせ、当てるのをやめると戻る', () => {
    const { r } = burst('gun-jam', 450);
    expect(r.d.enemy.jam).toBeGreaterThan(0.2);
    expect(r.d.enemy.jam).toBeLessThanOrEqual(0.35);
    expect(r.d.enemy.craft.turnMul).toBeLessThan(0.8);
    r.run(3.5, {});
    expect([r.d.enemy.jam, r.d.enemy.craft.turnMul]).toEqual([0, 1]);
  });
  it('焼入れ弾は、砲身が熱いほど1発が重い', () => {
    const one = (heat: number) => {
      const r = range({ gun: 'gun-temper' }, 300, straight);
      r.run(0.5, {}, true);
      r.d.player.heat = heat;
      r.run(DT, { gun: true }, true);
      r.run(0.4, {}, true);
      return dealt(r);
    };
    expect(one(0)).toBeGreaterThan(0);
    expect(one(0.95)).toBeGreaterThan(one(0) * 2);
  });
  it('防空砲は、撃っている間だけ、前から来るミサイルを落とす', () => {
    const shot = (gun: string, fire: boolean) => {
      const r = range({ gun }, 3000, straight), c = r.s.craft;
      r.d.launch('enemy', c.pos.clone().addScaledVector(c.fwd, 1500), c.fwd.clone().negate(), 700);
      r.run(4, { gun: fire });
      return [count(r, 'intercept'), r.d.player.hp];
    };
    expect(shot('gun-flak', true)).toEqual([1, 100]);
    expect(shot('gun-flak', false)[0]).toBe(0);
    expect(shot('gun-std', true)[0]).toBe(0);
    expect(shot('gun-std', true)[1]).toBeLessThan(100);
  });
});

describe('ミサイル', () => {
  /** 後ろ(残り火だけは前)から、まっすぐ飛ぶ敵へ1回撃つ */
  const fire = (missile: string, dist: number, move: (t: number) => Partial<ControlInput> = straight, o: { side?: number; aim?: boolean } = {}) => {
    const rear = partById(missile).id === 'msl-ember', r = range({ missile }, rear ? -dist : dist, move, { side: o.side ?? 20 });
    r.run(2.5, {}, !rear && o.aim !== false);
    r.run(0.02, { missile: true }, !rear && o.aim !== false);
    r.run(6, {}, !rear && o.aim !== false);
    return r;
  };
  it.each(PARTS.filter((p) => p.slot === 'missile').map((p) => [p.name, p.id] as const))('%s: 得意な距離でまっすぐ飛ぶ敵に当たり、撃ったぶんだけ減って、また補充される', (_, id) => {
    const r = fire(id, 700), m = r.d.player.missile, me = r.d.player;
    expect(count(r, 'missile')).toBe(1);
    expect(dealt(r)).toBeGreaterThan(m.damage * 0.9);
    expect(me.maxMissiles).toBe(m.count);
    const left = me.missiles;
    r.run(m.reload * (me.maxMissiles - left) + 1, {});
    expect(me.missiles).toBe(me.maxMissiles);
    r.run(m.reload * 2, {});
    expect(me.missiles).toBe(me.maxMissiles);
  });
  it('小蜂は2発ずつ。残りが1発なら1発だけ撃つ', () => {
    const r = range({ missile: 'msl-bee' }, 900, straight);
    r.run(2, {}, true);
    expect(r.d.player.missiles).toBe(8);
    r.run(0.02, { missile: true }, true);
    expect([r.d.player.missiles, r.d.missiles.length]).toEqual([6, 2]);
    r.d.player.missiles = 1;
    r.d.player.missileCd = 0;
    r.run(0.02, { missile: true }, true);
    expect([r.d.player.missiles, r.d.missiles.length]).toEqual([0, 3]);
  });
  it('花火は、敵の手前で6つに分かれる', () => {
    const r = fire('msl-flower', 900);
    expect(count(r, 'split')).toBe(1);
    expect(count(r, 'boom')).toBeGreaterThanOrEqual(3);
  });
  it('見切り弾には、フレアが効かない', () => {
    const fooled = (missile: string) => {
      let n = 0;
      for (let seed = 1; seed <= 12; seed++) {
        const r = range({ missile }, 900, straight, { seed });
        r.run(2.5, {}, true);
        r.run(0.02, { missile: true }, true);
        r.d.enemy.flares = 9;
        const think = r.d.pilot.think;
        Object.assign(r.d.pilot, { think: (...a: Parameters<typeof think>) => ({ ...think(...a), flare: true }) });
        r.run(5, {}, true);
        n += count(r, 'decoyed');
      }
      return n;
    };
    expect(fooled('msl-keen')).toBe(0);
    expect(fooled('msl-std')).toBeGreaterThan(8);
  });
  it('手綱は、捕捉しなくても撃て、機首を向けた先へ曲がっていく', () => {
    const r = range({ missile: 'msl-rein' }, 1500, straight, { side: 900 });
    r.run(0.1, {});
    expect(r.d.player.lock).toBe(1);
    r.run(0.02, { missile: true });
    const m = r.d.missiles[0];
    // 敵とは反対の左へ機首を振ると、ミサイルも左へ向かう
    r.run(1.6, { roll: -0.6 });
    expect(m.dir.x).toBeLessThan(-0.3);
    expect(dealt(r)).toBe(0);
    // 敵を狙い続ければ、当たる
    expect(dealt(fire('msl-rein', 900, MOVES['切り返し']))).toBeGreaterThan(50);
  });
  it('残り火は、後ろの敵だけを捕捉する', () => {
    const lock = (missile: string, dist: number) => {
      const r = range({ missile }, dist, straight);
      r.run(3, {});
      return r.d.player.lock;
    };
    expect([lock('msl-ember', -700), lock('msl-ember', 700)]).toEqual([1, 0]);
    expect([lock('msl-std', -700), lock('msl-std', 700)]).toEqual([0, 1]);
  });
  it('ゆさぶりを当てると、敵が息切れする', () => {
    const r = range({ missile: 'msl-shake' }, 700, straight);
    r.run(2.5, {}, true);
    r.run(0.02, { missile: true }, true);
    for (let i = 0; i < 300 && !dealt(r); i++) r.run(DT, {}, true);
    expect(dealt(r)).toBeGreaterThan(0);
    expect(r.d.pilot.mode).toBe('rest');
  });
  it('射撃訓練の標的機も、息切れすると曲がりが鈍り、時間がたつと戻る', () => {
    const s = new FlightSession(STAGES[0], baseBuild(), { assist: true, sensitivity: 1, aimAssist: 1 }, { smoke: 0, booster: 0 }, TARGET, 3);
    s.skipLaunch();
    const d = s.duel!, foe = d.enemy.craft;
    const turn = (secs: number) => {
      const from = foe.fwd.clone();
      for (let t = 0; t < secs; t += DT) s.update(neutralInput(), DT);
      return from.angleTo(foe.fwd);
    };
    for (let i = 0; i < 600 && !d.active; i++) s.update(neutralInput(), DT);
    turn(3);
    const usual = turn(2);
    d.pilot.tire(4);
    expect(turn(2)).toBeLessThan(usual * 0.75);
    expect(d.pilot.mode).toBe('rest');
    turn(2.2);
    expect(d.pilot.mode).toBe('attack');
  });
  it('敵を墜とすと、飛んでいた敵のミサイルは、撃った順によらず誘導を失う', () => {
    const r = range({ missile: 'msl-std' }, 700, straight, { hp: 10 });
    r.run(2.5, {}, true);
    r.run(0.02, { missile: true }, true);
    const c = r.s.craft, late = r.d.launch('enemy', c.pos.clone().addScaledVector(c.fwd, 4000), c.fwd.clone().negate(), 300);
    for (let i = 0; i < 300 && r.d.enemy.alive; i++) r.run(DT, {}, true);
    expect([r.d.enemy.alive, r.d.missiles.includes(late), late.chase]).toEqual([false, true, null]);
  });
  it('機体によって、積める数が変わる。どの組み合わせでも1発は積める', () => {
    const n = (l: Partial<Loadout>) => range(l, 900, straight).d.player.maxMissiles;
    expect([n({ body: 'body-swallow' }), n({}), n({ body: 'body-eagle' })]).toEqual([3, 4, 5]);
    for (const p of PARTS.filter((x) => x.slot === 'missile')) expect(n({ body: 'body-swallow', missile: p.id }), p.name).toBeGreaterThanOrEqual(1);
  });
});

describe('エンジン・翼・タンク', () => {
  it('瞬発ブースターは、押した瞬間に大きく加速する。細かく押し直しても、続けては効かない', () => {
    const gain = (engine: string, on: number, off: number) => {
      const a = craft({ engine }, 260);
      fly(a, 2);
      const v = a.speed;
      for (let t = 0; t < 1.2; t += on + off) {
        fly(a, on, { boost: true });
        fly(a, off);
      }
      return a.speed - v;
    };
    expect(gain('eng-dash', 0.6, 0.6)).toBeGreaterThan(gain('eng-std', 0.6, 0.6) + 40);
    // 0.2秒おきに押し直しても、押し続けたときより得はしない
    expect(gain('eng-dash', 0.1, 0.1)).toBeLessThan(gain('eng-dash', 1.2, 0) * 0.8);
  });
  it('低速過給機と可変翼は、遅いときによく曲がる。可変翼は、速いときによく伸びる', () => {
    expect(turned(craft({ engine: 'eng-low' }, 200))).toBeGreaterThan(turned(craft({}, 200)) * 1.08);
    expect(turned(craft({ wing: 'wing-swing' }, 200))).toBeGreaterThan(turned(craft({}, 200)) * 1.12);
    expect(turned(craft({ wing: 'wing-swing' }, 400))).toBeCloseTo(turned(craft({}, 400)), 1);
    const top = (l: Partial<Loadout>) => fly(craft(l, 400), 12, { boost: true }).speed;
    const free = (l: Partial<Loadout>) => { const a = craft(l, 400); a.abFree = true; return fly(a, 15, { boost: true }).speed; };
    expect(free({ wing: 'wing-swing' })).toBeGreaterThan(free({}) + 40);
    expect(top({ engine: 'eng-high' })).toBeGreaterThan(top({}));
  });
  it('熱回収機関は、アフターバーナーの間だけ機銃をよく冷やす', () => {
    const heat = (engine: string, boost: boolean) => {
      const r = range({ engine }, 3000, straight);
      r.d.player.heat = 0.9;
      r.run(1, { boost });
      return r.d.player.heat;
    };
    expect(heat('eng-heat', true)).toBeLessThan(heat('eng-std', true) - 0.15);
    expect(heat('eng-heat', false)).toBeCloseTo(heat('eng-std', false), 2);
  });
  it('逆噴射ノズルは、止まるのが早い。静音エンジンは、敵の捕捉を遅らせる', () => {
    const slow = (engine: string) => fly(craft({ engine }, 420), 1, { brake: true }).speed;
    expect(slow('eng-brake')).toBeLessThan(slow('eng-std') - 30);
    const quiet = range({ engine: 'eng-quiet' }, 900, straight).d, std = range({}, 900, straight).d;
    expect(quiet.pilot.def.react).toBeGreaterThan(std.pilot.def.react * 1.3);
    expect(quiet.pilot.def.lockTime).toBeGreaterThan(std.pilot.def.lockTime * 1.3);
  });
  it('機動フラップは、バレルロールの直後だけ旋回が鋭くなり、速度を失う', () => {
    const after = (wing: string) => {
      const a = craft({ wing }, 340);
      a.step({ ...neutralInput(), barrel: 1 }, DT);
      fly(a, 0.63);
      const v = a.speed;
      return { turn: turned(a), v };
    };
    expect(after('wing-snap').turn).toBeGreaterThan(after('wing-std').turn * 1.25);
    expect(after('wing-snap').v).toBeLessThan(after('wing-std').v * 0.92);
  });
  it('装甲翼は、受ける損害を減らす', () => {
    const hurt = (wing: string) => {
      const r = range({ wing }, 900, straight);
      r.d.damage(r.d.player, 40, new Vector3(), 'gun', []);
      return 100 - r.d.player.hp;
    };
    expect([hurt('wing-std'), hurt('wing-armor')]).toEqual([40, 40 * partById('wing-armor').mul!.armor!]);
  });
  it('照準安定翼は、照準の補助が効く範囲を広げ、効いている間の旋回を上げる', () => {
    const r = (wing: string) => {
      const x = range({ wing }, 500, straight, { side: 105 });
      x.run(0.4, { gun: true });
      return x.d;
    };
    expect(r('wing-steady').aim.grip).toBeGreaterThan(r('wing-std').aim.grip + 0.1);
    expect(r('wing-steady').player.craft.turnMul).toBeGreaterThan(1.02);
  });
  it('攻勢タンクは当てると、背水タンクは追い詰められると、アフターバーナーが続く', () => {
    const ab = (tank: string, gun: boolean) => {
      const r = range({ tank }, 350, straight);
      r.run(0.5, {}, true);
      r.d.player.craft.ab = 0.3;
      r.run(1.2, { gun }, true);
      return r.d.player.craft.ab;
    };
    expect(ab('tank-attack', true)).toBeGreaterThan(ab('tank-attack', false) + 0.2);
    expect(ab('tank-std', true)).toBeCloseTo(ab('tank-std', false), 5);
    const last = (hp: number) => {
      const r = range({ tank: 'tank-last' }, 3000, straight);
      r.d.player.hp = hp;
      r.run(0.1, {});
      r.run(3, { boost: true });
      return r.d.player.craft.ab;
    };
    expect(last(34)).toBeGreaterThan(0.95);
    expect(last(100)).toBeLessThan(0.6);
  });
  it('冷却循環ラインは長く撃て、共鳴タンクはアフターバーナーで ULT がたまる', () => {
    const heat = (tank: string) => {
      const r = range({ tank }, 3000, straight);
      r.run(1.5, { gun: true });
      return r.d.player.heat;
    };
    expect(heat('tank-cool')).toBeLessThan(heat('tank-std') * 0.8);
    const gauge = (tank: string) => {
      const r = range({ tank }, 3000, straight);
      r.run(3, { boost: true });
      return r.d.ult.gauge;
    };
    expect(gauge('tank-reso')).toBeGreaterThan(gauge('tank-std') + 0.08);
  });
});

describe('ULT', () => {
  const ALL = PARTS.filter((p) => p.slot === 'ult').flatMap((u) => modsOf(u.id).map((m) => [`${u.name}(${m.name})`, u.id, m.id] as const));
  /** ゲージを満タンにして使い、終わるまで狙い続ける */
  const use = (ult: string, mod: string, dist = 700, move: (t: number) => Partial<ControlInput> = straight, inp: Partial<ControlInput> = {}, o: { side?: number; aspect?: number } = {}) => {
    const r = range({ ult, mod }, dist, move, { side: 25, ...o });
    r.run(0.3, {}, true);
    r.d.ult.gauge = 1;
    r.run(0.02, { ...inp, ult: true }, true);
    let secs = 0;
    for (; secs < 25 && r.d.ult.phase; secs += DT) r.run(DT, inp, true);
    return { r, secs };
  };
  /** 終わったあとに、何も残っていない */
  const clean = (r: Range) => {
    const { player: me, enemy: foe, ult, aim } = r.d;
    expect([ult.phase, ult.beam, ult.wave, ult.flying, ult.bits.some((b) => b.alive || b.fire)]).toEqual([null, null, null, false, false]);
    expect([me.hidden, me.immune, me.cold, me.power, me.rapid, foe.pace, me.sight === me.gun, aim.over]).toEqual([false, false, false, 1, 1, 1, true, null]);
  };

  it.each(ALL)('%s: 使うとゲージが空になり、時間どおりに終わって、元に戻る', (_, ult, mod) => {
    const { r, secs } = use(ult, mod), s = r.d.ult.spec;
    const max = { bird: s.time * s.count + 4, emp: s.time + 1.4, bits: s.time }[s.kind as string] ?? s.time;
    expect(secs).toBeGreaterThan(s.kind === 'bird' ? 0.5 : s.charge + 0.2);
    expect(secs).toBeLessThan(s.charge + max + 0.15);
    clean(r);
    const steps = r.events.flatMap((e) => (e.type === 'ult' ? [e.phase] : []));
    expect(steps).toEqual(s.charge > 0 ? ['charge', 'start', 'end'] : ['start', 'end']);
    expect(r.d.ult.gauge).toBeLessThan(0.05);
    r.run(3, {});
    clean(r);
    // 相手は、また普通に動ける
    expect([r.d.enemy.craft.turnMul, r.d.enemy.craft.thrustMul, r.d.enemy.shocked > 0, r.d.enemy.dazed > 0]).toEqual([1, 1, false, false]);
  });
  it.each(ALL.filter(([, , m]) => /^(laser|bird|bits|barrage|emp-over)/.test(m)))('%s: まっすぐ飛ぶ敵に、大きな損害を与える', (_, ult, mod) => {
    const { r } = use(ult, mod, 700);
    r.run(3, {}, true);
    expect(dealt(r)).toBeGreaterThan(mod === 'emp-over' ? 30 : 60);
    expect(dealt(r)).toBeLessThan(250);
  });
  it('ゲージが足りないと使えず、断られたことが分かる。使っている間はたまらない', () => {
    const r = range({ ult: 'ult-frenzy' }, 3000, straight);
    r.d.ult.gauge = 0.98;
    r.run(DT, { ult: true });
    expect([r.d.ult.phase, count(r, 'deny')]).toEqual([null, 1]);
    r.d.ult.gauge = 1;
    r.run(0.02, { ult: true });
    expect([r.d.ult.phase, r.d.ult.gauge]).toEqual(['active', 0]);
    r.run(5, {});
    expect(r.d.ult.gauge).toBe(0);
  });
  it('ゲージは時間でたまり、敵の後ろに付く・当てる・ミサイルをかわすと早い。満タンの知らせは1度だけ', () => {
    const idle = range({}, 4000, straight);
    idle.run(10, {});
    const chase = range({}, 500, straight);
    chase.run(10, {}, true);
    const shoot = range({}, 400, straight);
    shoot.run(10, { gun: true }, true);
    expect(chase.d.ult.gauge).toBeGreaterThan(idle.d.ult.gauge + 0.15);
    expect(shoot.d.ult.gauge).toBeGreaterThan(chase.d.ult.gauge + 0.1);
    idle.run(60, {});
    expect([idle.d.ult.gauge, count(idle, 'ready')]).toEqual([1, 1]);
    // 敵のミサイルを引きつけてかわす
    const dodge = range({}, 4000, straight), c = dodge.s.craft;
    dodge.run(0.2, {});
    dodge.d.launch('enemy', c.pos.clone().addScaledVector(c.fwd, -900), c.fwd, 500);
    const before = dodge.d.ult.gauge;
    for (let i = 0, way = 0; i < 400 && dodge.d.missiles.length; i++) {
      const m = dodge.d.incoming('player');
      if (!way && m && m.time < 1.2) way = m.turn;
      dodge.run(DT, { roll: way });
    }
    expect([count(dodge, 'dodged'), dodge.d.player.hp]).toEqual([1, 100]);
    expect(dodge.d.ult.gauge).toBeGreaterThan(before + 0.09);
  });
  it('閃光砲: 照射の間だけ曲がりにくくなり、敵のミサイルも焼き落とす', () => {
    const r = range({ ult: 'ult-laser' }, 900, straight);
    r.d.ult.gauge = 1;
    r.run(0.3, { ult: true }, true);
    expect([r.d.ult.phase, r.d.player.sight === r.d.player.gun]).toEqual(['charge', false]);
    r.run(0.6, {}, true);
    expect([r.d.ult.phase, r.d.player.craft.turnMul < 0.7, r.d.ult.beam!.hit]).toEqual(['active', true, true]);
    r.d.launch('enemy', r.s.craft.pos.clone().addScaledVector(r.s.craft.fwd, 700), r.s.craft.fwd.clone().negate(), 600);
    r.run(0.2, {}, true);
    expect(count(r, 'intercept')).toBe(1);
  });
  it('閃光砲: 溜めと照射の間は機銃が止まり、命中率を下げない。終われば、また撃てる', () => {
    const r = range({ ult: 'ult-laser' }, 500, straight);
    r.run(0.4, {}, true);
    r.d.ult.gauge = 1;
    r.run(DT, { ult: true, gun: true }, true);
    r.run(1.9, { gun: true }, true);
    expect([r.d.shots, r.d.player.firing]).toEqual([0, false]);
    r.run(1, { gun: true }, true);
    expect(r.d.shots).toBeGreaterThan(5);
  });
  it('閃光砲の光は、島の向こうへは届かない', () => {
    const r = range({ ult: 'ult-laser' }, 900, straight);
    Object.assign(r.d.terrain, { heightAt: (_x: number, z: number) => (z < r.s.craft.pos.z - 400 && z > r.s.craft.pos.z - 600 ? 3000 : -50) });
    r.d.ult.gauge = 1;
    r.run(0.02, { ult: true }, true);
    r.run(1, {}, true);
    expect(r.d.ult.beam!.len).toBeLessThan(500);
    expect(dealt(r)).toBe(0);
  });
  it('幻影: 弾もミサイルも当たらず、飛んでいたミサイルは目標を失い、敵は捕捉できない', () => {
    const r = range({ ult: 'ult-stealth', mod: 'stealth-mend' }, -400, straight), me = r.d.player;
    r.d.enemy.craft.place(r.s.craft.pos.clone().addScaledVector(r.s.craft.fwd, -400), r.s.craft.heading, r.s.craft.pitch, r.s.craft.speed);
    me.hp = 50;
    r.d.launch('enemy', r.s.craft.pos.clone().addScaledVector(r.s.craft.fwd, -800), r.s.craft.fwd, 700);
    r.d.ult.gauge = 1;
    r.run(0.02, { ult: true });
    expect(r.d.incoming('player')).toBeNull();
    Object.assign(r.d.pilot, { think: () => ({ ...neutralInput(), gun: true }), hunting: true });
    const { time, extra } = r.d.ult.spec;
    r.run(time - 0.2, {});
    expect(me.hp).toBeGreaterThan(50 + extra * (time - 0.4));
    expect(r.d.enemy.lock).toBe(0);
    expect(count(r, 'hurt')).toBe(0);
    // 切れたあとは、また当たる
    r.run(4, {});
    expect(count(r, 'hurt')).toBeGreaterThan(0);
  });
  it('幻影: 敵の操縦士は、消えた自機ではなく、最後に見た動きの続きを追う', () => {
    const r = range({ ult: 'ult-stealth' }, -500, straight);
    const seen: Vector3[] = [];
    Object.assign(r.d.pilot, { think: (_me: unknown, foe: { craft: Aircraft }) => { seen.push(foe.craft.pos.clone()); return neutralInput(); } });
    r.d.ult.gauge = 1;
    r.run(0.02, { ult: true });
    r.run(3, { roll: 1 });
    expect(seen[seen.length - 1].distanceTo(r.s.craft.pos)).toBeGreaterThan(400);
    // 思い描く位置は、途切れずになめらかに動く
    for (let i = 1; i < seen.length; i++) expect(seen[i].distanceTo(seen[i - 1])).toBeLessThan(12);
    r.run(3.6, {});
    expect(seen[seen.length - 1].distanceTo(r.s.craft.pos)).toBeLessThan(12);
  });
  it('神鳥: 突進中は無敵で、当てた敵はしばらく操縦できない。外すと失速する', () => {
    const { r } = use('ult-bird', 'bird-std');
    expect(count(r, 'ram')).toBe(1);
    expect(r.s.craft.speed).toBeGreaterThan(300);
    const miss = use('ult-bird', 'bird-std', 6000);
    expect([count(miss.r, 'ram'), miss.r.events.some((e) => e.type === 'ult' && e.phase === 'end' && !e.hit)]).toEqual([0, true]);
    expect(miss.r.s.craft.speed).toBeLessThan(200);
    // 突進の最中に撃たれても、減らない
    const x = range({ ult: 'ult-bird' }, 1500, straight);
    x.d.ult.gauge = 1;
    x.run(0.6, { ult: true }, true);
    expect(x.d.ult.flying).toBe(true);
    x.d.damage(x.d.player, 90, new Vector3(), 'missile', x.events);
    expect(x.d.player.hp).toBe(100);
  });
  it('神鳥: 島や空母へ突っ込んでも墜ちない。出てきたところも、地面の中ではない', () => {
    for (const stage of STAGES) for (let seed = 1; seed <= 12; seed++) {
      const s = new FlightSession(stage, computeBuild({ ...DEFAULT_LOADOUT, ult: 'ult-bird' }), { assist: true, sensitivity: 1, aimAssist: 1 }, { smoke: 0, booster: 0 }, { ...OPPONENTS[0], hp: 1e6, missiles: 0 }, seed);
      s.skipLaunch();
      s.update(neutralInput(), DT);
      const d = s.duel!, a = (seed / 12) * Math.PI * 2;
      // 空母をはさんで、低い所にいる敵へ突っ込む
      s.craft.place(new Vector3(Math.sin(a) * 900, 90, -Math.cos(a) * 900), a + Math.PI, 0, 300);
      Object.assign(d.pilot, { think: () => neutralInput() });
      d.enemy.craft.place(new Vector3(-Math.sin(a) * 500, 60, Math.cos(a) * 500), a, 0, 200);
      d.ult.gauge = 1;
      s.update({ ...neutralInput(), ult: true }, DT);
      for (let i = 0; i < 240 && d.ult.phase; i++) s.update(neutralInput(), DT);
      expect(s.phase, `${stage.id} ${seed}`).toBe('flight');
      const c = s.craft;
      expect(c.pos.y - Math.max(0, s.terrain.heightAt(c.pos.x, c.pos.z)), `${stage.id} ${seed}`).toBeGreaterThan(5);
    }
  });
  it('神鳥: 「二度突き」は、離れてからもう一度当たる。海や島には突っ込まない', () => {
    expect(count(use('ult-bird', 'bird-twin').r, 'ram')).toBe(2);
    expect(count(use('ult-bird', 'bird-twin', 700, () => ({ roll: 1 })).r, 'ram')).toBe(2);
    const low = range({ ult: 'ult-bird' }, 1500, () => ({ pitch: -1 }));
    low.s.craft.place(new Vector3(0, 60, 0), 0, 0, 300);
    low.d.enemy.craft.place(new Vector3(0, 20, -1400), 0, 0, 300);
    low.d.ult.gauge = 1;
    low.run(0.02, { ult: true });
    for (let i = 0; i < 200 && low.d.ult.phase; i++) {
      low.run(DT, {});
      expect(low.s.craft.pos.y).toBeGreaterThan(10);
    }
    expect(low.s.phase).toBe('flight');
  });
  it('麻痺網: 届いた敵は曲がれず、撃てない。届かない距離では効かない', () => {
    const r = range({ ult: 'ult-emp' }, 700, () => ({ roll: 1, gun: true }));
    r.d.ult.gauge = 1;
    r.run(1, { ult: true });
    expect([count(r, 'shock'), r.d.enemy.shocked > 0, r.d.enemy.firing]).toEqual([1, true, false]);
    const h = r.d.enemy.craft.heading;
    r.run(1, {});
    expect(Math.abs(r.d.enemy.craft.heading - h)).toBeLessThan(0.45);
    const far = use('ult-emp', 'emp-std', 2600).r;
    expect([count(far, 'shock'), far.d.enemy.shocked > 0]).toEqual([0, false]);
    expect(count(use('ult-emp', 'emp-wide', 2600).r, 'shock')).toBe(1);
  });
  it('子機: 「護衛」は、来るミサイルを落とす。「特攻」は、全機が体当たりして終わる', () => {
    const r = range({ ult: 'ult-bits', mod: 'bits-guard' }, 4000, straight);
    r.d.ult.gauge = 1;
    r.run(1.2, { ult: true });
    const c = r.s.craft;
    for (const a of [-1, 0, 1]) r.d.launch('enemy', c.pos.clone().addScaledVector(c.fwd, -1300).addScaledVector(c.right, a * 300), c.fwd, 600);
    r.run(5, {});
    expect([count(r, 'intercept'), r.d.player.hp]).toEqual([3, 100]);
    const ram = use('ult-bits', 'bits-ram').r;
    expect([dealt(ram), ram.d.ult.bits.filter((b) => b.alive).length]).toEqual([ram.d.ult.spec.power * ram.d.ult.spec.count, 0]);
  });
  it('燕返し: 敵の後ろへ跳び、すぐ撃てる。画面は、跳んだ先から始まる', () => {
    for (const aspect of [0, 1.5, Math.PI]) {
      const r = range({ ult: 'ult-blink' }, 1800, straight, { side: 500, aspect });
      r.d.player.heat = 0.9;
      r.d.ult.gauge = 1;
      r.run(0.2, { ult: true });
      const c = r.s.craft, e = r.d.enemy.craft, to = e.pos.clone().sub(c.pos), dist = to.length();
      to.normalize();
      expect(count(r, 'blink')).toBe(1);
      expect(dist).toBeLessThan(520);
      expect([to.dot(e.fwd) > 0.85, to.dot(c.fwd) > 0.97]).toEqual([true, true]);
      expect([r.d.player.heat < 0.1, r.d.player.lock]).toEqual([true, 1]);
      // 表示の位置が、跳ぶ前と後のあいだを流れない
      expect(r.s.viewPos.distanceTo(c.pos)).toBeLessThan(12);
    }
  });
  it('燕返し: 地面より下や、天井の上には跳ばない。「二段」は2回まで', () => {
    const r = range({ ult: 'ult-blink', mod: 'blink-twice' }, 1500, straight);
    r.d.enemy.craft.place(new Vector3(0, 40, -1500), 0, 0.4, 300);
    r.d.ult.gauge = 1;
    r.run(0.2, { ult: true });
    expect(r.s.craft.pos.y).toBeGreaterThan(70);
    // 続けて押しても、2回目はむだにならない
    expect([count(r, 'blink'), r.d.ult.uses]).toEqual([1, 1]);
    for (let i = 0; i < 2; i++) {
      r.run(1.5, {});
      r.run(DT, { ult: true });
    }
    expect([count(r, 'blink'), r.d.ult.uses, r.s.phase]).toEqual([2, 0, 'flight']);
    // 跳び終えたら、残り時間を待たずに終わり、次のゲージがたまり始める
    r.run(0.3, {});
    expect([r.d.ult.phase, r.d.ult.gauge > 0]).toEqual([null, true]);
  });
  it('全弾斉射: 決まった数だけ撃ち、手持ちのミサイルは減らない', () => {
    for (const m of modsOf('ult-barrage')) {
      const { r } = use('ult-barrage', m.id);
      expect(r.events.filter((e) => e.type === 'missile' && e.small).length, m.name).toBe(r.d.ult.spec.count);
      expect(r.d.player.missiles).toBe(4);
    }
  });
  it('全弾斉射: 当てても自分のゲージはたまらず、とどめは ULT として数える', () => {
    const after = (ult: string) => {
      const { r } = use(ult, modsOf(ult)[0].id);
      r.run(4, {}, true);
      return { r, gauge: r.d.ult.gauge / r.d.ult.spec.fill };
    };
    const a = after('ult-barrage');
    expect(dealt(a.r)).toBeGreaterThan(100);
    expect(a.gauge).toBeLessThan(after('ult-frenzy').gauge + 0.05);
    const r = range({ ult: 'ult-barrage' }, 800, straight, { hp: 40 });
    r.d.ult.gauge = 1;
    r.run(6, { ult: true }, true);
    expect(r.events.flatMap((e) => (e.type === 'dying' ? [e.by] : []))).toEqual(['ult']);
  });
  it('狂い咲き: 過熱せずに速く撃て、終わると過熱している', () => {
    const r = range({ ult: 'ult-frenzy' }, 3000, straight);
    r.d.ult.gauge = 1;
    r.run(6.9, { ult: true, gun: true });
    expect(r.d.shots).toBeGreaterThan(20 * 1.6 * 6.9 * 0.93);
    r.run(0.3, { gun: true });
    expect(r.d.player.overheated).toBe(true);
    // 補助を切っている人の設定は、変えない
    expect(r.d.aim.over).toBeNull();
  });
  it('狂い咲き: 熱いほど強い焼入れ弾は、いちばん強いまま撃ち続けられる', () => {
    const r = range({ ult: 'ult-frenzy', gun: 'gun-temper' }, 3000, straight), me = r.d.player;
    expect(me.temper).toBe(1);
    r.d.ult.gauge = 1;
    r.run(1, { ult: true, gun: true });
    expect([me.heat, me.temper, me.overheated]).toEqual([0, me.gun.temper, false]);
    expect(range({ ult: 'ult-frenzy' }, 3000, straight).d.player.temper).toBe(1);
  });
  it('刻止め: 敵と、敵の弾とミサイルが遅くなる。自機は、進む速さだけが落ち、曲がる速さは変わらない', () => {
    const r = range({ ult: 'ult-chrono' }, 2500, straight);
    r.d.ult.gauge = 1;
    r.run(0.5, { ult: true });
    const e = r.d.enemy.craft, p0 = e.pos.clone(), c0 = r.s.craft.pos.clone();
    const m = r.d.launch('enemy', e.pos.clone(), e.fwd, 600), m0 = m.pos.clone();
    r.run(1, {});
    const gone = (x: Vector3, y: Vector3) => x.distanceTo(y), mine = gone(r.s.craft.pos, c0);
    expect(gone(e.pos, p0)).toBeLessThan(e.speed * 0.4);
    expect(gone(m.pos, m0)).toBeLessThan(400);
    // 敵より速く進めるが、追い越してしまうほどではない
    expect(mine).toBeGreaterThan(gone(e.pos, p0) * 1.2);
    expect(mine).toBeLessThan(r.s.craft.speed * 0.6);
    const spin = (on: boolean) => {
      const x = range({ ult: 'ult-chrono' }, 2500, straight);
      x.d.ult.gauge = 1;
      x.run(0.5, { ult: on });
      const h = x.s.craft.heading;
      x.run(0.8, { roll: 1 });
      return Math.abs(x.s.craft.heading - h);
    };
    expect(spin(true)).toBeCloseTo(spin(false), 5);
  });
  it('刻止めの間も、丸の中心を狙えば当たる', () => {
    const r = range({ ult: 'ult-chrono' }, 500, () => ({ roll: 1 }));
    r.run(0.4, {}, true);
    r.d.ult.gauge = 1;
    r.run(0.6, { ult: true }, true);
    const [s0, h0] = [r.d.shots, r.d.hits];
    r.run(1.5, { gun: true }, true);
    expect((r.d.hits - h0) / (r.d.shots - s0)).toBeGreaterThan(0.8);
  });
  it('使っている最中に勝負がつくと、すぐに終わって何も残らない', () => {
    for (const [name, ult, mod] of ALL) for (const who of ['enemy', 'player'] as const) {
      const r = range({ ult, mod }, 900, straight);
      r.run(0.2, {}, true);
      r.d.ult.gauge = 1;
      r.run(0.02, { ult: true }, true);
      r.run(0.5, {}, true);
      const f = r.d[who];
      f.immune = false;
      f.grace = 0;
      r.d.damage(f, 1e9, new Vector3(), 'gun', r.events);
      r.run(0.1, {}, true);
      expect(r.d.outcome, name).toBe(who === 'enemy' ? 'win' : 'lose');
      clean(r);
    }
  });
  it('コース飛行では、押しても何も起きない', () => {
    expect(baseBuild().ult.kind).toBe('laser');
    expect(names(range({}, 900, straight))).not.toContain('ult');
  });
});
