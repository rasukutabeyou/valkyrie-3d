import { Quaternion, Vector3 } from 'three';
import { DRILL, TARGET, type OpponentDef } from '../data/opponents';
import type { Build } from '../data/parts';
import { AimAssist } from './aim';
import { Aircraft, neutralInput, type ControlInput } from './aircraft';
import type { GunSpec, MissileSpec, UltKind } from './arms';
import { Fighter, flightTime, HULL_GROW, LAUNCH_KICK, leadPoint, reachTime, type Side } from './fighter';
import { hullHit, hullTouch } from './hull';
import { clamp, rng } from './noise';
import { Foe } from './foe';
import type { Incoming } from './pilot';
import type { Pointer } from './pointer';
import type { Terrain } from './terrain';
import type { Climate } from './climate';
import { ORBIT, type SeatId } from './seat';
import { GAIN, Ult } from './ult';

export interface Bullet {
  side: Side;
  gun: GunSpec;
  damage: number;
  pos: Vector3;
  vel: Vector3;
  life: number;
  /** 撃った機体 */
  owner: Fighter;
  /** 飛んだ距離(m)。撃った直後の1歩は、ほかと時刻をそろえるため動かさない(負の値で表す) */
  flown: number;
  /** 突き抜ける弾が、いま貫いた相手。続けて2回は当たらない */
  past: Fighter | null;
}

export interface Missile {
  side: Side;
  /** 撃った機体と、狙っている相手 */
  owner: Fighter;
  prey: Fighter;
  spec: MissileSpec;
  pos: Vector3;
  dir: Vector3;
  speed: number;
  /** いま曲がっている速さと軸(rad/s) */
  spin: Vector3;
  age: number;
  /** 追っているもの。null は目標を失った状態 */
  chase: 'jet' | Flare | null;
  /** すでに騙されなかったフレア */
  ignored: Set<Flare>;
  /** 相手のすぐ近くまで届いた / そのまま通り過ぎた */
  close: boolean;
  passed: boolean;
  /** 迎撃されて消える / 護衛の子機が狙いを付けた */
  gone: boolean;
  marked: boolean;
  /** 防空砲に撃たれている時間と、相手が雲に隠れている時間(秒) */
  burnt: number;
  fog: number;
}

export interface Flare {
  side: Side;
  pos: Vector3;
  vel: Vector3;
  life: number;
  /** もう1発を引きつけた。1つのフレアで、何発もは騙せない */
  taken: boolean;
}

/** とどめを刺したもの。ship は、母艦の近接防御 */
export type DownBy = 'gun' | 'missile' | 'ult' | 'ground' | 'crash' | 'ship';
/** そのうち、結界で防げるもの。地面や海への衝突と、空域の熱は防げない */
export type Warded = 'gun' | 'missile' | 'ult' | 'crash';

export type DuelEvent =
  /** 敵が1機現れた */
  | { type: 'spawn'; foe: Foe }
  /** 狙う敵が替わった。manual は、自分で切り替えたとき */
  | { type: 'target'; foe: Foe; manual: boolean }
  /** 自機の攻撃が敵に当たった */
  | { type: 'hit'; pos: Vector3; by: 'gun' | 'ult'; foe: Foe }
  | { type: 'hurt'; from: Vector3; amount: number }
  /** small は、全弾斉射の小型ミサイル */
  | { type: 'missile'; side: Side; small: boolean }
  /** 花火が分かれた */
  | { type: 'split'; pos: Vector3 }
  /** 敵のミサイルを撃ち落とした */
  | { type: 'intercept'; pos: Vector3 }
  /** 敵のミサイルをかわした */
  | { type: 'dodged' }
  | { type: 'flare'; side: Side }
  /** foe は、フレアを使った敵、または、ミサイルを撃った敵 */
  | { type: 'decoyed'; side: Side; foe: Foe }
  | { type: 'boom'; pos: Vector3; hit: boolean }
  | { type: 'locked' }
  | { type: 'opening'; foe: Foe }
  /** 押されたが、まだ使えない */
  | { type: 'deny'; what: 'missile' | 'flare' | 'ult' }
  /** ULT のゲージが満タンになった */
  | { type: 'ready' }
  /** hit は、終わったときに、敵へ効果があったか */
  | { type: 'ult'; kind: UltKind; phase: 'charge' | 'start' | 'end'; hit: boolean }
  /** 燕返しで跳んだ。カメラも一緒に移す */
  | { type: 'blink'; side: Side; foe: Foe; from: Vector3; to: Vector3 }
  /** 麻痺網が敵に届いた */
  | { type: 'shock'; foe: Foe }
  /** 結界が攻撃を防いだ。pos は攻撃が来たところ、left は残りの回数 */
  | { type: 'ward'; pos: Vector3; by: Warded; left: number }
  /** 祝福の鐘が鳴った。healed は戻った耐久、gift はミサイルとフレアも戻ったか */
  | { type: 'bell'; healed: number; gift: boolean }
  /** 呪いが敵に届いた */
  | { type: 'curse'; foe: Foe }
  /** 魂喰いが、敵に与えた損害を吸い取った */
  | { type: 'drain'; foe: Foe; amount: number }
  /** 神鳥が相手を貫いた */
  | { type: 'ram'; side: Side; foe: Foe; pos: Vector3 }
  /** ボスの ULT。cut は、途中で止めた */
  | { type: 'foeUlt'; foe: Foe; kind: UltKind; phase: 'charge' | 'start' | 'end'; hit: boolean; cut: boolean }
  /** left は、まだ飛んでいる敵の数 */
  | { type: 'dying'; foe: Foe; by: DownBy; left: number }
  /** 装甲にはじかれた */
  | { type: 'block'; pos: Vector3; foe: Foe }
  /** 対空砲が撃った */
  | { type: 'flash'; foe: Foe; pos: Vector3; dir: Vector3 }
  /** 対艦ミサイルが母艦に当たった / 母艦が傷ついた */
  | { type: 'impact'; foe: Foe; pos: Vector3; big: boolean }
  | { type: 'shipHit'; pos: Vector3; amount: number }
  | { type: 'down'; foe: Foe; pos: Vector3; by: DownBy; left: number };

/** フレアが効く間合い(届くまでの秒数)と、1つごとに騙される確率。早く出しすぎると見破られやすい */
const DECOY = { time: 1.6, near: 0.6, far: 0.1, view: 0.4 };
/** 出会う距離(m)。捕捉の射程より遠くし、操縦を渡されてから最初の攻防まで数秒の余裕を作る */
const MEET = 5000;
/** 敵が離脱するときの、アフターバーナーの強さの倍率 */
const DASH = 1.6;
/** 撹乱弾で鈍る舵の上限と、消えるまでの秒数 */
const JAM = { max: 0.35, fade: 3 };
/** 防空砲が届く距離(m)と角度(rad)、落とすまでに当て続ける秒数。ship は対艦ミサイル、big は敵艦の大型ミサイル */
const FLAK = { range: 750, cone: 0.4, time: 0.22, ship: 0.4, big: 1.1 };
/** 雲に隠れた相手を、ミサイルが見失うまで(秒) */
const FOG = 0.35;
/** 敵艦の砲台や艦橋に、全弾斉射の小型ミサイルが効く割合。動かない的には全弾が当たるので、そのままだと、これだけで勝ててしまう */
const PLATED = 0.7;
/** 花火が分かれる、敵までの残り時間(秒) */
const SPLIT = 0.55;
/**
 * 敵が2機以上のとき。turn: 1機が続けて攻める長さ(秒)  gap: 次の1機が攻めに入るまでの間(秒)
 * hush: 敵の誰かがミサイルを撃ってから、次の1発まで(秒)
 */
