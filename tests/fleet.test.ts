import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { ENEMY_SHIP, LEVELS, SCALE, type LevelId, type OpId } from '../src/data/fleet';
import { castOf, GRADES, strikerOf } from '../src/data/fleet-foes';
import { computeBuild, DEFAULT_LOADOUT, PARTS, type Loadout } from '../src/data/parts';
import { STAGES } from '../src/data/stages';
import { neutralInput, type ControlInput } from '../src/sim/aircraft';
import { Battle, GUARD_TIME, HOME, REPAIR, stageFor, type BattleEvent } from '../src/sim/battle';
import type { DuelEvent } from '../src/sim/duel';
import type { Foe } from '../src/sim/foe';
import { Torpedo } from '../src/sim/gear';
import { FlightSession, type SessionEvent } from '../src/sim/session';
import { Terrain } from '../src/sim/terrain';
import { war } from '../tools/fleet';
import { SKILLS } from '../tools/human';

const DT = 1 / 60;
const OPTS = { assist: true, sensitivity: 1, aimAssist: 1 };
const V = (x: number, y: number, z: number) => new Vector3(x, y, z);

/** 島のない海で、母艦戦を始める。自機は、母艦から離れた高い空に置いておく */
function start(op: OpId, o: { level?: LevelId; planes?: Partial<Loadout>[]; seed?: number; at?: Vector3 } = {}) {
  const planes = [0, 1, 2].map((i) => ({ ...DEFAULT_LOADOUT, ...o.planes?.[i] })), b = new Battle(op, o.level ?? 1, planes);
  const s = new FlightSession({ ...STAGES[0], islands: [] }, computeBuild(planes[0]), OPTS, { smoke: 0, booster: 0 }, null, o.seed ?? 5, null, b);
  s.skipLaunch();
  s.craft.place(o.at ?? V(0, 2600, 0), 0, 0, 260);
  const d = s.duel!, seen: SessionEvent[] = [];
  const go = (secs: number, input: Partial<ControlInput> = {}, stop?: () => boolean) => {
    for (let t = 0; t < secs - 1e-6 && !stop?.(); t += DT) {
      seen.push(...s.update({ ...neutralInput(), ...input }, DT));
      input = { ...input, next: false, missile: false, ult: false, flare: false };
    }
  };
  /** 続けて撃つなど、自分の攻撃の代わり */
  const kill = (x: Foe, by: 'gun' | 'ship' = 'gun') => d.damage(x.fighter, 1e6, d.player.craft.pos, by, []);
  const of = <T extends BattleEvent['type']>(type: T) => seen.flatMap((e) => (e.type === 'war' && e.e.type === type ? [e.e as Extract<BattleEvent, { type: T }>] : []));
  const duel = <T extends DuelEvent['type']>(type: T) => seen.flatMap((e) => (e.type === 'duel' && e.e.type === type ? [e.e as Extract<DuelEvent, { type: T }>] : []));
  const role = (r: string) => d.foes.filter((x) => x.alive && x.def.role === r);
  return { s, d, b, seen, go, kill, of, duel, role };
}
/** 目の前に、対艦ミサイルを1発出す */
const throwTorpedo = ({ d, s }: ReturnType<typeof start>, ahead: number) => {
  const c = s.craft, def = { ...strikerOf(GRADES[1], false) };
  return d.join({ ...def, role: 'torpedo', torpedo: def.torpedo, hp: 26, hull: { bars: [{ a: V(0, 0, -3), b: V(0, 0, 3), r: 1.8 }], reach: 5 } }, c.pos.clone().addScaledVector(c.fwd, ahead), c.heading, 215, []);
};

