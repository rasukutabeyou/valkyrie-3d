import type { FoeUltSpec, GunSpec, MissileSpec } from '../sim/arms';
import type { Hull } from '../sim/hull';
import { FOE_ULTS } from './foe-ults';
import { ENEMY_GUN } from './guns';
import type { Loadout } from './parts';

/** 防御の手。値は選ばれやすさ */
export type Trick = 'break' | 'scissors' | 'dive' | 'climb' | 'overshoot';

/** 母艦戦に出る、自機を追う戦闘機ではないもの。strike: 母艦を狙う攻撃機  torpedo: 対艦ミサイル  gun / sam / bridge: 敵艦の対空砲、発射機、艦橋 */
export type Role = 'strike' | 'torpedo' | 'gun' | 'sam' | 'bridge';

export interface OpponentDef {
  id: string;
  name: string;
  rank: string;
  desc: string;
  level: 0 | 1 | 2 | 3;
  /** 撃ってこない練習用の的。倒しても記録や報酬は付かない */
  target?: boolean;
  hp: number;
  /** 機体性能の倍率 */
  power: number;
  agility: number;
  /** 見た目に使う装備。書かない項目は標準になる */
  loadout: Partial<Loadout>;
  /** 危険に気づいてから動くまで(秒) */
  react: number;
  /** 強い旋回を続けられる時間と、息切れで動きが鈍る時間(秒) */
  stamina: number;
  rest: number;
  /** 射撃の狙いのずれ(度)と、旋回する相手を照準で追う巧さ 0..1 */
  aim: number;
  track: number;
  /** 射撃を続ける時間と、次に撃つまでの間(秒) */
  burst: number;
  pause: number;
  missiles: number;
  flares: number;
  /** ミサイルの捕捉にかかる時間(秒)、撃つ間隔(秒)、1発が補充されるまでの時間(秒) */
  lockTime: number;
  missileGap: number;
  reload: number;
  /** 出会い頭に、すれ違う前からミサイルを撃ってくる確率 */
  opening: number;
  /** 離脱用に残しておくアフターバーナー 0..1 */
  saveAb: number;
  /** ミサイルを正しく避けられる確率。外すと、早すぎたり遅すぎたりする */
  evasion: number;
  /** 後ろを取ってから、攻めを切り上げるまで(秒) */
  press: number;
  /** 膠着に見切りをつけるまで(秒)、守りのあとに離脱を選ぶ確率、向き直る距離(m) */
  patience: number;
  reset: number;
  standoff: number;
  tricks: Record<Trick, number>;
  reward: number;
  /** 敵の標準の武器(guns.ts、missiles.ts)から変えるところ */
  gun?: Partial<GunSpec>;
  arms?: Partial<MissileSpec>;
  /** ボスが使う ULT。順番に使い回す */
  ults?: FoeUltSpec[];
  /** 連戦で、何機目から出てくるか */
  from?: number;
  /** 母艦戦での役。書かなければ、自機を追う戦闘機 */
  role?: Role;
  /** 機体の形をしていないものの、当たり判定 */
  hull?: Hull;
  /** 狙う敵を選ぶときの優先度。大きいほど先に選ばれる(1 で、1rad または 2.5km ぶん近いのと同じ) */
  heed?: number;
  /** 対艦ミサイル。攻撃機なら、撃つもの。big は、敵艦が撃つ大型。weave は、左右に振れて狙いを外す強さ 0..1 */
  torpedo?: { damage: number; speed: number; hp: number; big: boolean; weave?: number };
  /** 攻撃機: 1回の攻撃で撃つ数、引き上げるまでに撃ちに来る回数、後ろへ撃ち返す銃座の有無 */
  load?: number;
  runs?: number;
  tail?: boolean;
  /** 絵の大きさの倍率。書かなければ、敵機の標準(1.3) */
  scale?: number;
}

/** 射撃訓練では、ミサイルの補充と ULT ゲージがこの倍の速さで進む。標的は、撃たれずに healWait 秒たつと1秒に heal ずつ直る */
export const DRILL = { fast: 5, heal: 250, healWait: 2 };