const SQUAD = { turn: 13, gap: 2, hush: 5 };
/** 同時に攻めてくる数。添字は、飛んでいる敵の数 */
const ATTACKERS = [0, 1, 1, 2, 2];
/** 別の敵に照準を合わせると、狙いがそちらへ移る。near: 照準からの角度(rad)  far: 今の敵がこれより離れていること  hold: 続ける秒数 */
const SHIFT = { near: 0.12, far: 0.2, hold: 0.22 };
/** 砲手の席では、砲台どうしが近くに並んで見えるので、狙いを早く移す */
const SHIFT_SEAT = { near: 0.07, far: 0.05, hold: 0.1 };
/** 大きくて遅い的(砲台、対艦ミサイル)を撃つときの、機銃の射程の倍率 */
const FAR_AIM = 1.5;
/** 続けて切り替えたと見なす間隔(秒)。その間は、まだ選んでいない敵を順に回る */
const CYCLE = 2.5;

/** 花火の子弾 */
const shards = new Map<MissileSpec, MissileSpec>();
const shardOf = (m: MissileSpec) => {
  let c = shards.get(m);
  if (!c) shards.set(m, (c = { ...m, split: undefined, burn: 0.15, life: 1.5, turn: 3.4, gain: 4.4, lag: 0.07, settle: 0, seeker: 1.5, fuse: 11, decoy: 0.4, look: { ...m.look, length: 5, width: 0.7, scale: 0.4 } }));
  return c;
};

/** 空中戦。自機1機に、敵が1機以上。描画と音は知らず、起きたことを events で返す。連戦では、敵だけを次々に入れ替える(next) */
export class Duel {
  player: Fighter;
  /** 守る船。敵の攻撃機と対艦ミサイルが狙う。母艦戦だけ */
  ship: Fighter | null = null;
  /** 自機が戦場にいない(墜とされた、乗り換えの途中、発艦したばかり)。敵は自機を追わない */
  away = false;
  /** 空域の環境。省くと、影響なし */
  climate: Climate | null = null;
  /** 着いている砲手の席(seat.ts)。操縦しているときは null */
  seat: SeatId | null = null;
  /** 旋回射撃の動きを、対空砲に読まれた度合い 0..1 */
  read = 0;
  /** 同時に攻めてくる数の上限。母艦戦では、難しさで変える */
  cap = 9;
  /** この戦いの敵すべて。墜ちたものも、次の戦いまでは残る */
  foes: Foe[] = [];
  /** いま狙っている敵。照準の補助、捕捉、ULT は、この敵に効く */
  focus!: Foe;
  /** ミサイルで捕捉する敵。ふだんは focus と同じで、後ろへ撃つ残り火だけは、後ろにいる敵になる */
  mark!: Foe;
  readonly aim: AimAssist;
  ult: Ult;
  readonly bullets: Bullet[] = [];
  readonly missiles: Missile[] = [];
  readonly flares: Flare[] = [];
  active = false;
  time = 0;
  shots = 0;
  hits = 0;
  taken = 0;
  /** 先に墜ちたほうで決まる勝敗。一度決まったら、あとの出来事では変わらない */
  outcome: 'win' | 'lose' | null = null;
  by: DownBy = 'gun';
  /** 燕返しで自機が跳んだ。出撃側(FlightSession)が、表示の補間を切ってから戻す */
  jumped = false;
  private readonly rand: () => number;
  private readonly v = new Vector3();
  private readonly w = new Vector3();
  private readonly aimAt = new Vector3();
  /** 敵と、敵の撃ったものの、時間の進み方。刻止めの間だけ 1 より小さい */
  private tempo = 1;
  /** 次の敵が攻めに入れるまで / 次に敵がミサイルを撃てるまで(秒) */
  private gap = 0;
  private hush = 0;
  /** 照準を合わせ続けている別の敵と、その秒数 */
  private drawn: { foe: Foe | null; t: number } = { foe: null, t: 0 };
  /** 続けて切り替えている間に、もう選んだ敵と、最後に切り替えてからの秒数 */
  private readonly passed = new Set<Foe>();
  private sinceSwap = Infinity;

  /** meet: 敵と出会う距離(m)  open: 母艦戦。敵が途中から加わり、倒しきっても終わらない。勝敗は Battle が決める */
  constructor(def: OpponentDef | OpponentDef[], playerCraft: Aircraft, build: Build, readonly terrain: Terrain, aimAssist: number, private readonly seed = Math.floor(Math.random() * 1e9), private readonly meet = MEET, readonly open = false) {
    this.rand = rng(seed);
    this.aim = new AimAssist(aimAssist);
    this.player = new Fighter('player', playerCraft, build.gun, build.missile, build.stats, build.body);
    this.ult = new Ult(build.ult, build.stats.charge);
    this.enter(def);
  }

  /** 敵と、その操縦士を用意する。前の敵は忘れる */
  private enter(def: OpponentDef | OpponentDef[]) {
    this.foes = (Array.isArray(def) ? def : [def]).map((x, i) => new Foe(x, this.player.kit.quiet, this.rand, ((this.seed + i * 31) % 97) + 3));
    for (const x of this.foes) x.prey = this.player;
    this.focus = this.mark = this.foes[0] ?? this.nobody();
    // 初めに攻めてくるのは先頭の1機。ほかは、番が回ってくるまで待つ
    this.foes.forEach((x, i) => { x.pilot.free = !i; });
    this.tempo = 1;
    this.gap = this.hush = 0;
    this.passed.clear();
    this.drawn.foe = null;
  }

  /** 敵がひとりもいない間、focus に置いておくもの。もう墜ちた扱いにする */
  private nobody() {
    // 練習用の的のままだと、補充やゲージが訓練の速さになる
    const x = new Foe({ ...TARGET, target: false }, 1, () => 0.5, 1);
    x.fighter.hp = 0;
    x.down = true;
    return x;
  }

  /** 戦いの途中で、敵を1つ加える。墜ちたものは、ここで忘れる */
  join(def: OpponentDef, at: Vector3, heading: number, speed: number, out: DuelEvent[], pitch = 0) {
    const x = new Foe(def, this.player.kit.quiet, this.rand, ((this.seed + this.joined++ * 31) % 97) + 3), c = x.fighter.craft;
    c.place(at, heading, pitch, speed);
    x.fighter.sync();
    x.fighter.pace = this.tempo;
    x.prey = this.ship && (def.role === 'strike' || def.role === 'torpedo') ? this.ship : this.player;
    // 自機を追う敵は、番が回ってくるまで待つ
    x.pilot.free = x.pilot.armed = false;
    this.foes = [...this.foes.filter((v) => !v.down), x];
    out.push({ type: 'spawn', foe: x });
    return x;
  }
  private joined = 0;

  /** 母艦戦: 別の機体に乗り換える */
  board(craft: Aircraft, build: Build) {
    const old = this.player;
    this.player = new Fighter('player', craft, build.gun, build.missile, build.stats, build.body);
    this.ult = new Ult(build.ult, build.stats.charge);
    this.aim.release();
    this.aim.over = null;
    this.releaseFoes();
    for (const m of this.missiles) if (m.prey === old) m.chase = null;
    for (const x of this.foes) {
      if (x.prey === old) x.prey = this.player;
      x.phantom = null;
      x.fighter.lock = 0;
    }
  }

