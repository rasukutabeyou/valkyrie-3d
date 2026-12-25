import { Quaternion, Vector3 } from 'three';
import type { Build } from '../data/parts';
import { HOME, stageFor, type Battle, type BattleEvent } from './battle';
import { SCALE, type LevelId, type OpId } from '../data/fleet';
import type { OpponentDef } from '../data/opponents';
import type { StageDef } from '../data/stages';
import type { SupplyId } from '../data/supplies';
import { aimLevel } from './aim';
import { Aircraft, MACH, neutralInput, type ControlInput } from './aircraft';
import { Climate } from './climate';
import { Course } from './course';
import { Duel, type DuelEvent } from './duel';
import { RUN_MEET, type Gauntlet, type RunEvent, type RunResult } from './gauntlet';
import { clamp, smoothstep } from './noise';
import { Pointer } from './pointer';
import { Gunner, type SeatId } from './seat';
import { Terrain } from './terrain';

export const DECK_Y = 20;
export const GEAR_H = 2.35;
/** カタパルトの始点と終点。空母は原点で北(-Z)を向く。母艦戦では、どれも size 倍になる */
export const CAT_X = 9;
export const CAT_START = -48;
export const CAT_END = -150;
const CAT_SPEED = 135;
const STEP = 1 / 120;
const NONE = { x: 0, y: 0 };

/** aboard: 母艦戦で、母艦へ戻って乗り換える機体を選んでいる */
export type Phase = 'ready' | 'stroke' | 'climb' | 'flight' | 'crashed' | 'aboard' | 'ended';

export type CrashCause = 'sea' | 'land' | 'ship' | 'shot';

export type SessionEvent =
  | { type: 'launch' }
  | { type: 'airborne' }
  | { type: 'control' }
  | { type: 'gate'; index: number; center: boolean; reward: number }
  | { type: 'complete'; time: number; par: boolean }
  | { type: 'crash'; what: CrashCause }
  | { type: 'duel'; e: DuelEvent }
  | { type: 'run'; e: RunEvent }
  | { type: 'war'; e: BattleEvent }
  | { type: 'supply'; id: SupplyId }
  /** 砲手の席に着いた。null は、操縦に戻った */
  | { type: 'seat'; id: SeatId | null }
  | { type: 'mach' };

/** 母艦戦の結果 */
export interface FleetResult {
  op: OpId;
  level: LevelId;
  won: boolean;
  /** 残った母艦の耐久 0..1 */
  ship: number;
  /** 敵艦の、壊した部位と全部の数(敵艦強襲だけ) */
  parts: { done: number; all: number } | null;
  time: number;
  /** 倒した敵機の数、撃ち落とした対艦ミサイルの数、失った自機の数 */
  kills: number;
  stopped: number;
  lost: number;
  /** この作戦、空域、難しさでの自己ベスト(FleetRecord.best と同じ単位)。勝ったことがなければ null */
  best: number | null;
  newBest: boolean;
}

export interface FlightResult {
  stageId: string;
  completed: boolean;
  crashed: boolean;
  time: number;
  gates: number;
  gateCount: number;
  centers: number;
  topSpeed: number;
  lines: { label: string; value: number }[];
  total: number;
  newBest: boolean;
  /** 墜落の原因。墜落していなければ null */
  cause: CrashCause | null;
  /** hp と foeHp は残った耐久 0..1 */
  /** count は敵の数、kills は倒した数 */
  duel?: { opponentId: string; count: number; kills: number; outcome: 'win' | 'lose' | 'trade' | 'left'; by: Exclude<Duel['by'], 'ship'>; time: number; accuracy: number; hp: number; foeHp: number };
  run?: RunResult;
  fleet?: FleetResult;
}

/** 操縦と照準の好み。ゲーム設定から渡す */
export interface Handling {
  assist: boolean;
  sensitivity: number;
  /** 照準の補助の強さ(AIM_LEVELS の level) */
  aimAssist?: number;
  /** 敵を狙っているときの操作の強さ 0..1 */
  aimSens?: number;
}

