import type { GunSpec, MissileSpec, UltSpec } from '../sim/arms';
import { GUNS } from './guns';
import { MISSILES } from './missiles';
import { ULTS, ultSpec } from './ults';

/** 飛行の性能。1 が「ふつう」の倍率と、実際の数値が混ざっている */
export interface FlightSpec {
  /** ミリタリー推力 / アフターバーナー推力 (m/s^2) */
  thrust: number;
  abThrust: number;
  /** 抗力係数 (v^2 に掛かる) */
  drag: number;
  pitchRate: number;
  rollRate: number;
  /** AB を使い続けられる秒数と、全量回復にかかる秒数 */
  abSeconds: number;
  abRecover: number;
  /** 減速板の効きの倍率 */
  brake: number;
  /** 低速(250m/s 以下)での推力と旋回、高速(420m/s 以上)での抗力の倍率 */
  slowThrust: number;
  slowTurn: number;
  fastDrag: number;
  /** AB を押した直後だけ上乗せされる推力の割合 */
  dash: number;
  /** バレルロールのあと1秒だけ上がる旋回の割合 */
  snap: number;
}

/** 戦闘の性能 */
export interface CombatSpec {
  /** 耐久と、受ける損害の倍率 */
  hp: number;
  armor: number;
  /** フレアの回数と、ミサイルの弾数の増減 */
  flares: number;
  missiles: number;
  /** 機銃の発熱の倍率と、AB 中に機銃が冷える速さ(1秒あたり) */
  heat: number;
  abCool: number;
  /** ミサイルの捕捉と補充にかかる時間の倍率 */
  lock: number;
  reload: number;
  /** 敵がこちらに気づき、捕捉するまでの時間の倍率 */
  quiet: number;
  /** ULT ゲージのたまり方の倍率と、AB 中にたまる量(1秒あたり) */
  charge: number;
  abCharge: number;
  /** 機銃を1発当てるたびに戻る AB(0..1) */
  abOnHit: number;
  /** 耐久がこの割合を切ると、AB が減らなくなる */
  lastStand: number;
  /** 照準の補助が効く範囲の倍率と、効いている間の旋回の倍率 */
  cone: number;
  gripTurn: number;
  /** 機銃とミサイルの威力の倍率 */
  force: number;
}

export type Stats = FlightSpec & CombatSpec;

export const BASE_SPEC: FlightSpec = {
  thrust: 45,
  abThrust: 100,
  drag: 3.1e-4,
  pitchRate: 1.55,
  rollRate: 5.6,
  abSeconds: 7,
  abRecover: 11,
  brake: 1,
  slowThrust: 1,
  slowTurn: 1,
  fastDrag: 1,
  dash: 0,
  snap: 0,
};
export const BASE_STATS: Stats = {
  ...BASE_SPEC,
  hp: 100, armor: 1, flares: 2, missiles: 0, heat: 1, abCool: 0, lock: 1, reload: 1, quiet: 1, charge: 1, abCharge: 0, abOnHit: 0, lastStand: 0, cone: 1, gripTurn: 1, force: 1,
};

/** mod は、選んだ ULT の改造。一覧の見出しには出さず、ULT の中で選ぶ */
export type PartSlot = 'body' | 'engine' | 'wing' | 'tank' | 'gun' | 'missile' | 'ult' | 'mod' | 'livery';
/** 機体の形。当たり判定(sim/hull.ts)と 3D モデル(render/jet.ts)が、これで切り替わる */
export type BodyId = 'std' | 'swallow' | 'eagle';

export interface PartDef {
  id: string;
  slot: PartSlot;
  name: string;
  desc: string;
  price: number;
  /** 機体だけ: レベルを上げる値段の元。書かなければ、機体の値段 */
  worth?: number;
  /** 性能への倍率と、足し算 */
  mul?: Partial<Stats>;
  add?: Partial<Stats>;
  /** 見た目。body: 形  flame: 噴射の色  そのほかは render 側が読む目印 */
  look?: Record<string, number | string>;
  /** 改造(mod)が、どの ULT のものか */
  of?: string;
}

