import { Quaternion, Vector3 } from 'three';
import { HAS_MOUSE, type App } from '../app/app';
import type { Screen } from '../app/screen';
import { computeBuild } from '../data/parts';
import { save } from '../data/save';
import { ultSpec } from '../data/ults';
import { castOf } from '../data/fleet-foes';
import { opById } from '../data/fleet';
import { opponentById, ROSTER, squad, TARGET } from '../data/opponents';
import { AFLOAT, stageById } from '../data/stages';
import { damp, smoothstep } from '../sim/noise';
import { Battle, stageFor } from '../sim/battle';
import { Gauntlet } from '../sim/gauntlet';
import { FlightSession } from '../sim/session';
import { h } from '../ui/dom';
import { warmPad } from '../ui/pads';
import { warmText } from '../ui/paint';

const UP = new Vector3(0, 1, 0);

/** これから飛ぶ任務の相手。コース飛行なら null。連戦と母艦戦では、出てくる相手の代表を返す */
export const foeOf = (app: App) => (app.training ? TARGET : { duel: opponentById(save.data.lastOpponent), gauntlet: ROSTER[0], fleet: ROSTER[0], course: null }[save.data.lastMission]);

/** 新しい出撃を用意する。飛行画面を直接開いたときにも使う */
export function newSession(app: App) {
  const { foeCount, lastMission, lastOp, fleetLevel, planes, plane } = save.data, area = stageById(save.data.lastStage);
  const run = !app.training && lastMission === 'gauntlet' ? new Gauntlet() : null;
  const war = !app.training && lastMission === 'fleet' ? new Battle(lastOp, fleetLevel, planes, plane, save.data.levels) : null;
  const stage = war ? stageFor(area, war.op) : area, foe = foeOf(app);
  app.world.load(stage);
  app.session = new FlightSession(stage, computeBuild(save.data.loadout, save.data.levels), app.handling(), save.data.supplies, war ? null : run?.first ?? (foe && !foe.target && lastMission === 'duel' ? squad(foe, foeCount) : foe), undefined, run, war);
  app.world.setSession(app.session);
  if (app.session.duel) warmText((war ? castOf(war.grade) : run ? Gauntlet.cast : [app.session.duel.def]).flatMap((o) => [o.name, o.rank, ...(o.ults ?? []).flatMap((u) => [u.name, u.hint])]));
  if (war && !HAS_MOUSE) warmPad(ultSpec(save.data.loadout.ult, save.data.loadout.mod));
  app.pipeline.retry();
  if (run || war) app.world.rehearseCast(app.session);
  app.world.rehearse();
  return app.session;
}

export class LaunchScreen implements Screen {
  readonly view = 'world' as const;
  readonly el: HTMLElement;
  private readonly prompt: HTMLElement;
  private readonly status: HTMLElement;
  private s!: FlightSession;
  private t = 0;
  /** 0: 甲板を回り込む映像 → 1: 機体の後ろ */
  private blend = 0;
  private readonly pos = new Vector3();
  private readonly look = new Vector3();
  private readonly orbitPos = new Vector3();
  private readonly orbitQuat = new Quaternion();

