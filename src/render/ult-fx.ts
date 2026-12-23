import { Group, Vector3, type Object3D, type PerspectiveCamera } from 'three';
import type { UltKind } from '../sim/arms';
import type { DuelEvent } from '../sim/duel';
import type { FlightSession } from '../sim/session';
import { type ArmsFx, tint } from './fx/arms-fx';
import { Aura } from './fx/aura';
import { BarrageFx } from './fx/barrage';
import { BirdFx } from './fx/bird';
import { BlinkFx } from './fx/blink';
import { ChronoFx } from './fx/chrono';
import { DronesFx } from './fx/drones';
import { EmpFx } from './fx/emp';
import { FrenzyFx } from './fx/frenzy';
import type { Fx, Stage } from './fx/fx';
import { RING, type Kit } from './fx/ink';
import { LaserFx } from './fx/laser';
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
};
const CENTER = new Vector3(0, 0, 0);
/** 銃口から見た、光が集まるところ */
const AHEAD = new Vector3(0, 0, -2.5);

/** ULT の演出のまとめ役。種類ごとの演出(fx/*)に出来事と状態を渡し、溜め・開始・終了の合図は共通で出す */
export class UltFx {
  readonly group = new Group();
  private readonly aura = new Aura();
  private readonly made = new Map<UltKind, Fx>();
  private fx: Fx | null = null;
  private g: Stage | null = null;
  /** 操縦席視点の合図。画面をごく薄く色づける(残り 0..1) */
  private pulse = 0;

  constructor(private readonly kit: Kit, private readonly arms: ArmsFx, private readonly jet: JetModel, private readonly foe: JetModel, private readonly camera: PerspectiveCamera, private readonly screen: Stage['screen']) {
    this.group.add(this.aura.mesh);
  }

  /** 出撃のたびに、使う ULT の演出を用意する。compile は、材質を先に組み立てる */
  setup(s: FlightSession | null, compile: (o: Object3D) => void) {
    this.clear();
    this.fx?.group?.removeFromParent();
    this.fx?.dispose?.();
    this.fx = this.g = null;
    if (!s?.duel) return;
    const d = s.duel, { spec } = d.ult, o = this.jet.object;
    let fx = this.made.get(spec.kind);
    if (!fx) this.made.set(spec.kind, (fx = MAKE[spec.kind]()));
    this.fx = fx;
    if (fx.group) this.group.add(fx.group);
    this.g = {
      kit: this.kit, arms: this.arms, s, d, u: d.ult, spec, color: tint(spec.color), jet: this.jet, foe: this.foe, terrain: d.terrain, nose: AIRFRAMES[d.player.body].mounts.gun.at.clone().add(AHEAD), camera: this.camera, cockpit: false, lag: 0, screen: this.screen,
      at: (x, y, z, out) => out.set(x, y, z).applyQuaternion(o.quaternion).add(o.position),
    };
    fx.prepare?.(this.g, compile);
    compile(this.group);
  }

  clear() {
    this.aura.clear();
    this.pulse = 0;
    this.fx?.clear();
    this.screen.amount = this.screen.mono = 0;
  }

  on(e: DuelEvent) {
    const g = this.g;
    if (!g) return;
    if (e.type === 'ult') this.signal(e.phase, e.hit);
    this.fx?.on?.(e, g);
  }

  /** 溜め・開始・終了の合図。どの ULT でも、機体のまわりの短い光で分かる */
  private signal(phase: 'charge' | 'start' | 'end', hit: boolean) {
    const { spec, color, kit, cockpit, nose } = this.g!, o = this.jet.object, laser = spec.kind === 'laser';
    // 操縦席からは、輪や玉が視界をふさぐので、光の筋と、ごく薄い色だけにする
    this.pulse = 1;
    const flash = (...a: Parameters<typeof kit.flashes.add>) => cockpit || kit.flashes.add(...a);
    if (phase === 'charge') {
      this.aura.play('gather', color, laser ? nose : CENTER, 17, spec.charge + 0.06);
      flash(o.position, o, 15, 4, color, spec.charge + 0.15, 0.6, RING);
    } else if (phase === 'start') {
      this.aura.play('burst', color, laser ? nose : CENTER, 24, 0.5);
      flash(o.position, o, 6, 21, color, 0.5, 0.65, RING);
      flash(laser ? this.g!.at(nose.x, nose.y, nose.z, tmp) : o.position, o, 3, 13, color, 0.3, 0.55);
    } else {
      this.aura.play('burst', color, CENTER, 13, 0.55, hit ? 0.6 : 0.35);
      flash(o.position, o, 13, 7, color, 0.5, hit ? 0.4 : 0.25, RING);
    }
  }

  update(dt: number, cockpit: boolean, lag: number) {
    const g = this.g;
    if (!g) return;
    g.cockpit = cockpit;
    g.lag = lag;
    this.aura.update(dt, this.jet.object);
    this.fx?.update(g, dt);
    this.pulse = Math.max(0, this.pulse - dt / 0.55);
    if (cockpit && this.pulse > 0 && g.spec.kind !== 'blink') {
      this.screen.veil.copy(g.color);
      this.screen.amount = 0.16 * Math.min(1, (1 - this.pulse) * 6) * this.pulse;
    } else if (g.spec.kind !== 'blink') this.screen.amount = 0;
  }
}
const tmp = new Vector3();