/** カスタム画面と備品調達に並ぶ順 */
export const SLOTS: { id: Exclude<PartSlot, 'mod'>; name: string }[] = [
  { id: 'body', name: '機体' },
  { id: 'engine', name: 'エンジン' },
  { id: 'wing', name: '翼' },
  { id: 'tank', name: '燃料' },
  { id: 'gun', name: '機関銃' },
  { id: 'missile', name: 'ミサイル' },
  { id: 'ult', name: 'ULT' },
  { id: 'livery', name: '塗装' },
];

const part = (slot: PartSlot, id: string, name: string, price: number, desc: string, rest: Partial<PartDef> = {}): PartDef => ({ id, slot, name, price, desc, ...rest });

/** 1行足すと、カスタム画面と備品調達に並ぶ */
export const PARTS: PartDef[] = [
  part('body', 'body-std', '標準機', 0, '双発・双尾翼。どの距離でも戦える、くせのない機体。', { worth: 6000, look: { body: 'std' } }),
  part('body', 'body-swallow', 'ツバメ', 7200, '前進翼の小型機。よく曲がり、的も小さい。もろく、ミサイルは1発少ない。', { mul: { hp: 0.78, pitchRate: 1.08, rollRate: 1.22, abThrust: 0.96, charge: 1.15 }, add: { missiles: -1 }, look: { body: 'swallow' } }),
  part('body', 'body-eagle', 'オオワシ', 7600, '双胴の大型機。頑丈で、ミサイルを1発多く積める。的が大きく、旋回は重い。', { mul: { hp: 1.42, thrust: 1.1, abThrust: 1.1, pitchRate: 0.935, rollRate: 0.8, charge: 0.95 }, add: { missiles: 1, flares: 1 }, look: { body: 'eagle' } }),

  part('engine', 'eng-std', '標準ターボファン', 0, '扱いやすい初期装備。', { look: { flame: 0xff8a3c } }),
  part('engine', 'eng-high', '高推力ターボファン', 3600, '加速と最高速が伸びる。アフターバーナーの減りは早い。', { mul: { thrust: 1.1, abThrust: 1.24, abSeconds: 0.82 }, look: { flame: 0x59a8ff } }),
  part('engine', 'eng-vec', '推力偏向ノズル', 5200, '低速でも機首がよく回る。直線の伸びは標準並み。', { mul: { pitchRate: 1.11, rollRate: 1.08 }, look: { flame: 0xc78bff, vector: 1 } }),
  part('engine', 'eng-dash', '瞬発ブースター', 4800, 'アフターバーナーを押した瞬間、弾かれたように加速する。燃料の減りは早い。', { mul: { abSeconds: 0.75 }, add: { dash: 1.6 }, look: { flame: 0xfff0a0, booster: 1 } }),
  part('engine', 'eng-quiet', '静音エンジン', 4400, '熱を抑え、敵に気づかれにくい。敵のミサイルの捕捉も遅れる。推力は少し落ちる。', { mul: { thrust: 0.94, abThrust: 0.92, quiet: 1.45 }, look: { flame: 0x4f7dff, quiet: 1 } }),
  part('engine', 'eng-low', '低速過給機', 4000, '遅いときほど力が出て、失速しても立て直しが早い。最高速は伸びない。', { mul: { slowThrust: 1.45, slowTurn: 1.1, drag: 1.1 }, look: { flame: 0xffb070, turbo: 1 } }),
  part('engine', 'eng-heat', '熱回収機関', 5600, 'アフターバーナーを使っている間、機銃がみるみる冷える。推力は少し落ちる。', { mul: { thrust: 0.97, abThrust: 0.97 }, add: { abCool: 0.34 }, look: { flame: 0xff5a4a, heat: 1 } }),
  part('engine', 'eng-brake', '逆噴射ノズル', 5200, '減速の効きが2倍。急に止まって、敵に追い越させる。抵抗が少し増える。', { mul: { brake: 2, drag: 1.03, pitchRate: 1.02 }, look: { flame: 0x8affe0, reverse: 1 } }),

  part('wing', 'wing-std', '標準翼', 0, '素直な操縦性の初期装備。'),
  part('wing', 'wing-canard', 'カナード', 2400, '機首の横に小翼を追加。旋回が鋭くなる。', { mul: { pitchRate: 1.08, drag: 1.04 }, look: { canard: 1 } }),
  part('wing', 'wing-slim', '低抵抗翼端', 3000, '翼端を整形して抵抗を減らす。巡航も最高速も上がる。', { mul: { drag: 0.87, rollRate: 0.95 }, look: { winglet: 1 } }),
  part('wing', 'wing-swing', '可変翼', 4400, '速さに合わせて翼の角度が変わる。遅いときはよく曲がり、速いときはよく伸びる。中間の速さでは目立たない。', { mul: { slowTurn: 1.15, fastDrag: 0.76, rollRate: 0.95 }, look: { swing: 1 } }),
  part('wing', 'wing-wide', '大面積翼', 3400, '大きな翼で粘り強く曲がる。抵抗が大きく、最高速は落ちる。', { mul: { pitchRate: 1.13, drag: 1.25, rollRate: 0.92 }, look: { wide: 1 } }),
  part('wing', 'wing-snap', '機動フラップ', 5800, 'バレルロールのあと1秒だけ、旋回が1.8倍になる。使うと速度を失う。', { mul: { rollRate: 1.05 }, add: { snap: 0.8 }, look: { flap: 1 } }),
  part('wing', 'wing-steady', '照準安定翼', 3800, '照準の補助が広く効き、狙っている間はよく曲がる。抵抗が少し増える。', { mul: { cone: 1.5, gripTurn: 1.22, drag: 1.05 }, look: { steady: 1 } }),
  part('wing', 'wing-armor', '装甲翼', 4200, '受ける損害が3割減る。そのぶん、動きが少し重い。', { mul: { armor: 0.7, pitchRate: 0.98, rollRate: 0.9 }, look: { armor: 1 } }),

  part('tank', 'tank-std', '標準タンク', 0, 'アフターバーナーは約7秒。'),
  part('tank', 'tank-conformal', '背部増槽', 2800, '背中に沿う増槽。使える時間が大きく伸び、やや重くなる。', { mul: { abSeconds: 1.6, rollRate: 0.95 }, look: { conformal: 1 } }),
  part('tank', 'tank-cooler', '高効率冷却器', 3200, 'アフターバーナーの回復が早くなる。', { mul: { abRecover: 0.58 }, look: { scoop: 1 } }),
  part('tank', 'tank-attack', '攻勢タンク', 4600, '機銃を当てるたびに、アフターバーナーが少し戻る。当てなければ、ただの小さなタンク。', { mul: { abSeconds: 0.9 }, add: { abOnHit: 0.018 }, look: { attack: 1 } }),
  part('tank', 'tank-reso', '共鳴タンク', 5000, 'アフターバーナーを使うほど、ULT ゲージがたまる。燃料の減りは早い。', { mul: { abSeconds: 0.85 }, add: { abCharge: 0.05 }, look: { reso: 1 } }),
  part('tank', 'tank-cool', '冷却循環ライン', 3400, '機銃の発熱が3割減り、長く撃てる。アフターバーナーは短い。', { mul: { heat: 0.68, abSeconds: 0.92 }, look: { coolant: 1 } }),
  part('tank', 'tank-last', '背水タンク', 4000, '耐久が4割を切ると、アフターバーナーが減らなくなる。ふだんは少し短い。', { mul: { abSeconds: 0.88 }, add: { lastStand: 0.4 }, look: { last: 1 } }),
  part('tank', 'tank-light', '軽量タンク', 2600, '身軽になり、旋回とロールが上がる。アフターバーナーは4秒ほどしか続かない。', { mul: { abSeconds: 0.58, pitchRate: 1.045, rollRate: 1.12 }, look: { light: 1 } }),

  part('gun', 'gun-std', '20mm機関砲', 0, '扱いやすい初期装備。1000m先まで狙える。'),
  part('gun', 'gun-rapid', '連射砲', 3200, '弾の数で当てる。射程が短く、すぐ熱くなる。'),
  part('gun', 'gun-heavy', '重機関砲', 4000, '太くて重い弾。1発の手応えは大きいが、弾が遅い。'),
  part('gun', 'gun-shot', '散弾砲', 4400, '8発をまとめて散らす。200mまで近づけば最強、離れるとほとんど当たらない。'),
  part('gun', 'gun-long', '長砲身砲', 5200, '1700m先まで届く、重く速い弾。連射は遅く、狙いは厳しい。'),
  part('gun', 'gun-jam', '撹乱弾', 4600, '当てるほど敵の舵が鈍り、逃げ足が遅くなる。威力は低い。'),
  part('gun', 'gun-temper', '焼入れ弾', 5400, '砲身が熱いほど威力が上がる。過熱の寸前が最強だが、過熱すると長く撃てない。'),
  part('gun', 'gun-flak', '防空砲', 4800, '撃っている間、前にあるミサイルを自動で落とす。対艦ミサイルにも効く。威力は低い。'),
  part('gun', 'gun-sticky', '吸着弾', 3600, '照準の補助がとてもよく効く。威力と弾速は控えめ。'),

  part('missile', 'msl-std', '標準ミサイル', 0, '4発。捕捉してから撃つ、扱いやすい初期装備。'),
  part('missile', 'msl-bee', '小蜂', 3400, '2発ずつ8発。捕捉も補充も早いが、1発は軽く、フレアに弱い。'),
  part('missile', 'msl-axe', '大鉈', 4800, '2発だけの重い一撃。当たれば半分近く削るが、曲がるのは苦手。'),
  part('missile', 'msl-swallow', '燕尾', 4000, '短い距離で鋭く曲がり、急旋回にも食いつく。遠くへは届かない。'),
  part('missile', 'msl-flower', '花火', 5200, '敵の手前で6つに分かれる。避けにくく、フレアでも全部は外れない。'),
  part('missile', 'msl-keen', '見切り弾', 5000, 'フレアがまったく効かない。急旋回には弱い。'),
  part('missile', 'msl-rein', '手綱', 5600, '捕捉せずに撃てる。撃ったあとは、機首を向けた先へ飛んでいく。'),
  part('missile', 'msl-ember', '残り火', 4400, '後ろにいる敵だけを捕捉して撃つ。追われているときの反撃用。'),
  part('missile', 'msl-shake', 'ゆさぶり', 4200, '威力は低いが、当てると敵が3秒息切れする。機銃とのつなぎに。'),

  ...ULTS.flatMap((u) => [
    part('ult', u.id, u.name, u.price, u.desc),
    ...u.mods.map((m) => part('mod', m.id, m.name, m.price, m.desc, { of: u.id })),
  ]),

  part('livery', 'liv-navy', '艦隊グレー', 0, '海軍標準の低視認塗装。', { look: { top: 0x8d98a3, bottom: 0xb6bec4, accent: 0x1d2a38 } }),
  part('livery', 'liv-aggressor', '仮想敵ブルー', 1200, '演習相手役の青い塗装。', { look: { top: 0x3d6a94, bottom: 0x9fb9cb, accent: 0xf2f4f1 } }),
  part('livery', 'liv-crimson', '深紅', 1800, '隠れる気のない赤。', { look: { top: 0x9c1f24, bottom: 0x6d1a1e, accent: 0xf1ede2 } }),
  part('livery', 'liv-night', '夜間黒', 1800, 'つやを抑えた黒と黄色の識別帯。', { look: { top: 0x23272c, bottom: 0x2d3238, accent: 0xf2c418 } }),
  part('livery', 'liv-show', '展示飛行', 2200, '白地に青。煙がよく映える。', { look: { top: 0xe9ecec, bottom: 0x1c4c9c, accent: 0x1c4c9c } }),
  // pattern: fade 前後のぼかし / camo 二色迷彩 / petal 花びら / line 光る線。second は模様の2色目
  part('livery', 'liv-sunset', '夕焼け', 2000, '橙から紫へ移る、ぼかしの塗装。', { look: { top: 0xf08a3c, bottom: 0x4a2a6a, accent: 0xffe2a8, pattern: 'fade', second: 0x6a2f7a } }),
  part('livery', 'liv-snow', '雪原', 1800, '白と薄い灰色の迷彩。雲に溶け込む。', { look: { top: 0xe6ebee, bottom: 0xd4dbe0, accent: 0x4a5a68, pattern: 'camo', second: 0xa9b6c0 } }),
  part('livery', 'liv-forest', '若葉', 1800, '緑の二色迷彩。島の上でよく隠れる。', { look: { top: 0x5f7f3f, bottom: 0xb9c4a4, accent: 0xf0e6b8, pattern: 'camo', second: 0x35502f } }),
  part('livery', 'liv-sakura', '桜', 2400, '淡い桜色に、散る花びら。', { look: { top: 0xf3c9d4, bottom: 0xfaf0f2, accent: 0xb84a6a, pattern: 'petal', second: 0xe48aa4 } }),
  part('livery', 'liv-neon', '夜光', 3000, '黒地に水色の線が静かに光る。', { look: { top: 0x15181d, bottom: 0x1c2027, accent: 0x3df0ff, pattern: 'line', second: 0x3df0ff } }),
];