/** 1回の出撃。描画・音・画面を知らず、起きたことは events で返す。 */
export class FlightSession {
  craft: Aircraft;
  build: Build;
  readonly stage: StageDef;
  readonly terrain: Terrain;
  /** 空中戦ではゲートのない空のコースになる */
  readonly course: Course;
  readonly duel: Duel | null = null;
  readonly climate: Climate;
  /** 砲手の席(母艦戦だけ) */
  readonly gunner: Gunner | null = null;
  /** 母艦の大きさの倍率。母艦戦では大きくする。発艦の間は、機体の絵とカメラも同じ倍率にする */
  readonly size: number;
  /** マウスで指した向き */
  readonly pointer = new Pointer();
  phase: Phase = 'ready';
  phaseTime = 0;
  topSpeed = 0;
  gateReward = 0;
  smokeTime = 0;
  /** 描画補間用: 直前ステップの状態 */
  readonly prevPos = new Vector3();
  private readonly prevQuat = new Quaternion();
  /** 固定ステップの端数を補間した、表示用の位置と向き。カメラもこれを使う(使わないと細かく震える) */
  readonly viewPos = new Vector3();
  readonly viewQuat = new Quaternion();
  private supersonic = false;
  private readonly look = new Vector3();
  private readonly duelOut: DuelEvent[] = [];
  private acc = 0;
  private cause: CrashCause | null = null;
  /** 押した瞬間だけの操作。計算が1歩進むまで取っておく */
  private once = { barrel: 0, missile: false, flare: false, ult: false, next: false };
  private readonly moved = { x: 0, y: 0 };
  private handoff = false;

  constructor(stage: StageDef, build: Build, private opts: Handling, public supplies: Record<SupplyId, number>, opponent: OpponentDef | OpponentDef[] | null = null, seed?: number, readonly run: Gauntlet | null = null, readonly battle: Battle | null = null) {
    this.stage = stage = battle ? stageFor(stage, battle.op) : stage;
    this.size = battle ? SCALE.own : 1;
    this.build = build = battle?.plane.build ?? build;
    this.craft = new Aircraft(build.stats);
    this.terrain = new Terrain(stage.islands, stage.seed);
    this.course = new Course(opponent || battle ? [] : stage.gates, stage.gateRadius);
    if (battle) {
      battle.attach((this.duel = new Duel([], this.craft, build, this.terrain, opts.aimAssist ?? 0, seed, undefined, true)));
      this.gunner = new Gunner(this.duel, battle);
    }
    else if (opponent) this.duel = new Duel(opponent, this.craft, build, this.terrain, opts.aimAssist ?? 0, seed, run ? RUN_MEET : undefined);
    this.climate = new Climate(stage.climate, stage);
    if (this.duel) this.duel.climate = this.climate;
    this.tune(opts);
    this.park();
  }

  /** カタパルトに置く */
  private park() {
    const k = this.size;
    this.craft.place(new Vector3(CAT_X * k, (DECK_Y + GEAR_H) * k, CAT_START * k), 0, 0, 0);
    this.settle();
  }

  /** 操縦と照準の設定を反映する。飛行中に変えてもよい */
  tune(o: Handling) {
    this.opts = o;
    this.craft.assist = o.assist;
    this.craft.sensitivity = o.sensitivity;
    if (this.gunner) this.gunner.mount.sensitivity = o.sensitivity;
    if (!this.duel) return;
    this.duel.aim.base = aimLevel(o.aimAssist ?? 0);
    this.duel.aim.sens = o.aimSens ?? 0.4;
  }

  private settle() {
    this.prevPos.copy(this.craft.pos);
    this.prevQuat.copy(this.craft.quat);
    this.viewPos.copy(this.craft.pos);
    this.viewQuat.copy(this.craft.quat);
  }

  /** 発艦を飛ばして空中から始める */
  skipLaunch() {
    this.craft.place(new Vector3(0, this.duel ? 560 : 170, -600), 0, 0.08, 300);
    this.settle();
    this.setPhase('flight');
  }

