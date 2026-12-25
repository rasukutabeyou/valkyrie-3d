import { Color } from 'three';
import type { Puff } from '../effects';

/** 光る粒は、中心が4倍に明るく描かれる。黄色く飛ばないよう、暗めの赤橙にしておく */
export const EMBER = new Color(0.62, 0.13, 0.016);
/** 溶岩の煙は、下から照らされて赤茶に見える */
const FOAM = new Color(1, 1, 1), SMOKE = new Color(0.62, 0.4, 0.35);

/** 足もとの面。海か溶岩か。空域を切り替えるたびに World.load が書き換える */
export const surf = {
  lava: false,
  /** 面に残る筋(対艦ミサイルの通ったあと)の色 */
  get line() {
    return this.lava ? EMBER : FOAM;
  },
};

let turn = 0;
/** 面から跳ね上がる粒を、いまの空域に合わせる。海なら白いしぶき、溶岩なら、飛び散る火の粉と赤茶の煙になる。色は渡さなくてよい */
export function splash(p: Omit<Puff, 'color'>): Puff {
  if (!surf.lava) return Object.assign(p, { color: FOAM });
  if (turn++ % 5 < 3) return Object.assign(p, { color: EMBER, glow: 1, size: p.size * (0.1 + Math.random() * 0.16), grow: 0, life: p.life * (0.5 + Math.random() * 0.5), alpha: Math.min(1, p.alpha * 1.5) });
  return Object.assign(p, { color: SMOKE, life: p.life * 1.8, alpha: Math.min(0.85, p.alpha * 1.2) });
}
