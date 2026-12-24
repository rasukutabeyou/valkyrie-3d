import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { OPPONENTS, squad } from '../src/data/opponents';
import { computeBuild, DEFAULT_LOADOUT, type Loadout } from '../src/data/parts';
import { defaultSave, duelKey, parseSave } from '../src/data/save';
import { STAGES } from '../src/data/stages';
import { neutralInput, type ControlInput } from '../src/sim/aircraft';
import type { DuelEvent } from '../src/sim/duel';
import { FlightSession } from '../src/sim/session';
import { Human, SKILLS } from '../tools/human';

const DT = 1 / 60;
const OPTS = { assist: true, sensitivity: 1, aimAssist: 1 };
const [LARK, KESTREL] = OPPONENTS;

/** n 機の敵と出会ったところから始める。enemies は「機首から見た [右, 上, 前] (m)」で、置いたあと動きを止める */
function start(n: number, o: { loadout?: Partial<Loadout>; at?: [number, number, number][]; seed?: number; foe?: typeof LARK } = {}) {
  const s = new FlightSession({ ...STAGES[0], islands: [] }, computeBuild({ ...DEFAULT_LOADOUT, ...o.loadout }), OPTS, { smoke: 0, booster: 0 }, squad(o.foe ?? KESTREL, n), o.seed ?? 7);
  s.skipLaunch();
  s.craft.place(new Vector3(0, 1500, 0), 0, 0, 300);
  const d = s.duel!, seen: DuelEvent[] = [];
  const go = (secs: number, input: Partial<ControlInput> = {}, stop?: () => boolean) => {
    for (let t = 0; t < secs - 1e-6 && !stop?.(); t += DT) {
      for (const e of s.update({ ...neutralInput(), ...input }, DT)) if (e.type === 'duel') seen.push(e.e);
      input = { ...input, next: false, missile: false, ult: false };
      if (o.at) hold();
    }
  };
  /** 敵を、自機から見て決まった場所に置き続ける */
  const hold = () => d.foes.forEach((x, i) => {
    const at = o.at![i], c = s.craft, e = x.fighter;
    if (!at || !e.alive) return;
    e.craft.place(c.pos.clone().addScaledVector(c.right, at[0]).addScaledVector(c.up, at[1]).addScaledVector(c.fwd, at[2]), c.heading, 0, c.speed);
  });
  go(DT * 2);
  const kill = (i: number) => d.damage(d.foes[i].fighter, 1e6, new Vector3(), 'gun', []);
  return { s, d, seen, go, kill };
}

describe('敵が2機以上の空中戦', () => {
  it('並んで現れ、全部墜とすまで終わらない。1機ごとに、残りの数が届く', () => {
    const { d, seen, go, kill } = start(3, { foe: LARK });
    expect(seen.filter((e) => e.type === 'spawn')).toHaveLength(3);
    const [a, b, c] = d.foes.map((x) => x.fighter.craft.pos);
    for (const [p, q] of [[a, b], [a, c], [b, c]]) expect(p.distanceTo(q)).toBeGreaterThan(200);
    for (const [i, left] of [[1, 2], [0, 1], [2, 0]]) {
      expect(d.outcome).toBeNull();
      const out: DuelEvent[] = [];
      d.damage(d.foes[i].fighter, 1e6, new Vector3(), 'gun', out);
      expect(out.find((e) => e.type === 'dying')).toMatchObject({ left });
      go(3);
      expect(d.foes[i].down).toBe(true);
      expect(d.down).toBe(!left);
    }
    expect(d.outcome).toBe('win');
    kill(0);
  });
  it('1機なら、これまでと同じ性能のまま。数が増えるほど、1機ずつは弱くなる', () => {
    expect(squad(KESTREL, 1)).toEqual([KESTREL]);
    const [two] = squad(KESTREL, 2), [three] = squad(KESTREL, 3);
    expect(two.hp).toBeLessThan(KESTREL.hp);
    expect(three.hp).toBeLessThan(two.hp);
    expect(three.gun!.damage!).toBeLessThan(two.gun!.damage!);
    expect(three.hp * 3).toBeGreaterThan(two.hp * 2);
  });
  it('自機が墜ちたら、敵が残っていれば負け、全部墜ちていれば相打ち。倒した数も結果に残る', () => {
    const lost = start(3);
    lost.kill(1);
    lost.go(0.1);
    lost.d.damage(lost.d.player, 1e6, new Vector3(), 'gun', []);
    lost.go(0.2);
    const r = lost.s.finish(null);
    expect(r.duel).toMatchObject({ outcome: 'lose', count: 3, kills: 1 });
    expect(r.total).toBeGreaterThanOrEqual(Math.round(KESTREL.reward * 0.5));
    const won = start(2);
    won.kill(0);
    won.kill(1);
    won.go(0.1);
    const w = won.s.finish(null);
    expect(w.duel).toMatchObject({ outcome: 'win', count: 2, kills: 2 });
    expect(w.lines[0].value).toBe(KESTREL.reward * 2);
  });
});