  launch(): SessionEvent[] {
    if (this.phase !== 'ready') return [];
    this.setPhase('stroke');
    return [{ type: 'launch' }];
  }

  /** 着いている砲手の席。操縦していれば null */
  get seat() {
    return this.gunner?.id ?? null;
  }
  /** 照準の出どころと向き(表示用)。ふだんは機体、砲手の席に着いている間は砲 */
  get aimPos() {
    return this.seat ? this.gunner!.viewPos : this.viewPos;
  }
  get aimQuat() {
    return this.seat ? this.gunner!.viewQuat : this.viewQuat;
  }
  /** いま着ける席 */
  get offer(): SeatId | null {
    return this.gunner && this.phase === 'flight' && this.phaseTime > 1.2 ? this.gunner.offer : null;
  }
  /** 砲手の席に着く。もう着いていて、ほかに着ける席がなければ、操縦に戻る(旋回射撃から砲座に着いたときも、押せば操縦まで戻る) */
  takeSeat(): SessionEvent[] {
    const g = this.gunner;
    if (!g || (!this.offer && !g.id)) return [];
    if (!g.sit()) g.leave(true);
    return this.seated();
  }
  /** 席が替わった。照準の動かし方は、いちど手放す */
  private seated(): SessionEvent[] {
    this.pointer.release();
    this.settle();
    this.gunner!.interpolate(1);
    return [{ type: 'seat', id: this.seat }];
  }

  /** 母艦へ戻って乗り換えられるか */
  get canReturn() {
    const b = this.battle, p = this.craft.pos;
    return !!b && !b.outcome && !this.seat && this.phase === 'flight' && this.phaseTime > 3 && !this.duel!.ult.phase && Math.hypot(p.x, p.z) < HOME;
  }
  /** 母艦へ戻る。機体は修理に入る */
  goHome() {
    if (!this.canReturn) return false;
    const me = this.duel!.player;
    this.battle!.stow(me.hp / me.maxHp);
    this.duel!.lostPlayer();
    this.setPhase('aboard');
    return true;
  }
  /** i 番目の機体に乗り換え、カタパルトから飛び立つ */
  sortie(i: number): SessionEvent[] {
    const b = this.battle, p = b?.planes[i];
    if (!b || !p || p.repair > 0 || b.outcome || (this.phase !== 'crashed' && this.phase !== 'aboard')) return [];
    b.at = i;
    this.build = p.build;
    this.craft = new Aircraft(p.build.stats);
    this.duel!.board(this.craft, p.build);
    this.tune(this.opts);
    this.park();
    this.craft.ab = 1;
    this.pointer.release();
    this.supersonic = this.handoff = false;
    this.setPhase('stroke');
    return [{ type: 'launch' }];
  }

  useSupply(id: SupplyId): SessionEvent[] {
    if (this.phase !== 'flight' || this.supplies[id] <= 0) return [];
    if (id === 'smoke') {
      if (this.smokeTime > 0) return [];
      this.smokeTime = 10;
    } else {
      if (this.craft.ab > 0.95) return [];
      this.craft.ab = 1;
    }
    this.supplies[id]--;
    return [{ type: 'supply', id }];
  }

  update(input: ControlInput, dt: number): SessionEvent[] {
    const out: SessionEvent[] = [];
    this.acc = Math.min(this.acc + dt, 0.1);
    // 120Hz を超える画面では、計算が1歩も進まないコマがある。そこで押された操作を捨てない
    const once = this.once;
    if (input.barrel) once.barrel = input.barrel;
    once.missile ||= input.missile;
    once.flare ||= input.flare;
    once.ult ||= input.ult;
    once.next ||= input.next;
    // マウスの動きは、このコマで進む歩数に均等に割る。1歩も進まないコマのぶんは持ち越す
    if (input.look) {
      this.moved.x += input.look.x;
      this.moved.y += input.look.y;
    } else this.moved.x = this.moved.y = 0;
    const steps = Math.floor(this.acc / STEP + 1e-9), look = input.look && { x: this.moved.x / (steps || 1), y: this.moved.y / (steps || 1) };
    if (steps) this.moved.x = this.moved.y = 0;
    for (let i = 0; i < steps; i++) {
      this.acc -= STEP;
      this.step({ ...input, ...once, look }, out);
      once.barrel = 0;
      once.missile = once.flare = once.ult = once.next = false;
      // 操縦が渡ったところで区切る。敵の出現は、飛行画面に切り替わったあとの更新で起こす
      if (this.handoff) {
        this.handoff = false;
        break;
      }
    }
    const k = this.acc / STEP;
    this.viewPos.lerpVectors(this.prevPos, this.craft.pos, k);
    this.viewQuat.slerpQuaternions(this.prevQuat, this.craft.quat, k);
    this.duel?.interpolate(k);
    if (this.seat) this.gunner!.interpolate(k);
    return out;
  }