  /** 母艦戦の、Battle や砲台が使う乱数。同じ種なら同じ展開になるよう、敵の操縦士と共用する */
  random() {
    return this.rand();
  }
  /** 敵のミサイルを、しばらく撃たせない */
  quiet() {
    this.hush = SQUAD.hush;
  }

  get enemy() {
    return this.focus.fighter;
  }
  get pilot() {
    return this.focus.pilot;
  }
  get def() {
    return this.focus.def;
  }
  get dying() {
    return this.focus.dying;
  }
  /** まだ飛んでいる敵 */
  get live() {
    return this.foes.filter((x) => x.fighter.alive);
  }
  /** すべての敵が墜ちたか */
  get down() {
    return this.foes.every((x) => x.down);
  }
  /** ボスの ULT。使っている最中のものを優先する。ボスがいなければ null */
  get foeUlt() {
    const boss = this.foes.find((x) => x.ult?.phase) ?? (this.focus.ult ? this.focus : this.foes.find((x) => x.ult && x.alive));
    return boss?.ult ?? null;
  }
  /** ULT を使うボス。いなければ、いま狙っている敵 */
  get boss() {
    return this.foeUlt?.foe ?? this.focus;
  }
  foeOf(f: Fighter) {
    return this.foes.find((x) => x.fighter === f) ?? this.focus;
  }

  /** 倒した敵の代わりに、次の敵を出す。自機の状態はそのまま続く */
  next(def: OpponentDef | OpponentDef[], out: DuelEvent[]) {
    this.enter(def);
    this.outcome = null;
    this.player.lock = 0;
    this.aim.release();
    this.spawn(out);
  }

  /** 自機の前方、少し横にずれた空に敵を置く。2機目からは、その斜め後ろに並べる */
  spawn(out: DuelEvent[]) {
    const p = this.player.craft;
    const a = p.heading + (this.rand() < 0.5 ? -1 : 1) * (0.2 + this.rand() * 0.2);
    this.v.set(p.pos.x + Math.sin(a) * this.meet, 0, p.pos.z - Math.cos(a) * this.meet);
    this.v.y = Math.max(p.pos.y + 60 + (this.rand() - 0.5) * 240, this.terrain.heightAt(this.v.x, this.v.z) + 300);
    const lead = this.focus.fighter.craft, at = this.v.clone();
    // 互いに同じだけ機首をずらし、どちらも有利にならない位置から始める
    lead.place(at, a + Math.PI + (a - p.heading), 0, 310);
    // 練習用の的は、すぐ狙えるよう目の前に、同じ向きで出す
    if (this.def.target) lead.place(this.v.copy(p.pos).addScaledVector(p.fwd, 850).setY(p.pos.y + 30), p.heading + 0.25, 0, 290);
    this.foes.forEach((x, i) => {
      if (i) {
        const side = i % 2 ? 1 : -1, row = Math.ceil(i / 2);
        this.v.copy(at).addScaledVector(lead.right, side * row * 260).addScaledVector(lead.fwd, -row * 170);
        this.v.y = Math.max(at.y + side * 45, this.terrain.heightAt(this.v.x, this.v.z) + 300);
        x.fighter.craft.place(this.v, lead.heading, 0, 310);
      }
      x.fighter.sync();
      out.push({ type: 'spawn', foe: x });
    });
    this.player.sync();
    this.active = true;
  }

  get ended() {
    return this.down;
  }

  /**
   * who に迫るミサイルのうち、いちばん近いもの。避け方(曲がる向き)も一緒に返す。
   * 前方斜めから来るものは、その側へ。ほかは反対側へ曲がると外せる
   */
  incoming(who: Side | Fighter): Incoming | null {
    const f = this.of(who), c = f.craft;
    let near: Missile | null = null, dist = Infinity;
    for (const m of this.missiles) {
      if (m.prey !== f || m.chase !== 'jet') continue;
      const d = m.pos.distanceTo(c.pos);
      if (d < dist) {
        near = m;
        dist = d;
      }
    }
    if (!near) return null;
    const time = this.arrival(near, c), to = this.w.subVectors(near.pos, c.pos).normalize();
    // 機体が傾いていても、水平に見た左右で決める
    const h = c.heading;
    const from = to.x * Math.cos(h) + to.z * Math.sin(h) >= 0 ? 1 : -1, front = to.dot(c.fwd);
    return { pos: near.pos, dist, time, turn: front > 0.34 && front < 0.97 ? from : from === 1 ? -1 : 1, ref: near };
  }

  /** ミサイルが届くまでの見込み時間(秒) */
  private arrival(m: Missile, c: Aircraft) {
    const to = this.w.subVectors(m.pos, c.pos), dist = to.length(), pace = m.prey.pace;
    to.divideScalar(dist || 1);
    return reachTime(m.spec.accel, dist, m.speed, m.age < m.spec.burn ? m.spec.top : m.speed, -m.dir.dot(to), -c.vel.dot(to) * pace);
  }

  /** いまミサイルを撃った場合の間合い。遠いと追い切れず、近いと曲がり切れない */
  get zone(): 'ok' | 'near' | 'far' {
    const t = flightTime(this.player, this.mark.fighter), [near, far] = this.player.missile.window;
    return t < near ? 'near' : t > far ? 'far' : 'ok';
  }

  /** ミサイルの補充の進み 0..1 */
  get reloading() {
    const me = this.player;
    return me.missiles < me.maxMissiles ? me.reload / (me.missile.reload * me.kit.reload) : 0;
  }

  /** 自機が墜落した。撃墜と同じく、ここで勝敗が決まる */
  lostPlayer() {
    this.player.hp = 0;
    this.player.firing = false;
    this.player.lock = 0;
    if (!this.open) this.outcome ??= 'lose';
  }

  /**
   * いま撃てば当たる、照準のずれの許容(rad)。機体の大きさに、補助が弾道を寄せるぶんを足したもの。
   * 計器の丸はこの大きさで描くので、丸の中に機首が入れば当たる
   */
  tolerance(dist: number) {
    const me = this.player, s = me.sight;
    const size = this.enemy.hull.bars[0].r + HULL_GROW.enemy + s.size + s.grow * dist;
    // 散弾は、散らばる範囲のどこかに敵がいれば当たる
    return Math.atan(size / Math.max(dist, 1)) + this.aim.kind.bend * s.bend + (s === me.gun && me.gun.pellets > 1 ? s.spread * 0.5 : 0);
  }

  /** 弾や光線を撃ち出す向き。照準が敵に近ければ、補助が機首の向きからほんの少し寄せる */
  aimed(out: Vector3) {
    const a = this.player, b = this.enemy, bend = this.aim.kind.bend * a.sight.bend;
    out.copy(a.nose.fwd);
    if (bend && b.alive && !b.hidden) {
      const dist = leadPoint(a, b, this.aimAt).sub(a.nose.pos).length();
      const err = this.aimAt.divideScalar(dist || 1).angleTo(out);
      if (err > 1e-4 && err < this.tolerance(dist)) out.lerp(this.aimAt, Math.min(1, bend / err)).normalize();
    }
    return out;
  }

  /** 敵のミサイルに、自機を見失わせる */
  shakeOff() {
    for (const m of this.missiles) if (m.side === 'enemy') m.chase = null;
  }

