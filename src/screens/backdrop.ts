import { Vector3 } from 'three';
import type { App } from '../app/app';
import { computeBuild } from '../data/parts';
import { save } from '../data/save';
import { stageById, type StageDef } from '../data/stages';
import { autopilot } from '../sim/autopilot';
import { damp, smoothstep } from '../sim/noise';
import { FlightSession } from '../sim/session';

const UP = new Vector3(0, 1, 0);

/** 自動操縦の機体を横から追う映像。タイトルや設定の背景に使う */
export class FlybyBackdrop {
  private session!: FlightSession;
  private t = 0;
  private readonly pos = new Vector3();
  private readonly look = new Vector3();
  private readonly dir = new Vector3(0, 0, -1);

  constructor(private readonly app: App, private readonly stage: StageDef = stageById('archipelago')) {}

  prepare() {
    this.app.world.load(this.stage);
    this.restart();
  }

  private restart() {
    this.session = new FlightSession(this.stage, computeBuild(save.data.loadout, save.data.levels), { assist: true, sensitivity: 1 }, { smoke: 0, booster: 0 });
    this.session.skipLaunch();
    this.dir.copy(this.session.craft.fwd);
    this.app.world.setSession(null);
    this.app.world.jet.setGear(0);
  }

  update(dt: number) {
    this.t += dt;
    const s = this.session, w = this.app.world;
    s.update(autopilot(s), dt);
    if (s.course.completed || s.phase === 'crashed') this.restart();
    w.syncSession(s, dt);
    this.look.copy(s.viewPos);
    this.dir.lerp(s.craft.fwd, damp(1.1, dt)).normalize();
    // 前方斜め横から、ゆっくり回り込む
    const a = 2.25 + Math.sin(this.t * 0.11) * 0.5;
    // 大きな機体や縦長の画面では、切れないように引く
    const far = 21 + w.jet.camera * 1.6 + 9 * smoothstep(1, 0.5, w.camera.aspect);
    const side = this.pos.copy(this.dir).cross(UP).normalize().multiplyScalar(-Math.sin(a) * far);
    side.addScaledVector(this.dir, -Math.cos(a) * far).add(this.look);
    side.y = this.look.y + 2.2 + Math.sin(this.t * 0.17) * 2.4;
    w.aim(side, this.look, UP, 44, dt);
    w.update(dt, this.look, 16);
  }
}

/** 空域ごとの指定がないときの、見せ方 */
const ABOVE = { turn: 0.75, eye: 760, look: 60, far: 3300 };

/** ステージを上空から眺める映像 */
export class OverviewBackdrop {
  private t = 0;
  private readonly pos = new Vector3();
  private readonly center = new Vector3();
  private view = ABOVE;
  constructor(private readonly app: App) {}

  prepare(stage: StageDef) {
    const w = this.app.world;
    w.load(stage);
    const s = new FlightSession(stage, computeBuild(save.data.loadout, save.data.levels), { assist: true, sensitivity: 1 }, { smoke: 0, booster: 0 });
    w.setSession(s);
    w.parkOnDeck();
    const xs = stage.gates.map((g) => g[0]), zs = stage.gates.map((g) => g[2]);
    this.view = stage.view ?? ABOVE;
    this.center.set((Math.min(...xs) + Math.max(...xs)) / 2, this.view.look, (Math.min(...zs) + Math.max(...zs)) / 2);
    this.t = 0;
  }

  /** コースの輪を見せるか */
  showCourse(on: boolean) {
    this.app.world.showGates(on);
  }

  update(dt: number) {
    this.t += dt;
    const a = this.view.turn + this.t * 0.022;
    this.pos.set(this.center.x + Math.sin(a) * this.view.far, this.view.eye, this.center.z + Math.cos(a) * this.view.far);
    this.app.world.aim(this.pos, this.center, UP, 46, dt);
    this.app.world.update(dt, this.app.world.jet.object.position, 60);
  }
}
