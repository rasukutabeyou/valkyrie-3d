import { ENEMY_GUN } from '../data/guns';
import { ENEMY_MISSILE } from '../data/missiles';
import type { OpponentDef } from '../data/opponents';
import { BASE_STATS, partById, type BodyId, type Stats } from '../data/parts';
import { Aircraft } from './aircraft';
import type { DownBy } from './duel';
import { Fighter } from './fighter';
import { FoeUlt } from './foe-ult';
import { Pilot } from './pilot';

/** 敵1機ぶん。機体、操縦士、ULT と、墜ちるまでの進み具合を持つ */
export class Foe {
  readonly fighter: Fighter;
  readonly pilot: Pilot;
  /** ボスの ULT。ボスでなければ null */
  readonly ult: FoeUlt | null;
  /** アフターバーナーの、もとの強さ */
  readonly thrust: number;
  /** 撃墜が決まってから墜ちるまでの残り時間。まだ飛んでいれば負 */
  dying = -1;
  down = false;
  /** とどめを刺したもの */
  by: DownBy = 'gun';
  /** 自機が姿を消している間、追いかける「最後に見た動きの続き」 */
  phantom: Fighter | null = null;
  /** 最後に撃たれてからの秒数(標的機の修理に使う) */
  rested = 0;
  wasResting = false;
  /** 次に接触が効くまで(秒) */
  bump = 0;
  /** 攻める番になってからの秒数と、番を待っている秒数 */
  turn = 0;
  waited = 0;

  /** quiet: 自機の静かさ。静音エンジンは、敵が気づくのも捕捉するのも遅らせる */
  constructor(readonly def: OpponentDef, quiet: number, rand: () => number, seed: number) {
    const stats: Stats = { ...BASE_STATS, hp: def.hp, flares: def.flares };
    stats.thrust *= def.power;
    stats.abThrust *= def.power;
    stats.pitchRate *= def.agility;
    stats.rollRate *= 0.85 + def.agility * 0.15;
    this.thrust = stats.abThrust;
    const body = def.loadout.body ? (partById(def.loadout.body).look!.body as BodyId) : 'std';
    this.fighter = new Fighter('enemy', new Aircraft(stats), def.gun ? { ...ENEMY_GUN, ...def.gun } : ENEMY_GUN, { ...ENEMY_MISSILE, ...def.arms, count: def.missiles }, stats, body);
    this.ult = def.ults ? new FoeUlt(def.ults, this) : null;
    this.pilot = new Pilot({ ...def, react: def.react * quiet, lockTime: def.lockTime * quiet }, rand, seed);
  }

  get alive() {
    return this.fighter.alive;
  }
}
