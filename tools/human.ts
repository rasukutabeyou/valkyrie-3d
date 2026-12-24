import { Vector3 } from 'three';
import { KeyAxis, soft } from '../src/app/keyaxis';
import { MAX_BANK, neutralInput, type ControlInput } from '../src/sim/aircraft';
import { DODGE, leadPoint } from '../src/sim/fighter';
import type { Foe } from '../src/sim/foe';
import { clamp, noise2, rng } from '../src/sim/noise';
import type { FlightSession } from '../src/sim/session';

/** 人間役の腕前 */
export interface Skill {
  name: string;
  /** 見てから手が動くまで(秒) */
  react: number;
  /** キーを押し直す間隔(秒) */
  tick: number;
  /** 敵が画面の外へ出たとき、矢印を見て向かい始めるまで(秒) */
  find: number;
  /** 相手の動きの先読み 0..1 */
  predict: number;
  /** ミサイルの指示に従える確率と、フレアを使う確率 */
  dodge: number;
  flare: number;
  /** Space や C、加速を使いこなす度合い 0..1 */
  craft: number;
  /** 照準がこの角度(度)より近づいたら撃ち始める。慣れていない人ほど早くから撃つ */
  trigger: number;
  /** 親指や手の動きの遅れ(秒)と、ふらつき 0..1 */
  lag: number;
  shake: number;
}

export const SKILLS: Record<'beginner' | 'average' | 'skilled', Skill> = {
  beginner: { name: '初心者', react: 0.38, tick: 0.3, find: 0.9, predict: 0.25, dodge: 0.5, flare: 0.45, craft: 0.35, trigger: 7, lag: 0.12, shake: 0.14 },
  average: { name: '普通', react: 0.28, tick: 0.2, find: 0.55, predict: 0.55, dodge: 0.75, flare: 0.6, craft: 0.65, trigger: 5, lag: 0.09, shake: 0.09 },
  skilled: { name: '上手', react: 0.2, tick: 0.12, find: 0.3, predict: 0.85, dodge: 0.95, flare: 0.8, craft: 0.95, trigger: 3.5, lag: 0.06, shake: 0.05 },
};

interface Seen {
  t: number;
  /** 敵、または機銃の照準の方向(世界座標) */
  dir: Vector3;
  dist: number;
  closing: number;
  onTarget: boolean;
  locked: boolean;
  /** 画面が「今」と出している回避の向き。出ていなければ 0 */
  dodge: number;
}

const DEG = 180 / Math.PI;
/** 行く手の地形を見るところ(何秒先か) */
const AHEAD = Array.from({ length: 14 }, (_, i) => 0.5 + i * 0.2);

/** 何で操縦するか。thumb はスマホの操縦桿 */
export type Device = 'keys' | 'thumb' | 'mouse';

/**
 * 遊ぶ人の代わり。画面に出ている情報だけを、遅れて受け取り、手を動かす。
 * 実際のゲームと同じ入力の処理(KeyAxis や操縦桿の効き方)を通すので、操作の粗さもそのまま反映される
 */
export class Human {
  private readonly rand: () => number;
  private readonly ax = new KeyAxis(0.24);
  private readonly ay = new KeyAxis(0.32);
  private readonly seen: Seen[] = [];
  private t = 0;
  private next = 0;
  private roll = 0;
  private rollUntil = 0;
  private full = false;
  private pitch = 0;
  private pitchUntil = 0;
  private boost = false;
  private brake = false;
  private lostFor = 0;
  private gunUntil = 0;
  private lockFor = 0;
  private missileAt = 0;
  private plan: 'dodge' | 'flare' | 'none' | null = null;
  private dodgeUntil = 0;
  private dodgeKey = 0;

  private stickX = 0;
  private stickY = 0;
  /** マウス: いま動かしているひと振りの、残り時間と速さ(rad/s) */
  private swipe = 0;
  private planAt = 0;
  /** ボスの ULT を避けるつもりか(予告を見たときに決める)と、曲がる向き */
  private brave: boolean | null = null;
  private way = 1;
  /** ULT が使えると気づいてからの秒数 */
  private readyFor = 0;
  /** いま追っている敵と、別の敵に後ろを取られてからの秒数 */
  private chased: Foe | null = null;
  private sixFor = 0;
  /** 対艦ミサイルに気づいてからの秒数 */
  private alertFor = 0;
  /** 船を攻めたあと、離れていくところか */
  private leaving = false;
  private handX = 0;
  private handY = 0;
  /** 砲手の席: 着ける席に気づいてからの秒数、動きを読まれていると気づいてからの秒数、席を立ったあと次に着くまで(秒) */
  private offered = 0;
  private readFor = 0;
  private stand = 0;
  /** 席を替える。画面のある所では、画面の操作に差し替える */
  sit = (s: FlightSession) => void s.takeSeat();