  constructor(private readonly app: App) {
    const war = !app.training && save.data.lastMission === 'fleet';
    this.status = h('p', { text: war ? `${opById(save.data.lastOp).win}と勝ち。墜とされても、次の機体で飛び立てる。` : `${stageById(save.data.lastStage).surface === 'lava' ? AFLOAT : ''}カタパルト接続よし。推力を上げて待機中。` });
    const touch = matchMedia('(pointer: coarse)').matches;
    const ult = `ULT ${ultSpec(save.data.loadout.ult, save.data.loadout.mod).name}`;
    const [stick, pads] = save.data.settings.lefty ? ['右', '左'] : ['左', '右'];
    // 敵が2機以上のときだけ出す
    const many = war || (!app.training && save.data.lastMission === 'duel' && save.data.foeCount > 1);
    const swap = (how: string): [string, string][] => (many ? [['狙う敵を替える', how]] : []);
    const keys: [string, string][] = touch
      ? [['操縦', `${stick}側に触れて倒す`], ['急旋回', '端まで倒す'], ['武器', `${pads}の丸いボタン`], [ult, '光ったら押す'], ['敵を見る', '注視を長押し'], ...swap('切替を短く押す')]
      : [...(app.mouseSteer ? [['操縦', 'マウス / WASD'] as [string, string]] : []), ['機銃', 'J / 左クリック'], ['ミサイル', 'K / 右クリック'], ['フレア', 'F'], [ult, 'X'], ['敵を見る', 'R 長押し'], ...swap(app.mouseSteer ? 'R 短押し / ホイール' : 'R 短押し')];
    const arms = foeOf(app)
      ? h('dl', { class: 'arms' }, ...keys.map(([k, v]) => h('div', {}, h('dt', { text: k }), h('dd', { text: v })))) : null;
    this.prompt = h('div', { class: 'launch-prompt' }, this.status, arms,
      h('button', { class: 'btn go', onclick: () => this.go() }, '発艦', touch ? null : h('kbd', { text: 'Space' })));
    this.el = h('div', { class: 'screen launch' }, this.prompt);
  }

  prepare() {
    this.s = newSession(this.app);
    this.app.world.parkOnDeck();
    this.app.world.snapChase(this.s);
  }

  enter() {
    (document.activeElement as HTMLElement | null)?.blur();
  }

  private go() {
    if (this.s.phase !== 'ready') return;
    // 発艦の操作(クリックかキー)の直後なら、ブラウザがマウスの固定を許す
    this.app.grabMouse();
    for (const e of this.s.launch()) if (e.type === 'launch') this.app.audio.catapult();
    this.prompt.classList.add('gone');
  }

  onBack() {
    // 射出が始まったら戻れない
    return this.s.phase !== 'ready';
  }

  update(dt: number) {
    const { app, s } = this, w = app.world;
    this.t += dt;
    for (const a of app.input.take()) if (a === 'launch' || a === 'return') this.go();

    let handoff = false;
    for (const e of s.update(app.input.poll(dt), dt)) {
      if (e.type === 'airborne') { app.audio.release(); w.shake = 0.5; }
      if (e.type === 'control') handoff = true;
    }
    w.syncSession(s, dt);

    // 前方斜めから機体の後ろへ、ゆっくり回り込む
    this.blend += ((s.phase === 'ready' ? smoothstep(1.2, 6.5, this.t) : 1) - this.blend) * damp(s.phase === 'ready' ? 6 : 3.2, dt);
    w.updateChase(s, dt);
    if (this.blend < 0.999) {
      const cam = w.camera, k = this.blend;
      this.look.copy(s.viewPos);
      // 大きな機体や縦長の画面では、機首が切れないよう遠くから見る
      const a = 2.45 - k * 2.45, z = w.bulk, far = (17 + w.jet.camera * 1.3 + 5 * smoothstep(1, 0.5, cam.aspect)) * z;
      this.pos.set(-Math.sin(a) * far, (0.6 + k * 3.8) * z, Math.cos(a) * far).add(this.look);
      this.orbitPos.copy(this.pos);
      const chasePos = cam.position.clone(), chaseQuat = cam.quaternion.clone();
      cam.position.copy(this.orbitPos);
      cam.up.copy(UP);
      cam.lookAt(this.look.x, this.look.y + 0.4 * z, this.look.z);
      this.orbitQuat.copy(cam.quaternion);
      const q = smoothstep(0.55, 1, k);
      cam.position.lerpVectors(this.orbitPos, chasePos, q);
      cam.quaternion.slerpQuaternions(this.orbitQuat, chaseQuat, q);
    }
    w.update(dt, w.jet.object.position, s.phase === 'ready' || s.phase === 'stroke' ? 75 * s.size : 30);
    app.pipeline.blur = w.rush;
    app.audio.engine({ throttle: s.phase === 'ready' ? 0.35 + smoothstep(0, 5, this.t) * 0.4 : 1, boost: s.phase !== 'ready', speed: s.craft.speed, g: 1 });
    if (handoff) void app.go('sortie/flight', { cut: true });
  }
}