  /** 敵のミサイルを撃ち落とす */
  shootDown(m: Missile, out: DuelEvent[]) {
    if (m.gone) return;
    m.gone = true;
    out.push({ type: 'intercept', pos: m.pos.clone() });
  }

  /** 機体。'enemy' は、いま狙っている敵 */
  of(who: Side | Fighter) {
    return who === 'player' ? this.player : who === 'enemy' ? this.enemy : who;
  }

  /** 敵と、敵の撃ったものを遅くする(1 でふつう) */
  slowFoes(k: number) {
    this.tempo = k;
    for (const x of this.foes) x.fighter.pace = k;
  }
  /** すべての敵を、ULT で遅くなったり、しびれたり、呪われたりした状態から戻す */
  releaseFoes() {
    this.slowFoes(1);
    for (const x of this.foes) {
      x.fighter.shocked = 0;
      x.fighter.weak = 1;
    }
  }
  /** side の撃ったものの、時間の進み方 */
  paceOf(side: Side) {
    return side === 'enemy' ? this.tempo : this.player.pace;
  }

  /** 自機の操縦に加える照準の補助。働かないときは null */
  assist(input: ControlInput, dt: number, at: Pointer | null = null) {
    return this.active && !this.outcome && !this.enemy.hidden ? this.aim.update(this.player, this.enemy, input, dt, at) : this.aim.release();
  }

  /** 自機の操縦が済んだあとに呼ぶ。playerPrev は自機の直前の位置 */
  step(input: ControlInput, playerPrev: Vector3, dt: number, out: DuelEvent[]) {
    if (!this.active) return;
    const me = this.player;
    me.prevPos.copy(playerPrev);
    if (this.outcome !== 'win' && me.alive) this.time += dt;
    this.pick(input.next, dt, out);

    me.grace -= dt;
    this.ult.step(this, input.ult, dt, out);
    /** 敵にとっての1歩。刻止めの間は短くなる */
    const slow = dt * this.tempo;
    this.command(slow);
    if (this.open) me.sense(dt);
    for (const x of this.foes) {
      const foe = x.fighter;
      x.ult?.step(this, slow, out);
      if (x.down) continue;
      foe.prevPos.copy(foe.craft.pos);
      foe.prevQuat.copy(foe.craft.quat);
      if (x.dying < 0) this.flyEnemy(x, slow, out);
      else this.fall(x, dt, out);
      foe.sense(slow);
    }

    // --- 自機の武器 ---
    if (me.alive) {
      const mark = this.toMark();
      if (mark !== this.mark) me.lock = 0;
      this.mark = mark;
      me.stretch = this.seat === 'orbit' ? ORBIT.reach : this.focus.gear && !this.seat ? FAR_AIM : 1;
      if (this.seat !== 'turret') this.lockOn(me, mark.fighter, dt, out);
      this.arm(me, mark.fighter, input, dt, out);
      this.restock(me, me.missile.reload * me.kit.reload, dt * (this.def.target ? DRILL.fast : 1));
      me.craft.turnMul = me.agile * (1 + (me.kit.gripTurn - 1) * this.aim.grip) * (this.climate?.turn ?? 1);
      me.craft.thrustMul = me.thrust;
      me.craft.abFree = me.thrust > 1 || me.hp <= me.maxHp * me.kit.lastStand;
      if (me.firing && me.gun.flak) this.flak(me, dt, out);
    } else me.firing = false;

    this.moveBullets(dt, out);
    this.moveFlares(dt);
    this.moveMissiles(dt, out);

    // 空中接触
    for (const x of this.foes) {
      const foe = x.fighter;
      x.bump -= dt;
      if (!foe.alive || !me.alive || me.immune || me.grace > 0 || x.bump > 0 || !hullTouch(foe.craft, foe.hull, me.craft, me.hull)) continue;
      x.bump = 1.5;
      out.push({ type: 'boom', pos: this.v.lerpVectors(foe.craft.pos, me.craft.pos, 0.5).clone(), hit: true });
      this.damage(me, 45, foe.craft.pos, 'crash', out, foe);
      this.damage(foe, 45, me.craft.pos, 'crash', out);
    }
  }

  /** 照準が、敵からどれだけずれているか(rad)。弾の先読みも含める */
  private off(x: Foe) {
    const { nose } = this.player;
    return leadPoint(this.player, x.fighter, this.aimAt).sub(nose.pos).angleTo(nose.fwd);
  }

  /** 自機の真後ろに付いて、撃てる向きにいる敵 */
  get onSix(): Foe | null {
    const c = this.player.craft;
    let best: Foe | null = null, near = 1200;
    for (const x of this.foes) {
      const e = x.fighter;
      if (!e.alive || e.hidden || x.def.target || !x.hunter) continue;
      const to = this.v.subVectors(e.craft.pos, c.pos), dist = to.length();
      if (dist < near && to.dot(c.fwd) < -0.5 * dist && to.dot(e.craft.fwd) < -0.86 * dist) [best, near] = [x, dist];
    }
    return best;
  }

  private toMark() {
    if (this.player.missile.guide !== 'rear' || this.foes.length < 2) return this.focus;
    const c = this.player.nose, { range, cone } = this.player.missile;
    let best = this.focus, miss = cone;
    for (const x of this.live) {
      const to = this.v.subVectors(x.fighter.craft.pos, c.pos), k = Math.PI - c.fwd.angleTo(to);
      if (x.fighter.hidden || to.length() > range || k > cone) continue;
      // 捕捉を始めた敵は、後ろにいるかぎり替えない
      if (x === this.mark) return x;
      if (k < miss) [best, miss] = [x, k];
    }
    return best;
  }

  private aimFor(x: Foe, manual: boolean, out: DuelEvent[]) {
    if (x === this.focus) return;
    this.select(x);
    out.push({ type: 'target', foe: x, manual });
  }
  /** 狙う敵を、知らせずに替える */
  select(x: Foe) {
    this.drawn.foe = null;
    this.focus = x;
    this.player.lock = 0;
    this.aim.release();
  }
  /** いまの席から狙う相手か。操縦しているときは、どの敵も狙える */
  fits({ gear, def }: Foe) {
    return !this.seat || (!!gear && (def.role === 'torpedo') === (this.seat === 'turret'));
  }