  /** target が body なら、照準の丸ではなく敵そのものを狙う(FPS に慣れた人の癖) */
  constructor(readonly skill: Skill, private readonly seed: number, readonly device: Device = 'keys', readonly target: 'ring' | 'body' = 'ring', readonly bankCap = 35) {
    this.rand = rng(seed);
  }

  drive(s: FlightSession, dt: number): ControlInput {
    const d = s.duel!, k = this.skill, c = s.craft;
    const input = neutralInput();
    this.t += dt;
    if (s.battle && s.phase !== 'flight') return input;
    if (s.gunner) this.seats(s, dt);
    if (!d.active || d.down || !d.enemy.alive) return s.battle ? this.loiter(s) : input;
    // 狙う敵が替わったら、見えていたものは忘れて、探し直す
    if (this.chased !== d.focus) {
      if (d.foes.length > 1) this.seen.length = 0;
      this.chased = d.focus;
    }
    this.look(s);
    const now = this.seen.find((x) => x.t >= this.t - k.react) ?? this.seen[0];
    const prev = this.seen[Math.max(0, this.seen.indexOf(now) - 6)];

    // 先読み: 見えた方向を、見かけの動きのぶんだけ進める
    const dir = now.dir.clone();
    const span = now.t - prev.t;
    if (span > 0) dir.addScaledVector(now.dir.clone().sub(prev.dir), (k.predict * k.react) / span).normalize();
    /** 照準の向き。ふだんは機首、砲手の席では砲 */
    const nose = d.player.nose, h = nose.heading;
    const yaw = Math.atan2(dir.x * Math.cos(h) + dir.z * Math.sin(h), dir.x * Math.sin(h) - dir.z * Math.cos(h)) * DEG;
    const pitch = (Math.asin(clamp(dir.y, -1, 1)) - nose.pitch) * DEG;
    const visible = Math.abs(yaw) < 46 && Math.abs(pitch) < 33;
    this.lostFor = visible ? 0 : this.lostFor + dt;

    // 動かない的(砲台、艦橋)は、通り過ぎたら、いったん離れてから攻め直す。近くで回り続けても、機首は向かない
    if (d.focus.gear && !d.focus.def.torpedo && !s.seat) {
      if (now.dist < 420 && Math.abs(yaw) > 40) this.leaving = true;
      else if (now.dist > 1250) this.leaving = false;
    } else this.leaving = false;
    if (this.leaving) {
      this.lostFor = 0;
      input.boost = c.speed < 380;
      input.roll = clamp(Math.sin(this.t * 0.8) * 0.12, -1, 1);
      input.pitch = clamp((240 - c.pos.y) / 260 - c.pitch * 1.5, -0.6, 0.8);
      return this.clear(s, input);
    }

    if (this.t >= this.next) {
      this.next = this.t + k.tick * (0.8 + this.rand() * 0.4);
      if (visible) {
        this.steer(yaw, pitch);
        // 氷が付いてきたら、溶かすためにも加速する
        const iced = s.climate.id === 'frost' && s.climate.level > 0.5 && c.ab > 0.3 && this.rand() < k.craft;
        this.boost = iced || ((now.dist > 1000 || c.speed < 230) && this.rand() < 0.4 + k.craft * 0.6);
        this.brake = now.dist < 330 && now.closing > 45 && this.rand() < k.craft;
      } else if (this.lostFor > k.find) {
        // 画面の外: 矢印の向きへ曲がる。正確な角度は分からない
        this.roll = Math.sign(yaw) || 1;
        this.rollUntil = this.t + k.tick * 1.3;
        this.full = this.rand() < k.craft;
        this.brake = this.full && Math.abs(yaw) > 110 && now.dist < 900 && this.rand() < k.craft * 0.4;
        this.boost = c.speed < 240 && this.rand() < k.craft;
        this.pitch = Math.abs(pitch) > 25 ? Math.sign(pitch) : 0;
        this.pitchUntil = this.t + k.tick;
      }
    }

    // 機銃: 照準が敵に近づいたのを見てから押し、離れたのを見てから離す
    if (now.onTarget) this.gunUntil = this.t + 0.12 + k.react * 0.4;
    input.gun = this.t < this.gunUntil;
    // ミサイル: 捕捉の表示を見て、ひと呼吸おいて押す
    this.lockFor = now.locked ? this.lockFor + dt : 0;
    // 超化の「流星」は、撃てるだけ続けて押す
    const { pause } = d.player.missile;
    if (this.lockFor > (pause ? 0 : 0.35) && this.t > this.missileAt && (pause || !d.missiles.some((m) => m.side === 'player'))) {
      input.missile = true;
      this.missileAt = this.t + (pause ? pause + 0.1 : 1.5);
    }

    if (s.seat !== 'turret') input.ult = this.special(s, now, yaw, pitch, dt);
    // 別の敵に後ろを取られたら、そちらへ狙いを替えて向き直る。慣れない人ほど、気づくのが遅い
    const six = d.foes.length > 1 ? d.onSix : null;
    this.sixFor = six && six !== d.focus ? this.sixFor + dt : 0;
    if (this.sixFor > k.react + k.find * 1.5) {
      input.next = true;
      this.sixFor = 0;
    }

    // ミサイルが来たら: 一度だけ、どうするかを決める。結界を張っている間は、避けずに攻め続ける
    if (!d.incoming('player')) this.plan = null;
    else if (now.dodge && this.plan === null && !(d.ult.uses && d.ult.spec.kind === 'shield')) {
      this.plan = this.rand() < k.dodge ? 'dodge' : this.rand() < k.flare ? 'flare' : 'none';
      if (this.plan === 'flare' && !d.player.flares) this.plan = 'dodge';
      this.dodgeKey = now.dodge;
      this.dodgeUntil = this.t + 1.5;
      input.flare = this.plan === 'flare';
    }
    // 対艦ミサイルの警報を聞いたら、狙いを切り替えて止めに行く
    const torpedo = s.battle && !s.seat && d.focus.def.role !== 'torpedo' && d.foes.some((x) => x.def.role === 'torpedo' && x.alive && !x.def.torpedo!.big);
    this.alertFor = torpedo ? this.alertFor + dt : 0;
    if (this.alertFor > k.react + k.find) {
      input.next = this.rand() < 0.35 + k.craft * 0.6;
      this.alertFor = input.next ? 0 : -1.5;
    }
    let dodging = this.plan === 'dodge' && this.t < this.dodgeUntil;
    if (s.seat) {
      // 旋回射撃: 急旋回の代わりに、ロールでかわす。動きを読まれたときも、ロールで外す
      const g = s.gunner!;
      this.readFor = g.read > 0.6 ? this.readFor + dt : 0;
      if (s.seat === 'orbit' && g.shedIn <= 0 && (dodging || this.readFor > k.react + (1 - k.craft) * 3)) input.barrel = 1;
      dodging = false;
      input.missile &&= s.seat === 'orbit';
    }
    // ボスの ULT: 予告を見て、画面の指示どおりに急旋回する
    const u = d.foeUlt;
    if (!u?.phase) this.brave = null;
    else if (u.spec.kind !== 'stealth' && u.spec.kind !== 'barrage') {
      if (this.brave === null) {
        this.brave = this.rand() < k.dodge;
        this.way = u.dodge(d);
      }
      const now = { laser: u.phase === 'active' || u.omen * u.spec.charge > k.react + 0.3, bird: u.phase === 'active' && u.eta(d) < 0.95 + k.react * 0.4, blink: u.omen > 0.6 }[u.spec.kind as 'laser' | 'bird' | 'blink'];
      if (this.brave && now) {
        dodging = true;
        this.dodgeKey = this.way;
        this.plan = 'dodge';
        this.dodgeUntil = this.t + (u.spec.kind === 'blink' ? 1.6 : 0.4);
      }
    }

    const rollKey = dodging ? this.dodgeKey : this.t < this.rollUntil ? this.roll : 0;
    // 地面が近いときは、下へは押さない
    const low = !s.seat && c.pos.y - Math.max(0, s.terrain.heightAt(c.pos.x, c.pos.z)) < 130;
    const pitchKey = dodging ? 0 : this.t < this.pitchUntil ? (low ? Math.max(0, this.pitch) : this.pitch) : 0;
    if (this.device === 'thumb') {
      // 親指: ずれに応じて倒す。中央の位置は手探りなので、ゆっくりふらつく
      const lost = !visible && this.lostFor > k.find;
      const wx = dodging ? this.dodgeKey : visible ? clamp(yaw / 18, -1, 1) : lost ? Math.sign(yaw) || 1 : this.stickX;
      const wy = dodging ? 0 : visible ? clamp(pitch / 18, low ? 0 : -1, 1) : lost && Math.abs(pitch) > 25 ? Math.sign(pitch) * 0.6 : 0;
      const wobble = (n: number) => noise2(this.t * 0.9, this.seed + n) * k.shake;
      const move = 1 - Math.exp(-dt / k.lag);
      this.stickX += (wx + wobble(3) - this.stickX) * move;
      this.stickY += (wy + wobble(9) - this.stickY) * move;
      input.roll = clamp(soft(this.stickX), -1, 1);
      input.pitch = clamp(soft(this.stickY), -1, 1);
    } else if (this.device === 'mouse') {
      // マウス: 見えたずれを、反応時間ごとにひと振りで詰める。相手の動きにも、ある程度は合わせ続ける
      const p = s.pointer, az = p.active ? p.az : c.heading, el = p.active ? p.el : c.pitch;
      const wrap = (a: number) => a - Math.round(a / (Math.PI * 2)) * Math.PI * 2;
      const ey = wrap(Math.atan2(dir.x, -dir.z) - az), ex = Math.asin(clamp(dir.y, -1, 1)) - el;
      const pace = span > 0 ? k.predict / span : 0;
      const paceX = wrap(Math.atan2(now.dir.x, -now.dir.z) - Math.atan2(prev.dir.x, -prev.dir.z)) * pace, paceY = (now.dir.y - prev.dir.y) * pace;
      this.swipe -= dt;
      if (this.t >= this.planAt) {
        const secs = 0.11 + k.lag, miss = () => 1 + (this.rand() - 0.5) * 2.4 * k.shake;
        this.planAt = this.t + Math.max(0.16, k.react) * (0.9 + this.rand() * 0.3);
        this.swipe = secs;
        if (dodging) [this.handX, this.handY] = [(this.dodgeKey * 1.3) / secs, 0];
        else if (visible) [this.handX, this.handY] = [clamp((ey * miss()) / secs, -6, 6), clamp(((low ? Math.max(0, ex) : ex) * miss()) / secs, -5, 5)];
        else if (this.lostFor > k.find) [this.handX, this.handY] = [((Math.sign(yaw) || 1) * 0.9) / secs, clamp(ex, -0.3, 0.3) / secs];
        else this.handX = this.handY = 0;
      }
      const hold = visible && !dodging ? 1 : 0, on = this.swipe > 0 ? 1 : 0;
      input.look = { x: (this.handX * on + paceX * hold) * dt, y: (this.handY * on + paceY * hold) * dt };
    } else {
      const strong = dodging || (this.full && rollKey !== 0) || this.brake;
      input.roll = this.ax.update(rollKey, dt, this.bankCap / (MAX_BANK * DEG), strong);
      input.pitch = this.ay.update(pitchKey, dt, 1, strong);
    }
    if (s.seat) return input;
    if (s.battle) this.clear(s, input);
    input.boost = this.boost && !dodging;
    input.brake = this.brake && !dodging;
    return input;
  }