/** 射撃の練習相手。ゆるく左右に曲がりながら飛ぶだけで、撃ってこない */
export const TARGET: OpponentDef = {
  id: 'target', name: '標的機', rank: '射撃訓練', level: 0, target: true,
  desc: 'ゆるく曲がりながら飛ぶだけで、撃ってこない。ミサイルと ULT がすぐにたまり、的の傷もしばらくすると直るので、装備を何度でも試せる。一時停止すると、感度も変えられる。',
  hp: 900, power: 0.9, agility: 0.8,
  loadout: { engine: 'eng-std', wing: 'wing-std', tank: 'tank-std', livery: 'liv-aggressor' },
  react: 9, stamina: 99, rest: 0, aim: 9, track: 0, burst: 0, pause: 99, missiles: 0, flares: 0,
  lockTime: 9, missileGap: 99, reload: 99, opening: 0, saveAb: 1, evasion: 0, press: 99, patience: 99, reset: 0, standoff: 3000,
  tricks: { break: 1, dive: 0, climb: 0, scissors: 0, overshoot: 0 },
  reward: 0,
};

/** ここに1件足すと、「戦闘」の画面の相手一覧に並ぶ */
export const OPPONENTS: OpponentDef[] = [
  {
    id: 'lark', name: 'ラーク', rank: '訓練生', level: 1,
    desc: '真っすぐ逃げがちで、息切れも早い。背後を取る練習に向く相手。',
    hp: 220, power: 1, agility: 0.82,
    loadout: { engine: 'eng-std', wing: 'wing-std', tank: 'tank-std', livery: 'liv-aggressor' },
    react: 1.0, stamina: 3.4, rest: 2.6, aim: 3, track: 0.5, burst: 0.7, pause: 2.2, missiles: 1, flares: 2,
    lockTime: 1.1, missileGap: 9, reload: 16, opening: 0.55, saveAb: 0.4, evasion: 0.5, press: 3.5, patience: 6, reset: 0.3, standoff: 2300,
    tricks: { break: 5, dive: 2, climb: 1, scissors: 0, overshoot: 0 },
    reward: 900,
  },
  {
    id: 'kestrel', name: 'ケストレル', rank: '飛行隊長', level: 2,
    desc: '双胴の大型機オオワシに乗る。左右の切り返しと急降下で追跡を外し、いったん離れてから、正面でミサイルを撃ってくる。',
    hp: 290, power: 1.35, agility: 1.03,
    loadout: { body: 'body-eagle', engine: 'eng-high', livery: 'liv-crimson' },
    react: 0.5, stamina: 4.6, rest: 2.0, aim: 1.95, track: 0.86, burst: 0.85, pause: 1.6, missiles: 2, flares: 3,
    lockTime: 0.65, missileGap: 6, reload: 16, opening: 0.6, saveAb: 0.6, evasion: 0.78, press: 5, patience: 5, reset: 0.7, standoff: 2900,
    tricks: { break: 3, dive: 3, climb: 2, scissors: 3, overshoot: 1 },
    reward: 1700,
  },
  {
    id: 'raven', name: 'レイヴン', rank: 'エース', level: 3,
    desc: '前進翼のツバメに乗る。わざと減速して追い越させる。速度と高度を無駄にせず、隙は短い。',
    hp: 340, power: 1.2, agility: 1.16,
    loadout: { body: 'body-swallow', engine: 'eng-vec', wing: 'wing-canard', livery: 'liv-night' },
    react: 0.34, stamina: 6, rest: 1.5, aim: 1.8, track: 0.93, burst: 1.1, pause: 1.25, missiles: 3, flares: 4,
    lockTime: 0.55, missileGap: 4.5, reload: 14, opening: 0.7, saveAb: 0.45, evasion: 0.87, press: 6.5, patience: 4, reset: 0.45, standoff: 2700,
    tricks: { break: 2, dive: 2, climb: 3, scissors: 3, overshoot: 4 },
    reward: 3000,
  },
];

const [LARK, KESTREL, RAVEN] = OPPONENTS;