describe('狙う敵', () => {
  const AT: [number, number, number][] = [[0, 0, 900], [700, 0, 700], [-300, 0, -600]];
  it('切り替えを続けて押すと、すべての敵を1回ずつ回る。捕捉はやり直しになる', () => {
    const { d, seen, go } = start(3, { at: AT });
    go(0.5);
    const picked = [d.focus];
    d.player.lock = 0.8;
    for (let i = 0; i < 2; i++) {
      go(DT * 2, { next: true });
      picked.push(d.focus);
    }
    expect(new Set(picked).size).toBe(3);
    expect(d.player.lock).toBeLessThan(0.3);
    expect(seen.filter((e) => e.type === 'target' && e.manual)).toHaveLength(2);
    // もう1周しても、続けて同じ2機を行き来しない
    const again = [d.focus];
    for (let i = 0; i < 2; i++) {
      go(DT * 2, { next: true });
      again.push(d.focus);
    }
    expect(new Set(again).size).toBe(3);
  });
  it('後ろを取られているときに切り替えると、まずその敵を選ぶ', () => {
    const { d, go } = start(3, { at: AT });
    go(0.3);
    expect(d.focus).toBe(d.foes[0]);
    expect(d.onSix).toBe(d.foes[2]);
    go(DT * 2, { next: true });
    expect(d.focus).toBe(d.foes[2]);
  });
  it('別の敵に照準を合わせ続けると、そちらへ移る。いまの敵が照準のそばにいる間は移らない', () => {
    const far = start(2, { at: [[600, 0, 500], [0, 0, 600]] });
    far.go(0.05);
    expect(far.d.focus).toBe(far.d.foes[0]);
    far.go(0.6);
    expect(far.d.focus).toBe(far.d.foes[1]);
    const near = start(2, { at: [[40, 0, 700], [0, 0, 600]] });
    near.go(1.5);
    expect(near.d.focus).toBe(near.d.foes[0]);
  });
  it('狙っていた敵が墜ちると、残りのうち正面に近い敵へ移る', () => {
    const { d, go, kill } = start(3, { at: [[0, 0, 900], [-300, 0, -600], [200, 0, 900]] });
    kill(0);
    go(DT * 2);
    expect(d.focus).toBe(d.foes[2]);
    expect(d.enemy.alive).toBe(true);
  });
  it('1機だけなら、切り替えを押しても何も起きない', () => {
    const { d, seen, go } = start(1);
    go(0.5, { next: true });
    expect(d.focus).toBe(d.foes[0]);
    expect(seen.some((e) => e.type === 'target')).toBe(false);
  });
});