  /** 狙う敵を決める。墜ちたら次へ移り、ほかの敵に照準を合わせ続けたら、そちらへ替える */
  private pick(swap: boolean, dt: number, out: DuelEvent[]) {
    if (this.foes.length < 2 && !this.open) return;
    this.sinceSwap += dt;
    const all = this.live, seen = all.filter((x) => !x.fighter.hidden && !x.fighter.sealed && this.fits(x)), from = seen.length || this.seat ? seen : all, now = this.focus;
    const first = (list: Foe[]) => list.reduce((a, b) => (this.rank(b) < this.rank(a) ? b : a));
    if (!from.length) return;
    if (!from.includes(now)) return this.aimFor(first(from), false, out);
    if (from.length < 2 || this.ult.flying) return;
    if (swap) {
      if (this.sinceSwap > CYCLE) this.passed.clear();
      this.sinceSwap = 0;
      this.passed.add(now);
      const six = this.onSix;
      let rest = from.filter((x) => !this.passed.has(x));
      if (!rest.length) {
        // 1周した。いまの敵を起点に、もう1周する
        this.passed.clear();
        this.passed.add(now);
        rest = from.filter((x) => x !== now);
      }
      // 後ろを取られているときは、まずその敵を選ぶ
      // 母艦へ向かっている対艦ミサイルは、向きによらず先に選ぶ
      const urgent = rest.filter((x) => x.gear && x.prey === this.ship);
      return this.aimFor(six && rest.includes(six) ? six : first(urgent.length ? urgent : rest), true, out);
    }
    const D = this.drawn, me = this.player, S = this.seat ? SHIFT_SEAT : SHIFT;
    // 自分で選んだ直後は、振り向くまでの間に照準を横切った敵へ移らない
    const over = (this.sinceSwap > 1.5 || this.seat) && this.off(now) > S.far ? from.find((x) => x !== now && this.off(x) < S.near && x.fighter.craft.pos.distanceTo(me.nose.pos) < me.reach * 1.2) : undefined;
    if (!over || D.foe !== over) D.t = 0;
    D.foe = over ?? null;
    if (over && (D.t += dt) > S.hold) this.aimFor(over, false, out);
  }
  /** 次に狙う敵を選ぶ順番。正面に近く、距離が近いほど先 */
  private rank(x: Foe) {
    const { nose } = this.player, to = this.v.subVectors(x.fighter.craft.pos, nose.pos), dist = to.length();
    return nose.fwd.angleTo(to) + dist / 2500 - (x.leaving ? -1 : (x.def.heed ?? 0));
  }

  /** 敵が2機以上のとき、同時に攻めてくる数を絞り、残りは遠巻きに回らせる。ミサイルも、続けざまには撃たせない */
  private command(dt: number) {
    const all = this.live.filter((x) => x.hunter);
    if (all.length < 2 && !this.open) {
      for (const x of all) x.pilot.free = x.pilot.armed = true;
      return;
    }
    this.gap -= dt;
    this.hush -= dt;
    const calm = this.hush <= 0 && !this.missiles.some((m) => m.side === 'enemy' && m.chase === 'jet');
    // 発射機は番を待たないが、ミサイルが重ならないようにはする
    if (this.open) for (const x of this.foes) x.pilot.armed = calm;
    let busy = 0, best: Foe | null = null, top = -Infinity;
    for (const x of all) {
      const p = x.pilot, attacking = p.mode === 'attack' || p.mode === 'evade';
      if (p.free) {
        x.turn += dt;
        if (attacking && x.turn < SQUAD.turn && !this.away) busy++;
        else {
          // 追われるか、攻めを切り上げたら、番を譲る
          p.free = false;
          x.turn = x.waited = 0;
          this.gap = Math.max(this.gap, SQUAD.gap);
        }
      } else {
        x.waited += dt;
        const dist = x.fighter.craft.pos.distanceTo(this.player.craft.pos), k = x.waited - dist / 400 + (x === this.focus ? 0 : 1.5);
        if (p.mode === 'stalk' && k > top) [best, top] = [x, k];
      }
      p.armed = p.free && calm;
    }
    if (best && !this.away && busy < Math.min(this.cap, ATTACKERS[Math.min(all.length, ATTACKERS.length - 1)]) && this.gap <= 0) {
      best.pilot.free = true;
      best.turn = 0;
      this.gap = SQUAD.gap;
    }
  }

  private restock(f: Fighter, secs: number, dt: number) {
    if (f.missiles >= f.maxMissiles) return;
    f.reload += dt;
    if (f.reload < secs) return;
    f.reload = 0;
    f.missiles++;
  }

  private flyEnemy(x: Foe, dt: number, out: DuelEvent[]) {
    const { fighter: foe, pilot, def, ult: special } = x, me = this.player, c = foe.craft;
    foe.dazed -= dt;
    foe.shocked -= dt;
    if (x.gear) {
      foe.jam = Math.max(0, foe.jam - (JAM.max / JAM.fade) * dt);
      x.gear.step(this, x, dt, out);
      return;
    }
    if (def.target && (x.rested += dt) > DRILL.healWait) foe.hp = Math.min(foe.maxHp, foe.hp + DRILL.heal * dt);
    foe.jam = Math.max(0, foe.jam - (JAM.max / JAM.fade) * dt);
    const shocked = foe.shocked > 0, helpless = shocked || foe.dazed > 0;
    c.turnMul = (1 - foe.jam) * (shocked ? this.ult.spec.extra : 1) * (special?.heavy ?? 1) * foe.weak * (this.climate?.foe ?? 1);
    foe.dazzle = this.climate?.dazzle(foe, me) ?? 0;
    c.thrustMul = (1 - foe.jam * 0.7) * (shocked ? 0.6 : 1) * foe.weak;
    // 離脱のあいだは加速を強め、追われていても仕切り直せるだけの間合いを作る
    const dash = pilot.mode === 'breakaway' && !helpless;
    c.spec.abThrust = x.thrust * (dash ? DASH : 1);
    if (dash) c.ab = Math.max(c.ab, 0.4);
    const input = foe.dazed > 0 ? neutralInput() : pilot.think(foe, x.prey !== me ? x.prey : me.hidden ? this.trace(x, dt) : me, this.incoming(foe), this.terrain, dt, this.foes);
    if (!me.hidden) x.phantom = null;
    // しびれている間は、武器もフレアも加速も使えない
    if (helpless) input.gun = input.missile = input.flare = input.boost = false;
    if (special?.busy) input.gun = input.missile = false;
    const near = this.terrain.heightAt(c.pos.x + c.vel.x * 0.3, c.pos.z + c.vel.z * 0.3);
    if (special?.flying) special.fly(this, dt);
    else c.step(input, dt, Math.max(near, this.terrain.heightAt(c.pos.x + c.vel.x * 0.8, c.pos.z + c.vel.z * 0.8)));
    if (x.hunter) {
      if (me.alive) this.lockOn(foe, me, dt, out, x);
      this.arm(foe, me, input, dt, out);
      this.restock(foe, def.reload, dt);
    } else this.arm(foe, me, { ...input, gun: false, missile: false }, dt, out);

    const resting = pilot.mode === 'rest';
    if (resting && !x.wasResting) out.push({ type: 'opening', foe: x });
    x.wasResting = resting;

    if (c.pos.y < 3 || this.terrain.heightAt(c.pos.x, c.pos.z) > c.pos.y - 1.5) this.damage(foe, 9999, c.pos, 'ground', out);
  }

  /** 姿を消した自機を、敵が思い描く位置。最後に見た速さと向きのまま、まっすぐ進む */
  private trace(x: Foe, dt: number) {
    const me = this.player;
    let g = x.phantom;
    if (!g) {
      const craft = new Aircraft({ ...me.craft.spec });
      g = x.phantom = new Fighter('player', craft, me.gun, me.missile, me.kit, me.body);
      craft.place(me.craft.pos, me.craft.heading, me.craft.pitch * 0.4, Math.max(260, me.craft.speed));
      g.sync();
    }
    g.prevPos.copy(g.craft.pos);
    g.craft.pos.addScaledVector(g.craft.vel, dt);
    g.craft.pos.y = Math.max(g.craft.pos.y, Math.max(0, this.terrain.heightAt(g.craft.pos.x, g.craft.pos.z)) + 150);
    return g;
  }