  private setPhase(p: Phase) {
    this.phase = p;
    this.phaseTime = 0;
  }

  private step(input: ControlInput, out: SessionEvent[]) {
    const c = this.craft;
    this.phaseTime += STEP;
    this.prevPos.copy(c.pos);
    this.prevQuat.copy(c.quat);
    if (this.smokeTime > 0) this.smokeTime -= STEP;

    switch (this.phase) {
      case 'stroke': {
        const k = this.size, top = CAT_SPEED * k, a = (top * top) / (2 * (CAT_START - CAT_END) * k);
        c.speed = Math.min(top, a * this.phaseTime);
        c.boosting = true;
        c.vel.set(0, 0, -c.speed);
        c.pos.z -= c.speed * STEP;
        if (c.pos.z <= CAT_END * k) {
          this.setPhase('climb');
          out.push({ type: 'airborne' });
        }
        // 母艦戦では、発艦のあいだも戦いが続いている
        if (this.battle) this.runDuel(neutralInput(), out);
        return;
      }
      case 'climb': {
        // 発艦直後の数秒は自動で上昇する
        const auto = neutralInput();
        auto.boost = true;
        // 母艦戦で乗り換えたときは、早く操縦を渡す
        const secs = this.battle?.time ? 2.6 : this.duel ? 3.9 : 2;
        if (this.duel) {
          // 空中戦では、島や岩柱より高いところまで一気に上がる。最後は機首を戻し、水平線と敵が見える姿勢で渡す
          const want = 0.72 * (1 - smoothstep(secs - 2.2, secs - 0.6, this.phaseTime)) + 0.06;
          auto.pitch = clamp((want - c.pitch) * 2.6, -0.7, 0.8);
        } else auto.pitch = c.pitch < 0.24 ? 0.55 : 0.06;
        const assist = c.assist;
        c.assist = true;
        c.step(auto, STEP);
        c.assist = assist;
        c.ab = 1;
        if (this.phaseTime > secs) {
          this.setPhase('flight');
          this.handoff = true;
          out.push({ type: 'control' });
          return;
        }
        break;
      }
      case 'flight': {
        const d = this.duel;
        if (!d?.outcome) this.climate.step(c, d?.player ?? null, d?.enemy.alive ? d.enemy : null, STEP);
        if (!d) c.turnMul = this.climate.turn;
        if (this.duel?.ult.flying) {
          // 神鳥の突進中は、操縦の代わりに ULT が機体を動かす
          this.pointer.release();
          this.duel.ult.fly(this.duel, STEP);
          break;
        }
        // 体当たりと跳躍は、席を立ってから使う
        if (this.seat === 'orbit' && input.ult && this.duel!.ult.ready && ['bird', 'blink'].includes(this.duel!.ult.spec.kind)) {
          this.gunner!.leave();
          out.push(...this.seated());
        }
        if (this.seat) {
          this.man(input, out);
          break;
        }
        this.look.copy(c.pos).addScaledVector(c.vel, 0.7);
        const near = this.terrain.heightAt(c.pos.x + c.vel.x * 0.3, c.pos.z + c.vel.z * 0.3);
        const { x, y } = input.look ?? NONE, mouse = this.pointer.engage(c, input, x, y, STEP) ? this.pointer : null;
        const aim = this.duel?.assist(input, STEP, mouse) ?? null;
        const steer = mouse?.update(c, aim, x, y, STEP) ?? null;
        c.step(input, STEP, Math.max(near, this.terrain.heightAt(this.look.x, this.look.z)), mouse ? null : aim, steer);
        if (c.assist && c.pos.y < 6 && this.terrain.heightAt(c.pos.x, c.pos.z) < 0) c.pos.y = 6;
        break;
      }
      default:
        // 自機が墜ちたあとも、敵と弾は動き続ける
        this.runDuel(neutralInput(), out);
        return;
    }

    // 神鳥の突進中は無敵で、速さも記録に入れない
    const bird = this.duel?.ult.flying ?? false;
    if (!bird) this.topSpeed = Math.max(this.topSpeed, c.speed);
    // 音速を超えた瞬間。境目で何度も鳴らないよう、解除には余裕を持たせる
    if (!this.supersonic && c.speed > MACH * 1.02) {
      this.supersonic = true;
      if (!this.seat) out.push({ type: 'mach' });
    } else if (this.supersonic && c.speed < MACH * 0.93) this.supersonic = false;

    if (this.phase === 'flight') this.runDuel(input, out);
    else if (this.battle) this.runDuel(neutralInput(), out);
    const what = this.duel && !this.duel.player.alive ? 'shot' : bird || this.seat === 'turret' ? null : this.hitTest();
    if (what) {
      this.cause = what;
      if (this.seat) {
        this.gunner!.leave(true);
        out.push(...this.seated());
      }
      this.duel?.lostPlayer();
      if (!this.battle?.outcome) this.battle?.downed();
      this.setPhase('crashed');
      out.push({ type: 'crash', what });
      return;
    }
    for (const e of this.course.update(this.prevPos, c.pos, STEP)) {
      if (e.type === 'pass') {
        const reward = Math.round((40 + (e.center ? 20 : 0)) * (this.smokeTime > 0 ? 1.2 : 1));
        this.gateReward += reward;
        out.push({ type: 'gate', index: e.index, center: e.center, reward });
      } else {
        out.push({ type: 'complete', time: e.time, par: e.time <= this.stage.par });
      }
    }
  }

