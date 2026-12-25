/** 空域の環境。効き目の計算は src/sim/climate.ts が受け持つ */
export type ClimateId = 'calm' | 'cloud' | 'glare' | 'frost' | 'heat';

interface Note {
  /** 出撃画面に出す説明 */
  desc: string;
  /** 気をつけることと、得になること。短い札にする */
  bad?: string;
  good?: string;
}
export interface ClimateDef extends Note {
  id: ClimateId;
  name: string;
  /** コース飛行での説明。敵がいないので、効き目が違う */
  course?: Note;
}

const NONE: Note = { desc: 'コース飛行では、影響はない。' };

export const CLIMATES: Record<ClimateId, ClimateDef> = {
  calm: { id: 'calm', name: '穏やか', desc: '風も雲も弱く、機体への影響はない。' },
  cloud: { id: 'cloud', name: '雲隠れ', desc: '雲の中では、敵も味方も、相手を捕捉できない。追われたら、雲へ飛び込む。', bad: '雲の中では捕捉不可', good: 'ミサイルを振り切れる', course: NONE },
  glare: { id: 'glare', name: '逆光', desc: '低い夕日がまぶしい。太陽を背にして戦うと、敵の捕捉が遅れ、狙いも甘くなる。', bad: '太陽側の敵は捕捉が遅い', good: '太陽を背にする', course: NONE },
  frost: {
    id: 'frost', name: '凍結', desc: '機体に氷が付き、しだいに動きが鈍る。加速すると、エンジンの熱で溶ける。', bad: '氷で動きが鈍る', good: '機銃が熱くなりにくい',
    course: { desc: '機体に氷が付き、しだいに曲がりにくくなる。加速すると、エンジンの熱で溶ける。' },
  },
  heat: {
    id: 'heat', name: '灼熱', desc: '溶岩の熱で、機体が傷んでいく。低く飛ぶほど早い。長引く前に、勝負を決める。', bad: '耐久が減り続ける', good: 'ULT と加速が早くたまる',
    course: { desc: '溶岩の熱で、加速の残りが早く戻る。コース飛行では、機体は傷まない。' },
  },
};
