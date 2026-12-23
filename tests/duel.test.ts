import { Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { BASE_SPEC, baseBuild } from '../src/data/parts';
import { OPPONENTS, TARGET, type OpponentDef } from '../src/data/opponents';
import { STAGES } from '../src/data/stages';
import { AIM_LEVELS } from '../src/sim/aim';
import { Aircraft, neutralInput, type ControlInput } from '../src/sim/aircraft';
import type { Duel } from '../src/sim/duel';
import { DODGE, leadPoint } from '../src/sim/fighter';
import { HULLS, hullTouch } from '../src/sim/hull';
import { FlightSession, type SessionEvent } from '../src/sim/session';
import { bout, summary } from '../tools/bout';
import { chase, MOVES } from '../tools/chase';
import { SKILLS, type Device } from '../tools/human';

const DT = 1 / 60;
const open = { ...STAGES[0], islands: [] };
const make = (opp: OpponentDef, seed: number, opts: { aimAssist?: number; assist?: boolean } = {}) => {
  const s = new FlightSession(open, baseBuild(), { assist: opts.assist ?? true, sensitivity: 1, aimAssist: opts.aimAssist ?? 1 }, { smoke: 0, booster: 0 }, opp, seed);
  s.skipLaunch();
  return s;
};
const run = (s: FlightSession, secs: number, inp: Partial<ControlInput> = {}, dt = DT) => {
  const out: SessionEvent[] = [];
  for (let t = 0; t < secs; t += dt) out.push(...s.update({ ...neutralInput(), ...inp }, dt));
  return out;
};
/** 敵を、まっすぐ飛ぶだけの的にする */
const dummy = (d: Duel) => Object.assign(d.pilot, { think: () => neutralInput() });

/** 敵のミサイルが、angle(度。0 が真後ろ、90 が右)から届く場面。respond が自機の操作を決める */
function missileScene(angle: number, seed: number, respond: (m: { time: number; turn: number }, t: number) => Partial<ControlInput>) {
  const s = make({ ...OPPONENTS[0], missiles: 0 }, seed);
  const speed = [260, 320, 390][seed % 3];
  s.craft.place(new Vector3(0, 1200, 0), 0, 0, speed);
  s.update(neutralInput(), DT);
  const d = s.duel!;
  // 敵本体は遠くへ退けて、ミサイルだけを見る
  d.enemy.craft.place(new Vector3(0, 2500, 9000), Math.PI, 0, 300);
  const a = (angle * Math.PI) / 180, range = (740 - speed * Math.cos(a)) * (1.9 + (seed % 5) * 0.25);
  const from = new Vector3(Math.sin(a) * range, seed % 2 ? 70 : -50, Math.cos(a) * range);
  d.launch('enemy', s.craft.pos.clone().add(from), from.clone().negate(), 360);
  let flared = false;
  for (let t = 0; t < 7 && d.missiles.length; t += DT) {
    const m = d.incoming('player');
    const r = respond(m ? { time: m.time, turn: m.turn } : { time: 99, turn: 1 }, t);
    const flare: boolean = !!r.flare && !flared;
    flared ||= flare;
    s.update({ ...neutralInput(), ...r, flare }, DT);
  }
  return d.player.hp < 100;
}
const ANGLES = [0, 45, 90, 135, 180, -45, -90, -135];
const rate = (mk: () => Parameters<typeof missileScene>[2], angles = ANGLES) => {
  let hit = 0;
  for (const a of angles) for (let i = 0; i < 15; i++) if (missileScene(a, i + 1, mk())) hit++;
  return hit / (angles.length * 15);
};
/** 残り時間が from 秒を切ってから react 秒後に、そのとき表示されていた向きへ曲がり続ける */
const turnAt = (from: number, react: number, k = 1) => () => {
  let seen = -1, way = 0;
  return (m: { time: number; turn: number }, t: number) => {
    if (seen < 0 && m.time < from) [seen, way] = [t, m.turn];
    return seen >= 0 && t - seen >= react ? { roll: way * k } : {};
  };
};

describe('ミサイル', () => {
  it('何もしなければ当たり、画面の指示どおりに曲がれば、どの向きからでも外せる', () => {
    const none = rate(() => () => ({}), [0, 45, -45, 180]);
    const guided = [0.2, 0.4, 0.7].map((react) => rate(turnAt(DODGE.from, react)));
    const late = rate(turnAt(0.3, 0), [0, 45, -45, 90]);
    console.log(`被弾率: 無操作 ${none.toFixed(2)}  指示どおり(反応0.2/0.4/0.7秒) ${guided.map((x) => x.toFixed(2)).join(' / ')}  遅すぎ ${late.toFixed(2)}`);
    expect(none).toBeGreaterThan(0.9);
    for (const g of guided) expect(g).toBeLessThan(0.08);
    expect(late).toBeGreaterThan(0.8);
  });
  it('A/D だけの浅い旋回では、後ろからのミサイルを避けきれない', () => {
    expect(rate(turnAt(DODGE.from, 0.3, 0.47), [0, 45, -45])).toBeGreaterThan(0.5);
  });
  it('フレアは、避けどき以降に出せばどの向きからでも効き、早すぎると見破られやすい', () => {
    for (const from of [DODGE.from, 0.8, 0.4]) expect(rate(() => (m) => ({ flare: m.time < from }))).toBeLessThan(0.05);
    expect(rate(() => (m) => ({ flare: m.time < 2.6 }))).toBeGreaterThan(0.35);
  });
  it('避ける向きは、機体が傾いていても変わらない', () => {
    const s = make(OPPONENTS[0], 3);
    s.update(neutralInput(), DT);
    const d = s.duel!, c = s.craft;
    d.launch('enemy', c.pos.clone().add(new Vector3(500, 400, 700)), new Vector3(-5, -4, -7), 700);
    const level = d.incoming('player')!.turn;
    for (const bank of [-1.4, -0.7, 0.7, 1.4, 3]) {
      c.quat.setFromAxisAngle(new Vector3(0, 0, 1), -bank);
      c.syncAxes();
      expect(d.incoming('player')!.turn, `傾き ${bank}`).toBe(level);
    }
  });
});

describe('空中戦の強さ', () => {
  // 普通の腕前の勝率の幅。模擬の操縦者で測ったもので、相手の値や操縦の AI を変えたら npm run balance で見直す
  const RANGE: Record<string, Record<Device, [number, number]>> = {
    lark: { keys: [0.85, 1], thumb: [0.9, 1], mouse: [0.9, 1] },
    kestrel: { keys: [0.3, 1], thumb: [0.7, 1], mouse: [0.7, 1] },
    raven: { keys: [0, 0.5], thumb: [0.35, 0.95], mouse: [0.35, 0.95] },
  };
  it.each(OPPONENTS.flatMap((o) => (['keys', 'thumb', 'mouse'] as const).map((d) => [o.name, d, o] as const)))('%s(%s): 普通の腕前で、ほどよく決着がつく', (_, device, opp) => {
    const r = Array.from({ length: 24 }, (_, i) => bout(opp, SKILLS.average, 100 + i * 7, device)), sum = summary(r);
    console.log(`${opp.name} ${device}: ${sum.text}`);
    expect(sum.win).toBeGreaterThanOrEqual(RANGE[opp.id][device][0]);
    expect(sum.win).toBeLessThanOrEqual(RANGE[opp.id][device][1]);
    // 決着がつかないまま終わる戦いは、ほとんどない。一瞬でも終わらない
    expect(sum.none).toBeLessThanOrEqual(0.09);
    expect(sum.median).toBeGreaterThan(12);
    expect(sum.median).toBeLessThan(130);
    // 機銃が使いものになっている。キーだけの操縦では、エースにはなかなか当たらない
    expect(r.reduce((a, b) => a + b.accuracy, 0) / r.length).toBeGreaterThan(device === 'keys' ? 0.15 : 0.35);
    // ULT が、1回の戦いで1回は使える
    expect(r.reduce((a, b) => a + b.ults, 0) / r.length).toBeGreaterThan(0.7);
    expect(new Set(r.flatMap((b) => Object.keys(b.modes))).size).toBeGreaterThanOrEqual(7);
    // 地形にぶつかって終わるのは、まれ
    expect(r.filter((b) => ['land', 'sea', 'ship', 'ground'].includes(b.cause)).length).toBeLessThanOrEqual(4);
  });
  it('敵もミサイルを撃ってくる。訓練生以外は、出会い頭だけでなく戦いの途中でも撃つ', () => {
    for (const o of OPPONENTS) {
      const r = Array.from({ length: 20 }, (_, i) => bout(o, SKILLS.beginner, 300 + i * 7));
      expect(r.reduce((a, b) => a + b.incoming, 0) / r.length, o.name).toBeGreaterThan(0.3);
      if (o.level > 1) expect(r.reduce((a, b) => a + b.later, 0) / r.length, o.name).toBeGreaterThan(0.4);
    }
  });
  it('後ろを取られて撃たれることがあり、慣れない人はエースに勝ちにくい', () => {
    for (const device of ['keys', 'thumb', 'mouse'] as const) {
      const r = Array.from({ length: 24 }, (_, i) => bout(OPPONENTS[2], SKILLS.beginner, 700 + i * 13, device));
      expect(summary(r).lose, device).toBeGreaterThan(0.3);
      expect(r.reduce((a, b) => a + b.theirs, 0) / r.length, device).toBeGreaterThan(0.1);
    }
  });
});

/** 自機を海へ落とす。アシスト操縦では海面で止まるので、手動で使う */
const ditch = (s: FlightSession) => s.craft.place(new Vector3(0, 1.6, -3000), 0, -0.3, 300);

describe('勝敗と報酬', () => {
  const kill = (s: FlightSession) => {
    const d = s.duel!;
    d.enemy.hp = 1;
    d.shoot('player', d.enemy.craft.pos.clone(), d.enemy.craft.vel.clone(), 3, 0);
  };
  const types = (ev: SessionEvent[]) => ev.flatMap((e) => (e.type === 'duel' ? [e.e.type as string] : [e.type as string]));
  const reward = OPPONENTS[0].reward;

  it('撃墜すると、墜ちてから爆発し、報酬が出る', () => {
    const s = make(OPPONENTS[0], 5);
    run(s, 0.1);
    kill(s);
    const seen = types(run(s, 4));
    expect(seen.indexOf('dying')).toBeGreaterThan(-1);
    expect(seen.indexOf('down')).toBeGreaterThan(seen.indexOf('dying'));
    expect(s.duel!.enemy.firing).toBe(false);
    const r = s.finish(null);
    expect(r.duel?.outcome).toBe('win');
    expect(r.total).toBeGreaterThan(reward);
  });
  it('海へ墜ちたら負け。撃墜とは区別する', () => {
    const s = make(OPPONENTS[0], 5, { assist: false });
    run(s, 0.1);
    ditch(s);
    run(s, 1);
    const r = s.finish(null);
    expect([r.duel?.outcome, r.cause, r.crashed]).toEqual(['lose', 'sea', true]);
    expect(r.total).toBe(0);
  });
  it('自機が先に墜ち、撃っておいた弾で相手も墜ちたら相打ち', () => {
    const s = make(OPPONENTS[0], 5, { assist: false });
    run(s, 0.1);
    ditch(s);
    run(s, 0.2);
    kill(s);
    run(s, 0.5);
    const r = s.finish(null);
    expect(r.duel?.outcome).toBe('trade');
    expect(r.total).toBe(Math.round(reward * 0.5));
  });
  it('撃墜したあとは、残った弾で負けにならない。墜落しても勝ちのまま、回収費が引かれる', () => {
    const s = make(OPPONENTS[0], 5, { assist: false });
    run(s, 0.1);
    const d = s.duel!;
    d.player.hp = 1;
    d.launch('enemy', s.craft.pos.clone().add(new Vector3(0, 20, 500)), new Vector3(0, 0, -1), 800);
    kill(s);
    run(s, 3);
    expect(d.player.hp).toBe(1);
    ditch(s);
    run(s, 0.2);
    const r = s.finish(null);
    expect([r.duel?.outcome, r.crashed]).toEqual(['win', true]);
    expect(r.lines.some((l) => l.label === '機体回収費' && l.value < 0)).toBe(true);
  });
  it('途中で帰投すると、与えた損害のぶんだけ出る', () => {
    const s = make(OPPONENTS[0], 5);
    run(s, 0.1);
    s.duel!.enemy.hp = s.duel!.enemy.maxHp / 2;
    const r = s.finish(null);
    expect([r.duel?.outcome, r.total]).toEqual(['left', Math.round(reward * 0.125)]);
  });
});

describe('操作の受け取り', () => {
  it.each([60, 144, 165, 240, 360])('%iHz: 押した瞬間だけの操作を取りこぼさず、二重にも数えない', (hz) => {
    for (let skip = 0; skip < 12; skip++) {
      const s = make(OPPONENTS[0], 5), d = s.duel!;
      run(s, 0.1, {}, 1 / hz);
      for (let i = 0; i < skip; i++) s.update(neutralInput(), 1 / hz);
      dummy(d);
      const c = d.player.craft;
      d.enemy.craft.place(c.pos.clone().addScaledVector(c.fwd, 900), c.heading, 0, c.speed);
      d.player.lock = 1;
      s.update({ ...neutralInput(), missile: true, flare: true, barrel: 1 }, 1 / hz);
      run(s, 0.1, {}, 1 / hz);
      expect([d.player.missiles, d.player.flares, c.rolling]).toEqual([d.player.maxMissiles - 1, d.player.kit.flares - 1, true]);
    }
  });
  it('発艦から操縦に移る更新では敵を出さず、次の更新で出す', () => {
    for (const hz of [30, 60, 240]) {
      const s = new FlightSession(open, baseBuild(), { assist: true, sensitivity: 1, aimAssist: 1 }, { smoke: 0, booster: 0 }, OPPONENTS[0], 5);
      s.launch();
      let ev: SessionEvent[] = [];
      for (let i = 0; i < 12 * hz && !ev.some((e) => e.type === 'control'); i++) ev = s.update(neutralInput(), 1 / hz);
      expect(ev.some((e) => e.type === 'control')).toBe(true);
      expect(ev.some((e) => e.type === 'duel')).toBe(false);
      const next = run(s, 0.05, {}, 1 / hz);
      expect(next.some((e) => e.type === 'duel' && e.e.type === 'spawn')).toBe(true);
      // 島や岩柱より高いところから始まる
      expect(s.craft.pos.y).toBeGreaterThan(420);
    }
  });
});

describe('照準の補助', () => {
  /** 敵を dist m 先、機首から angle(rad) ずれた方向に置き、同じ速さで並んで飛ばす */
  const scene = (o: { dist: number; angle: number; dir: number; aimAssist: number; assist?: boolean; bank?: number; turn?: number }) => {
    const s = make({ ...OPPONENTS[0], missiles: 0, hp: 1e6 }, 5, o);
    run(s, 0.1);
    const d = s.duel!, c = s.craft;
    dummy(d);
    c.place(new Vector3(0, 1500, 0), 0, 0, 300);
    if (o.bank) {
      c.quat.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -o.bank));
      c.syncAxes();
    }
    const at = new Vector3(Math.sin(o.angle) * Math.cos(o.dir), Math.sin(o.angle) * Math.sin(o.dir), -Math.cos(o.angle)).multiplyScalar(o.dist).add(c.pos);
    d.enemy.craft.place(at, o.turn ?? 0, 0, 300);
    d.enemy.sync();
    return { s, d, c };
  };
  const off = (s: FlightSession) => leadPoint(s.duel!.player, s.duel!.enemy, new Vector3()).sub(s.craft.pos).angleTo(s.craft.fwd);

  it('「なし」では機首に触れず、入れると敵のほうへ寄る。操縦の方式や傾きによらない', () => {
    for (const dir of [0, 1.2, 2.5, 4, 5.4]) {
      const none = scene({ dist: 500, angle: 0.08, dir, aimAssist: 0 });
      run(none.s, 0.6, { gun: true });
      expect(Math.abs(none.c.heading) + Math.abs(none.c.pitch)).toBeLessThan(1e-3);
      for (const [assist, bank] of [[true, 0], [false, 0], [false, 0.8], [false, 1.6], [false, 3.1], [false, -1.6]] as const) {
        const { s } = scene({ dist: 500, angle: 0.08, dir, aimAssist: 1, assist, bank });
        run(s, 0.6, { gun: true });
        expect(off(s), `向き ${dir} ${assist ? 'アシスト' : '手動'} 傾き ${bank}`).toBeLessThan(0.03);
      }
    }
  });
  it('軽く左右に動く敵なら、慣れない人でも照準に捉え続けて当てられる', () => {
    const score = (level: number, move: keyof typeof MOVES) => {
      let hits = 0, shots = 0;
      for (let i = 0; i < 16; i++) {
        const r = chase(MOVES[move], SKILLS.beginner, i + 1, level);
        hits += r.hits;
        shots += r.shots;
      }
      return hits / shots;
    };
    const [none, weak, std, strong] = AIM_LEVELS.map((l) => score(l.level, '軽く左右'));
    console.log(`軽く左右に動く敵への命中率(初心者): なし ${none.toFixed(2)}  弱い ${weak.toFixed(2)}  標準 ${std.toFixed(2)}  強い ${strong.toFixed(2)}   切り返す敵: 標準 ${score(1, '切り返し').toFixed(2)}`);
    expect(none).toBeLessThan(0.3);
    expect(weak).toBeGreaterThan(0.5);
    expect(std).toBeGreaterThan(0.85);
    expect(strong).toBeGreaterThan(0.9);
    expect(score(1, '切り返し')).toBeGreaterThan(0.5);
  });
  it('撃つのをやめて敵から離れようとすれば、引き止めない', () => {
    for (const roll of [-1, 1]) {
      const { s } = scene({ dist: 500, angle: 0.01, dir: 0, aimAssist: 1.5 });
      run(s, 0.5, { gun: true });
      run(s, 0.8, { roll });
      expect(off(s)).toBeGreaterThan(0.45);
    }
  });
  it('敵に狙いを付けている最中でも、全力の急旋回は遅れない(ミサイルの回避に使うため)', () => {
    const quarter = (aimAssist: number, aimSens: number, dist: number) => {
      const { s, c } = scene({ dist, angle: 0, dir: 0, aimAssist });
      s.tune({ assist: true, sensitivity: 1, aimAssist, aimSens });
      run(s, 0.5, { gun: true }, 1 / 120);
      let t = 0;
      for (const h = c.heading; Math.abs(c.heading - h) < Math.PI / 4 && t < 3; t += 1 / 120) run(s, 1 / 120, { roll: 1 }, 1 / 120);
      return t;
    };
    const free = quarter(0, 1, 2500);
    for (const l of AIM_LEVELS) expect(quarter(l.level, 0.1, 450), l.name).toBeLessThan(free + 0.05);
  });
  it('補助を最大にしても、機体の性能を超える速さでは曲がらない', () => {
    const { s, c } = scene({ dist: 220, angle: 0.02, dir: 0, aimAssist: 1.5, turn: 1.4 });
    let max = 0;
    for (let t = 0; t < 2; t += DT) {
      const before = c.fwd.clone();
      run(s, DT, { gun: true, roll: 1 });
      max = Math.max(max, before.angleTo(c.fwd) / DT);
    }
    expect(max).toBeLessThan(BASE_SPEC.pitchRate * 1.05);
  });
  it('狙うときの感度を下げると、敵の近くでだけ操作が細かくなる', () => {
    const moved = (sens: number, dist: number) => {
      const { s, c } = scene({ dist, angle: 0, dir: 0, aimAssist: 1 });
      s.tune({ assist: true, sensitivity: 1, aimAssist: 1, aimSens: sens });
      run(s, 0.4);
      const h = c.heading;
      run(s, 0.12, { roll: 0.3 });
      return Math.abs(c.heading - h);
    };
    expect(moved(0.2, 500)).toBeLessThan(moved(1, 500) * 0.6);
    // 射程の外では、感度は変わらない
    expect(moved(0.2, 2500)).toBeCloseTo(moved(1, 2500), 5);
  });
});