  /** 砲手の席の出入り。慣れない人ほど、ボタンに気づくのが遅い */
  private seats(s: FlightSession, dt: number) {
    const d = s.duel!, k = this.skill, { offer, seat } = s, hp = d.player.hp / d.player.maxHp;
    this.stand -= dt;
    this.offered = offer ? this.offered + dt : 0;
    // 旋回射撃は、傷ついたか、戦闘機に後ろを取られたら、席を立つ
    if (seat === 'orbit' && !offer && s.gunner!.t > 2 && (hp < 0.35 || (d.onSix && this.rand() < dt * 1.5))) {
      this.stand = 6;
      return this.sit(s);
    }
    const wait = k.react + k.find + (offer === 'orbit' ? 0.8 : 0.3);
    if (!offer || this.offered < wait) return;
    if (offer === 'orbit' && (this.stand > 0 || hp < 0.5 || d.onSix || d.incoming('player'))) return;
    this.offered = 0;
    this.seen.length = 0;
    this.sit(s);
  }

  /** 母艦戦では、低く飛んで船を狙うので、行く手の島や船を見て上へ避ける */
  private clear(s: FlightSession, input: ControlInput) {
    // 細い岩の柱も見落とさないよう、細かく見る。船は攻める相手なので、ぶつかる間際だけ避ける
    const c = s.craft, g = s.terrain, rise = Math.max(...AHEAD.map((t) => {
      const x = c.pos.x + c.vel.x * t, z = c.pos.z + c.vel.z * t;
      return (t < 1.2 ? g.heightAt(x, z) + 40 : g.land(x, z) + 70) - c.pos.y - c.vel.y * t * 0.6;
    }));
    if (rise > 0) input.pitch = Math.max(input.pitch, clamp(0.4 + rise / 120, 0, 1));
    return input;
  }

