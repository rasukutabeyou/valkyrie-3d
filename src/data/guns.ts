import type { GunSpec } from '../sim/arms';

export const STD_GUN: GunSpec = {
  rate: 20, pellets: 1, damage: 2.6, speed: 3000, range: 1000, hold: 2.8, cool: 2.2, spread: 0.0035, size: 2.5, grow: 0.004, bend: 1,
  look: { color: 0xffb648, length: 42, width: 1 },
};

/** 敵の機銃。見てから旋回すれば外せるよう、弾を遅くしてある。判定も見た目どおりに細い */
export const ENEMY_GUN: GunSpec = { ...STD_GUN, damage: 2.8, speed: 1050, size: 0.6, grow: 0, bend: 0, look: { color: 0xff6a3a, length: 20, width: 1 } };

/** 母艦の迎撃砲座。2門で、遠くの対艦ミサイルを狙い撃つ */
export const TURRET_GUN: GunSpec = { ...STD_GUN, rate: 20, damage: 2.2, speed: 2400, range: 1500, hold: 3.2, cool: 2.6, spread: 0.005, size: 2, grow: 0.002, look: { color: 0xffd27a, length: 60, width: 1.5 } };

/** 超化の「光弾」の間だけ撃つ、光の弾。速くて遠くまで届き、熱くならず、敵を突き抜ける */
export const RAY_GUN: GunSpec = {
  rate: 12, pellets: 1, damage: 5.4, speed: 5200, range: 1900, hold: 30, cool: 1, spread: 0.0012, size: 3.2, grow: 0.004, bend: 1.2, pierce: true,
  look: { color: 0xa8f4ff, length: 130, width: 1.9 },
};

/** 機関銃。1つ足すときは parts.ts にも同じ id で名前と値段を書く */
export const GUNS: Record<string, GunSpec> = {
  'gun-std': STD_GUN,
  // 連射砲: 数で当てる。射程が短く、すぐ熱くなる
  'gun-rapid': { ...STD_GUN, rate: 32, damage: 1.9, range: 820, hold: 2.1, spread: 0.009, look: { color: 0xffe08a, length: 30, width: 0.8 } },
  // 重機関砲: 遅くて太い、重い一発
  'gun-heavy': { ...STD_GUN, rate: 9, damage: 6.4, speed: 2100, range: 900, hold: 3.4, size: 4.2, look: { color: 0xff7a3c, length: 34, width: 1.9 } },
  // 散弾砲: 懐に飛び込む
  'gun-shot': { ...STD_GUN, rate: 3, pellets: 8, damage: 2.5, speed: 2400, range: 460, hold: 3, spread: 0.062, size: 2.2, bend: 0.5, look: { color: 0xffd05a, length: 20, width: 0.9 } },
  // 長砲身: 遠くから刺す
  'gun-long': { ...STD_GUN, rate: 5, damage: 10.5, speed: 6500, range: 1700, hold: 2.6, cool: 2.8, spread: 0.0012, size: 1.6, grow: 0.0025, bend: 0.8, look: { color: 0x9fe8ff, length: 95, width: 1.1 } },
  // 撹乱弾: 当てるほど敵の舵が鈍る
  'gun-jam': { ...STD_GUN, damage: 1.8, jam: 0.012, look: { color: 0x7dffb2, length: 38, width: 1 } },
  // 焼入れ弾: 過熱寸前がいちばん強い
  'gun-temper': { ...STD_GUN, damage: 1.7, temper: 2.7, cool: 4.4, look: { color: 0xff5030, length: 40, width: 1.1 } },
  // 防空砲: ミサイルを撃ち落とす
  'gun-flak': { ...STD_GUN, rate: 22, damage: 1.9, hold: 3.2, spread: 0.007, flak: true, look: { color: 0xfff2c0, length: 26, width: 0.9 } },
  // 吸着弾: 照準の補助がよく効く
  'gun-sticky': { ...STD_GUN, damage: 2, speed: 2300, range: 850, bend: 2.4, look: { color: 0xd9a0ff, length: 36, width: 1 } },
};