describe('敵の連携', () => {
  it.each([[2, 1], [3, 2]])('%i機のとき、同時に攻めるのは%i機まで。順番は全員に回る', (n, max) => {
    let most = 0, close = 0, frames = 0;
    const turns = new Set<string>(), shots: number[] = [];
    for (let k = 0; k < 6; k++) {
      const { s, d } = start(n, { seed: 40 + k }), h = new Human(SKILLS.average, 11 + k, 'thumb');
      d.player.maxHp = d.player.hp = 1e6;
      for (const x of d.foes) x.fighter.hp = x.fighter.maxHp = 1e6;
      let t = 0;
      for (; t < 60; t += DT) {
        const before = d.foes.map((x) => x.pilot.free);
        for (const e of s.update(h.drive(s, DT), DT)) if (e.type === 'duel' && e.e.type === 'missile' && e.e.side === 'enemy') shots.push(k * 1000 + t);
        d.foes.forEach((x, i) => {
          if (x.pilot.free) turns.add(`${k}-${i}`);
          // 番を待っている敵は、撃ってこない
          if (!x.pilot.free && !before[i]) expect(x.fighter.firing).toBe(false);
        });
        most = Math.max(most, d.foes.filter((x) => x.pilot.free).length);
        for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
          frames++;
          if (d.foes[i].fighter.craft.pos.distanceTo(d.foes[j].fighter.craft.pos) < 25) close++;
        }
      }
    }
    expect(most).toBe(max);
    expect(turns.size).toBe(6 * n);
    for (let i = 1; i < shots.length; i++) expect(shots[i] - shots[i - 1]).toBeGreaterThan(4.5);
    // 敵どうしは、ほとんど重ならない
    expect(close / frames).toBeLessThan(0.01);
  });
  it('最後の1機になったら、番を待たずに攻めてくる', () => {
    const { d, go, kill } = start(2);
    kill(0);
    go(0.1);
    expect([d.foes[1].pilot.free, d.foes[1].pilot.armed]).toEqual([true, true]);
  });
});

describe('武器と、2機以上の敵', () => {
  it('弾は、狙っていない敵にも当たる', () => {
    const { d, go } = start(2, { at: [[600, 0, 500], [0, 0, 600]] }), other = d.foes[1].fighter, hp = other.hp;
    d.shoot('player', other.craft.pos.clone(), other.craft.vel.clone(), 3, 0);
    go(DT);
    expect(other.hp).toBeLessThan(hp);
    expect(d.foes[0].fighter.hp).toBe(d.foes[0].fighter.maxHp);
  });
  it('撃ったミサイルは、狙う敵を替えても、はじめの敵を追う。その敵が先に墜ちたら、近くの敵へ向かう', () => {
    const { d, go, kill } = start(2, { at: [[0, 0, 1500], [150, 0, 1500]] });
    for (const x of d.foes) x.fighter.flares = 0;
    const m = d.launch('player', d.player.craft.pos.clone(), d.player.craft.fwd, 400);
    go(DT * 2, { next: true });
    expect(d.focus).toBe(d.foes[1]);
    expect(m.prey).toBe(d.foes[0].fighter);
    go(0.3);
    kill(0);
    go(DT * 3);
    expect(m.prey).toBe(d.foes[1].fighter);
    const hp = d.foes[1].fighter.hp;
    go(4, {}, () => !d.missiles.includes(m));
    expect(d.foes[1].fighter.hp).toBeLessThan(hp);
  });
  it('敵が墜ちると、その敵のミサイルだけが誘導を失う', () => {
    const { d, kill } = start(2, { at: [[0, 0, 2000], [300, 0, 2000]] });
    const [a, b] = d.foes.map((x) => d.launch(x.fighter, x.fighter.craft.pos.clone(), new Vector3(0, 0, 1), 400));
    expect(a.prey).toBe(d.player);
    kill(0);
    expect([a.chase, b.chase]).toEqual([null, 'jet']);
  });
  it('残り火は、狙っている敵が前にいても、後ろの敵を捕捉して撃つ', () => {
    const { d, go } = start(2, { loadout: { missile: 'msl-ember' }, at: [[0, 0, 700], [0, 0, -900]] });
    go(3, {}, () => d.player.lock >= 1);
    expect(d.focus).toBe(d.foes[0]);
    expect(d.mark).toBe(d.foes[1]);
    expect(d.player.lock).toBe(1);
    go(DT * 2, { missile: true });
    expect(d.missiles.find((m) => m.side === 'player')?.prey).toBe(d.foes[1].fighter);
  });
});