  /** 砲手の席に着いている間の1歩。操作は砲を動かし、機体は自動で飛ぶ */
  private man(input: ControlInput, out: SessionEvent[]) {
    const g = this.gunner!, d = this.duel!, { x, y } = input.look ?? NONE, mouse = this.pointer.engage(g.mount, input, x, y, STEP) ? this.pointer : null;
    if (g.step(input, STEP, d.assist(input, STEP, mouse), mouse, this.duelOut) || this.battle!.outcome) {
      g.leave(!!this.battle!.outcome);
      out.push(...this.seated());
    }
  }

  private runDuel(input: ControlInput, out: SessionEvent[]) {
    const d = this.duel;
    if (!d) return;
    if (!d.active) {
      if (this.phase !== 'flight') return;
      if (this.battle) d.active = true;
      else d.spawn(this.duelOut);
    }
    if (this.battle) {
      // 発艦した直後に撃たれないよう、操縦に慣れるまでは狙われず、傷つかない
      const turret = this.seat === 'turret';
      d.away = this.phase !== 'flight' || this.phaseTime < 1.2 || turret;
      if (d.away) d.player.grace = 0.3;
      // 母艦の砲座では、自機の武器は使えない
      if (turret) input = { ...input, missile: false, flare: false, ult: false };
    }
    d.step(input, this.prevPos, STEP, this.duelOut);
    const run = this.run?.step(d, STEP, this.duelOut), war = this.battle?.step(d, STEP, this.duelOut);
    for (const e of this.duelOut) out.push({ type: 'duel', e });
    this.duelOut.length = 0;
    if (run) for (const e of run) out.push({ type: 'run', e });
    if (war) for (const e of war) out.push({ type: 'war', e });
    if (d.jumped) {
      // 跳んだ先までを補間すると、画面が一瞬で流れてしまう
      d.jumped = false;
      this.settle();
      this.pointer.release();
    }
  }

