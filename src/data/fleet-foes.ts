import { Vector3 } from 'three';
import type { GunSpec } from '../sim/arms';
import { HULLS, scaleHull, type Hull } from '../sim/hull';
import { ENEMY_SHIP, SCALE, type LevelId, type PartKind, type ShipPart } from './fleet';
import { ENEMY_GUN } from './guns';
import { BOSSES, OPPONENTS, ROSTER, type OpponentDef } from './opponents';

const V = (x: number, y: number, z: number) => new Vector3(x, y, z);
const [LARK] = OPPONENTS;
const foe = (id: string) => [...ROSTER, ...BOSSES].find((o) => o.id === id)!;
/** 縦の棒1本の当たり判定 */
const post = (r: number, half: number): Hull => ({ bars: [{ a: V(0, -half, 0), b: V(0, half, 0), r }], reach: r + half });
const dart = (r: number, half: number): Hull => ({ bars: [{ a: V(0, 0, -half), b: V(0, 0, half), r }], reach: r + half });

/** 攻撃機。母艦へまっすぐ向かい、対艦ミサイルを撃って離れ、また戻ってくる。決めた回数を撃つと、引き上げる */
const PELICAN: OpponentDef = {
  ...LARK, id: 'pelican', name: 'ペリカン', rank: '攻撃機', role: 'strike', level: 2, heed: 0.7,
  desc: '自機には構わず、母艦へ対艦ミサイルを撃ちに行く。', hp: 108, power: 0.88, agility: 0.62, flares: 1, evasion: 0.4, missiles: 0,
  loadout: { body: 'body-eagle', wing: 'wing-wide', tank: 'tank-conformal', livery: 'liv-forest' },
  torpedo: { damage: 160, speed: 240, hp: 44, big: false }, load: 1, reward: 300,
};
/** 大型爆撃機。硬く、3発続けて撃つ。後ろに付くと、銃座が撃ち返してくる */
const CONDOR: OpponentDef = {
  ...PELICAN, id: 'condor', name: 'コンドル', rank: '大型爆撃機', level: 3, heed: 0.9,
  desc: '硬い大型機。対艦ミサイルを3発続けて撃ち、後ろへは銃座で撃ち返す。', hp: 440, power: 0.72, agility: 0.42, flares: 3, evasion: 0.5,
  loadout: { body: 'body-eagle', wing: 'wing-armor', engine: 'eng-low', livery: 'liv-night' }, scale: 2.1, hull: scaleHull(HULLS.eagle, 1.5),
  load: 3, tail: true, reward: 900,
};

/** 対艦ミサイル。撃てば落とせる */
export const torpedoOf = (o: NonNullable<OpponentDef['torpedo']>): OpponentDef => ({
  ...LARK, id: o.big ? 'torpedo-big' : 'torpedo', name: o.big ? '大型ミサイル' : '対艦ミサイル', rank: '', role: 'torpedo', heed: o.big ? 0.5 : 1.1,
  hp: o.hp, flares: 0, missiles: 0, evasion: 0, hull: o.big ? dart(2.6, 6) : dart(1.8, 3.4), torpedo: o, reward: 100,
});

const AA_GUN: Partial<GunSpec> = { ...ENEMY_GUN, rate: 8, damage: 3.4, speed: 960, range: 1500, spread: 0.014, look: { color: 0xffb04a, length: 22, width: 1.1 } };
/** 敵艦の部位 */
const PART: Record<PartKind, Partial<OpponentDef> & { hp: number }> = {
  gun: { hp: 200, gun: AA_GUN, aim: 1.3, burst: 1.1, pause: 1.5, heed: 0.15 },
  sam: { hp: 230, missiles: 1, lockTime: 1.5, missileGap: 9, heed: 0.1 },
  bridge: { hp: 1050, heed: 0.4 },
};
export const partDef = (p: ShipPart, hp: number, gun: number): OpponentDef => {
  const o = PART[p.kind];
  return {
    ...LARK, flares: 0, missiles: 0, evasion: 0, reward: 200, ...o, id: p.id, name: p.name, rank: '', role: p.kind, hull: post(p.r * SCALE.foe, p.half * SCALE.foe),
    hp: Math.round(o.hp * hp), gun: { ...o.gun, damage: (o.gun?.damage ?? 0) * gun },
  };
};

/**
 * 母艦防衛の、敵の波。at 秒に、strike 機の攻撃機が来る。数は決まっているので、早く倒すほど、次の波まで楽になる。
 * hunt: それからの間、自機を追ってくる戦闘機の数  big: 大型爆撃機も来る  ace: 次の戦闘機が、名のある1機になる
 */
