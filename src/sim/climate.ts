import { Vector3 } from 'three';
import { CLIMATES, type ClimateId } from '../data/climate';
import type { StageDef } from '../data/stages';
import type { Aircraft } from './aircraft';
import type { Fighter } from './fighter';
import { clamp, damp, lerp, smoothstep } from './noise';
import { readNoise } from './noise-map';

/** 凍結。build: 氷が付ききるまで(秒)  boost / gun: 加速と射撃で溶けきるまで(秒)  turn / lock: 付ききったときの、旋回と捕捉の鈍り  cool: 機銃の熱くなりやすさ  foe: 敵の動きの鈍り */
const FROST = { build: 17, boost: 4.5, gun: 24, turn: 0.26, lock: 0.5, cool: 0.8, foe: 0.95 };
/** 灼熱。near / far: 1秒に減る耐久の割合(低いとき、高いとき)と、その高さ(m)  floor: これより下へは減らない  ab / ult: 加速のタンクと ULT のたまる速さ */
const HEAT = { near: 0.0085, far: 0.0028, low: 160, high: 1100, floor: 0.25, ab: 1.5, ult: 1.35 };
/** 雲隠れ。これより濃い所を、雲の中とみなす */
const CLOUD = 0.36;
/** 逆光。太陽からの角度(rad)。inner より内側で、効き目が最大になる。lock / aim: 捕捉の遅れと、狙いの甘さ */
const GLARE = { inner: 0.3, outer: 0.62, lock: 0.55, aim: 1.2 };

const v = new Vector3();

/** 空域の環境が、機体と戦いに及ぼす影響。1回の出撃に1つ */
export class Climate {
  /** 計器に出す強さ 0..1。frost: 付いた氷  heat: 受けている熱  cloud: 自機が雲の中にいる  glare: 太陽を背にしている */
  level = 0;
  /** glare: 狙っている敵が、太陽の側にいる 0..1 */
  blind = 0;
  /** 自機の旋回の倍率 */
  turn = 1;
  /** 雲の流れの時計(秒)。描いている雲とそろえるため、画面から渡す */
  clock = 0;
  readonly def;
  private readonly sun = new Vector3();
  private readonly cloud;

  constructor(readonly id: ClimateId, stage: Pick<StageDef, 'sun' | 'cloud'>) {
    this.def = CLIMATES[id];
    this.cloud = stage.cloud;
    const az = (stage.sun.azimuth * Math.PI) / 180, el = (stage.sun.elevation * Math.PI) / 180;
    this.sun.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
  }

  /** 自機への影響を1歩進める。me は、空中戦のときだけ。foe は、狙っている敵 */
  step(c: Aircraft, me: Fighter | null, foe: Fighter | null, dt: number) {
    const safe = me?.sheltered ?? false;
    if (this.id === 'frost') {
      const melt = c.boosting ? 1 / FROST.boost : me?.firing ? 1 / FROST.gun : 0;
      this.level = clamp(this.level + (safe ? -2 : melt ? -melt : 1 / FROST.build) * dt, 0, 1);
      this.turn = 1 - FROST.turn * this.level;
      if (me) me.chill = FROST.cool;
    } else if (this.id === 'heat') {
      const k = smoothstep(HEAT.high, HEAT.low, c.pos.y);
      this.level += ((safe ? 0 : 0.35 + 0.65 * k) - this.level) * damp(4, dt);
      c.abRate = HEAT.ab;
      if (me?.alive && !safe && me.grace <= 0) me.hp = Math.max(Math.min(me.hp, me.maxHp * HEAT.floor), me.hp - me.maxHp * lerp(HEAT.far, HEAT.near, k) * dt);
    } else if (this.id === 'cloud') this.level += ((this.inside(c.pos) ? 1 : 0) - this.level) * damp(8, dt);
    else if (this.id === 'glare' && me && foe) {
      this.level = this.sunward(foe, me);
      this.blind = this.sunward(me, foe);
    }
  }

  /** 太陽がまぶしくて、from の to への狙いが甘くなる割合 */
  dazzle(from: Fighter, to: Fighter) {
    return this.id === 'glare' ? GLARE.aim * this.sunward(from, to) : 0;
  }

  /** ULT ゲージのたまる速さの倍率 */
  get haste() {
    return this.id === 'heat' ? HEAT.ult : 1;
  }
  /** 敵の動きの倍率 */
  get foe() {
    return this.id === 'frost' ? FROST.foe : 1;
  }

  /** from が to を捕捉する速さの倍率。0 なら捕捉できない */
  lock(from: Fighter, to: Fighter) {
    if (this.id === 'cloud') return this.hides(from, to) ? 0 : 1;
    if (this.id === 'glare') return 1 - GLARE.lock * this.sunward(from, to);
    return this.id === 'frost' && from.side === 'player' ? 1 / (1 + FROST.lock * this.level) : 1;
  }
  /** 雲に隠れて、互いに捕捉できないか */
  hides(from: Fighter, to: Fighter) {
    return this.id === 'cloud' && (this.inside(from.craft.pos) || this.inside(to.craft.pos));
  }

  /** from から見て、to が太陽のそばにいるか 0..1 */
  private sunward(from: Fighter, to: Fighter) {
    return smoothstep(GLARE.outer, GLARE.inner, v.subVectors(to.craft.pos, from.nose.pos).angleTo(this.sun));
  }

  /** 雲の中か。render/atmosphere.ts と clouds.ts の、雲の濃さの式の大づかみなところに合わせてある */
  inside(p: Vector3) {
    const { coverage, base, top } = this.cloud, h = (p.y - base) / (top - base);
    if (h < 0 || h > 1) return false;
    const x = p.x + this.clock * 6, z = p.z + this.clock * 2, n = readNoise(x / 9200, z / 9200, 0) * 0.68 + readNoise(x / 3100 + 0.37, z / 3100 + 0.37, 3) * 0.32;
    const t = lerp(0.72, 0.3, coverage), cover = smoothstep(t, t + 0.25, n), tall = lerp(0.12, 1, cover * cover);
    return cover ** 0.7 * smoothstep(0, 0.06, h) * (1 - smoothstep(tall * 0.25, tall, h)) > CLOUD;
  }
}