export type Loadout = Record<PartSlot, string>;

export const DEFAULT_LOADOUT: Loadout = {
  body: 'body-std', engine: 'eng-std', wing: 'wing-std', tank: 'tank-std', gun: 'gun-std', missile: 'msl-std', ult: 'ult-laser', mod: 'laser-std', livery: 'liv-navy',
};

const BY_ID = new Map(PARTS.map((p) => [p.id, p]));
export const findPart = (id: string): PartDef | undefined => BY_ID.get(id);
export const partById = (id: string): PartDef => {
  const p = BY_ID.get(id);
  if (!p) throw new Error(`unknown part: ${id}`);
  return p;
};
/** その ULT で選べる改造。先頭が標準 */
export const modsOf = (ultId: string) => PARTS.filter((p) => p.slot === 'mod' && p.of === ultId);

/** 機体のレベル。形ごとに上げ、買った機体と同じく、3機のどれに付けても効く。書いていないものは 1 */
export type Levels = Record<string, number>;
export const MAX_LEVEL = 5;
/** 1つ上がるごとに、レベル1のときの何割ぶん増えるか。旋回は、同じ5%でもほかの何倍も勝敗に効くので、少しだけにする(tools/bout.ts で測った) */
export const GROWTH: Partial<Stats> = { hp: 0.05, thrust: 0.05, abThrust: 0.05, abSeconds: 0.05, force: 0.05, rollRate: 0.03, pitchRate: 0.02 };
export const levelOf = (levels: Levels, body: string) => levels[body] ?? 1;
/** 1 → I、5 → V */
export const roman = (level: number) => ['', 'I', 'II', 'III', 'IV', 'V'][level];
const GROWN: [keyof Stats, string][] = [['hp', '耐久'], ['abThrust', '加速'], ['force', '威力'], ['abSeconds', 'AB持続'], ['rollRate', 'ロール'], ['pitchRate', '旋回']];
/** 伸びの大きい順に、「耐久・加速 +5%、旋回 +2%」。brief なら、いちばん多いものの名前を省いて「+5%(旋回 +2%)」 */
export const growthText = (brief = false) => {
  const rates = [...new Set(GROWN.map(([k]) => GROWTH[k] ?? 0))].filter(Boolean).sort((a, b) => b - a);
  const [top, ...rest] = rates.map((r) => [GROWN.filter(([k]) => GROWTH[k] === r).map((x) => x[1]).join('・'), ` +${+(r * 100).toFixed(1)}%`]);
  return brief ? `${top[1].trim()}(${rest.map((x) => x.join('')).join('、')})` : [top, ...rest].map((x) => x.join('')).join('、');
};
/** level から次へ上げる値段。元の機体の値段から、倍ずつ上がる */
export const upgradeCost = (body: PartDef, level: number) => (body.worth ?? body.price) * 2 ** level;