describe('母艦防衛', () => {
  it('攻撃機は母艦へ向かい、対艦ミサイルを撃って離れる。当たると母艦が傷つく', () => {
    const w = start('guard');
    w.go(1);
    const [striker] = w.role('strike');
    expect(striker.prey).toBe(w.b.ship);
    expect(striker.fighter.craft.pos.length()).toBeGreaterThan(5000);
    w.go(40, {}, () => w.role('torpedo').length > 0);
    expect(w.of('torpedo')).toHaveLength(1);
    const [t] = w.role('torpedo'), first = (t.gear as Torpedo).eta;
    w.go(2);
    expect((t.gear as Torpedo).eta).toBeLessThan(first);
    w.go(20, {}, () => w.duel('impact').length > 0 || !t.alive);
    if (w.duel('impact').length) {
      expect(w.b.hp).toBeCloseTo(1 - 112 / 1000, 3);
      expect(w.duel('shipHit')).toHaveLength(1);
      // 役目を終えて消えたものは、撃ち落とした数に入れない
      expect([w.b.stopped, t.spent]).toEqual([0, true]);
    }
    // 撃ったあとは、いったん離れる
    expect(striker.fighter.craft.pos.length()).toBeGreaterThan(1200);
  });
  it('着弾までの秒数は、画面に出してよいくらい正しい', () => {
    const w = start('guard');
    w.b.flak.off = 1e9;
    w.go(60, {}, () => w.role('torpedo').length > 0);
    const [t] = w.role('torpedo'), told: [number, number][] = [];
    let at = 0;
    while (t.alive && at < 40) {
      told.push([at, (t.gear as Torpedo).eta]);
      w.go(DT);
      at += DT;
    }
    expect(t.spent).toBe(true);
    // 撃った直後は、まだ加速と降下の途中なので、少し待ってから比べる
    for (const [t0, eta] of told.filter(([t0]) => t0 > 2)) expect(Math.abs(at - t0 - eta), `${t0.toFixed(1)}秒`).toBeLessThan(1.2);
  });
  it('対艦ミサイルは機銃で落とせる。落とすと、撃ち落とした数が増える', () => {
    const w = start('guard');
    w.go(0.1);
    const t = throwTorpedo(w, 500);
    w.go(6, { gun: true }, () => !t.alive);
    expect(t.alive).toBe(false);
    w.go(0.1);
    expect(w.b.stopped).toBe(1);
    expect(w.d.hits).toBeGreaterThan(3);
  });
  it('防空砲なら、近くを向いて撃つだけで落とせる。向きが大きく外れていれば落ちない', () => {
    const hit = (gun: string, side: number) => {
      const w = start('guard', { planes: [{ gun }] });
      w.go(1.4);
      const t = throwTorpedo(w, 450);
      t.fighter.craft.pos.addScaledVector(w.s.craft.right, side);
      w.go(0.6, { gun: true });
      return !t.alive;
    };
    expect(hit('gun-flak', 90)).toBe(true);
    expect(hit('gun-flak', 420)).toBe(false);
    expect(hit('gun-std', 90)).toBe(false);
  });
  it('母艦の近接防御は、短く撃って長く休む。続けて来るものは止めきれない', () => {
    const w = start('guard');
    w.go(0.1);
    w.s.craft.place(V(5000, 3000, 0), Math.PI / 2, 0, 260);
    let on = 0;
    for (let i = 0; i < 4; i++) {
      const t = throwTorpedo(w, 0);
      t.fighter.craft.place(V(-900 + i * 5, 40, i * 40), Math.PI / 2, 0, 215);
    }
    for (let k = 0; k < 6 / DT; k++) {
      w.go(DT);
      on += w.b.flak.foe ? DT : 0;
    }
    expect(on).toBeGreaterThan(0.2);
    expect(on).toBeLessThan(2);
    expect(w.b.ship.hp).toBeLessThan(1000);
  });
  it('母艦の砲が落とした対艦ミサイルは、自分の戦果に入れない', () => {
    const w = start('guard');
    w.go(60, { roll: 0.3 });
    const { stopped } = w.b;
    expect(stopped).toBe(0);
    w.kill(throwTorpedo(w, 900), 'ship');
    w.go(DT * 2);
    expect(w.b.stopped).toBe(0);
    w.kill(throwTorpedo(w, 900));
    w.go(DT * 2);
    expect(w.b.stopped).toBe(1);
  });
  it('名のある1機は、前の戦闘機が残っていても、最後の波で現れる', () => {
    for (const level of [1, 2, 3] as const) {
      const w = start('guard', { level }), last = GRADES[level].waves.findIndex((x) => x.ace);
      w.b.ship.hp = 1e9;
      w.go(30, { roll: 0.3 }, () => w.d.live.some((x) => x.hunter));
      expect(w.d.live.some((x) => x.hunter)).toBe(true);
      // 攻撃機は片付けておき、戦闘機だけを残す
      w.role('strike').forEach((x) => w.kill(x));
      w.go(2);
      w.b.time = GRADES[level].waves[last].at - 0.1;
      w.d.player.hp = 1e6;
      w.go(1);
      const ace = w.of('wave').filter((e) => e.what === 'ace');
      expect(ace.map((e) => e.foe.def.id), `難しさ${level}`).toEqual([GRADES[level].ace.id]);
    }
  });
  it('3分守りきれば勝ち。そのあとは、もう傷つかない', () => {
    const w = start('guard');
    w.go(3);
    w.b.time = GUARD_TIME - 31;
    w.go(2);
    expect(w.of('last')).toHaveLength(1);
    w.b.time = GUARD_TIME - 0.5;
    throwTorpedo(w, 300);
    w.go(1);
    expect(w.of('over')).toEqual([{ type: 'over', won: true }]);
    expect([w.b.outcome, w.d.outcome]).toEqual(['win', 'win']);
    expect(w.role('torpedo')).toHaveLength(0);
    const { hp } = w.b;
    w.go(20);
    expect(w.b.hp).toBe(hp);
    expect(w.b.outcome).toBe('win');
  });
  it('母艦の耐久が尽きたら負け。6割と3割を切ったところで知らせる', () => {
    const w = start('guard');
    w.go(1);
    const hit = (n: number) => { w.d.damage(w.b.ship, n, V(0, 0, 0), 'missile', []); w.go(DT); };
    hit(399);
    expect(w.of('low')).toHaveLength(0);
    hit(10);
    expect(w.of('low').map((e) => e.at)).toEqual([0.6]);
    hit(400);
    expect(w.of('low').map((e) => e.at)).toEqual([0.6, 0.3]);
    hit(400);
    expect(w.of('over')).toEqual([{ type: 'over', won: false }]);
    expect(w.b.sinking).toBe(0);
    w.go(8);
    expect(w.b.sinking).toBe(1);
  });
  it.each(LEVELS.map((l) => l.id))('難しさ%i: 何もしなければ、母艦が沈む', (level) => {
    const won = [3, 5, 9, 11].filter((seed) => war('guard', level, null, seed, [{}, {}, {}]).won);
    expect(won).toHaveLength(0);
  });
  it('敵がいない間は、次の波までの秒数が分かる。波が出そろうまでと、最後の波のあとは出さない', () => {
    const w = start('guard'), { waves } = GRADES[1];
    w.go(1);
    expect(w.b.lull).toBeCloseTo(waves[1].at - w.b.time, 5);
    w.b.time = waves[1].at - DT / 2;
    w.go(DT * 2);
    expect(w.b.lull).toBeNull();
    w.go(12);
    expect(w.b.lull).toBeCloseTo(waves[2].at - w.b.time, 5);
    w.b.time = waves.at(-1)!.at + 1;
    expect(w.b.lull).toBeNull();
    expect(start('raid').b.lull).toBeNull();
  });
  it('同時に飛ぶ敵機は4機まで。戦闘機は、決めた数より多くは攻めてこない', () => {
    const w = start('guard', { level: 3 });
    let most = 0;
    for (let i = 0; i < 90; i++) {
      w.go(1);
      if (w.s.phase === 'crashed') w.s.sortie(w.b.planes.findIndex((p) => !p.repair));
      most = Math.max(most, w.d.live.filter((x) => !x.gear).length);
    }
    expect(most).toBeGreaterThanOrEqual(3);
    expect(most).toBeLessThanOrEqual(4);
  });
});

