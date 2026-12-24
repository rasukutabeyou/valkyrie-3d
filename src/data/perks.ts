import type { Duel } from '../sim/duel';
import type { IconId } from '../ui/icons';

/** 連戦の途中で選べる強化。その連戦の間だけ効く */
export interface Perk {
  id: string;
  name: string;
  desc: string;
  icon: IconId;
  /** 選べる回数 */
  max: number;
  /** 選んだときに、自機へ反映する */
  apply(d: Duel): void;
  /** いま選んでも意味がなければ false */
  fits?(d: Duel): boolean;
}

const heal = (d: Duel, n: number) => { d.player.hp = Math.min(d.player.maxHp, d.player.hp + n); };

export const PERKS: Perk[] = [
  { id: 'repair', name: '応急修理', desc: '耐久が50戻る', icon: 'refill', max: 9, apply: (d) => heal(d, 50), fits: (d) => d.player.hp < d.player.maxHp * 0.75 },
  { id: 'armor', name: '装甲追加', desc: '耐久の上限が25増え、そのぶん直る', icon: 'shield', max: 3, apply: (d) => { d.player.maxHp += 25; heal(d, 25); } },
  { id: 'gun', name: '炸裂弾', desc: '機銃の威力が15%上がる', icon: 'gun', max: 4, apply: (d) => { d.player.might.gun += 0.15; } },
  { id: 'cooler', name: '水冷砲身', desc: '機銃を1.4倍長く撃ち続けられる', icon: 'gun', max: 2, apply: (d) => { d.player.kit.heat /= 1.4; } },
  { id: 'rack', name: '増設ラック', desc: 'ミサイルが1発増え、すべて補充される', icon: 'missile', max: 3, apply: (d) => { const me = d.player; me.missiles = ++me.maxMissiles; } },
  { id: 'warhead', name: '大型弾頭', desc: 'ミサイルの威力が25%上がる', icon: 'missile', max: 3, apply: (d) => { d.player.might.missile += 0.25; } },
  { id: 'seeker', name: '早撃ち', desc: '捕捉と補充が25%早くなる', icon: 'focus', max: 2, apply: (d) => { d.player.kit.lock *= 0.75; d.player.kit.reload *= 0.75; } },
  { id: 'agile', name: '軽量化', desc: '旋回が7%鋭くなる', icon: 'roll', max: 3, apply: (d) => { d.player.craft.spec.pitchRate *= 1.07; } },
  { id: 'burner', name: '大型タンク', desc: 'アフターバーナーが1.4倍長く続く', icon: 'boost', max: 2, apply: (d) => { d.player.craft.spec.abSeconds *= 1.4; } },
  { id: 'flare', name: 'フレア増設', desc: 'フレアが1回増え、すべて補充される', icon: 'flare', max: 3, apply: (d) => { d.player.flares = ++d.player.kit.flares; } },
  { id: 'charge', name: '共鳴炉', desc: 'ULT が25%早くたまる', icon: 'laser', max: 3, apply: (d) => { d.ult.rate *= 1.25; } },
  { id: 'plate', name: '傾斜装甲', desc: '受ける損害が12%減る', icon: 'shield', max: 3, apply: (d) => { d.player.kit.armor *= 0.88; } },
];
