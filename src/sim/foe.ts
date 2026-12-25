import { ENEMY_GUN } from '../data/guns';
import { ENEMY_MISSILE } from '../data/missiles';
import type { OpponentDef } from '../data/opponents';
import { BASE_STATS, partById, type BodyId, type Stats } from '../data/parts';
import { Aircraft } from './aircraft';
import type { DownBy } from './duel';
import { Fighter } from './fighter';
import { FoeUlt } from './foe-ult';
import { AntiAir, Bridge, Launcher, Torpedo, type Gear } from './gear';
import { Pilot } from './pilot';
import { Striker } from './striker';

/** 敵1つぶん。機体、操縦士、ULT と、墜ちるまでの進み具合を持つ。母艦戦では、対艦ミサイルや砲台もこれで表す */
export class Foe {
  readonly fighter: Fighter;
  readonly pilot: Pilot;
  /** ボスの ULT。ボスでなければ null */
  readonly ult: FoeUlt | null;
  /** 機体ではないもの(対艦ミサイル、砲台、艦橋)の動き。機体なら null */
  readonly gear: Gear | null;
  /** 狙っている相手 */
  prey!: Fighter;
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
  /** 撃たれずに、役目を終えて消えた(母艦に当たった対艦ミサイル) */
  spent = false;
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
    this.fighter = new Fighter('enemy', new Aircraft(stats), def.gun ? { ...ENEMY_GUN, ...def.gun } : ENEMY_GUN, { ...ENEMY_MISSILE, ...def.arms, count: def.missiles }, stats, body, def.hull);
    this.ult = def.ults ? new FoeUlt(def.ults, this) : null;
    const { role } = def;
    this.pilot = new (role === 'strike' ? Striker : Pilot)({ ...def, react: def.react * quiet, lockTime: def.lockTime * quiet }, rand, seed);
    this.gear = role === 'torpedo' ? new Torpedo(rand) : role === 'gun' ? new AntiAir(seed) : role === 'sam' ? new Launcher(4 + rand() * 6) : role === 'bridge' ? new Bridge() : null;
    // 砲台の砲身は過熱しない
    if (role === 'gun') this.fighter.cold = true;
    if (this.gear && role !== 'torpedo') this.fighter.girth = def.hull!.bars[0].r;
  }

  get alive() {
    return this.fighter.alive;
  }
  /** 自機を追う戦闘機か */
  get hunter() {
    return !this.def.role;
  }
  /** 撃ち終えて、引き上げていく攻撃機か */
  get leaving() {
    return this.pilot instanceof Striker && this.pilot.home;
  }
  /** 自分から役目を終えて消える */
  lose(by: DownBy) {
    this.fighter.hp = 0;
    this.by = by;
    this.down = this.spent = true;
  }
}