describe('機体の乗り換え', () => {
  const down = (w: ReturnType<typeof start>) => {
    w.d.player.hp = 0;
    w.go(DT * 2);
  };
  it('墜とされても戦いは続き、別の機体で飛び立てる。装備も入れ替わる', () => {
    const w = start('guard', { planes: [{}, { gun: 'gun-long', body: 'body-eagle', ult: 'ult-bits', mod: 'bits-std' }] });
    w.go(2);
    const { time } = w.b;
    down(w);
    expect([w.s.phase, w.b.lost, w.b.outcome, w.d.outcome]).toEqual(['crashed', 1, null, null]);
    expect(w.b.planes[0].repair).toBeGreaterThan(REPAIR.lost - 1);
    w.go(2);
    expect(w.b.time).toBeGreaterThan(time + 1.9);
    // 直っていない機体と、ない機体は選べない
    expect(w.s.sortie(0)).toEqual([]);
    expect(w.s.sortie(3)).toEqual([]);
    expect(w.s.sortie(1)).toEqual([{ type: 'launch' }]);
    expect(w.s.phase).toBe('stroke');
    expect([w.d.player.gun, w.d.player.body, w.d.ult.spec.kind]).toEqual([computeBuild(w.b.planes[1].loadout).gun, 'eagle', 'bits']);
    expect(w.d.player.hp).toBe(w.d.player.maxHp);
    w.go(8, {}, () => w.s.phase === 'flight');
    expect(w.s.phase).toBe('flight');
    expect(w.s.craft.pos.y).toBeGreaterThan(80);
    // 飛んでいる間は、選べない
    expect(w.s.sortie(2)).toEqual([]);
  });
  it('墜ちた機体は、1分で直って戻る。知らせは1回だけ', () => {
    const w = start('guard');
    w.go(2);
    down(w);
    w.s.sortie(1);
    w.b.ship.hp = 1e9;
    w.go(REPAIR.lost - 2, { roll: 0.3 });
    expect(w.of('repaired')).toHaveLength(0);
    w.go(4, { roll: 0.3 });
    expect(w.of('repaired').filter((e) => e.plane === 0)).toHaveLength(1);
    expect(w.b.planes[0].repair).toBe(0);
  });
  it('発艦が済むまでは、撃たれず、追われもしない', () => {
    const w = start('raid', { level: 3 });
    w.go(6);
    down(w);
    w.go(1);
    w.s.sortie(1);
    const me = w.d.player, { hp } = me;
    w.go(8, {}, () => w.s.phase === 'flight');
    expect(w.d.away).toBe(true);
    expect(me.hp).toBe(hp);
    for (const x of w.d.live) if (x.hunter) expect(x.pilot.free).toBe(false);
    w.go(1.6);
    expect(w.d.away).toBe(false);
  });
  it('敵と、敵のミサイルは、乗り換えたあとの機体を相手にする', () => {
    const w = start('guard');
    w.go(30, {}, () => w.d.live.some((x) => x.hunter));
    const old = w.d.player;
    w.d.launch(w.d.live[0].fighter, w.s.craft.pos.clone().addScaledVector(w.s.craft.fwd, 900), w.s.craft.fwd.clone().negate(), 400);
    down(w);
    w.s.sortie(1);
    expect(w.d.player).not.toBe(old);
    for (const x of w.d.live) if (x.hunter) expect(x.prey).toBe(w.d.player);
    expect(w.d.missiles.some((m) => m.prey === old && m.chase === 'jet')).toBe(false);
  });
  it('母艦の近くでは、墜とされる前に戻って乗り換えられる。傷が深いほど、直るまでが長い', () => {
    const home = (hp: number) => {
      const w = start('guard');
      w.go(1);
      // 発艦の直後と、遠くからは戻れない
      expect(w.s.canReturn).toBe(false);
      w.go(3);
      w.s.craft.place(V(HOME + 200, 900, 0), 0, 0, 260);
      expect(w.s.goHome()).toBe(false);
      w.s.craft.place(V(HOME - 400, 900, 0), 0, 0, 260);
      w.d.player.hp = w.d.player.maxHp * hp;
      expect(w.s.goHome()).toBe(true);
      expect([w.s.phase, w.b.lost]).toEqual(['aboard', 0]);
      const { repair } = w.b.planes[0];
      expect(w.s.sortie(2)).toEqual([{ type: 'launch' }]);
      return repair;
    };
    expect(home(1)).toBeCloseTo(REPAIR.base, 5);
    expect(home(0.5)).toBeCloseTo(REPAIR.base + REPAIR.hurt / 2, 5);
    expect(home(0.05)).toBeLessThan(REPAIR.lost);
  });
  it('3機とも修理中なら、いちばん早く直る機体を待つ。その間も母艦は攻められる', () => {
    const w = start('guard');
    w.go(2);
    for (const i of [1, 2]) {
      down(w);
      w.s.sortie(i);
      w.go(9, {}, () => w.s.phase === 'flight');
    }
    down(w);
    expect(w.b.planes.every((p) => p.repair > 0)).toBe(true);
    for (const i of [0, 1, 2]) expect(w.s.sortie(i)).toEqual([]);
    w.go(REPAIR.lost, {}, () => w.b.planes.some((p) => !p.repair) || !!w.b.outcome);
    expect(w.b.outcome).toBeNull();
    expect(w.s.sortie(w.b.planes.findIndex((p) => !p.repair))).toHaveLength(1);
  });
  it('決着のあとに墜ちても、失った機体には数えない', () => {
    const w = start('guard');
    w.go(4);
    w.b.time = GUARD_TIME;
    w.go(DT * 2);
    expect(w.b.outcome).toBe('win');
    down(w);
    expect([w.s.phase, w.b.lost, w.b.planes[0].repair]).toEqual(['crashed', 0, 0]);
    expect(w.s.finish(null).lines.map((l) => l.label)).toContain('一度も墜とされなかった');
  });
  it('決着がついたら、もう飛び立てず、戻ることもできない', () => {
    const w = start('guard');
    w.go(4);
    w.s.craft.place(V(500, 900, 0), 0, 0, 260);
    w.b.time = GUARD_TIME;
    w.go(DT * 2);
    expect(w.s.canReturn).toBe(false);
    down(w);
    expect(w.s.sortie(1)).toEqual([]);
  });
});