/** 連戦だけに出る相手。動きのくせをはっきり分けてある */
const SWIFT: OpponentDef = {
  ...LARK, id: 'swift', name: 'スイフト', rank: '斥候', level: 1,
  desc: '小さくて速い。すぐに離れてから飛び込んでくるが、当たれば脆い。',
  hp: 150, power: 1.5, agility: 1.06,
  loadout: { body: 'body-swallow', wing: 'wing-slim', livery: 'liv-snow' },
  react: 0.6, stamina: 5, rest: 1.8, aim: 2.6, track: 0.7, burst: 0.5, pause: 1.6, missiles: 0, flares: 2, saveAb: 0.2, evasion: 0.7, press: 2.4, patience: 3, reset: 0.9, standoff: 1900,
  tricks: { break: 2, dive: 4, climb: 2, scissors: 1, overshoot: 0 },
  reward: 1000,
};
const HERON: OpponentDef = {
  ...KESTREL, id: 'heron', name: 'ヘロン', rank: '狙撃手', level: 2,
  desc: '離れたところから、次々にミサイルを撃ってくる。懐へ入られると弱い。',
  hp: 200, power: 1.25, agility: 0.86,
  loadout: { body: 'body-std', tank: 'tank-conformal', livery: 'liv-forest' },
  react: 0.7, stamina: 3.6, rest: 2.6, aim: 3, track: 0.5, burst: 0.4, pause: 3, missiles: 6, flares: 2, lockTime: 0.5, missileGap: 3.2, reload: 7, opening: 1, evasion: 0.6, press: 2.5, patience: 3, reset: 0.9, standoff: 2700,
  tricks: { break: 3, dive: 1, climb: 3, scissors: 0, overshoot: 0 },
  arms: { damage: 26 },
  reward: 1300,
};
const BUZZARD: OpponentDef = {
  ...KESTREL, id: 'buzzard', name: 'バザード', rank: '重装機', level: 2,
  desc: '硬くて遅い。曲がるのは苦手だが、正面に入ると重い弾を浴びせてくる。',
  hp: 430, power: 1.05, agility: 0.74,
  loadout: { body: 'body-eagle', wing: 'wing-armor', engine: 'eng-low', gun: 'gun-heavy', livery: 'liv-navy' },
  react: 0.8, stamina: 5, rest: 2.8, aim: 2, track: 0.75, burst: 1.3, pause: 1.6, missiles: 1, flares: 1, evasion: 0.35, press: 6, patience: 8, reset: 0.15, standoff: 2300,
  tricks: { break: 5, dive: 0, climb: 1, scissors: 0, overshoot: 1 },
  gun: { damage: 4, rate: 14, size: 1, look: { color: 0xff5030, length: 26, width: 1.7 } },
  reward: 1500,
};
const SHRIKE: OpponentDef = {
  ...RAVEN, id: 'shrike', name: 'シュライク', rank: '格闘屋', level: 2,
  desc: 'ミサイルを積まず、機銃だけで食らいつく。後ろに付かれたら、なかなか離れない。',
  hp: 240, power: 1.15, agility: 1.1,
  loadout: { body: 'body-swallow', wing: 'wing-wide', livery: 'liv-crimson' },
  react: 0.45, stamina: 5, rest: 2, aim: 1.9, track: 0.9, burst: 1.2, pause: 0.9, missiles: 0, flares: 3, evasion: 0.75, press: 9, patience: 7, reset: 0.1,
  tricks: { break: 5, dive: 1, climb: 1, scissors: 2, overshoot: 1 },
  reward: 1600,
};
const JAY: OpponentDef = {
  ...RAVEN, id: 'jay', name: 'ジェイ', rank: '曲技飛行士', level: 2,
  desc: '左右の切り返しと急減速で、追う側を惑わせる。フレアも多い。',
  hp: 210, power: 1.1, agility: 1.12,
  loadout: { body: 'body-std', wing: 'wing-canard', engine: 'eng-vec', livery: 'liv-show' },
  react: 0.35, stamina: 7, rest: 2.4, aim: 2.4, track: 0.75, burst: 0.7, pause: 1.8, missiles: 1, flares: 6, evasion: 0.9, press: 3, patience: 5, reset: 0.2,
  tricks: { break: 1, dive: 1, climb: 1, scissors: 5, overshoot: 5 },
  reward: 1500,
};

