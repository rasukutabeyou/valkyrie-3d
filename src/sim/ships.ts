import { Vector3 } from 'three';
import { ENEMY_SHIP, SCALE } from '../data/fleet';
import { scaleHull, type Hull } from './hull';
import type { Deck } from './terrain';

/** 母艦戦の、2隻の船の置き場所と当たり判定 */

const V = (x: number, y: number, z: number) => new Vector3(x, y, z);
const grown = (d: Deck, k: number): Deck => ({ ...d, w: d.w * k, l: d.l * k, h: d.h * k, tower: d.tower.map((v) => v * k) as Deck['tower'], towerH: d.towerH * k });

/** 味方の母艦。艦首が -Z を向いて、原点に停泊している */
export const OWN_HULL: Hull = scaleHull({ bars: [{ a: V(0, -4, -138), b: V(0, -4, 138), r: 19 }, { a: V(29, 16, 12), b: V(29, 16, 44), r: 8 }], reach: 160 }, SCALE.own);
export const OWN_DECK = grown({ x: 0, z: 0, heading: 0, w: 36, l: 158, h: 19.5, tower: [21, 37, 5, 61], towerH: 52 }, SCALE.own);

/** 敵艦の置き場所と、まわりの島を取り除く広さ(m)。旋回しながら撃てるだけ空ける */
export const SEAT = { x: 300, z: -5700, heading: 1.2 };
export const CLEAR = 1250;
export const FOE_DECK = grown({ ...SEAT, w: ENEMY_SHIP.width, l: ENEMY_SHIP.length, h: ENEMY_SHIP.deck, tower: [13, 31, -1, 29], towerH: 55 }, SCALE.foe);