describe('当たり判定', () => {
  /** 静止した敵へ、横から dx、上へ dy ずらして1発撃つ */
  const shoot = (heading: number, dx: number, dy: number) => {
    const s = make({ ...OPPONENTS[0], missiles: 0, hp: 1e6 }, 5, { aimAssist: 0 });
    run(s, 0.1);
    const d = s.duel!;
    dummy(d);
    s.craft.place(new Vector3(0, 3000, 4000), 0, 0, 300);
    d.enemy.craft.place(new Vector3(0, 1500, 0), heading, 0, 300);
    d.enemy.sync();
    d.shoot('player', new Vector3(dx, 1500 + dy, 300).add(d.enemy.craft.vel.clone().multiplyScalar(0.1)), new Vector3(0, 0, -3000), 1, 0);
    // 敵の移動ぶんを打ち消すため、弾が届く時刻(0.1秒後)の位置を狙っている
    run(s, 0.3, {}, 1 / 120);
    return d.hits;
  };
  it('機体の形に沿って当たる。翼の外や腹の下を通った弾は当たらない', () => {
    // 真後ろから: 横に広く、縦に薄い
    expect([shoot(0, 0, 0), shoot(0, 9, 0), shoot(0, -9, 0), shoot(0, 0, 5)]).toEqual([1, 1, 1, 1]);
    expect([shoot(0, 14, 0), shoot(0, -14, 0), shoot(0, 0, -9), shoot(0, 9, 9)]).toEqual([0, 0, 0, 0]);
    // 真横から: 前後に長い
    expect([shoot(Math.PI / 2, 11, 0), shoot(Math.PI / 2, -10, 0)]).toEqual([1, 1]);
    expect([shoot(Math.PI / 2, 17, 0), shoot(Math.PI / 2, -17, 0), shoot(Math.PI / 2, 0, -9)]).toEqual([0, 0, 0]);
  });
  it.each(AIM_LEVELS.map((l) => [l.name, l.level] as const))('補助「%s」: 丸の中に機首があれば、敵がどちらを向いていても当たる', (_, level) => {
    for (const dist of [250, 500, 900]) for (const dir of [0, 1.1, 2, 3.4, 4.7]) for (const turn of [0, 0.8, 1.6, 3]) {
      const s = make({ ...OPPONENTS[0], missiles: 0, hp: 1e6 }, 5, { aimAssist: level });
      run(s, 0.1);
      const d = s.duel!, c = s.craft;
      dummy(d);
      c.place(new Vector3(0, 1500, 0), 0, 0, 300);
      d.enemy.craft.place(new Vector3(0, 1500, -dist), turn, 0, 300);
      d.enemy.sync();
      // 照準の中心から、丸の半径の8割だけずらして1発撃つ
      const lead = leadPoint(d.player, d.enemy, new Vector3()).sub(c.pos).normalize();
      const side = new Vector3(0, 1, 0).cross(lead).normalize(), up = lead.clone().cross(side);
      const r = Math.tan(d.tolerance(dist) * 0.8);
      lead.addScaledVector(side, Math.cos(dir) * r).addScaledVector(up, Math.sin(dir) * r).normalize();
      c.quat.setFromUnitVectors(new Vector3(0, 0, -1), lead);
      c.syncAxes();
      s.update({ ...neutralInput(), gun: true }, 1 / 120);
      run(s, 0.6);
      expect(d.hits, `${dist}m ずれの向き ${dir} 敵の向き ${turn}`).toBe(1);
    }
  });
  it('丸の中心を狙い続ければ、旋回する敵にも当たる', () => {
    for (const [name, move] of Object.entries(MOVES)) {
      let hits = 0, shots = 0;
      for (let seed = 1; seed <= 6; seed++) {
        const s = make({ ...OPPONENTS[0], missiles: 0, hp: 1e6 }, seed, { aimAssist: 0 });
        run(s, 0.1);
        const d = s.duel!, c = s.craft, e = d.enemy.craft;
        let t = 0;
        Object.assign(d.pilot, { think: () => ({ ...neutralInput(), ...move(t + seed) }) });
        e.place(new Vector3(0, 1500, 0), 0, 0, 300);
        d.enemy.sync();
        for (; t < 3; t += 1 / 120) {
          // 敵の斜め後ろ500mに置き直し、丸の中心へ機首を向ける
          c.pos.copy(e.pos).addScaledVector(e.fwd, -430).addScaledVector(e.right, 250);
          c.vel.copy(e.vel);
          c.quat.setFromUnitVectors(new Vector3(0, 0, -1), leadPoint(d.player, d.enemy, new Vector3()).sub(c.pos).normalize());
          c.syncAxes();
          d.player.heat = 0;
          s.update({ ...neutralInput(), gun: t > 0.4 && t < 2.6 }, 1 / 120);
        }
        hits += d.hits;
        shots += d.shots;
      }
      expect(hits / shots, name).toBeGreaterThan(0.95);
    }
  });
  it('機体どうしは、形が触れたときだけ接触になる', () => {
    const at = (x: number, y: number, z: number, heading = 0) => {
      const a = new Aircraft({ ...BASE_SPEC });
      a.place(new Vector3(x, y, z), heading, 0, 300);
      return a;
    };
    const me = at(0, 1000, 0), touch = (a: Aircraft, b: Aircraft) => hullTouch(a, HULLS.std, b, HULLS.std);
    // 翼幅は12.8m。並んで飛べば、14m離れていれば触れない
    expect([touch(me, at(12, 1000, 0)), touch(me, at(14, 1000, 0))]).toEqual([true, false]);
    expect([touch(me, at(0, 1000, 15)), touch(me, at(0, 1000, 19))]).toEqual([true, false]);
    expect([touch(me, at(0, 1002, 0)), touch(me, at(0, 1007, 0))]).toEqual([true, false]);
  });
});

