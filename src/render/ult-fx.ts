import { Group, Vector3, type Object3D, type PerspectiveCamera } from 'three';
import type { UltKind } from '../sim/arms';
import type { FoeUltSpec, UltSpec } from '../sim/arms';
import type { DuelEvent } from '../sim/duel';
import type { Fighter, Side } from '../sim/fighter';
import type { FlightSession } from '../sim/session';
import type { UltState } from '../sim/ult';
import { type ArmsFx, tint } from './fx/arms-fx';
import { Aura } from './fx/aura';
import { BarrageFx } from './fx/barrage';
import { BirdFx } from './fx/bird';
import { BlessFx } from './fx/bless';
import { BlinkFx } from './fx/blink';
import { ChronoFx } from './fx/chrono';
import { DronesFx } from './fx/drones';
import { EmpFx } from './fx/emp';
import { FrenzyFx } from './fx/frenzy';
import type { FoeView, Fx, Stage } from './fx/fx';
import { RING, type Kit } from './fx/ink';
import { LaserFx } from './fx/laser';
import { LeechFx } from './fx/leech';
import { OverFx } from './fx/over';
import { ShieldFx } from './fx/shield';
import { StealthFx } from './fx/stealth';
import { AIRFRAMES, type JetModel } from './jet';

const MAKE: Record<UltKind, () => Fx> = {
  laser: () => new LaserFx(),
  stealth: () => new StealthFx(),
  bird: () => new BirdFx(),
  emp: () => new EmpFx(),
  bits: () => new DronesFx(),
  blink: () => new BlinkFx(),
  barrage: () => new BarrageFx(),
  frenzy: () => new FrenzyFx(),
  chrono: () => new ChronoFx(),
  shield: () => new ShieldFx(),
  bless: () => new BlessFx(),
  leech: () => new LeechFx(),
  over: () => new OverFx(),
};
const CENTER = new Vector3(0, 0, 0);
/** 銃口から見た、光が集まるところ */
const AHEAD = new Vector3(0, 0, -2.5);

/** 使う番ではない ULT の状態 */
const idle = (spec: UltSpec): UltState => ({ phase: null, t: 0, left: 0, uses: 0, hit: false, beam: null, wave: null, bits: [], remain: 0, spec });

/**
 * ULT の演出のまとめ役。種類ごとの演出(fx/*)に出来事と状態を渡し、溜め・開始・終了の合図は共通で出す。
 * 自機用と、ボス用の2つがある。ボスは2種類を使い分けることがあるので、演出もそのぶん並べて持つ
 */
export class UltFx {
  readonly group = new Group();
  private readonly aura = new Aura();
  private readonly made = new Map<UltKind, Fx>();
  private acts: { fx: Fx; g: Stage }[] = [];
  /** 操縦席視点の合図。画面をごく薄く色づける(残り 0..1) */
  private pulse = 0;

  /** jet は使う側、foe は相手の機体。敵は入れ替わるので、そのつど聞く。foes は、敵すべて。user は使う側の状態で、ボスの ULT だけが渡す */
  constructor(private readonly side: Side, private readonly kit: Kit, private readonly arms: ArmsFx, private readonly jet: () => JetModel, private readonly foe: () => { readonly object: Object3D }, private readonly foes: readonly FoeView[], private readonly camera: PerspectiveCamera, private readonly screen: Stage['screen'], private readonly user: (() => Fighter) | null = null) {
    this.group.add(this.aura.mesh);
  }

