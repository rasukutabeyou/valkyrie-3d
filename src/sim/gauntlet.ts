import { BOSSES, ROSTER, type OpponentDef } from '../data/opponents';
import { ENEMY_GUN } from '../data/guns';
import { PERKS, type Perk } from '../data/perks';
import type { Duel, DownBy, DuelEvent } from './duel';
import { rng } from './noise';

/** 何機ごとにボスが出て、何機ごとに強化を選ぶか */
export const EVERY = { boss: 5, perk: 3 };
/** 連戦では、出会うまでを短くする(m) */
export const RUN_MEET = 3600;
/** 敵が墜ちてから、次の敵が現れるまで(秒) */
const GAP = 2.4;
/** 1機倒すごとに戻るもの。ボスを倒すと、耐久は多めに戻る */
const REWARD = { hp: 10, bossHp: 40, missiles: 2, flares: 1, ult: 0.15 };
/** 倍率の上がり方と、受けた損害1ごとの下がり方 */
const MULT = { kill: 0.05, fast: 0.05, clean: 0.1, ult: 0.05, hurt: 0.008, max: 5 };
/** これより早く倒すと「速攻」(秒)。ボスは2倍 */
const FAST = 22;
/** 稼いだ報酬のうち、所持金になる割合 */
const PAY = 0.4;

export type RunEvent =
  /** tags は、倍率を上げた理由 */
  | { type: 'kill'; name: string; boss: boolean; points: number; tags: string[]; by: DownBy }
  /** 強化を選ぶ番。choose() を呼ぶまで、次の敵は出ない */
  | { type: 'choose'; perks: Perk[] }
  | { type: 'next'; n: number; boss: boolean };

export interface RunResult {
  score: number;
  kills: number;
  bosses: number;
  mult: number;
  /** 最後に戦っていた相手 */
  last: string;
  perks: { name: string; count: number }[];
  time: number;
  best: number;
  newBest: boolean;
}

/** 連戦の進行。次に出す敵、得点と倍率、強化を受け持つ。戦いそのものは Duel が進める */
export class Gauntlet {
  /** いま戦っているのが何機目か */
  n = 1;
  score = 0;
  kills = 0;
  bosses = 0;
  mult = 1;
  /** 倒した相手の報酬の合計 */
  earned = 0;
  choices: Perk[] | null = null;
  readonly taken = new Map<string, number>();
  private foe: OpponentDef;
  private wait = 0;
  private counted = false;
  /** 今の相手と戦い始めたときの、時間と受けた損害 */
  private since = { time: 0, taken: 0 };
  private readonly rand: () => number;

  constructor(seed = Math.floor(Math.random() * 1e9)) {
    this.rand = rng(seed + 77);
    this.foe = this.pick();
  }

  get first() {
    return this.foe;
  }
  get boss() {
    return this.n % EVERY.boss === 0;
  }
  /** 出てくることのある相手すべて。形と塗装を、先に用意しておくのに使う */
  static get cast() {
    return [...ROSTER, ...BOSSES];
  }

  /** n 機目の相手。先へ進むほど、少しずつ硬く、鋭くなる */
  private pick(): OpponentDef {
    const { n } = this, up = n - 1;
    if (this.boss) {
      const i = n / EVERY.boss - 1, lap = Math.floor(i / BOSSES.length), o = BOSSES[i % BOSSES.length];
      if (!lap) return o;
      // 2巡目からは、次のボスの ULT も使う
      const other = BOSSES[(i + 1) % BOSSES.length];
      return { ...o, name: `${o.name}改`, hp: Math.round(o.hp * (1 + 0.35 * lap)), power: o.power * 1.05, agility: o.agility * 1.04, ults: [...o.ults!, ...other.ults!], reward: Math.round(o.reward * (1 + 0.5 * lap)) };
    }
    const can = ROSTER.filter((o) => o.from! <= n && o.id !== this.foe?.id);
    // 出てくるようになったばかりの相手ほど、選ばれやすい
    const w = can.map((o) => 1 / (1 + (n - o.from!) * 0.18));
    let r = this.rand() * w.reduce((a, b) => a + b, 0), o = can[can.length - 1];
    for (let i = 0; i < can.length; i++) if ((r -= w[i]) <= 0) {
      o = can[i];
      break;
    }
    const hard = Math.min(1, up / 18);
    return {
      ...o, hp: Math.round(o.hp * (0.75 + 0.03 * up)), power: o.power * (1 + 0.12 * hard), agility: o.agility * (0.97 + 0.13 * hard),
      react: o.react * (1.1 - 0.4 * hard), aim: o.aim * (1.15 - 0.45 * hard), pause: o.pause * (1.1 - 0.4 * hard), stamina: o.stamina * (0.95 + 0.35 * hard),
      gun: { ...o.gun, damage: (o.gun?.damage ?? ENEMY_GUN.damage) * (0.95 + 0.4 * hard) }, reward: Math.round((o.reward * (1 + 0.05 * up)) / 10) * 10,
    };
  }

