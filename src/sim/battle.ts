import { Vector3 } from 'three';
import { ENEMY_SHIP, SCALE, type LevelId, type OpId } from '../data/fleet';
import { GRADES, partDef, strikerOf, torpedoOf, type Grade, type Wave } from '../data/fleet-foes';
import { STD_GUN } from '../data/guns';
import { STD_MISSILE } from '../data/missiles';
import type { OpponentDef } from '../data/opponents';
import { BASE_STATS, computeBuild, type Build, type Levels, type Loadout } from '../data/parts';
import type { StageDef } from '../data/stages';
import { Aircraft } from './aircraft';
import type { Duel, DuelEvent } from './duel';
import { Fighter } from './fighter';
import type { Foe } from './foe';
import { AntiAir, Torpedo } from './gear';
import { clamp } from './noise';
import { CLEAR, FOE_DECK, OWN_DECK, OWN_HULL, SEAT } from './ships';
import { Striker } from './striker';
import { Terrain } from './terrain';

const V = (x: number, y: number, z: number) => new Vector3(x, y, z);

/** 母艦防衛で、守りきる時間(秒) */
export const GUARD_TIME = 180;
/** 墜とされた機体が直るまで(秒)。母艦へ戻った機体は、base に、傷のぶん(最大 hurt)を足す */
export const REPAIR = { lost: 60, base: 8, hurt: 42 };
/** 母艦へ戻って乗り換えられる距離(m) */
export const HOME = 1800;
const SHIP_HP = 1000;
/** 母艦の近接防御。届く距離(m)、1秒の威力、撃ち続ける長さと、次に撃てるまで(秒) */
const FLAK = { range: 1000, power: 34, on: 1.6, off: 13 };
/** 同時に飛ぶ敵機の上限(引き上げていくものは除く)。スマホでも滑らかに動き、追いきれる数 */
const MAX_JETS = 4;
/** 引き上げる攻撃機を消すときの、自機からの距離(m) */
const SIGHT = 2600;
/** 敵が現れる距離(m)。母艦から見た攻撃機と、自機から見た戦闘機 */
const FAR = { strike: 7600, hunt: 4300 };
/** 敵艦の大型ミサイル */
const BIG = { damage: 130, speed: 270, hp: 100, big: true };
/** 作戦に合わせた空域。敵艦強襲では、敵艦のまわりの島を除く。同じ空域なら同じものを返す */
export function stageFor(s: StageDef, op: OpId): StageDef {
  if (op === 'guard') return s;
  let r = opened.get(s);
  if (!r) opened.set(s, (r = { ...s, islands: s.islands.filter((i) => Math.hypot(i.x - SEAT.x, i.z - SEAT.z) > Terrain.extent(i) + CLEAR) }));
  return r;
}
const opened = new Map<StageDef, StageDef>();

/** 出撃できる機体1つぶん */
export interface Berth {
  loadout: Loadout;
  build: Build;
  /** 直るまでの秒数。0 なら出られる */
  repair: number;
  lost: number;
}

export type BattleEvent =
  /** 攻撃機、大型爆撃機、名のある1機が現れた */
  | { type: 'wave'; what: 'strike' | 'big' | 'ace' | 'hunt'; foe: Foe }
  /** 対艦ミサイルが放たれた */
  | { type: 'torpedo'; big: boolean }
  /** 直った機体がある */
  | { type: 'repaired'; plane: number }
  /** 母艦の耐久が、この割合を切った */
  | { type: 'low'; at: number }
  /** 残り時間が30秒になった(母艦防衛) */
  | { type: 'last' }
  /** 敵艦の部位を壊した。left は、残りの砲台の数 */
  | { type: 'part'; foe: Foe; left: number }
  /** 艦橋の装甲が開いた */
  | { type: 'armor' }
  | { type: 'over'; won: boolean };

/** 敵の母艦 */
export interface Target {
  pos: Vector3;
  heading: number;
  /** ENEMY_SHIP.parts と同じ並び */
  parts: Foe[];
  /** 艦橋の装甲 1: 閉じている 0: 開いている */
  armor: number;
}