  /** 撃墜された敵は、火を噴いて墜ちてから爆発する */
  private fall(x: Foe, dt: number, out: DuelEvent[]) {
    const c = x.fighter.craft;
    if (x.gear) {
      x.down = true;
      out.push({ type: 'down', foe: x, pos: c.pos.clone(), by: x.by, left: this.live.length });
      return;
    }
    x.dying -= dt;
    c.vel.y -= 55 * dt;
    c.pos.addScaledVector(c.vel, dt);
    c.quat.multiply(this.spin.set(0, 0, Math.sin(2.6 * dt), Math.cos(2.6 * dt)));
    c.syncAxes();
    if (x.dying <= 0 || c.pos.y < 2 || this.terrain.heightAt(c.pos.x, c.pos.z) > c.pos.y) {
      x.down = true;
      out.push({ type: 'down', foe: x, pos: c.pos.clone(), by: x.by, left: this.live.length });
    }
  }
  private readonly spin = new Quaternion();

  /** 捕捉。相手の後ろからは早く、正面からは遅い。機首をぴたりと向けるほど早い */
  private lockOn(a: Fighter, b: Fighter, dt: number, out: DuelEvent[], foe: Foe | null = null) {
    const to = this.v.subVectors(b.craft.pos, a.nose.pos);
    const dist = to.length();
    to.divideScalar(dist || 1);
    const off = a.nose.fwd.angleTo(to), m = a.missile;
    const before = a.lock, clear = this.climate?.lock(a, b) ?? 1;
    if (foe) {
      // 敵は、撃つ番が来たときだけ狙う。まだ機首が向ききらないうちから捕捉が進む
      const seen = b.alive && !b.hidden && a.shocked <= 0 && a.dazed <= 0 && dist < m.range && off < 1.15 && foe.pilot.hunting;
      a.lock = clamp(a.lock + (seen && clear > 0 ? (dt * clear) / foe.def.lockTime : -dt * 1.6), 0, 1);
      return;
    }
    // 残り火は、後ろの敵を捕捉する。手綱と流星は、捕捉がいらない(流星は、雲の中からでも撃てる)
    const miss = m.guide === 'rear' ? Math.PI - off : off;
    if (m.guide === 'nose') a.lock = b.alive && !b.hidden && dist < m.range ? 1 : 0;
    else if (b.alive && !b.hidden && dist < m.range && miss < m.cone && (clear > 0 || !m.lock)) {
      const front = m.guide === 'rear' ? 0 : clamp(-to.dot(b.craft.fwd), 0, 1);
      // 正面に捉えているほど早い
      a.lock = Math.min(1, a.lock + (dt * a.keen * (clear || 1)) / ((0.9 + front * 0.5) * (miss < 0.14 ? 0.55 : 1) * m.lock * a.kit.lock));
      if (before < 1 && a.lock >= 1) out.push({ type: 'locked' });
    } else a.lock = Math.max(0, a.lock - dt * 2.4);
  }

  private arm(a: Fighter, b: Fighter, input: ControlInput, dt: number, out: DuelEvent[]) {
    const { craft, nose: c, gun: g, missile: m } = a, mine = a.side === 'player';
    // 突進の間と、照準が光線に替わっている間は、機銃は止まる(撃っても外れるだけなので)
    if (a.trigger(input.gun && !(mine && (this.ult.flying || a.sight !== g)), dt)) {
      // 補助: 照準が近ければ、弾道をほんの少し寄せる
      const dir = mine ? this.aimed(this.v) : this.v.copy(c.fwd);
      const damage = g.damage * a.temper;
      for (let i = 0; i < g.pellets; i++) {
        const vel = dir.clone();
        vel.x += (this.rand() - 0.5) * g.spread;
        vel.y += (this.rand() - 0.5) * g.spread;
        vel.z += (this.rand() - 0.5) * g.spread;
        const from = c.pos.clone().addScaledVector(c.fwd, 9);
        // 母艦の砲座では、左右の砲から交互に出す
        if (mine && this.seat === 'turret') from.addScaledVector(c.right, this.shots % 2 ? 1.6 : -1.6).addScaledVector(c.up, -2.1);
        this.shoot(a, from, vel.multiplyScalar(g.speed).add(c.vel), damage);
      }
      if (mine) this.shots += g.pellets;
    }
    if (input.missile) {
      if (a.missiles > 0 && a.missileCd <= 0 && a.lock >= 1 && b.alive) {
        const n = Math.min(m.salvo, a.missiles), rear = m.guide === 'rear';
        a.missiles -= n;
        a.missileCd = m.pause ?? 1.6;
        for (let i = 0; i < n; i++) {
          const pos = c.pos.clone().addScaledVector(c.up, -1.6).addScaledVector(c.right, (i - (n - 1) / 2) * 7);
          // 残り火は後ろへ落とし、そこから敵へ向かう
          if (rear) this.launch(a, pos.addScaledVector(c.fwd, -10), c.fwd.clone().negate(), 300, m, b);
          else this.launch(a, pos, c.fwd, c.speed + LAUNCH_KICK, m, b);
        }
        if (!mine) this.hush = SQUAD.hush;
        out.push({ type: 'missile', side: a.side, small: false });
      } else if (mine && a.missileCd <= 0) out.push({ type: 'deny', what: 'missile' });
    }
    if (input.flare) {
      if (a.flares > 0 && a.flareCd <= 0) {
        a.flares--;
        a.flareCd = 0.9;
        for (let i = 0; i < 5; i++) {
          this.flares.push({
            side: a.side,
            pos: craft.pos.clone().addScaledVector(craft.fwd, -7),
            vel: craft.vel.clone().multiplyScalar(0.55).addScaledVector(craft.right, (i - 2) * 16 + (this.rand() - 0.5) * 8).addScaledVector(craft.up, -14 - this.rand() * 12),
            life: 2 + this.rand() * 0.6,
            taken: false,
          });
        }
        out.push({ type: 'flare', side: a.side });
      } else if (mine && a.flares <= 0) out.push({ type: 'deny', what: 'flare' });
    }
  }

  /** 弾を1発、空中に出す。flown を -1 にすると、次の1歩は動かさない(撃った瞬間) */
  shoot(who: Side | Fighter, pos: Vector3, vel: Vector3, damage = this.of(who).gun.damage, flown = -1) {
    const owner = this.of(who), { gun, side } = owner;
    this.bullets.push({ side, owner, gun, damage, pos, vel, life: (gun.range * owner.stretch * 1.2) / gun.speed, flown, past: null });
  }

  /** prey を省くと、自機のものは狙っている敵を、敵のものは自機を追う */
  launch(who: Side | Fighter, pos: Vector3, dir: Vector3, speed: number, spec = this.of(who).missile, prey?: Fighter) {
    const owner = this.of(who), { side } = owner;
    const m: Missile = { side, owner, prey: prey ?? (side === 'player' ? this.enemy : this.player), spec, pos, dir: dir.clone().normalize(), speed, spin: new Vector3(), age: 0, chase: 'jet', ignored: new Set(), close: false, passed: false, gone: false, marked: false, burnt: 0, fog: 0 };
    this.missiles.push(m);
    return m;
  }

  /** 防空砲: 撃っている間、前から来るミサイルを落とす。母艦へ向かう対艦ミサイルにも効く */
  private flak(me: Fighter, dt: number, out: DuelEvent[]) {
    const reached = (p: Vector3) => {
      const to = this.w.subVectors(p, me.nose.pos);
      return to.length() < FLAK.range && to.angleTo(me.nose.fwd) < FLAK.cone;
    };
    for (const m of this.missiles) {
      if (m.side !== 'enemy' || m.gone) continue;
      if (reached(m.pos)) m.burnt += dt;
      if (m.burnt >= FLAK.time) this.shootDown(m, out);
    }
    for (const { fighter: f, def } of this.foes) {
      if (def.role === 'torpedo' && f.alive && reached(f.craft.pos)) this.damage(f, (f.maxHp * dt) / (def.torpedo!.big ? FLAK.big : FLAK.ship) / this.player.power, me.craft.pos, 'gun', out);
    }
  }