describe('ULT と、2機以上の敵', () => {
  const use = (ult: string, mod: string, at: [number, number, number][], n = at.length) => {
    const r = start(n, { loadout: { ult: `ult-${ult}`, mod: `${ult}-${mod}` }, at });
    r.d.ult.gauge = 1;
    r.go(DT, { ult: true });
    r.go(3, {}, () => r.d.ult.phase === 'active');
    return r;
  };
  it('麻痺網は、届いた敵すべてをしびれさせる', () => {
    const { d, seen, go } = use('emp', 'std', [[0, 0, 500], [400, 0, 600], [0, 0, 9000]]);
    go(0.8);
    expect(d.foes.map((x) => x.fighter.shocked > 0)).toEqual([true, true, false]);
    expect(seen.filter((e) => e.type === 'shock')).toHaveLength(2);
  });
  it('刻止めは、敵すべてを遅くし、終わると元に戻す', () => {
    const { d, go } = use('chrono', 'std', [[0, 0, 500], [400, 0, 600]]);
    go(0.5);
    for (const x of d.foes) expect(x.fighter.pace).toBeLessThan(0.7);
    go(12, {}, () => !d.ult.phase);
    for (const x of d.foes) expect(x.fighter.pace).toBe(1);
    expect(d.paceOf('enemy')).toBe(1);
  });
  it('閃光砲は、一直線に並んだ敵を、まとめて焼く', () => {
    const { d, go } = use('laser', 'std', [[0, 0, 500], [0, 0, 800], [500, 0, 800]]);
    go(0.4);
    const hurt = d.foes.map((x) => x.fighter.hp < x.fighter.maxHp);
    expect(hurt).toEqual([true, true, false]);
  });
  it('全弾斉射は、届く敵に振り分ける', () => {
    const { d, go } = use('barrage', 'std', [[0, 0, 800], [300, 0, 900]]);
    go(d.ult.spec.time * 0.8);
    expect(new Set(d.missiles.filter((m) => m.side === 'player').map((m) => m.prey)).size).toBe(2);
  });
  it('幻影は、すべての敵の捕捉を外す', () => {
    const { d, go } = start(2, { loadout: { ult: 'ult-stealth', mod: 'stealth-std' }, at: [[0, 0, -700], [300, 0, -700]] });
    for (const x of d.foes) x.fighter.lock = 1;
    d.ult.gauge = 1;
    go(3, { ult: true }, () => d.player.hidden);
    go(0.1);
    for (const x of d.foes) expect(x.fighter.lock).toBe(0);
  });
  it('発動中に狙っている敵が墜ちても、ULT は次の敵に効き続ける', () => {
    const { d, go, kill } = use('bits', 'std', [[0, 0, 500], [300, 0, 500]]);
    go(1);
    kill(0);
    go(2.5);
    expect(d.ult.phase).toBe('active');
    expect(d.foes[1].fighter.hp).toBeLessThan(d.foes[1].fighter.maxHp);
  });
});

describe('敵の数の保存', () => {
  it('選んだ数は残り、おかしな値は1機に戻る。戦績は数ごとに分ける', () => {
    expect(defaultSave().foeCount).toBe(1);
    expect(parseSave(JSON.stringify({ version: 2, foeCount: 3 })).foeCount).toBe(3);
    for (const bad of [0, 4, 2.5, '2', null]) expect(parseSave(JSON.stringify({ version: 2, foeCount: bad })).foeCount).toBe(1);
    expect(parseSave(JSON.stringify({ version: 2 })).foeCount).toBe(1);
    expect([duelKey('raven', 1), duelKey('raven', 2)]).toEqual(['raven', 'raven*2']);
  });
});