/** 母艦戦の進行。敵の現れ方、母艦の耐久と近接防御、機体の修理、勝敗を受け持つ。戦いそのものは Duel が進める */
export class Battle {
  readonly grade: Grade;
  /** 味方の母艦 */
  readonly ship: Fighter;
  readonly planes: Berth[];
  target: Target | null = null;
  time = 0;
  outcome: 'win' | 'lose' | null = null;
  kills = 0;
  stopped = 0;
  lost = 0;
  /** 決着してからの秒数。沈没の進み具合にも使う */
  after = 0;
  /** 母艦の近接防御。撃っている相手と、撃ち始めてからの秒数 */
  readonly flak = { foe: null as Foe | null, t: 0, on: 0, off: 0 };
  /** 敵艦が大型ミサイルを撃つまで(秒)と、続けて撃つ残りの数 */
  big = 14;
  private volley = { left: 0, t: 0 };
  private wave: Wave | null = null;
  /** 波で来るはずの、まだ現れていない敵 */
  private due = { strike: 0, big: 0, ace: false };
  private readonly wait = { strike: 0, hunt: 6 };
  private bearing = 0;
  private readonly seen = new Set<Foe>();
  /** 続けて放つ対艦ミサイル */
  private drops: { from: Foe; left: number; t: number }[] = [];
  private tail = 0;
  private beat = 0;
  private told = 1;
  private last = false;
  private readonly v = new Vector3();

  /** loadouts: 3機ぶんの装備  at: はじめに乗る機体  levels: 機体のレベル */
  constructor(readonly op: OpId, readonly level: LevelId, loadouts: Loadout[], public at = 0, levels: Levels = {}) {
    this.grade = GRADES[level];
    this.planes = loadouts.map((loadout) => ({ loadout: { ...loadout }, build: computeBuild(loadout, levels), repair: 0, lost: 0 }));
    const craft = new Aircraft({ ...BASE_STATS });
    craft.place(V(0, 14 * SCALE.own, 0), 0, 0, 0);
    this.ship = new Fighter('player', craft, STD_GUN, STD_MISSILE, { ...BASE_STATS, hp: SHIP_HP, flares: 0 }, 'std', OWN_HULL);
  }

  get plane() {
    return this.planes[this.at];
  }
  /** 母艦に残っている耐久 0..1 */
  get hp() {
    return this.ship.hp / this.ship.maxHp;
  }
  /** 残り時間(母艦防衛) */
  get left() {
    return Math.max(0, GUARD_TIME - this.time);
  }
  /** 次の波が来るまでの秒数(母艦防衛)。いまの波がまだ出そろっていないか、もう来なければ null */
  get lull() {
    const next = this.grade.waves.find((w) => w.at > this.time);
    return this.op === 'guard' && next && !this.due.strike && !this.due.big ? next.at - this.time : null;
  }
  /** 沈没の進み 0..1。勝敗が決まったほうの船が沈む */
  get sinking() {
    return clamp((this.after - 0.6) / 7, 0, 1);
  }
  /** まだ生きている砲台の数 */
  get guns() {
    return this.target ? this.target.parts.filter((x) => x.def.role !== 'bridge' && x.alive).length : 0;
  }

  /** 戦いに加わる。船の位置を地形に書き込み、敵艦があれば部位を置く */
  attach(d: Duel) {
    d.ship = this.ship;
    d.cap = this.grade.cap;
    d.terrain.decks.push(OWN_DECK);
    if (this.op !== 'raid') return;
    d.terrain.decks.push(FOE_DECK);
    const { x, z, heading } = SEAT, c = Math.cos(heading), s = Math.sin(heading), { hull, gun } = this.grade;
    const parts = ENEMY_SHIP.parts.map((p) => {
      const [u, y, v] = p.at.map((n) => n * SCALE.foe), x1 = d.join(partDef(p, hull, gun), V(x + u * c - v * s, y, z + u * s + v * c), heading, 0, []);
      x1.fighter.sealed = p.kind === 'bridge';
      return x1;
    });
    this.target = { pos: V(x, 0, z), heading, parts, armor: 1 };
  }