  /** 母艦戦で敵がいない間は、母艦のまわりを回って待つ */
  private loiter(s: FlightSession) {
    const c = s.craft, input = neutralInput(), far = Math.hypot(c.pos.x, c.pos.z), h = c.heading;
    this.seen.length = 0;
    this.chased = null;
    // 母艦を右に見て、1500m の輪に沿って飛ぶ
    const x = -c.pos.x / (far || 1), z = -c.pos.z / (far || 1), k = clamp((far - 1500) / 800, -1, 1), wx = x * k + z, wz = z * k - x;
    const yaw = Math.atan2(wx * Math.cos(h) + wz * Math.sin(h), wx * Math.sin(h) - wz * Math.cos(h));
    input.roll = clamp(yaw * 1.6, -0.8, 0.8);
    input.pitch = clamp((600 - c.pos.y) / 400 - c.pitch * 2, -0.5, 0.5);
    return input;
  }

  /** ULT の使いどころ。腕がよいほど間合いを見て使い、慣れない人は、たまったらしばらくして使う */
  private special(s: FlightSession, now: Seen, yaw: number, pitch: number, dt: number) {
    const d = s.duel!, u = d.ult, k = this.skill;
    this.readyFor = u.ready ? this.readyFor + dt : 0;
    if (this.readyFor < k.react + 0.4) return false;
    // 1秒に1回ほど、使うかどうかを考える
    if (this.rand() > dt * 1.6) return false;
    const off = Math.hypot(yaw, pitch), chased = d.enemy.craft.fwd.dot(now.dir) < -0.8 && now.dist < 1300;
    const good = {
      laser: off < 14, bird: off < 40 && now.dist > 250, emp: true, bits: true, barrage: off < 60, frenzy: off < 16 && now.dist < d.player.gun.range * 0.9, chrono: off < 60 && now.dist < 1100,
      stealth: chased || d.player.hp < 60, blink: chased || off > 70 || now.dist > 900,
      shield: chased || !!d.incoming('player') || !!d.foeUlt?.phase, bless: u.spec.reach > 0 || d.player.hp < d.player.maxHp - u.spec.power * u.spec.count * 0.8,
      leech: off < 16 && now.dist < d.player.gun.range * 0.9 && (!u.spec.power || d.player.hp < d.player.maxHp * 0.85), over: off < (u.spec.size ? 40 : 16) && now.dist < 1500,
    }[u.spec.kind];
    return (good && u.reaches(now.dist)) || (this.readyFor > 9 && this.rand() > k.craft);
  }