  private hitTest(): 'sea' | 'land' | 'ship' | null {
    const p = this.craft.pos, k = this.size, x = p.x / k, y = p.y / k, z = p.z / k;
    if (p.y < 1.5) return 'sea';
    if (this.terrain.land(p.x, p.z) > p.y - 1.5) return 'land';
    // 神鳥で敵艦を貫いた直後は、船の中を通り抜けている
    if (this.battle && this.phase === 'flight' && this.duel!.player.grace > 0) return null;
    if (this.terrain.decks.length && this.phase === 'flight' && this.terrain.heightAt(p.x, p.z) > p.y - 1.5) return 'ship';
    if (Math.abs(x) < 36 && Math.abs(z) < 160 && y < DECK_Y + 1 && this.phase === 'flight') return 'ship';
    if (x > 22 && x < 36 && z > 5 && z < 62 && y < DECK_Y + 34) return 'ship';
    return null;
  }

  finish(prevBest: number | null): FlightResult {
    const crashed = this.phase === 'crashed';
    this.phase = 'ended';
    const c = this.course;
    if (this.battle) return this.finishBattle(this.battle, crashed, prevBest);
    if (this.duel) return this.run ? this.finishRun(this.run, this.duel, crashed, prevBest) : this.finishDuel(this.duel, crashed, prevBest);
    const lines: { label: string; value: number }[] = [{ label: 'ゲート通過', value: this.gateReward }];
    if (c.completed) {
      lines.push({ label: 'コース完走', value: this.stage.reward });
      if (c.time <= this.stage.par) lines.push({ label: '目標タイム達成', value: Math.round(this.stage.reward * 0.5) });
    }
    const sum = lines.reduce((a, l) => a + l.value, 0);
    if (crashed && sum > 0) lines.push({ label: '機体回収費', value: -Math.round(sum * 0.5) });
    return {
      stageId: this.stage.id,
      completed: c.completed,
      crashed,
      time: c.time,
      gates: c.next,
      gateCount: c.gates.length,
      centers: c.centers,
      topSpeed: this.topSpeed,
      lines,
      total: lines.reduce((a, l) => a + l.value, 0),
      newBest: c.completed && (prevBest === null || c.time < prevBest),
      cause: this.cause,
    };
  }

  /** 連戦の精算。prevBest は、これまでの最高得点 */
  private finishRun(run: Gauntlet, d: Duel, crashed: boolean, prevBest: number | null): FlightResult {
    const r = run.result(d, prevBest ?? 0), lines = [{ label: `${run.kills}機の撃墜報酬`, value: run.pay }];
    if (run.bosses) lines.push({ label: `ボス撃破 ×${run.bosses}`, value: run.bosses * 500 });
    if (r.newBest && r.score > 0) lines.push({ label: '最高得点を更新', value: 500 });
    return {
      stageId: this.stage.id, completed: false, crashed, time: d.time, gates: 0, gateCount: 0, centers: 0, topSpeed: this.topSpeed,
      lines, total: lines.reduce((a, l) => a + l.value, 0), newBest: r.newBest, cause: this.cause, run: r,
    };
  }