  /** 自機を失った */
  downed() {
    this.plane.repair = REPAIR.lost;
    this.plane.lost++;
    this.lost++;
  }
  /** 母艦へ戻った。hp は残った耐久 0..1 */
  stow(hp: number) {
    this.plane.repair = REPAIR.base + REPAIR.hurt * (1 - hp);
  }

  step(d: Duel, dt: number, events: DuelEvent[]): BattleEvent[] {
    const out: BattleEvent[] = [];
    this.tally(d, out);
    this.planes.forEach((p, plane) => {
      if (p.repair <= 0 || (p.repair -= dt) > 0) return;
      p.repair = 0;
      out.push({ type: 'repaired', plane });
    });
    if (this.outcome) {
      this.after += dt;
      return out;
    }
    this.time += dt;
    for (const x of d.foes) if (x.pilot instanceof Striker) this.bomb(d, x, x.pilot);
    this.release(d, dt, events, out);
    this.defend(d, dt, events);
    this.tailGun(d, dt);
    if (this.op === 'guard') this.guard(d, dt, events, out);
    else this.raid(d, dt, events, out);
    for (const at of [0.6, 0.3]) if (this.hp < at && this.told > at) {
      this.told = at;
      out.push({ type: 'low', at });
    }
    if (this.ship.hp <= 0) this.end(d, false, events, out);
    else if (this.op === 'guard' ? this.time >= GUARD_TIME : !this.target!.parts.some((x) => x.def.role === 'bridge' && x.alive)) this.end(d, true, events, out);
    return out;
  }

  private end(d: Duel, won: boolean, events: DuelEvent[], out: BattleEvent[]) {
    this.outcome = d.outcome = won ? 'win' : 'lose';
    this.flak.foe = null;
    this.drops = [];
    // 飛んでいる対艦ミサイルは、その場ではじける。決着のあとに、母艦が傷つくことはない
    for (const x of d.foes) if (x.gear instanceof Torpedo && x.alive) {
      x.lose('ship');
      events.push({ type: 'boom', pos: x.fighter.craft.pos.clone(), hit: false });
    }
    out.push({ type: 'over', won });
  }

  /** 倒したものを数える */
  private tally(d: Duel, out: BattleEvent[]) {
    for (const x of d.foes) {
      if (x.alive || this.seen.has(x)) continue;
      this.seen.add(x);
      if (x.spent) continue;
      const { role } = x.def;
      if (role === 'torpedo') this.stopped += x.by === 'ship' ? 0 : 1;
      else if (role === 'gun' || role === 'sam') out.push({ type: 'part', foe: x, left: this.guns });
      else if (role !== 'bridge') this.kills++;
    }
  }

  private bomb(d: Duel, x: Foe, p: Striker) {
    p.hunter = d.away ? null : d.player;
    // 撃ち終えて戦場を離れた。追ってきた自機の目の前では消さない
    if (p.gone && x.alive && x.fighter.craft.pos.distanceTo(d.player.craft.pos) > SIGHT) x.lose('ground');
    if (p.drop) this.drops.push({ from: x, left: p.drop, t: 0 });
    p.drop = 0;
  }

  /** 攻撃機から対艦ミサイルを切り離す。続けて撃つときは、少しずつ間を空ける */
  private release(d: Duel, dt: number, events: DuelEvent[], out: BattleEvent[]) {
    for (const q of this.drops) {
      if (!q.from.alive || (q.t -= dt) > 0) continue;
      const c = q.from.fighter.craft;
      q.t = 0.7;
      q.left--;
      d.join(torpedoOf(q.from.def.torpedo!), c.pos.clone().addScaledVector(c.up, -4), c.heading, c.speed, events, -0.08);
      out.push({ type: 'torpedo', big: false });
    }
    this.drops = this.drops.filter((q) => q.left > 0 && q.from.alive);
  }