describe('敵艦強襲', () => {
  const parts = (w: ReturnType<typeof start>) => w.b.target!.parts;
  const bridge = (w: ReturnType<typeof start>) => parts(w).find((x) => x.def.role === 'bridge')!;

  it('部位は、絵と同じ位置と向きに置かれる', () => {
    const { b } = start('raid'), t = b.target!;
    ENEMY_SHIP.parts.forEach((p, i) => {
      const at = V(...p.at).multiplyScalar(SCALE.foe).applyAxisAngle(V(0, 1, 0), -t.heading).add(t.pos);
      expect(t.parts[i].fighter.craft.pos.distanceTo(at), p.id).toBeLessThan(0.01);
    });
  });
  it('砲台をすべて壊すまで、艦橋の装甲は開かない。弾も ULT も効かない', () => {
    const w = start('raid');
    w.go(1);
    const x = bridge(w), full = x.fighter.hp;
    w.kill(x);
    expect(x.fighter.hp).toBe(full);
    // 真上から撃ち下ろすと、はじかれる
    const p = x.fighter.craft.pos;
    w.d.shoot('player', p.clone().add(V(0, 60, 0)), V(0, -900, 0), 5);
    w.go(0.3);
    expect(w.duel('block').length).toBeGreaterThan(0);
    const guns = parts(w).filter((q) => q !== x);
    guns.forEach((g, i) => {
      expect(w.of('armor')).toHaveLength(0);
      w.kill(g);
      w.go(DT * 2);
      expect(w.of('part').at(-1)).toMatchObject({ left: guns.length - 1 - i });
    });
    w.go(0.1);
    expect(w.of('armor')).toHaveLength(1);
    expect(x.fighter.sealed).toBe(false);
    w.go(2);
    expect(w.b.target!.armor).toBe(0);
    w.kill(x);
    w.go(0.1);
    expect(w.of('over')).toEqual([{ type: 'over', won: true }]);
  });
  /** 砲台を壊して、艦橋の装甲を開く */
  const open = (w: ReturnType<typeof start>) => {
    for (const x of parts(w)) if (x !== bridge(w)) w.kill(x);
    w.go(0.1);
    w.d.foes = w.d.foes.filter((x) => !x.hunter);
  };
  /** 敵艦から見た方角 a、距離 far、高さ y に自機を置き、x のほうを向かせる */
  const face = (w: ReturnType<typeof start>, x: Foe, a: number, far: number, y: number) => {
    const p = x.fighter.craft.pos, at = V(p.x + Math.sin(a) * far, y, p.z + Math.cos(a) * far);
    w.s.craft.place(at, Math.atan2(p.x - at.x, at.z - p.z), Math.atan2(p.y - y, far), 300);
    w.d.focus = x;
  };
  it('装甲の開いた艦橋へのミサイルは、どの向きと高さから撃っても、爆発すれば効く', () => {
    let booms = 0;
    for (const missile of ['msl-std', 'msl-bee', 'msl-axe']) for (const y of [120, 300, 600]) for (let i = 0; i < 8; i++) {
      const w = start('raid', { planes: [{ missile }] });
      w.go(2);
      open(w);
      const x = bridge(w), { hp } = x.fighter;
      face(w, x, (i / 8) * Math.PI * 2, 1100, y);
      w.d.launch('player', w.s.craft.pos.clone(), w.s.craft.fwd, 360);
      w.b.big = 1e9;
      w.go(6, {}, () => !w.d.missiles.length);
      expect(w.d.missiles).toHaveLength(0);
      booms++;
      expect(x.fighter.hp, `${missile} 高さ${y} 向き${i}`).toBeLessThan(hp);
    }
    expect(booms).toBe(72);
  });
  it('神鳥は、砲台にも艦橋にも届く。貫いたあと、船の中で墜ちない', () => {
    for (const id of ['gun-rf', 'sam-f', 'bridge']) for (let i = 0; i < 8; i++) {
      const w = start('raid', { planes: [{ ult: 'ult-bird', mod: 'bird-std' }] });
      w.go(2);
      if (id === 'bridge') open(w);
      const x = parts(w).find((q) => q.def.id === id)!, { hp } = x.fighter;
      w.d.ult.gauge = 1;
      face(w, x, (i / 8) * Math.PI * 2 + 0.2, 900, 260);
      w.go(DT, { ult: true });
      w.go(5, {}, () => !w.d.ult.phase);
      expect(x.fighter.hp, `${id} 向き${i}`).toBeLessThan(hp);
      w.go(0.9);
      expect(w.seen.filter((e) => e.type === 'crash'), `${id} 向き${i}`).toHaveLength(0);
    }
  });
  it('飛び込む子機は、艦橋に届く', () => {
    for (let i = 0; i < 6; i++) {
      const w = start('raid', { planes: [{ ult: 'ult-bits', mod: 'bits-ram' }] });
      w.go(2);
      open(w);
      const x = bridge(w), { hp } = x.fighter;
      w.d.ult.gauge = 1;
      face(w, x, (i / 6) * Math.PI * 2, 700, 300);
      w.go(DT, { ult: true });
      w.go(10, { roll: 0.4 }, () => !w.d.ult.phase);
      expect(x.fighter.hp, `向き${i}`).toBeLessThan(hp);
    }
  });
  it('全弾斉射と、追い直したミサイルは、装甲の閉じた艦橋へ向かわない', () => {
    const w = start('raid', { planes: [{ ult: 'ult-barrage', mod: 'barrage-std' }] });
    w.go(2);
    const x = bridge(w);
    face(w, parts(w)[0], 0.3, 900, 260);
    w.d.ult.gauge = 1;
    w.go(DT, { ult: true });
    const aimed = new Set<unknown>();
    w.go(5, {}, () => { w.d.missiles.forEach((m) => { if (m.side === 'player') aimed.add(m.prey); }); return !w.d.ult.phase && !w.d.missiles.length; });
    expect(aimed.size).toBeGreaterThan(2);
    expect(aimed.has(x.fighter)).toBe(false);
    // 狙っていた砲台が先に壊れたとき
    face(w, parts(w)[1], 0.3, 900, 260);
    const m = w.d.launch('player', w.s.craft.pos.clone(), w.s.craft.fwd, 400);
    w.go(0.2);
    for (const q of parts(w)) if (q !== x) w.kill(q);
    x.fighter.sealed = true;
    w.d.foes = w.d.foes.filter((q) => q === x);
    w.go(DT);
    expect(m.prey).not.toBe(x.fighter);
  });
  it('照準の切り替えと補助は、装甲の閉じた艦橋を選ばない', () => {
    const w = start('raid');
    w.go(0.2);
    for (let i = 0; i < 12; i++) {
      w.go(0.1, { next: true });
      expect(w.d.focus).not.toBe(bridge(w));
    }
  });
  it('砲台は、近づくと撃ってくる。同時に撃つ数は決めた数まで', () => {
    const w = start('raid', { level: 1 }), t = w.b.target!;
    let most = 0;
    for (let k = 0; k < 40; k++) {
      // 敵艦の上空で、まっすぐ飛び続ける
      w.s.craft.place(V(t.pos.x - 700, 320, t.pos.z), Math.PI / 2, 0, 260);
      w.d.player.hp = w.d.player.maxHp;
      w.go(0.5);
      most = Math.max(most, w.d.foes.filter((x) => x.def.role === 'gun' && x.fighter.firing).length);
    }
    expect(w.duel('flash').length).toBeGreaterThan(20);
    expect(w.duel('hurt').length).toBeGreaterThan(0);
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThanOrEqual(GRADES[1].guns);
  });
  it('敵艦は、決めた間隔で大型ミサイルを撃つ。放っておくと、いつか母艦が沈む', () => {
    const w = start('raid', { at: V(9000, 3000, 9000) });
    const { every } = GRADES[1];
    w.go(14 + every + 1, { roll: 0.3 });
    expect(w.of('torpedo').map((e) => e.big)).toEqual([true, true]);
    w.go(30, { roll: 0.3 });
    expect(w.b.hp).toBeLessThan(0.9);
    expect(war('raid', 1, null, 4, [{}, {}, {}]).won).toBe(false);
  });
  it('大型ミサイルも撃ち落とせる', () => {
    const w = start('raid');
    w.go(16, {}, () => w.role('torpedo').length > 0);
    const [t] = w.role('torpedo');
    expect(t.fighter.maxHp).toBeGreaterThan(80);
    w.kill(t);
    w.go(0.2);
    expect([w.b.stopped, w.b.hp]).toEqual([1, 1]);
  });
  it('船にぶつかると墜ちる', () => {
    const w = start('raid'), t = w.b.target!;
    // 発艦の直後は、無敵の猶予がある
    w.go(2);
    w.s.craft.assist = false;
    w.s.craft.place(V(t.pos.x, 21, t.pos.z), 0, 0, 200);
    w.go(0.2);
    expect(w.seen.find((e) => e.type === 'crash')).toMatchObject({ what: 'ship' });
  });
  it('敵艦のまわりには、島がない。ほかの空域と、防衛の空域は変えない', () => {
    for (const s of STAGES) {
      expect(stageFor(s, 'guard')).toBe(s);
      const r = stageFor(s, 'raid'), { pos } = start('raid').b.target!, t = new Terrain(r.islands, r.seed);
      expect(stageFor(s, 'raid')).toBe(r);
      expect(r.id).toBe(s.id);
      expect(r.islands.length).toBeGreaterThanOrEqual(s.islands.length * 0.5);
      for (let a = 0; a < 40; a++) for (const d of [0, 200, 400, 600, 900, 1200]) expect(t.land(pos.x + Math.sin(a) * d, pos.z + Math.cos(a) * d), `${s.id} ${d}m`).toBeLessThan(0);
    }
  });
});