  step(d: Duel, dt: number, events: DuelEvent[]): RunEvent[] {
    if (!d.player.alive || d.outcome === 'lose') return [];
    const out: RunEvent[] = [];
    if (d.outcome === 'win' && !this.counted) this.count(d, out);
    if (!d.down) return out;
    if (this.choices) return out;
    if (this.wait === 0) {
      this.wait = GAP;
      this.restore(d, events);
      if (this.kills % EVERY.perk === 0) {
        this.choices = this.deal(d);
        out.push({ type: 'choose', perks: this.choices });
      }
      return out;
    }
    if ((this.wait -= dt) > 0) return out;
    this.wait = 0;
    this.counted = false;
    this.n++;
    this.foe = this.pick();
    this.since = { time: d.time, taken: d.taken };
    out.push({ type: 'next', n: this.n, boss: this.boss });
    d.next(this.foe, events);
    return out;
  }

  /** 受けた損害のぶん、いまの倍率がどれだけ下がるか */
  hurt(d: Duel) {
    return (d.taken - this.since.taken) * MULT.hurt;
  }
  /** 画面に出す、いまの倍率 */
  shown(d: Duel) {
    return this.counted ? this.mult : Math.max(1, this.mult - this.hurt(d));
  }

  private count(d: Duel, out: RunEvent[]) {
    this.counted = true;
    const tags: string[] = [], boss = this.boss, lost = this.hurt(d);
    let up = MULT.kill;
    if (d.time - this.since.time < FAST * (boss ? 2 : 1)) up += MULT.fast, tags.push('速攻');
    if (lost === 0) up += MULT.clean, tags.push('無傷');
    if (d.by === 'ult') up += MULT.ult, tags.push('ULT でとどめ');
    this.mult = Math.round(Math.min(MULT.max, Math.max(1, this.mult - lost) + up) * 100) / 100;
    const points = Math.round((this.foe.reward * this.mult) / 10) * 10;
    this.score += points;
    this.earned += this.foe.reward;
    this.kills++;
    if (boss) this.bosses++;
    out.push({ type: 'kill', name: this.foe.name, boss, points, tags, by: d.by });
  }

  private restore(d: Duel, events: DuelEvent[]) {
    const me = d.player;
    me.hp = Math.min(me.maxHp, me.hp + (this.boss ? REWARD.bossHp : REWARD.hp));
    me.missiles = Math.min(me.maxMissiles, me.missiles + REWARD.missiles);
    me.flares = Math.min(me.kit.flares, me.flares + REWARD.flares);
    // ULT の途中で倒したら、使い残しの半分も戻す
    d.ult.gift(REWARD.ult + d.ult.spare * 0.5, events);
    d.ult.spare = 0;
  }

  /** 強化を3つ配る。同じものは出さず、もう選べないものは除く */
  private deal(d: Duel) {
    const can = PERKS.filter((p) => (this.taken.get(p.id) ?? 0) < p.max && (p.fits?.(d) ?? true)), out: Perk[] = [];
    while (out.length < 3 && can.length) out.push(...can.splice(Math.floor(this.rand() * can.length), 1));
    return out;
  }

  choose(i: number, d: Duel) {
    const p = this.choices?.[i];
    if (!p) return null;
    p.apply(d);
    this.taken.set(p.id, (this.taken.get(p.id) ?? 0) + 1);
    this.choices = null;
    return p;
  }

  get pay() {
    return Math.round((this.earned * PAY) / 10) * 10;
  }

  result(d: Duel, best: number): RunResult {
    return {
      score: this.score, kills: this.kills, bosses: this.bosses, mult: this.mult, last: this.foe.name, time: d.time, best: Math.max(best, this.score), newBest: this.score > best,
      perks: [...this.taken].map(([id, count]) => ({ name: PERKS.find((p) => p.id === id)!.name, count })),
    };
  }
}