  /** 母艦の近接防御。いちばん近い対艦ミサイルを撃つ。撃ち続けると、しばらく休む */
  private defend(d: Duel, dt: number, events: DuelEvent[]) {
    const F = this.flak, at = this.ship.craft.pos;
    let near = FLAK.range, foe: Foe | null = null;
    for (const x of d.foes) {
      if (!(x.gear instanceof Torpedo) || !x.alive) continue;
      const dist = x.fighter.craft.pos.distanceTo(at);
      if (dist < near) [near, foe] = [dist, x];
    }
    F.off -= dt;
    // 砲座に人が着いている間は、任せて休む
    if (foe && F.on <= 0 && F.off <= 0 && d.seat !== 'turret') {
      F.on = FLAK.on;
      F.t = 0;
    }
    if (F.on <= 0) {
      F.foe = null;
      return;
    }
    F.on -= dt;
    F.t += dt;
    F.foe = foe;
    if (F.on <= 0) F.off = FLAK.off;
    if (foe) d.damage(foe.fighter, FLAK.power * dt, at, 'ship', events);
  }

  /** 大型爆撃機の銃座。真後ろに付いている自機へ、短く撃ち返す */
  private tailGun(d: Duel, dt: number) {
    this.tail -= dt;
    this.beat -= dt;
    const me = d.player;
    if (d.away || !me.alive || me.hidden || this.beat > 0) return;
    for (const x of d.foes) {
      const f = x.fighter, c = f.craft;
      if (!x.def.tail || !x.alive || f.shocked > 0 || f.dazed > 0) continue;
      const to = this.v.subVectors(me.craft.pos, c.pos), dist = to.length();
      if (dist > 800 || to.dot(c.fwd) > -0.5 * dist) continue;
      if (this.tail <= -1.1) this.tail = 1.4;
      if (this.tail > 0) return;
      this.beat = 0.13;
      const speed = 900, t = dist / speed, err = 0.035;
      to.addScaledVector(me.craft.vel, t).addScaledVector(c.vel, -t).normalize();
      const dir = to.clone();
      for (const k of ['x', 'y', 'z'] as const) dir[k] += (d.random() - 0.5) * err;
      d.shoot(f, c.pos.clone().addScaledVector(c.fwd, -12).addScaledVector(c.up, 3), dir.multiplyScalar(speed).add(c.vel), 2.2 * this.grade.gun);
      return;
    }
  }

  /** 攻撃機が来る方角。前と近い方角から来やすくして、追いかける先が散らばりすぎないようにする。難しいほど、ばらつく */
  private turn(d: Duel) {
    this.bearing += (d.random() - 0.5) * [0, 1.7, 2.8, 5][this.level];
    return this.bearing;
  }

  /** at から見て、方角 b に dist だけ離れた空に、中心を向けて出す */
  private enter(d: Duel, def: OpponentDef, at: Vector3, b: number, dist: number, height: number, events: DuelEvent[]) {
    const p = V(at.x + Math.sin(b) * dist, 0, at.z - Math.cos(b) * dist);
    p.y = Math.max(height, d.terrain.heightAt(p.x, p.z) + 260);
    return d.join(def, p, b + Math.PI, 230, events);
  }

  private hunter(d: Duel) {
    const { hunters } = this.grade;
    return hunters[Math.floor(d.random() * hunters.length)];
  }

