import type { Loadout } from './parts';

/** 防御の手。値は選ばれやすさ */
export type Trick = 'break' | 'scissors' | 'dive' | 'climb' | 'overshoot';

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

/** ここに1件足すと、戦闘準備の相手一覧に並ぶ */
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

/** 戦闘準備で選べる相手。先頭は練習用の的 */
export const CHOICES: OpponentDef[] = [TARGET, ...OPPONENTS];

export const opponentById = (id: string): OpponentDef => CHOICES.find((o) => o.id === id) ?? OPPONENTS[0];