  private moveBullets(step: number, out: DuelEvent[]) {
    let n = 0;
    for (const b of this.bullets) {
      if (b.flown < 0) {
        b.flown = 0;
        this.bullets[n++] = b;
        continue;
      }
      const dt = step * this.paceOf(b.side);
      b.life -= dt;
      let dead = b.life <= 0 || b.pos.y < 0;
      if (!dead) dead = b.side === 'player' ? this.foes.some((x) => this.strike(b, x.fighter, x, dt, out)) : this.strike(b, this.player, null, dt, out);
      if (dead) continue;
      b.pos.addScaledVector(b.vel, dt);
      b.flown += b.gun.speed * dt;
      this.bullets[n++] = b;
    }
    this.bullets.length = n;
  }

  /** 弾が、この1歩で target に当たるか。当たれば損害を与える */
  private strike(b: Bullet, target: Fighter, foe: Foe | null, dt: number, out: DuelEvent[]) {
    if (!target.alive || target.immune || b.past === target) return false;
    // 相手の移動を差し引いた線分で調べるので、速い弾でもすり抜けない
    const move = this.v.copy(b.vel).multiplyScalar(dt).sub(this.w.subVectors(target.craft.pos, target.prevPos));
    const from = this.w.subVectors(b.pos, target.prevPos);
    const at = hullHit(target.hull, from, move, target.craft.quat, b.gun.size + b.gun.grow * b.flown + HULL_GROW[target.side]);
    if (at < 0) return false;
    if (foe && target.sealed) {
      out.push({ type: 'block', pos: from.addScaledVector(move, at).multiplyScalar(0.8).add(target.craft.pos).clone(), foe });
      return true;
    }
    if (foe) {
      this.hits++;
      // 火花は、弾の道筋のうち機体にいちばん近いところに出す
      out.push({ type: 'hit', pos: from.addScaledVector(move, at).multiplyScalar(0.6).add(target.craft.pos).clone(), by: 'gun', foe });
      const me = this.player;
      if (b.gun.jam) target.jam = Math.min(JAM.max, target.jam + b.gun.jam);
      // 攻勢タンク: 与えた損害に応じて戻す(弾の数が多い銃だけが得をしないように)
      if (me.kit.abOnHit) me.craft.ab = Math.min(1, me.craft.ab + (me.kit.abOnHit * b.damage) / 2.6);
    }
    this.damage(target, b.damage, b.owner.craft.pos, 'gun', out, b.owner);
    b.past = target;
    return !b.gun.pierce;
  }

  private moveFlares(step: number) {
    let n = 0;
    for (const f of this.flares) {
      const dt = step * this.paceOf(f.side);
      f.life -= dt;
      if (f.life <= 0) continue;
      f.vel.multiplyScalar(Math.exp(-1.1 * dt));
      f.vel.y -= 12 * dt;
      f.pos.addScaledVector(f.vel, dt);
      this.flares[n++] = f;
    }
    this.flares.length = n;
  }

  private moveMissiles(step: number, out: DuelEvent[]) {
    // 飛んでいる間に増える子弾は、次の1歩から動かす
    const list = this.missiles.slice();
    this.missiles.length = 0;
    for (const m of list) {
      if (m.gone || !this.moveMissile(m, step * this.paceOf(m.side), out)) continue;
      this.missiles.push(m);
    }
    if (this.outcome === 'win') this.disarm();
  }

  /** 撃った敵が墜ちたら、残ったミサイルは誘導を失う。owner を省くと、敵のものすべて */
  private disarm(owner?: Fighter) {
    for (const m of this.missiles) if (m.side === 'enemy' && (!owner || m.owner === owner)) m.chase = null;
  }

  /** 狙っていた敵が先に墜ちたミサイルが、次に追う敵。視野の中に、ほかの敵がいなければ替えない */
  private nextPrey(m: Missile) {
    let near = 1600;
    for (const { fighter: f } of this.foes) {
      if (!f.alive || f.hidden || f.sealed) continue;
      const to = this.v.subVectors(f.craft.pos, m.pos), dist = to.length();
      if (dist < near && to.angleTo(m.dir) < 0.6) [m.prey, near] = [f, dist];
    }
  }