  /** 母艦防衛: 決めた時刻に、攻撃機の波を出す。戦闘機は、決めた数になるよう補う */
  private guard(d: Duel, dt: number, events: DuelEvent[], out: BattleEvent[]) {
    if (!this.last && this.left < 30) {
      this.last = true;
      out.push({ type: 'last' });
    }
    const w = this.grade.waves.reduce((a, x) => (x.at <= this.time ? x : a)), { wait, due } = this;
    if (w !== this.wave) {
      this.wave = w;
      due.strike += w.strike;
      due.big += w.big ? 1 : 0;
      due.ace = !!w.ace;
      // 1つの波は、同じ方角からまとまって来る
      this.turn(d);
    }
    // 終わりぎわに現れても、何も起きないまま時間切れになる
    if (this.left < 10) return;
    const jets = d.live.filter((x) => !x.gear && !x.leaving), hunt = jets.filter((x) => x.hunter).length, home = this.ship.craft.pos, near = () => this.bearing + (d.random() - 0.5) * 0.7;
    let room = MAX_JETS - jets.length;
    // 名のある1機は、ほかより先に出す。前の戦闘機が残っていても待たない
    if (due.ace && room > 0 && !d.away) {
      const me = d.player.craft;
      due.ace = false;
      room--;
      wait.hunt = 14 + d.random() * 6;
      out.push({ type: 'wave', what: 'ace', foe: this.enter(d, this.grade.ace, me.pos, me.heading + (d.random() - 0.5) * 1.6, FAR.hunt, me.pos.y + 100, events) });
    }
    if (due.big && room > 0) {
      due.big--;
      room--;
      out.push({ type: 'wave', what: 'big', foe: this.enter(d, strikerOf(this.grade, true), home, near(), FAR.strike, 620, events) });
    }
    wait.strike -= dt;
    if (due.strike && room > 0 && wait.strike <= 0) {
      wait.strike = 2 + d.random() * 2;
      due.strike--;
      room--;
      out.push({ type: 'wave', what: 'strike', foe: this.enter(d, strikerOf(this.grade, false), home, near(), FAR.strike, 480 + d.random() * 240, events) });
    }
    if (hunt < w.hunt && room > 0 && !d.away && (wait.hunt -= dt) <= 0) {
      const me = d.player.craft;
      wait.hunt = 14 + d.random() * 6;
      out.push({ type: 'wave', what: 'hunt', foe: this.enter(d, this.hunter(d), me.pos, me.heading + (d.random() - 0.5) * 1.6, FAR.hunt, me.pos.y + 100, events) });
    }
  }

  /** 敵艦強襲: 砲台の番、護衛機、大型ミサイル、艦橋の装甲 */
  private raid(d: Duel, dt: number, events: DuelEvent[], out: BattleEvent[]) {
    const T = this.target!, me = d.player.craft, g = this.grade;
    // 近い砲台から、決めた数だけが撃つ
    T.parts.filter((x) => x.gear instanceof AntiAir && x.alive)
      .sort((a, b) => a.fighter.craft.pos.distanceToSquared(me.pos) - b.fighter.craft.pos.distanceToSquared(me.pos))
      .forEach((x, i) => { (x.gear as AntiAir).free = i < g.guns; });

    const bridge = T.parts.find((x) => x.def.role === 'bridge')!;
    if (bridge.fighter.sealed && !this.guns) {
      bridge.fighter.sealed = false;
      out.push({ type: 'armor' });
    }
    if (!bridge.fighter.sealed) T.armor = Math.max(0, T.armor - dt / 1.6);

    if ((this.big -= dt) <= 0) {
      this.big = g.every;
      this.volley = { left: g.salvo, t: 0 };
    }
    // 難しいほど、続けて撃ってくる
    if (this.volley.left && (this.volley.t -= dt) <= 0) {
      this.volley.left--;
      this.volley.t = 1.5;
      const s = Math.sin(T.heading), c = Math.cos(T.heading), damage = Math.round(BIG.damage * g.torpedo);
      // 船首から斜め上へ打ち出す
      d.join(torpedoOf({ ...BIG, damage, weave: g.weave * 0.5 }), V(T.pos.x + s * 60 * SCALE.foe, 40 * SCALE.foe, T.pos.z - c * 60 * SCALE.foe), Math.atan2(-T.pos.x, T.pos.z), 90, events, 0.7);
      out.push({ type: 'torpedo', big: true });
    }

    if (!d.live.some((x) => x.hunter) && !d.away && (this.wait.hunt -= dt) <= 0) {
      this.wait.hunt = g.rest * (0.85 + d.random() * 0.3);
      const to = this.v.subVectors(me.pos, T.pos);
      // 敵艦の甲板から飛び立ってくる
      const x = d.join(this.hunter(d), V(T.pos.x, 130 * SCALE.foe, T.pos.z), Math.atan2(to.x, -to.z), 230, events, 0.25);
      out.push({ type: 'wave', what: 'hunt', foe: x });
    }
  }
}
