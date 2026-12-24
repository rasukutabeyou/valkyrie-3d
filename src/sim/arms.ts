/** 武器と ULT の性能の型。具体的な種類は data/guns.ts、data/missiles.ts、data/ults.ts にある */

/** 弾やミサイルの見た目 */
export interface TraceLook {
  color: number;
  /** 光の筋の長さ(m)と、太さの倍率 */
  length: number;
  width: number;
}

export interface GunSpec {
  /** 1秒に弾が出る回数と、1回に出る弾の数 */
  rate: number;
  pellets: number;
  /** 1発の威力 */
  damage: number;
  /** 弾速(m/s) */
  speed: number;
  /** 狙って当てられる距離(m)。弾そのものは、この1.2倍まで届く */
  range: number;
  /** 撃ち続けて過熱するまでの秒数と、冷えきるまでの秒数 */
  hold: number;
  cool: number;
  /** ばらつき(rad) */
  spread: number;
  /** 弾の当たり判定の太さ(半径 m)と、遠くへ飛ぶほど太くなる割合 */
  size: number;
  grow: number;
  /** 照準の補助が弾道を寄せる量の倍率 */
  bend: number;
  /** 当てるほど敵の舵が鈍る。1発あたりの割合(最大 0.35、3秒で戻る) */
  jam?: number;
  /** 砲身が熱いほど威力が上がる。過熱寸前での威力の倍率 */
  temper?: number;
  /** 前から来る敵のミサイルを、撃っている間に自動で落とす */
  flak?: boolean;
  /** 敵に当たっても消えず、突き抜けて後ろの敵にも当たる */
  pierce?: boolean;
  look: TraceLook;
}

export interface MissileSpec {
  /** 積める数、1回に撃つ数、1発が補充されるまでの秒数 */
  count: number;
  salvo: number;
  reload: number;
  damage: number;
  /** 燃焼時間(秒)、加速、最高速、燃え尽きたあとの減速、飛べる時間(秒) */
  burn: number;
  accel: number;
  top: number;
  drag: number;
  life: number;
  /** 曲がれる速さの上限(rad/s)と、目標を見失う角度(rad) */
  turn: number;
  seeker: number;
  /** 比例航法の係数と、舵が効くまでの遅れ(秒)。遅れが長いほど、直前の急な動きに付いてこられない */
  gain: number;
  lag: number;
  /** 発射直後だけは素早く相手へ向き直る(秒) */
  settle: number;
  settleLag: number;
  /** この距離まで近づいたら爆発する(m) */
  fuse: number;
  /** 捕捉にかかる時間の倍率、捕捉できる角度(rad)と距離(m) */
  lock: number;
  cone: number;
  range: number;
  /** フレアに騙される確率の倍率。0 なら効かない */
  decoy: number;
  /** 撃ちどき。届くまでの時間がこの間(秒)なら「捕捉」、外なら「近い」「遠い」 */
  window: [number, number];
  /** nose: 捕捉せずに撃ち、機首の先へ飛んでいく  rear: 後ろの敵だけを捕捉する */
  guide?: 'nose' | 'rear';
  /** 敵の手前で、この数の子弾に分かれる。威力は子弾1つぶん */
  split?: number;
  /** 当てると、敵が息切れする秒数 */
  shake?: number;
  /** 続けて撃てるまでの秒数。書かなければ 1.6 */
  pause?: number;
  look: TraceLook & { scale: number };
}

export type UltKind = 'laser' | 'stealth' | 'bird' | 'emp' | 'bits' | 'blink' | 'barrage' | 'frenzy' | 'chrono' | 'shield' | 'bless' | 'leech' | 'over';

/** ULT 1つぶんの性能。数値の意味は種類ごとに違うので、data/ults.ts の説明を見る */
export interface UltSpec {
  kind: UltKind;
  /** 改造の id(例: laser-sweep) */
  mod: string;
  name: string;
  /** ゲージのたまりやすさの倍率 */
  fill: number;
  /** 発動するまでの溜め(秒)と、効果が続く時間(秒) */
  charge: number;
  time: number;
  /** 威力(合計、または1秒・1つあたり) */
  power: number;
  /** 太さや半径(m) */
  size: number;
  /** 届く距離(m) */
  reach: number;
  /** 数や回数 */
  count: number;
  /** そのほかの効き目 */
  extra: number;
  color: number;
}

/** ボスの ULT。data/foe-ults.ts で決める */
export interface FoeUltSpec extends UltSpec {
  /** 次に使うまでの間と、使ったあとに動きが鈍る時間(秒) */
  gap: number;
  rest: number;
  /** 予告の間に、画面へ出す避け方 */
  hint: string;
}
