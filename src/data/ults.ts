import type { UltKind, UltSpec } from '../sim/arms';

type Numbers = Omit<UltSpec, 'mod' | 'name' | 'kind'>;
export interface UltMod {
  id: string;
  name: string;
  desc: string;
  price: number;
  /** 標準の数値から変えるところ */
  set?: Partial<Numbers>;
}
export interface UltDef {
  id: string;
  kind: UltKind;
  name: string;
  desc: string;
  price: number;
  base: Numbers;
  /** 先頭が標準(無料) */
  mods: [UltMod, ...UltMod[]];
}

const std = (id: string, desc: string): UltMod => ({ id, name: '標準', desc, price: 0 });

/** ULT(必殺技)。数値の意味は種類ごとに base の上に書く。fill は、ゲージのたまりやすさ(敵を後ろから追う普通の戦いで、1 なら30〜40秒) */
export const ULTS: UltDef[] = [
  {
    // power: 1秒あたりの威力  size: 光の太さ  reach: 射程  extra: 照射中の旋回の倍率
    id: 'ult-laser', kind: 'laser', name: '閃光砲', price: 0,
    desc: '溜めてから、機首の先へ光の柱を放つ。射程が長く、当たれば一気に削れる。撃っている間は曲がりにくい。',
    base: { fill: 1, charge: 0.6, time: 1.6, power: 78, size: 5, reach: 3500, count: 1, extra: 0.5, color: 0x7fe6ff },
    mods: [
      std('laser-std', '1.6秒の照射。'),
      { id: 'laser-sweep', name: '薙ぎ払い', desc: '細くて弱いが、3.6秒も続く。機首を振って当て続ける。', price: 1500, set: { time: 3.6, power: 46, size: 3.4, extra: 0.75, color: 0x9dffb0 } },
      { id: 'laser-flash', name: '一閃', desc: '1秒溜めて、極太の一撃を放つ。外すと次はない。', price: 1800, set: { charge: 1, time: 0.3, power: 430, size: 13, extra: 0.25, color: 0xffb0f0 } },
    ],
  },
  {
    // power: 発動中に与える損害の倍率  extra: 1秒あたりに直る耐久
    id: 'ult-stealth', kind: 'stealth', name: '幻影', price: 2600,
    desc: '姿を消す。敵の弾もミサイルもすり抜け、敵はこちらを見失う。その間も攻撃できる。',
    base: { fill: 0.85, charge: 0, time: 5, power: 1, size: 0, reach: 0, count: 1, extra: 0, color: 0x8ff5ff },
    mods: [
      std('stealth-std', '5秒間、完全に見えなくなる。'),
      { id: 'stealth-ambush', name: '奇襲', desc: '4秒に縮むが、消えている間に与える損害が1.7倍になる。', price: 1800, set: { time: 4, power: 1.7, color: 0xff9ad8 } },
      { id: 'stealth-mend', name: '潜伏修復', desc: '4.5秒に縮むが、消えている間、機体が1秒に3ずつ直る。', price: 1600, set: { time: 4.5, extra: 3, color: 0xa8ffb8 } },
    ],
  },
  {
    // power: 体当たりの威力  size: 当たる半径  reach: 突進の速さ(m/s)  count: 突進の回数  extra: 敵へ曲がる速さ(rad/s)
    id: 'ult-bird', kind: 'bird', name: '神鳥', price: 3000,
    desc: '炎の鳥になって敵へ突っ込む。突進中は無敵。当たれば大きく削り、敵の動きも止まる。外すと、しばらく失速する。',
    base: { fill: 1.15, charge: 0.35, time: 2.2, power: 140, size: 18, reach: 820, count: 1, extra: 1.9, color: 0xff8a2a },
    mods: [
      std('bird-std', '1度の突進に賭ける。'),
      { id: 'bird-blaze', name: '爆炎', desc: '威力は落ちるが、かすめるだけで炎に巻き込む。', price: 1700, set: { power: 105, size: 58, color: 0xff5030 } },
      { id: 'bird-twin', name: '二度突き', desc: '貫いたら舞い上がり、もう一度襲いかかる。1回ごとの威力は控えめ。', price: 2000, set: { time: 2, power: 90, count: 2, color: 0xffd040 } },
    ],
  },
  {
    // power: 1秒あたりの損害  reach: 届く半径  extra: 敵に残る舵の効き
    id: 'ult-emp', kind: 'emp', name: '麻痺網', price: 2800,
    desc: '電磁波の輪を広げる。届いた敵は舵がほとんど効かず、武器もフレアも使えなくなる。',
    base: { fill: 0.9, charge: 0.25, time: 4.6, power: 0, size: 0, reach: 1500, count: 1, extra: 0.2, color: 0x7ab8ff },
    mods: [
      std('emp-std', '1500m以内の敵を4.6秒間しびれさせる。'),
      { id: 'emp-wide', name: '広域', desc: '3200mまで届くが、効くのは3.2秒。', price: 1500, set: { time: 3.2, reach: 3200, color: 0x9ae0ff } },
      { id: 'emp-over', name: '過負荷', desc: 'しびれている間、敵の機体が焼けていく。', price: 1900, set: { time: 4, power: 10, reach: 1300, color: 0xc89aff } },
    ],
  },
  {
    // power: 1機が1秒に与える損害  count: 機数  extra: 0 攻撃 / 1 護衛 / 2 特攻
    id: 'ult-bits', kind: 'bits', name: '子機', price: 3200,
    desc: '6機の小型ドローンを放つ。敵のまわりを飛び回り、光線で勝手に攻撃してくれる。',
    base: { fill: 1, charge: 0, time: 11, power: 1.9, size: 0, reach: 1800, count: 6, extra: 0, color: 0x6affd0 },
    mods: [
      std('bits-std', '11秒間、敵を追って撃ち続ける。'),
      { id: 'bits-guard', name: '護衛', desc: '自機のまわりに残り、飛んでくるミサイルを撃ち落とす。攻撃は控えめ。', price: 1600, set: { time: 15, power: 1.3, extra: 1, color: 0x8ac8ff } },
      { id: 'bits-ram', name: '特攻', desc: '次々と体当たりして爆発する。1機ごとに22の損害。', price: 1800, set: { time: 8, power: 22, extra: 2, color: 0xffa04a } },
    ],
  },
  {
    // power: 発動後に与える損害の倍率  time: その倍率が続く時間  reach: 敵の後ろに出る距離  count: 跳べる回数  extra: 敵がひるむ秒数
    id: 'ult-blink', kind: 'blink', name: '燕返し', price: 2700,
    desc: '一瞬で敵の背後へ跳ぶ。跳んだ直後は砲身が冷え、ミサイルの捕捉も済んでいる。',
    base: { fill: 0.85, charge: 0.12, time: 3, power: 1.25, size: 0, reach: 460, count: 1, extra: 0.25, color: 0xb8c8ff },
    mods: [
      std('blink-std', '跳んでから3秒間、与える損害が1.25倍。'),
      { id: 'blink-stun', name: '虚を突く', desc: 'より近くへ跳び、敵が1.3秒ひるむ。損害は増えない。', price: 1600, set: { power: 1, reach: 300, extra: 1.3, color: 0xffe08a } },
      { id: 'blink-twice', name: '二段', desc: '8秒以内なら、もう一度跳べる。', price: 2000, set: { time: 8, power: 1, count: 2, extra: 0.15, color: 0x9affc8 } },
    ],
  },
  {
    // power: 1発の威力  count: 発数  extra: フレアに騙される確率の倍率
    id: 'ult-barrage', kind: 'barrage', name: '全弾斉射', price: 3000,
    desc: '小型ミサイルを一斉に放つ。煙の尾を引いて四方から敵へ群がる。ミサイルの残りとは関係なく撃てる。',
    base: { fill: 1, charge: 0.2, time: 0.9, power: 17, size: 10, reach: 3000, count: 12, extra: 0.8, color: 0xffd9a0 },
    mods: [
      std('barrage-std', '12発を続けざまに撃つ。'),
      { id: 'barrage-storm', name: '嵐', desc: '26発の弾幕。1発は軽く、フレアに弱い。', price: 1800, set: { time: 1.6, power: 9, count: 26, extra: 1.2, color: 0xffb0c8 } },
      { id: 'barrage-keen', name: '見切り', desc: '8発だけだが、フレアに惑わされない。', price: 1700, set: { power: 21, count: 8, extra: 0, color: 0xc2ff8a } },
    ],
  },
  {
    // power: 威力の倍率  size: 連射の倍率  extra: 発動中の旋回の倍率
    id: 'ult-frenzy', kind: 'frenzy', name: '狂い咲き', price: 2500,
    desc: '砲身の限界を外す。機銃が過熱せず、連射も照準の補助も最大になり、よく曲がる。終わると、しばらく撃てない。',
    base: { fill: 1.2, charge: 0, time: 7, power: 1.2, size: 1.6, reach: 0, count: 1, extra: 1.12, color: 0xff6a5a },
    mods: [
      std('frenzy-std', '7秒間、1.6倍の速さで撃ち続ける。'),
      { id: 'frenzy-long', name: '長丁場', desc: '11秒続く。連射は1.35倍まで。', price: 1500, set: { time: 11, power: 1, size: 1.35, color: 0xffa05a } },
      { id: 'frenzy-focus', name: '一点集中', desc: '4.5秒だけ、威力が1.8倍になる。', price: 1800, set: { time: 4.5, power: 1.8, size: 1.5, extra: 1.18, color: 0xff4a90 } },
    ],
  },
  {
    // extra: 自分以外の時間の進み方
    id: 'ult-chrono', kind: 'chrono', name: '刻止め', price: 3200,
    desc: 'まわりの時間を遅くする。自分の狙いと射撃だけは速いままなので、落ち着いて当てられる。',
    base: { fill: 1, charge: 0, time: 5, power: 1, size: 0, reach: 0, count: 1, extra: 0.35, color: 0xd0c0ff },
    mods: [
      std('chrono-std', '5秒間、まわりが約3分の1の速さになる。'),
      { id: 'chrono-stop', name: '静止', desc: '3秒だけ、敵がほぼ止まる。', price: 2000, set: { time: 3, extra: 0.06, color: 0xffffff } },
      { id: 'chrono-long', name: '長い一瞬', desc: '9秒続くが、遅くなるのは6割まで。', price: 1600, set: { time: 9, extra: 0.6, color: 0xb0ffe8 } },
    ],
  },
];

export const ultById = (id: string): UltDef => ULTS.find((u) => u.id === id) ?? ULTS[0];

/** ULT と改造を合わせた性能。その ULT のものでない改造を渡すと、標準の改造になる */
export function ultSpec(id: string, modId: string): UltSpec {
  const u = ultById(id), m = u.mods.find((x) => x.id === modId) ?? u.mods[0];
  return { ...u.base, ...m.set, kind: u.kind, mod: m.id, name: u.name };
}
