import type { MissileSpec } from '../sim/arms';

/** 自機の標準ミサイル。当たる間合いで捕捉していれば旋回する相手にも当たりやすく、外されるのは主にフレア */
export const STD_MISSILE: MissileSpec = {
  count: 4, salvo: 1, reload: 24, damage: 50,
  burn: 0.95, accel: 620, top: 900, drag: 58, life: 5.6,
  turn: 1.9, seeker: 1.15, gain: 3.8, lag: 0.12, settle: 0.8, settleLag: 0.12, fuse: 12,
  lock: 1, cone: 0.38, range: 3400, decoy: 1, window: [0.8, 2.8],
  look: { color: 0xffffff, length: 11, width: 1, scale: 1 },
};

/** 敵のミサイル。よい間合いの急旋回で外せる(遅すぎると当たる)値にしてある */
export const ENEMY_MISSILE: MissileSpec = { ...STD_MISSILE, damage: 32, top: 830, turn: 1.2, gain: 3, lag: 0.45 };

/** 超化の「流星」の間だけ撃つミサイル。どこを向いていても捕捉が済んでいて、続けざまに撃てる。弾数は ULT の count */
export const METEOR: MissileSpec = {
  ...STD_MISSILE, salvo: 2, reload: 99, damage: 18, pause: 0.42, burn: 1.5, accel: 760, top: 1050, turn: 3.1, gain: 4.2, lag: 0.08, seeker: 3.2, fuse: 15, life: 5, settle: 0.4, settleLag: 0.2,
  lock: 0, cone: 3.2, range: 3200, decoy: 0.45, window: [0, 9], look: { color: 0xffb03a, length: 26, width: 1.7, scale: 0.8 },
};

/** ミサイル。1つ足すときは parts.ts にも同じ id で名前と値段を書く */
export const MISSILES: Record<string, MissileSpec> = {
  'msl-std': STD_MISSILE,
  // 小蜂: 2発ずつ飛ぶ小型。捕捉も補充も早いが、フレアに弱い
  'msl-bee': { ...STD_MISSILE, count: 8, salvo: 2, reload: 11, damage: 26, lock: 0.65, decoy: 1.4, fuse: 10, look: { color: 0xffe27a, length: 7, width: 0.8, scale: 0.65 } },
  // 大鉈: 重い一発。曲がるのは苦手
  'msl-axe': { ...STD_MISSILE, count: 2, reload: 36, damage: 110, top: 1150, accel: 760, turn: 1.25, lock: 1.4, fuse: 16, window: [0.9, 3.2], look: { color: 0xff9a6a, length: 17, width: 1.6, scale: 1.7 } },
  // 燕: 近距離で食いつく
  'msl-swallow': { ...STD_MISSILE, count: 3, reload: 18, damage: 44, turn: 3.2, gain: 4.6, lag: 0.07, seeker: 1.6, life: 2.6, range: 1700, cone: 0.6, window: [0.35, 1.7], look: { color: 0x9fe8ff, length: 9, width: 0.9, scale: 0.85 } },
  // 花火: 手前で6つに分かれる
  'msl-flower': { ...STD_MISSILE, count: 3, reload: 25, damage: 17, split: 6, look: { color: 0xff8ad0, length: 11, width: 1.2, scale: 1.15 } },
  // 見切り弾: フレアが効かない
  'msl-keen': { ...STD_MISSILE, count: 3, reload: 26, damage: 40, turn: 1.6, decoy: 0, look: { color: 0xc2ff8a, length: 11, width: 1, scale: 1 } },
  // 手綱: 捕捉せずに撃ち、機首で操る
  'msl-rein': { ...STD_MISSILE, count: 3, reload: 22, damage: 66, turn: 2.4, lag: 0.08, life: 6, top: 820, guide: 'nose', decoy: 0, fuse: 14, window: [0, 9], look: { color: 0xffc04a, length: 13, width: 1.2, scale: 1.1 } },
  // 残り火: 後ろの敵へ撃つ
  'msl-ember': { ...STD_MISSILE, count: 4, reload: 20, damage: 48, turn: 3, gain: 4.4, lag: 0.08, seeker: 3.2, cone: 1.3, range: 2200, lock: 0.8, guide: 'rear', window: [0.4, 2.6], look: { color: 0xff6a4a, length: 10, width: 1, scale: 0.95 } },
  // ゆさぶり: 当てると敵が息切れする
  'msl-shake': { ...STD_MISSILE, damage: 20, shake: 3.2, reload: 20, look: { color: 0x8ab4ff, length: 11, width: 1, scale: 1 } },
};