describe('母艦戦の精算', () => {
  const end = (op: OpId, won: boolean, prev: number | null, set: (b: Battle) => void = () => {}) => {
    const w = start(op, { level: 2 });
    w.go(1);
    w.b.outcome = w.d.outcome = won ? 'win' : 'lose';
    set(w.b);
    return w.s.finish(prev);
  };
  it('勝つと、成功の報酬と、残った母艦の耐久のぶんが付く。負けても、倒したぶんは半分もらえる', () => {
    const { guard } = GRADES[2].reward, r = end('guard', true, null, (b) => { b.ship.hp = 500; b.kills = 4; b.stopped = 5; });
    expect(r.lines.map((l) => l.label)).toEqual(['母艦防衛に成功', '母艦の耐久 50%', '一度も墜とされなかった', '4機を撃墜', '対艦ミサイル ×5', '自己ベスト']);
    expect(r.lines[0].value).toBe(guard);
    expect(r.total).toBe(r.lines.reduce((a, l) => a + l.value, 0));
    const lost = end('guard', false, null, (b) => { b.kills = 4; b.lost = 2; });
    expect(lost.lines).toEqual([{ label: '4機を撃墜', value: 500 }]);
    expect(end('guard', false, null).total).toBe(0);
  });
  it('自己ベストは、防衛なら残った耐久の多さ、強襲なら沈めるまでの早さで決まる', () => {
    const hp = (b: Battle) => { b.ship.hp = 601; };
    expect(end('guard', true, 60, hp).fleet).toMatchObject({ newBest: true, best: 61 });
    expect(end('guard', true, 61, hp).fleet).toMatchObject({ newBest: false, best: 61 });
    const time = (b: Battle) => { b.time = 200; };
    expect(end('raid', true, 210, time).fleet).toMatchObject({ newBest: true, best: 200 });
    expect(end('raid', true, 190, time).fleet).toMatchObject({ newBest: false, best: 190 });
    expect(end('raid', false, null, time).fleet).toMatchObject({ newBest: false, best: null, won: false, parts: { done: 0, all: 7 } });
  });
});

