/**
 * 母艦戦。作戦(OPS)、難しさ(LEVELS)、敵艦の部位(ENEMY_SHIP)。
 * 進み方は src/sim/battle.ts、船の絵は src/render/enemy-ship.ts が受け持つ
 */
export type OpId = 'guard' | 'raid';

export interface OpDef {
  id: OpId;
  name: string;
  desc: string;
  /** 勝つ条件と、負ける条件 */
  win: string;
  lose: string;
}

export const OPS: OpDef[] = [
  { id: 'guard', name: '母艦防衛', desc: '攻撃機は母艦を、護衛機は自機を狙ってきます。対艦ミサイルが来たら、母艦の「迎撃砲座」に着いて撃ち落とします。', win: '3分間、母艦を守りきる', lose: '母艦が沈む' },
  { id: 'raid', name: '敵艦強襲', desc: '敵の母艦へ攻め込みます。近づいたら「旋回射撃」で砲台をすべて壊すと、艦橋の装甲が開きます。', win: '敵艦の艦橋を壊す', lose: '敵艦の大型ミサイルで、母艦が沈む' },
];
export const opById = (id: string): OpDef => OPS.find((o) => o.id === id) ?? OPS[0];

export type LevelId = 1 | 2 | 3;
export const LEVELS: { id: LevelId; name: string }[] = [{ id: 1, name: '標準' }, { id: 2, name: '激戦' }, { id: 3, name: '決戦' }];

/** 出撃できる機体の数と、呼び名 */
export const PLANES = ['1番機', '2番機', '3番機'];

/** 母艦戦での、船の大きさの倍率(絵の寸法に対して)。遠くからでも見つけやすく、低く飛ばなくても部位を狙えるようにする */
export const SCALE = { own: 1.6, foe: 2.2 };

export type PartKind = 'gun' | 'sam' | 'bridge';
export interface ShipPart {
  id: string;
  kind: PartKind;
  name: string;
  /** 部位の中心。船から見た位置(m)で、艦首が -Z、右舷が +X、海面が y=0 */
  at: [number, number, number];
  /** 当たり判定。縦の棒の、半径と、中心から上下の端までの長さ(m) */
  r: number;
  half: number;
}

/** 敵の母艦。砲台(gun と sam)をすべて壊すと、艦橋の装甲が開く。絵は、この位置と大きさに合わせる(戦いでは SCALE.foe 倍になる) */
export const ENEMY_SHIP = {
  /** 船体の半分の長さと幅、甲板の高さ(m) */
  length: 156,
  width: 37,
  deck: 20,
  parts: [
    { id: 'gun-rf', kind: 'gun', name: '対空砲', at: [29, 24, -92], r: 5, half: 2 },
    { id: 'gun-lf', kind: 'gun', name: '対空砲', at: [-28, 24, -72], r: 5, half: 2 },
    { id: 'gun-rb', kind: 'gun', name: '対空砲', at: [30, 24, 88], r: 5, half: 2 },
    { id: 'gun-lb', kind: 'gun', name: '対空砲', at: [-30, 24, 70], r: 5, half: 2 },
    { id: 'sam-f', kind: 'sam', name: '発射機', at: [2, 24, -122], r: 5.5, half: 2 },
    { id: 'sam-b', kind: 'sam', name: '発射機', at: [-8, 24, 128], r: 5.5, half: 2 },
    { id: 'bridge', kind: 'bridge', name: '艦橋', at: [22, 42, 14], r: 10, half: 14 },
  ] as ShipPart[],
};