  /** 使う ULT の演出を用意する。compile は、材質を先に組み立てる */
  setup(s: FlightSession | null, specs: (UltSpec | FoeUltSpec)[], compile: (o: Object3D) => void) {
    this.clear();
    for (const { fx } of this.acts) {
      fx.group?.removeFromParent();
      fx.dispose?.();
    }
    this.acts = [];
    if (!s?.duel) return;
    const d = s.duel, { side, jet, foe } = this, me = this.user ?? (() => d.player);
    for (const spec of specs) {
      let fx = this.made.get(spec.kind);
      if (!fx) this.made.set(spec.kind, (fx = MAKE[spec.kind]()));
      if (fx.group) this.group.add(fx.group);
      const none = idle(spec), { body } = me();
      const g: Stage = {
        kit: this.kit, arms: this.arms, s, d, side, spec, color: tint(spec.color), foes: this.foes, terrain: d.terrain, nose: AIRFRAMES[body].mounts.gun.at.clone().add(AHEAD), camera: this.camera, cockpit: false, lag: 0, screen: this.screen,
        get jet() { return jet(); },
        get foe() { return foe(); },
        get me() { return me(); },
        get opp() { return side === 'player' ? d.enemy : d.player; },
        get u() { return side === 'player' ? d.ult : d.foeUlt?.spec === spec ? d.foeUlt : none; },
        at: (x, y, z, out) => {
          const o = jet().object;
          return out.set(x, y, z).multiply(o.scale).applyQuaternion(o.quaternion).add(o.position);
        },
      };
      this.acts.push({ fx, g });
      fx.prepare?.(g, compile);
    }
    compile(this.group);
  }

  /** 敵の機体が替わった */
  swap() {
    for (const { fx, g } of this.acts) fx.swap?.(g);
  }

  clear() {
    this.aura.clear();
    this.pulse = 0;
    for (const { fx } of this.acts) fx.clear();
    this.screen.amount = this.screen.mono = 0;
  }

  on(e: DuelEvent) {
    // 相手側の出来事は、もう一方の UltFx が受け持つ
    if (e.type === 'foeUlt') {
      if (this.side === 'player') return;
      e = { type: 'ult', kind: e.kind, phase: e.phase, hit: e.hit };
    } else if (('side' in e ? e.side : 'player') !== this.side) return;
    for (const { fx, g } of this.acts) {
      if (e.type === 'ult') {
        if (e.kind !== g.spec.kind) continue;
        this.signal(g, e.phase, e.hit);
      }
      fx.on?.(e, g);
    }
  }

  /** 溜め・開始・終了の合図。どの ULT でも、機体のまわりの短い光で分かる */
  private signal(g: Stage, phase: 'charge' | 'start' | 'end', hit: boolean) {
    const { spec, color, kit, cockpit, nose } = g, o = g.jet.object, laser = spec.kind === 'laser';
    // 操縦席からは、輪や玉が視界をふさぐので、光の筋と、ごく薄い色だけにする
    this.pulse = 1;
    const flash = (...a: Parameters<typeof kit.flashes.add>) => cockpit || kit.flashes.add(...a);
    if (phase === 'charge') {
      this.aura.play('gather', color, laser ? nose : CENTER, 17, spec.charge + 0.06);
      flash(o.position, o, 15, 4, color, spec.charge + 0.15, 0.6, RING);
    } else if (phase === 'start') {
      this.aura.play('burst', color, laser ? nose : CENTER, 24, 0.5);
      flash(o.position, o, 6, 21, color, 0.5, 0.65, RING);
      flash(laser ? g.at(nose.x, nose.y, nose.z, tmp) : o.position, o, 3, 13, color, 0.3, 0.55);
    } else {
      this.aura.play('burst', color, CENTER, 13, 0.55, hit ? 0.6 : 0.35);
      flash(o.position, o, 13, 7, color, 0.5, hit ? 0.4 : 0.25, RING);
    }
  }

  update(dt: number, cockpit: boolean, lag: number) {
    if (!this.acts.length) return;
    this.aura.update(dt, this.jet().object);
    this.pulse = Math.max(0, this.pulse - dt / 0.55);
    for (const { fx, g } of this.acts) {
      g.cockpit = cockpit;
      g.lag = lag;
      fx.update(g, dt);
      if (g.spec.kind === 'blink') continue;
      this.screen.amount = 0;
      if (!cockpit || this.pulse <= 0) continue;
      this.screen.veil.copy(g.color);
      this.screen.amount = 0.16 * Math.min(1, (1 - this.pulse) * 6) * this.pulse;
    }
  }
}
const tmp = new Vector3();