  /** 小さなずれは短く叩き、大きなずれは押し続ける */
  private steer(yaw: number, pitch: number) {
    const k = this.skill, dead = 0.7 + k.react * 2;
    const tap = (err: number, rate: number) => (Math.abs(err) < 7 ? clamp(Math.abs(err) / rate, 0.03, k.tick) : k.tick * 1.3);
    this.roll = Math.abs(yaw) < dead ? 0 : Math.sign(yaw);
    this.rollUntil = this.t + tap(yaw, 22);
    this.full = Math.abs(yaw) > 20 && this.rand() < k.craft;
    this.pitch = Math.abs(pitch) < dead ? 0 : Math.sign(pitch);
    this.pitchUntil = this.t + tap(pitch, 30);
  }

  private look(s: FlightSession) {
    const d = s.duel!, c = d.player.nose, e = d.enemy.craft;
    // 姿を消した敵は見えない。最後に見たほうを探す
    if (d.enemy.hidden && this.seen.length) {
      this.seen.push({ ...this.seen[this.seen.length - 1], t: this.t, onTarget: false, locked: false });
      return;
    }
    const to = e.pos.clone().sub(c.pos);
    const dist = to.length();
    to.divideScalar(dist || 1);
    const lead = leadPoint(d.player, d.enemy, new Vector3()).sub(c.pos).normalize();
    const shot = d.incoming('player');
    this.seen.push({
      t: this.t,
      dir: dist < d.player.reach * 1.15 && this.target === 'ring' ? lead : to,
      dist,
      closing: c.vel.clone().sub(e.vel).dot(to),
      onTarget: dist < d.player.reach && lead.angleTo(c.fwd) < Math.max(d.tolerance(dist), this.skill.trigger / DEG),
      locked: d.player.lock >= 1 && d.player.missiles > 0 && d.zone === 'ok',
      dodge: shot && shot.time < DODGE.from && shot.time > DODGE.to ? shot.turn : 0,
    });
    while (this.seen.length > 90) this.seen.shift();
  }
}