  /** 母艦戦の精算。prevBest は、母艦に残った耐久(%)か、沈めるまでの時間(秒) */
  private finishBattle(b: Battle, crashed: boolean, prevBest: number | null): FlightResult {
    const won = b.outcome === 'win', guard = b.op === 'guard', hp = Math.ceil(b.hp * 100), parts = b.target ? { done: b.target.parts.filter((x) => !x.alive).length, all: b.target.parts.length } : null;
    const mine = guard ? hp : b.time, better = won && (prevBest === null || (guard ? mine > prevBest : mine < prevBest)), full = b.grade.reward[b.op];
    const lines: { label: string; value: number }[] = [], half = won ? 1 : 0.5;
    if (won) {
      lines.push({ label: guard ? '母艦防衛に成功' : '敵艦を撃沈', value: full });
      lines.push({ label: `母艦の耐久 ${hp}%`, value: Math.round((full * 0.4 * hp) / 1000) * 10 });
      if (!b.lost) lines.push({ label: '一度も墜とされなかった', value: Math.round(full / 50) * 10 });
    }
    if (parts?.done) lines.push({ label: `敵艦の部位 ×${parts.done}`, value: Math.round(parts.done * 200 * half) });
    if (b.kills) lines.push({ label: `${b.kills}機を撃墜`, value: Math.round(b.kills * 250 * half) });
    if (b.stopped) lines.push({ label: `対艦ミサイル ×${b.stopped}`, value: Math.round(b.stopped * 80 * half) });
    if (better) lines.push({ label: '自己ベスト', value: 500 });
    if (!lines.length) lines.push({ label: '戦闘記録の提出', value: 0 });
    return {
      stageId: this.stage.id, completed: won, crashed, time: b.time, gates: 0, gateCount: 0, centers: 0, topSpeed: this.topSpeed,
      lines, total: lines.reduce((a, l) => a + l.value, 0), newBest: better, cause: this.cause,
      fleet: { op: b.op, level: b.level, won, ship: b.hp, parts, time: b.time, kills: b.kills, stopped: b.stopped, lost: b.lost, best: better ? mine : prevBest, newBest: better },
    };
  }

  private finishDuel(d: Duel, crashed: boolean, prevBest: number | null): FlightResult {
    // 勝敗は先に墜ちたほうで決まる。自機が先でも、撃った弾が相手を落とせば相打ち
    const outcome = d.outcome === 'win' ? 'win' : d.outcome === 'lose' ? (d.live.length ? 'lose' : 'trade') : 'left';
    const won = outcome === 'win', count = d.foes.length, kills = count - d.live.length, many = (n: number) => (count > 1 ? `${n}機` : '');
    const left = d.foes.reduce((a, x) => a + x.fighter.hp, 0) / d.foes.reduce((a, x) => a + x.fighter.maxHp, 0);
    const lines: { label: string; value: number }[] = [];
    if (d.def.target) lines.push({ label: '射撃訓練(報酬なし)', value: 0 });
    else if (won) {
      lines.push({ label: `${d.def.name}を${many(count)}撃墜`, value: d.def.reward * count });
      if (d.by === 'gun') lines.push({ label: '機銃でとどめ', value: Math.round(d.def.reward * 0.2) });
      if (d.by === 'ult') lines.push({ label: `${d.ult.spec.name}でとどめ`, value: Math.round(d.def.reward * 0.15) });
      if (d.taken === 0) lines.push({ label: '無傷', value: Math.round(d.def.reward * 0.3) });
      if (crashed) lines.push({ label: '機体回収費', value: -Math.round(d.def.reward * 0.2) });
    } else if (outcome === 'trade') {
      lines.push({ label: `相打ちで${d.def.name}を${many(count)}撃墜`, value: Math.round(d.def.reward * 0.5 * count) });
    } else {
      if (kills) lines.push({ label: `${d.def.name}を${kills}機撃墜`, value: Math.round(d.def.reward * 0.5 * kills) });
      // 倒しきれなかった敵に与えた損害のぶん
      lines.push({ label: '戦闘記録の提出', value: Math.round(d.def.reward * 0.25 * Math.max(0, (1 - left) * count - kills)) });
    }
    return {
      stageId: this.stage.id,
      completed: won,
      crashed,
      time: d.time,
      gates: 0,
      gateCount: 0,
      centers: 0,
      topSpeed: this.topSpeed,
      lines,
      total: lines.reduce((a, l) => a + l.value, 0),
      newBest: won && !d.def.target && (prevBest === null || d.time < prevBest),
      cause: this.cause,
      duel: { opponentId: d.def.id, count, kills, outcome, by: d.by as Exclude<Duel['by'], 'ship'>, time: d.time, accuracy: d.shots ? d.hits / d.shots : 0, hp: d.player.hp / d.player.maxHp, foeHp: left },
    };
  }
}