/** 連戦に出る、ボス以外の相手 */
export const ROSTER: OpponentDef[] = [
  { ...LARK, from: 1 }, { ...SWIFT, from: 1 }, { ...HERON, from: 2 }, { ...BUZZARD, from: 3 }, { ...JAY, from: 4 }, { ...KESTREL, from: 6 }, { ...SHRIKE, from: 7 }, { ...RAVEN, from: 11 },
];

const boss = (o: Partial<OpponentDef> & Pick<OpponentDef, 'id' | 'name' | 'rank' | 'desc' | 'hp' | 'ults'>): OpponentDef => ({
  ...KESTREL, level: 3, react: 0.45, stamina: 6, rest: 2, aim: 2.1, track: 0.85, burst: 0.9, pause: 1.6, missiles: 1, missileGap: 9, evasion: 0.75, reward: 3500, ...o,
});
/** 連戦の5機目、10機目…に出るボス。最後まで倒すと、2種類の ULT を使う強化版が続く */
export const BOSSES: OpponentDef[] = [
  boss({ id: 'osprey', name: 'オスプレイ', rank: '爆撃隊長', desc: '小型ミサイルの雨を降らせる。', hp: 420, power: 1.2, agility: 0.95, loadout: { body: 'body-eagle', livery: 'liv-sunset' }, ults: [FOE_ULTS.barrage] }),
  boss({ id: 'albatross', name: 'アルバトロス', rank: '光線砲の使い手', desc: '機首から、太い光の柱を放つ。', hp: 480, power: 1.25, agility: 0.95, loadout: { body: 'body-eagle', engine: 'eng-high', livery: 'liv-snow' }, ults: [FOE_ULTS.laser] }),
  boss({ id: 'nightjar', name: 'ナイトジャー', rank: '影の狩人', desc: '姿を消し、死角から撃ってくる。', hp: 360, power: 1.2, agility: 1.04, loadout: { body: 'body-swallow', livery: 'liv-night' }, ults: [FOE_ULTS.stealth] }),
  boss({ id: 'falcon', name: 'ファルコン', rank: '瞬足の王', desc: '一瞬で背後へ跳んでくる。', hp: 420, power: 1.2, agility: 1.05, loadout: { body: 'body-std', wing: 'wing-canard', livery: 'liv-aggressor' }, ults: [FOE_ULTS.blink] }),
  boss({ id: 'phoenix', name: 'フェニックス', rank: '不死鳥', desc: '炎の鳥となって突っ込んでくる。', hp: 560, power: 1.35, agility: 1.12, loadout: { body: 'body-swallow', engine: 'eng-vec', livery: 'liv-crimson' }, ults: [FOE_ULTS.bird] }),
];

/** 「戦闘」の画面で選べる相手。先頭は練習用の的 */
export const CHOICES: OpponentDef[] = [TARGET, ...OPPONENTS];

/** 同じ相手を n 機にする。1機のときと同じ強さのままだと手に負えないので、数が増えるほど、1機ずつの耐久と機銃を弱める */
const THIN = [{ hp: 1, gun: 1 }, { hp: 1, gun: 1 }, { hp: 0.7, gun: 0.65 }, { hp: 0.55, gun: 0.5 }];
export const squad = (o: OpponentDef, n: number): OpponentDef[] => {
  const k = THIN[Math.min(n, THIN.length - 1)], one = n < 2 ? o : { ...o, hp: Math.round(o.hp * k.hp), gun: { ...o.gun, damage: (o.gun?.damage ?? ENEMY_GUN.damage) * k.gun } };
  return Array.from({ length: n }, () => one);
};

export const opponentById = (id: string): OpponentDef => CHOICES.find((o) => o.id === id) ?? OPPONENTS[0];