/** 1回の出撃で使う、機体ひとそろいの性能 */
export interface Build {
  body: BodyId;
  stats: Stats;
  gun: GunSpec;
  missile: MissileSpec;
  ult: UltSpec;
}

export function computeBuild(loadout: Loadout, levels: Levels = {}): Build {
  const stats: Stats = { ...BASE_STATS };
  for (const { id } of SLOTS) {
    const { mul, add } = partById(loadout[id]);
    for (const k of Object.keys(mul ?? {}) as (keyof Stats)[]) stats[k] *= mul![k]!;
    for (const k of Object.keys(add ?? {}) as (keyof Stats)[]) stats[k] += add![k]!;
  }
  const up = levelOf(levels, loadout.body) - 1;
  for (const k of Object.keys(GROWTH) as (keyof Stats)[]) stats[k] *= 1 + GROWTH[k]! * up;
  stats.hp = Math.round(stats.hp);
  return {
    body: (partById(loadout.body).look?.body as BodyId) ?? 'std',
    stats,
    gun: GUNS[loadout.gun] ?? GUNS['gun-std'],
    missile: MISSILES[loadout.missile] ?? MISSILES['msl-std'],
    ult: ultSpec(loadout.ult, loadout.mod),
  };
}

/** 初期装備の性能。呼ぶたびに新しく作るので、書き換えてもよい */
export const baseBuild = () => computeBuild(DEFAULT_LOADOUT);

