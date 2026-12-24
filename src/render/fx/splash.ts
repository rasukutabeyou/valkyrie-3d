import { Color } from 'three';
import type { Puff } from '../effects';

const FOAM = new Color(1, 1, 1), EMBER = new Color(1, 0.36, 0.06), SOOT = new Color(0.1, 0.085, 0.08);

/** 足もとの面。海か溶岩か。空域を切り替えるたびに World.load が書き換える */
export const surf = {
  lava: false,
  /** 面に残る筋(対艦ミサイルの通ったあと)の色 */
  get line() {
    return this.lava ? EMBER : FOAM;
  },
};

let turn = 0;
/** 面から跳ね上がる粒を、いまの空域に合わせる。海なら白いしぶき、溶岩なら火の粉と黒い煙になる。色は渡さなくてよい */
export function splash(p: Omit<Puff, 'color'>): Puff {
  if (!surf.lava) return Object.assign(p, { color: FOAM });
  if (turn++ % 5 < 3) return Object.assign(p, { color: EMBER, glow: 1, size: p.size * 0.42, grow: p.grow * 0.12, life: p.life * 0.85, alpha: Math.min(1, p.alpha * 1.4) });
  return Object.assign(p, { color: SOOT, life: p.life * 1.7, alpha: Math.min(0.85, p.alpha * 1.25) });
}
