/** 飛行中に使う消耗品。 */
export type SupplyId = 'smoke' | 'booster';

export interface SupplyDef {
  id: SupplyId;
  name: string;
  desc: string;
  key: string;
  price: number;
  max: number;
}

export const SUPPLIES: SupplyDef[] = [
  { id: 'smoke', name: '発煙剤', desc: '10秒間、機体の後ろに煙を引く。使用中のゲート通過は報酬2割増し。', key: '1', price: 160, max: 9 },
  { id: 'booster', name: '補助ブースター', desc: 'アフターバーナーの残量を即座に全回復する。', key: '2', price: 300, max: 5 },
];