describe('母艦戦の強さ', () => {
  /** 勝った割合と、母艦に残った耐久の平均。勝敗だけでは、10回くらいだとばらつく */
  const play = (op: OpId, level: LevelId, set: Partial<Loadout>, n = 10) => {
    const r = Array.from({ length: n }, (_, i) => war(op, level, SKILLS.average, 1100 + i * 7, [set, set, set]));
    return { won: r.filter((x) => x.won).length / n, ship: r.reduce((a, x) => a + x.ship, 0) / n };
  };
  const suited: Partial<Loadout> = { engine: 'eng-high', wing: 'wing-canard', tank: 'tank-cooler', gun: 'gun-long', missile: 'msl-axe', ult: 'ult-barrage', mod: 'barrage-storm' };
  it.each(['guard', 'raid'] as const)('%s: 標準は初期装備でも勝てる。決戦は、装備を整えないと厳しい', (op) => {
    expect(play(op, 1, {}).won).toBeGreaterThanOrEqual(0.7);
    const plain = play(op, 3, {}), geared = play(op, 3, suited);
    expect(plain.won).toBeLessThanOrEqual(0.6);
    expect(plain.ship).toBeLessThanOrEqual(0.35);
    expect(geared.ship).toBeGreaterThan(plain.ship + 0.12);
  });
  it('難しいほど、報酬が多く、敵が手ごわい', () => {
    for (const [a, b] of [[1, 2], [2, 3]] as const) {
      const [x, y] = [GRADES[a], GRADES[b]];
      for (const k of ['hp', 'hull', 'gun', 'torpedo'] as const) expect(y[k]).toBeGreaterThan(x[k]);
      expect(y.reward.guard).toBeGreaterThan(x.reward.guard);
      expect(y.reward.raid).toBeGreaterThan(x.reward.raid);
      expect(y.every).toBeLessThan(x.every);
    }
  });
  it('出てくる機体の装備は、すべて実在する', () => {
    const ids = new Set(PARTS.map((p) => p.id));
    for (const g of Object.values(GRADES)) for (const o of castOf(g)) for (const id of Object.values(o.loadout)) expect(ids.has(id!), `${o.name} ${id}`).toBe(true);
  });
});
