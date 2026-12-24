/** 空域の環境。効き目の計算は src/sim/climate.ts が受け持つ */
export type ClimateId = 'calm' | 'cloud' | 'glare' | 'frost' | 'heat';

export interface ClimateDef {
  id: ClimateId;
  name: string;
  /** 出撃画面に出す説明 */
  desc: string;
  /** 気をつけることと、得になること。短い札にする */
  bad?: string;
  good?: string;
}

export const CLIMATES: Record<ClimateId, ClimateDef> = {
  calm: { id: 'calm', name: '穏やか', desc: '風も雲も弱く、機体への影響はない。' },
  cloud: { id: 'cloud', name: '雲隠れ', desc: '雲の中では、敵も味方も相手を捕捉できない。追われたら、雲へ飛び込んで振り切れる。', bad: '雲中は捕捉不可', good: '雲でミサイルを振り切る' },
  glare: { id: 'glare', name: '逆光', desc: '低い夕日がまぶしい。太陽を背にして戦うと、敵は捕捉に手間取り、狙いも甘くなる。', bad: '太陽の側の敵は捕捉が遅い', good: '太陽を背にすると有利' },
  frost: { id: 'frost', name: '凍結', desc: '機体に氷が付き、しだいに動きが鈍る。加速の熱で溶ける。冷気のおかげで、機銃は熱くなりにくい。', bad: '氷で動きが鈍る', good: '機銃が熱くなりにくい' },
  heat: { id: 'heat', name: '灼熱', desc: '溶岩の熱で、機体が少しずつ傷む。低く飛ぶほど早い。そのかわり、熱が ULT と加速のタンクを早く満たす。', bad: '耐久がじわじわ減る', good: 'ULT と加速が早くたまる' },
};