  /** ミサイル1発を進める。消えたら false */
  private moveMissile(m: Missile, dt: number, out: DuelEvent[]): boolean {
    const s = m.spec, me = this.player;
    // 手綱は、機首で操るので、そのときいちばん近くにいる敵に食いつく
    if (m.side === 'player' && m.chase && (!m.prey.alive || (s.guide === 'nose' && this.foes.length > 1))) this.nextPrey(m);
    const target = m.prey;
    m.age += dt;
    m.speed = m.age < s.burn ? Math.min(s.top, m.speed + s.accel * dt) : m.speed - s.drag * dt;

    // 相手が雲に飛び込んだら、少しして見失う
    m.fog = m.chase === 'jet' && this.climate?.id === 'cloud' && this.climate.inside(target.craft.pos) ? m.fog + dt : 0;
    if (m.fog > FOG) m.chase = null;
    // 追っている機体の近くにフレアが出たら、熱源を見間違える
    if (m.chase === 'jet' && s.decoy > 0) {
      const chance = (this.arrival(m, target.craft) < DECOY.time ? DECOY.near : DECOY.far) * s.decoy;
      const line = this.w.subVectors(target.craft.pos, m.pos);
      for (const f of this.flares) {
        if (f.side === m.side || f.taken || m.ignored.has(f)) continue;
        if (this.v.subVectors(f.pos, m.pos).angleTo(line) > DECOY.view) continue;
        if (this.rand() < chance) {
          f.taken = true;
          m.chase = f;
          out.push({ type: 'decoyed', side: m.side, foe: this.foeOf(m.side === 'player' ? target : m.owner) });
          break;
        }
        m.ignored.add(f);
      }
    } else if (m.chase && m.chase !== 'jet' && m.chase.life <= 0) {
      // 燃え尽きたら、まだ視野にいる相手を捕らえ直すことがある
      const seen = target.alive && !target.hidden && this.v.subVectors(target.craft.pos, m.pos).angleTo(m.dir) < 0.35;
      m.chase = seen && m.age < 3.2 ? 'jet' : null;
    }

    const lost = () => {
      this.dodged(m, out);
      return false;
    };
    const burst = () => {
      // 照り返しの結界に当たったものは、爆発せずに向きを変える
      if (target !== me || !this.ult.mirror || me.grace > 0) out.push({ type: 'boom', pos: m.pos.clone(), hit: true });
      // 全弾斉射の小型ミサイルは、ULT の損害として数える(とどめの記録、報酬、ゲージのたまり方)
      const swarm = s === this.ult.swarm;
      this.damage(target, s.damage * (swarm && target.girth ? PLATED : 1), m.pos, swarm ? 'ult' : 'missile', out, m.owner);
      if (s.shake && target.alive && target.side === 'enemy') this.foeOf(target).pilot.tire(s.shake);
      return false;
    };
    if (m.close && this.v.subVectors(target.craft.pos, m.pos).dot(m.dir) < 0) this.dodged(m, out);
    let steered = false;
    if (m.chase) {
      const jet = m.chase === 'jet', goal = jet ? target.craft.pos : (m.chase as Flare).pos;
      const to = this.v.subVectors(goal, m.pos), d = to.length();
      if (jet && d < 380) m.close = true;
      if (jet && !target.immune && d < s.fuse + target.girth) return burst();
      if (!jet && d < 14) {
        out.push({ type: 'boom', pos: m.pos.clone(), hit: false });
        return lost();
      }
      if (jet && s.split && m.age > 0.3 && this.arrival(m, target.craft) < SPLIT) {
        this.scatter(m, s.split, out);
        return false;
      }
      const reined = jet && s.guide === 'nose' && m.side === 'player' && (d > 420 || to.angleTo(m.dir) > 0.6);
      if (jet && (!target.alive || (!reined && to.angleTo(m.dir) > s.seeker))) m.chase = null;
      const spin = this.w;
      if (reined) {
        // 手綱: 機首の先の線に乗り、その上を飛んでいく。敵のそばまで来たら、自分で食いつく
        const { nose } = me, along = Math.max(0, this.aimAt.subVectors(m.pos, nose.pos).dot(nose.fwd)) + 240;
        this.aimAt.copy(nose.pos).addScaledVector(nose.fwd, along).sub(m.pos).normalize();
        spin.crossVectors(m.dir, this.aimAt).multiplyScalar(6);
      } else {
        // 比例航法: 目標の見える方向が変わる速さに比例して曲がる。舵は遅れて効く
        // 燃焼中はまだ遅いので、これから出る速さで見積もる(そのまま計算すると曲がりすぎる)
        const speed = m.age < s.burn ? Math.max(m.speed, s.top * 0.85) : m.speed;
        const goalVel = jet ? target.craft.vel : (m.chase as Flare | null)?.vel ?? target.craft.vel;
        spin.copy(goalVel).multiplyScalar(jet ? target.pace / this.paceOf(m.side) : 1).addScaledVector(m.dir, -speed);
        spin.crossVectors(to, spin).multiplyScalar(s.gain / Math.max(d * d, 1));
        // 横や後ろへ撃ち出したものは、まず敵のほうへ機首を回す
        const off = m.dir.angleTo(to);
        if (m.side === 'player' && m.age < 1.6 && off > 0.5) spin.addScaledVector(this.aimAt.crossVectors(m.dir, to).normalize(), Math.min(1, off) * s.turn);
        spin.addScaledVector(m.dir, -spin.dot(m.dir));
      }
      if (spin.length() > s.turn) spin.setLength(s.turn);
      if (m.age < 0.18) spin.set(0, 0, 0);
      m.spin.lerp(spin, Math.min(1, dt / (m.age < s.settle ? s.settleLag : s.lag)));
      steered = true;
    }
    if (m.age > s.life || m.speed < 260) return lost();
    if (!steered) m.spin.multiplyScalar(Math.max(0, 1 - dt / s.lag));
    const w = m.spin.length();
    if (w > 1e-5) m.dir.applyAxisAngle(this.w.copy(m.spin).divideScalar(w), w * dt).normalize();
    m.pos.addScaledVector(m.dir, m.speed * dt);
    if (m.pos.y < 0 || this.terrain.heightAt(m.pos.x, m.pos.z) > m.pos.y) {
      // 敵艦の部位は、船体や艦橋と重なっている。1歩ぶん進んだところで船に触れても、信管の届く近さなら当たり
      if (m.chase === 'jet' && target.girth && target.alive && m.pos.distanceTo(target.craft.pos) < s.fuse + target.girth * 1.7) return burst();
      out.push({ type: 'boom', pos: m.pos.clone(), hit: false });
      return lost();
    }
    return true;
  }

  /** 旋回射撃のロールで、迫るミサイルをかわした */
  slip(m: Missile, out: DuelEvent[]) {
    m.chase = null;
    m.close = true;
    this.dodged(m, out);
  }

  /** 自機のすぐ近くまで来たミサイルが、通り過ぎるか消えた */
  private dodged(m: Missile, out: DuelEvent[]) {
    if (m.side !== 'enemy' || !m.close || m.passed || !this.player.alive || this.outcome) return;
    m.passed = true;
    this.ult.gain(GAIN.dodge, this, out);
    out.push({ type: 'dodged' });
  }

  /** 花火: 敵の手前で、円く開くように子弾へ分かれる */
  private scatter(m: Missile, n: number, out: DuelEvent[]) {
    const side = this.aimAt.set(0, 1, 0).cross(m.dir).normalize(), up = new Vector3().crossVectors(m.dir, side), child = shardOf(m.spec);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + this.rand() * 0.5;
      const dir = m.dir.clone().addScaledVector(side, Math.cos(a) * 0.16).addScaledVector(up, Math.sin(a) * 0.16);
      this.launch(m.owner, m.pos.clone(), dir, m.speed, child, m.prey);
    }
    out.push({ type: 'split', pos: m.pos.clone() });
  }

  /** owner は、撃った相手。結界が攻撃を返す先と、呪われた敵の弱まり方を決めるのに使う */
  damage(f: Fighter, amount: number, from: Vector3, by: DownBy, out: DuelEvent[], owner: Fighter | null = null) {
    // 勝ったあとに残り弾が届いても、結果は変えない
    if (!f.alive || f.immune || f.sealed || f.grace > 0 || (f.side === 'player' && this.outcome === 'win')) return;
    if (owner) amount *= owner.weak;
    if (f === this.ship) {
      f.hp = Math.max(0, f.hp - amount);
      out.push({ type: 'shipHit', pos: from.clone(), amount });
      return;
    }
    if (f === this.player && this.ult.ward(this, amount, from, by, owner, out)) return;
    amount *= (f.kit.armor * f.frail) / f.weak;
    const foe = f.side === 'enemy' ? this.foeOf(f) : null, before = f.hp;
    if (foe) {
      foe.rested = 0;
      // 母艦の砲座の威力は、機体のレベルでは変わらない
      if (by === 'gun' || by === 'missile') amount *= this.player.power * this.player.might[by] * (this.seat === 'turret' ? 1 : this.player.kit.force);
    }
    f.hp = Math.max(0, f.hp - amount);
    if (foe && by !== 'ground' && by !== 'ship') this.ult.feed(this, before - f.hp, foe, out);
    // 決着がついた一撃では、ULT はたまらない
    if (f.alive && f.side === 'player') this.ult.gain(amount * GAIN.hurt, this, out);
    else if (f.alive && by !== 'ult' && by !== 'ground' && by !== 'ship') this.ult.gain(amount * GAIN.dealt, this, out);
    if (f.hp <= 0) f.firing = false;
    if (!foe) {
      this.taken += amount;
      out.push({ type: 'hurt', from: from.clone(), amount });
      if (f.hp <= 0) this.lostPlayer();
    } else if (f.hp <= 0) {
      const left = this.live.length;
      if (!left && !this.open) this.outcome ??= 'win';
      f.lock = 0;
      this.disarm(f);
      this.by = foe.by = by;
      foe.dying = by === 'ground' || foe.gear ? 0 : 1.5;
      out.push({ type: 'dying', foe, by, left });
    }
  }

  interpolate(k: number) {
    for (const x of this.foes) x.fighter.interpolate(k);
    for (const x of this.ult.bits) x.view.lerpVectors(x.prev, x.pos, k);
  }
}