export interface Stat {
  name: string;
  value: number;
  unit: string;
  /** 棒の長さ 0..1 */
  ratio: number;
  /** 小さいほどよい項目 */
  less?: boolean;
}

/** その項目を選ぶときに見比べたい性能。単位は現実の計器に寄せている */
export function statsFor(slot: PartSlot, b: Build): Stat[] {
  const s = b.stats, g = b.gun, m = b.missile;
  const st = (name: string, value: number, unit: string, max: number, digits = 0, less = false): Stat => ({ name, value: +value.toFixed(digits), unit, ratio: value / max, less });
  if (slot === 'gun') {
    const hit = g.damage * (g.temper ? (1 + g.temper) / 2 : 1);
    return [
      st('火力', hit * s.force * g.pellets * g.rate, '/秒', 80), st('1発の威力', hit * s.force, '', 12, 1), st('射程', g.range, 'm', 1800), st('弾速', g.speed, 'm/s', 7000),
      st('連続射撃', g.hold / s.heat, '秒', 5.5, 1), st('冷却', g.cool, '秒', 5, 1, true),
    ];
  }
  if (slot === 'missile') return [
    st('威力', m.damage * s.force * (m.split ?? 1), '', 120), st('弾数', Math.max(1, m.count + s.missiles), '発', 10), st('速さ', m.top, 'm/s', 1250), st('曲がりやすさ', m.turn * 57.3, '°/s', 200),
    st('捕捉', m.guide === 'nose' ? 0 : m.lock * s.lock, '秒', 1.6, 2, true), st('補充', m.reload * s.reload, '秒', 40, 0, true),
  ];
  const kt = (a: number) => Math.sqrt(a / (s.drag * s.fastDrag)) * 1.944;
  return [
    st('耐久', s.hp / s.armor, '', 200), st('最高速', kt(s.abThrust), 'kt', 1650), st('加速', s.abThrust / 9.8, 'G', 16.5, 1),
    // 機体では、レベルで伸びる威力を見せる。ほかの項目では、威力は変わらない
    st('旋回', s.pitchRate * 57.3, '°/s', 135), slot === 'body' ? st('威力', s.force * 100, '%', 130) : st('ロール', s.rollRate * 57.3, '°/s', 480), st('AB持続', s.abSeconds, '秒', 13, 1),
  ];
}
