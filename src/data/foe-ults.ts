import type { FoeUltSpec } from '../sim/arms';

/**
 * ボスの ULT。自機のものと同じ見た目だが、必ず予告(charge)があり、決まった避け方で外せる強さにしてある。
 * 撃ち終わりには rest 秒だけ動きが鈍るので、避けたあとが攻めどきになる。gap は、次に使うまでの間(秒)
 */
const base = { mod: '', fill: 1, count: 1, extra: 1, size: 0 };

export const FOE_ULTS = {
  // power: 1発の威力  count: 発数  extra: フレアに騙される確率の倍率
  barrage: { ...base, kind: 'barrage', name: '全弾斉射', charge: 1.3, time: 0.9, power: 8, count: 12, size: 9, reach: 2300, extra: 1, color: 0xff8a5a, gap: 11, rest: 3.2, hint: 'フレアか、急旋回で振り切れ' },
  // power: 1秒の威力  size: 光の太さ  extra: 光が追いかけてくる速さ(rad/s)
  laser: { ...base, kind: 'laser', name: '閃光砲', charge: 1.5, time: 1.7, power: 42, size: 6, reach: 2400, extra: 0.16, color: 0xff4a5e, gap: 10, rest: 3.4, hint: '敵の正面から外れろ' },
  // time: 消えている長さ
  stealth: { ...base, kind: 'stealth', name: '幻影', charge: 0.7, time: 4, power: 1, reach: 0, extra: 0, color: 0xa88cff, gap: 14, rest: 2.4, hint: '姿が消える。曲がり続けろ' },
  // reach: 自機の後ろに出る距離  extra: 跳んだあと撃ってくるまでの秒数
  blink: { ...base, kind: 'blink', name: '燕返し', charge: 1, time: 0.2, power: 1, reach: 600, extra: 1.3, color: 0x7ae0ff, gap: 12, rest: 0, hint: '後ろに跳んでくる。急旋回で外せ' },
  // power: 当たったときの損害  size: 当たる半径  reach: 突進の速さ(m/s)  extra: 曲がれる速さ(rad/s)
  bird: { ...base, kind: 'bird', name: '神鳥', charge: 1.4, time: 3.6, power: 45, size: 13, reach: 700, extra: 0.5, color: 0xff6a2a, gap: 10, rest: 4, hint: '引きつけて、急旋回でかわせ' },
} satisfies Record<string, FoeUltSpec>;