describe('射撃訓練の標的機', () => {
  it.each(STAGES.map((s) => [s.id, s] as const))('%s: 3分間、撃たず、墜ちず、遠くへも行かない', (_, stage) => {
    const s = new FlightSession(stage, baseBuild(), { assist: true, sensitivity: 1, aimAssist: 1 }, { smoke: 0, booster: 0 }, TARGET, 3);
    s.skipLaunch();
    let far = 0;
    for (let t = 0; t < 180; t += DT) {
      // 自機は空高くに止めておく
      s.craft.place(new Vector3(0, 2600, 0), 0, 0, 300);
      const ev = s.update(neutralInput(), DT);
      expect(ev.some((e) => e.type === 'duel' && ['missile', 'hurt', 'dying'].includes(e.e.type))).toBe(false);
      far = Math.max(far, Math.hypot(s.duel!.enemy.craft.pos.x, s.duel!.enemy.craft.pos.z));
    }
    expect(far).toBeLessThan(3600);
  });
  it('ミサイルと ULT がすぐにたまり、標的の傷は直る。装備を続けて試せる', () => {
    const s = make(TARGET, 5), d = s.duel!;
    run(s, 0.1);
    d.player.missiles = 0;
    d.damage(d.enemy, 500, new Vector3(), 'gun', []);
    run(s, 1.5);
    expect(d.enemy.hp).toBe(d.enemy.maxHp - 500);
    run(s, 4);
    expect(d.enemy.hp).toBe(d.enemy.maxHp);
    run(s, 7);
    expect([d.player.missiles >= 2, d.ult.gauge]).toEqual([true, 1]);
    // ほかの相手は直らない
    const foe = make({ ...OPPONENTS[0], missiles: 0 }, 5);
    run(foe, 0.1);
    foe.duel!.damage(foe.duel!.enemy, 50, new Vector3(), 'gun', []);
    run(foe, 6);
    expect(foe.duel!.enemy.hp).toBeLessThanOrEqual(foe.duel!.enemy.maxHp - 50);
  });
  it('倒しても、報酬も最短記録も付かない', () => {
    const s = make(TARGET, 5);
    run(s, 0.1);
    s.duel!.enemy.hp = 1;
    s.duel!.shoot('player', s.duel!.enemy.craft.pos.clone(), s.duel!.enemy.craft.vel.clone(), 3, 0);
    run(s, 3);
    const r = s.finish(null);
    expect([r.duel?.outcome, r.total, r.newBest]).toEqual(['win', 0, false]);
  });
});