export interface Wave {
  at: number;
  strike: number;
  hunt: number;
  big?: boolean;
  ace?: boolean;
}

/** 難しさごとの、敵の強さと顔ぶれ */
export interface Grade {
  /** 敵機の耐久、敵艦の部位の耐久、敵の機銃、対艦ミサイルの威力の倍率 */
  hp: number;
  hull: number;
  gun: number;
  torpedo: number;
  /** 対艦ミサイルが、左右に振れる強さ 0..1 と、攻撃機が1度に放つ数、引き上げるまでに撃ちに来る回数 */
  weave: number;
  load: number;
  runs: number;
  hunters: OpponentDef[];
  ace: OpponentDef;
  /** 同時に攻めてくる戦闘機の数の上限 */
  cap: number;
  waves: Wave[];
  /** 敵艦強襲: 護衛機を倒してから次が飛び立つまで(秒)、同時に撃つ対空砲の数、大型ミサイルの間隔(秒)と一度に撃つ数、旋回射撃の動きを読まれきるまで(秒) */
  rest: number;
  guns: number;
  every: number;
  salvo: number;
  read: number;
  /** 成功の報酬 */
  reward: Record<'guard' | 'raid', number>;
}

const thin = (o: OpponentDef, hp: number, gun: number): OpponentDef => ({ ...o, hp: Math.round(o.hp * hp), gun: { ...o.gun, damage: (o.gun?.damage ?? ENEMY_GUN.damage) * gun } });
const [swift, jay, kestrel, shrike, raven, heron] = ['swift', 'jay', 'kestrel', 'shrike', 'raven', 'heron'].map(foe);

export const GRADES: Record<LevelId, Grade> = {
  1: {
    hp: 1, hull: 1, gun: 0.8, torpedo: 1.1, weave: 0, load: 1, runs: 2, hunters: [swift, jay, kestrel].map((o) => thin(o, 0.7, 0.7)), ace: thin(shrike, 1, 0.8), cap: 1,
    waves: [{ at: 0, strike: 1, hunt: 0 }, { at: 24, strike: 2, hunt: 1 }, { at: 70, strike: 1, hunt: 1, big: true }, { at: 110, strike: 2, hunt: 1 }, { at: 144, strike: 2, hunt: 1, ace: true }],
    rest: 30, guns: 2, every: 38, salvo: 1, read: 9, reward: { guard: 3600, raid: 4400 },
  },
  2: {
    hp: 1.25, hull: 1.45, gun: 0.95, torpedo: 1.25, weave: 0.5, load: 2, runs: 2, hunters: [kestrel, jay, heron, shrike].map((o) => thin(o, 0.8, 0.8)), ace: thin(raven, 1, 0.85), cap: 1,
    waves: [{ at: 0, strike: 2, hunt: 1 }, { at: 30, strike: 3, hunt: 1 }, { at: 64, strike: 2, hunt: 1, big: true }, { at: 100, strike: 3, hunt: 2 }, { at: 136, strike: 2, hunt: 1, big: true, ace: true }],
    rest: 24, guns: 3, every: 31, salvo: 2, read: 7, reward: { guard: 6200, raid: 7400 },
  },
  3: {
    hp: 1.4, hull: 1.9, gun: 1.1, torpedo: 1.3, weave: 1, load: 2, runs: 3, hunters: [kestrel, shrike, raven].map((o) => thin(o, 0.9, 0.85)), ace: thin(foe('phoenix'), 0.8, 0.9), cap: 2,
    waves: [{ at: 0, strike: 3, hunt: 1 }, { at: 30, strike: 2, hunt: 2, big: true }, { at: 66, strike: 3, hunt: 2 }, { at: 98, strike: 2, hunt: 2, big: true }, { at: 134, strike: 3, hunt: 1, big: true, ace: true }],
    rest: 24, guns: 3, every: 26, salvo: 2, read: 5, reward: { guard: 9600, raid: 11200 },
  },
};

/** 攻撃機と大型爆撃機を、難しさに合わせる */
export const strikerOf = (g: Grade, big: boolean): OpponentDef => {
  const o = big ? CONDOR : PELICAN;
  return { ...o, hp: Math.round(o.hp * g.hp), load: Math.max(o.load!, g.load), runs: g.runs, torpedo: { ...o.torpedo!, damage: Math.round(o.torpedo!.damage * g.torpedo), weave: g.weave } };
};
/** この難しさで出てくる機体すべて。形と塗装を、先に用意しておくのに使う */
export const castOf = (g: Grade) => [PELICAN, CONDOR, ...g.hunters, g.ace];
export const PARTS_COUNT = ENEMY_SHIP.parts.filter((p) => p.kind !== 'bridge').length;
