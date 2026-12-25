import { Color, DirectionalLight, HalfFloatType, HemisphereLight, type InstancedBufferGeometry, InstancedMesh, Light, type Material, Mesh, Object3D, PerspectiveCamera, Quaternion, Scene, Vector3, type WebGLRenderer, WebGLRenderTarget } from 'three';
import type { OpponentDef } from '../data/opponents';
import type { Loadout } from '../data/parts';
import type { Quality } from '../data/save';
import type { StageDef } from '../data/stages';
import { clamp, damp, lerp, noise2, smoothstep } from '../sim/noise';
import { CAT_END, CAT_START, CAT_X, DECK_Y, GEAR_H, type FlightSession } from '../sim/session';
import type { Duel, DuelEvent } from '../sim/duel';
import type { Foe } from '../sim/foe';
import { castOf } from '../data/fleet-foes';
import { computeBuild } from '../data/parts';
import { Gauntlet } from '../sim/gauntlet';
import { Terrain } from '../sim/terrain';
import { atmo, setAtmosphere } from './atmosphere';
import { Aurora } from './aurora';
import { CarrierModel } from './carrier';
import { Clouds, OCCLUDER_LAYER } from './clouds';
import { ChaseRig, type ChaseTarget } from './chase';
import { AirStreaks, GateRings, Particles, Ribbon, VaporCone } from './effects';
import { ArmsFx, tint } from './fx/arms-fx';
import type { FoeView } from './fx/fx';
import { Kit, RING, uPx } from './fx/ink';
import { EMBER, splash, surf } from './fx/splash';
import { StatusFx } from './fx/status';
import { Islands } from './islands';
import { JetModel } from './jet';
import { Ocean } from './ocean';
import { QUALITY } from './pipeline';
import { bakeSkyEnv, createSky } from './sky';
import { TurretView } from './turret';
import { UltFx } from './ult-fx';
import { WarScene } from './war';
import { Motes, Plume } from './weather';

export type ViewMode = 'chase' | 'cockpit';

const WHITE = new Color(1, 1, 1);
const FIRE = new Color(1, 0.42, 0.1);
const SOOT = new Color(0.12, 0.11, 0.11);
const SPARK = new Color(1, 0.72, 0.3);
const HAZE = new Color(0.62, 0.62, 0.64);
const SHOW_SMOKE = [new Color(1, 1, 1), new Color(1, 0.2, 0.16), new Color(0.16, 0.4, 1)];

/** 敵機の絵の、ふつうの大きさ。遠くでも形が分かるよう、少し大きく見せる */
const FOE_SCALE = 1.3;

/** 敵1機ぶんの絵。機体と、翼端の雲 */
class FoeRig implements FoeView {
  readonly jet = new JetModel('full');
  readonly object = this.jet.object;
  readonly ribbons = [new Ribbon(0.26), new Ribbon(0.26)];
  /** いま受け持っている敵 */
  foe: Foe | null = null;
  /** いま付けている装備の持ち主 */
  id = '';
  /** 神鳥に貫かれて、描かずにおく残り秒数 */
  pierced = 0;

  constructor() {
    this.object.visible = false;
    this.object.scale.setScalar(FOE_SCALE);
    this.jet.setGear(0);
  }
  clear() {
    for (const r of this.ribbons) r.clear();
  }
}

/** 機体の形をしていない敵(対艦ミサイル、砲台)の、居場所だけの目印。絵は WarScene が描く */
class Mark implements FoeView {
  readonly jet = null;
  readonly object = new Object3D();
  foe: Foe | null = null;
}

/** 屋外のシーン一式。ステージの差し替え、機体と空母、カメラを受け持つ */
export class World {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(62, 1, 1, 40000);
  readonly jet = new JetModel('full');
  readonly carrier = new CarrierModel();
  stage: StageDef | null = null;
  terrain: Terrain | null = null;
  view: ViewMode = 'chase';
  lookBack = false;
  /** 敵のほうへカメラを向ける */
  focusFoe = false;
  baseFov = 62;
  /** 速度感の演出の強さ(画面のブラーに使う) */
  rush = 0;
  /** 設定: 画面が機体と一緒に傾く割合と、速度の演出の強さ。どちらも 0..1 */
  tilt = 0.3;
  speedFx = 0.8;
  shake = 0;
  /** 画面全体にかける演出。veil の色を amount 0..1 だけ重ね、mono 0..1 だけ色を抜く。Pipeline が使う */
  readonly screen = { veil: new Color(1, 1, 1), amount: 0, mono: 0 };

  private readonly sun = new DirectionalLight(0xffffff, 4);
  private readonly hemi = new HemisphereLight(0xffffff, 0x24343c, 0.3);
  private readonly sky = createSky();
  private ocean: Ocean;
  private readonly clouds = new Clouds();
  private readonly aurora = new Aurora();
  private readonly plume = new Plume();
  private readonly motes = new Motes();
  private readonly islands = new Islands();
  private readonly particles = new Particles();
  private readonly ribbons = [new Ribbon(), new Ribbon()];
  /** 敵機。同時に出る数だけ増やし、使い回す */
  private readonly foes: (FoeRig | Mark)[] = [];
  private duel: Duel | null = null;
  private readonly kit = new Kit(this.particles);
  private readonly arms = new ArmsFx(this.kit);
  private readonly status = new StatusFx(this.kit);
  private readonly ult = new UltFx('player', this.kit, this.arms, () => this.jet, () => this.foe, this.foes, this.camera, this.screen);
  /** ボスの ULT。画面全体の色は変えない */
  private readonly foeUlt = new UltFx('enemy', this.kit, this.arms, () => this.jetOf(this.master), () => this.jet, this.foes, this.camera, { veil: new Color(), amount: 0, mono: 0 }, () => (this.master ?? this.duel!.focus).fighter);
  /** foeUlt の演出の持ち主。墜ちたあとも、次のボスが現れるまで替わらない */
  private master: Foe | null = null;
  private readonly war = new WarScene(this.scene, this.kit, this.carrier.object);
  private readonly turret = new TurretView();
  /** 自機とカメラの大きさの倍率。大きくした母艦の甲板にいる間だけ、母艦に合わせる */
  bulk = 1;
  private readonly streaks = new AirStreaks();
  private readonly cone = new VaporCone();
  private readonly rig = new ChaseRig();
  private readonly target: ChaseTarget = { pos: new Vector3(), quat: new Quaternion(), speed: 0, boosting: false, brake: 0, rolling: false, assist: true };
  private gates: GateRings | null = null;
  private env: WebGLRenderTarget | null = null;
  private detail = 1;
  private detailBuilt = 0;

  private readonly camPos = new Vector3();
  private readonly camQuat = new Quaternion();
  private readonly v = new Vector3();
  private readonly v2 = new Vector3();
  private readonly look = new Vector3();
  private readonly q = new Quaternion();
  private fov = 62;
  private smokeN = 0;
  private emit = 0;
  private time = 0;

  constructor(private readonly renderer: WebGLRenderer, quality: Quality) {
    this.sun.castShadow = true;
    this.sun.shadow.normalBias = 0.06;
    this.sun.shadow.bias = -0.0002;
    this.ocean = new Ocean(QUALITY[quality].detail);
    this.scene.add(this.sky, this.ocean.mesh, this.sun, this.sun.target, this.hemi, this.carrier.object, this.jet.object, this.islands.group, this.particles.mesh, this.streaks.mesh, this.cone.mesh, this.clouds.composite, this.aurora.mesh, this.plume.mesh, this.motes.mesh, this.kit.group, this.arms.missiles.mesh, this.ult.group, this.foeUlt.group, this.turret.object);
    for (const r of this.ribbons) this.scene.add(r.mesh);
    this.crew(1);
    this.carrier.object.traverse((o) => { if (o instanceof Mesh) o.layers.enable(OCCLUDER_LAYER); });
    this.sortGlass(this.scene);
    this.setQuality(quality);
  }

  /** 半透明の部品(風防など)は、雲を重ねたあとに描く */
  private sortGlass(root: Object3D) {
    root.traverse((o) => {
      if (o instanceof Mesh && (o.material as Material).transparent && o.renderOrder === 0) o.renderOrder = 9;
    });
  }

  /** 敵機の絵を、n 機ぶん用意する */
  private crew(n: number) {
    while (this.foes.filter((r) => r.jet).length < n) {
      const r = new FoeRig();
      this.sortGlass(r.jet.object);
      this.scene.add(r.jet.object, ...r.ribbons.map((x) => x.mesh));
      this.foes.push(r);
    }
  }
  private rigOf(x?: Foe) {
    return this.foes.find((r) => r.foe === x) ?? this.foes[0];
  }
  /** 機体の絵。受け持つ絵がもうなければ、どれか1つを返す */
  private jetOf(x: Foe | null) {
    return (this.foes.find((r) => r.jet && r.foe === x) ?? this.foes.find((r) => r.jet))!.jet!;
  }
  /** いま狙っている敵の絵 */
  get foe(): { readonly object: Object3D } {
    return this.rigOf(this.duel?.focus);
  }

  setQuality(q: Quality) {
    const o = QUALITY[q];
    this.detail = o.detail;
    this.clouds.setQuality(o.cloudSteps, o.cloudScale);
    this.sun.shadow.mapSize.setScalar(o.shadow);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
    // 描き先の形式が本番と違うと、GPU 側の準備がやり直しになる
    this.warmTarget.dispose();
    this.warmTarget = new WebGLRenderTarget(4, 4, { type: HalfFloatType, samples: o.samples });
    if (this.stage && this.detailBuilt !== this.detail) {
      const { ship } = this.ocean;
      this.scene.remove(this.ocean.mesh);
      this.ocean.dispose();
      this.ocean = new Ocean(this.detail);
      this.ocean.setShip(ship);
      this.scene.add(this.ocean.mesh);
      const s = this.stage;
      this.stage = null;
      this.load(s);
    }
  }

  /** ステージを切り替える。同じステージなら何もしない */
  load(s: StageDef) {
    if (this.stage === s) return;
    this.stage = s;
    this.detailBuilt = this.detail;
    setAtmosphere(s);
    surf.lava = s.surface === 'lava';
    this.terrain = new Terrain(s.islands, s.seed);
    this.ocean.setStage(s, this.terrain);
    this.islands.setStage(s, this.terrain, this.detail);
    this.env?.dispose();
    this.scene.environment = (this.env = bakeSkyEnv(this.renderer)).texture;
    this.scene.environmentIntensity = 0.85;
    this.sun.color.set(s.sun.color);
    this.sun.intensity = s.sun.intensity;
    this.hemi.color.set(s.sky.ambient);
    // 下からの照り返し。溶岩の空域では、機体と船の腹が赤く照らされる
    this.hemi.groundColor.set(s.sky.under ?? 0x24343c);
    this.hemi.intensity = s.sky.fill ?? 0.3;
    this.aurora.mesh.visible = !!s.sky.aurora;
    this.plume.setStage(s);
    this.motes.setStage(s);
    const night = s.surface === 'lava' ? 1 : 1 - smoothstep(4, 22, s.sun.elevation);
    this.carrier.setNight(night);
    this.war.setNight(night, s.surface === 'lava');
    this.renderer.toneMappingExposure = s.exposure;
    this.resetEffects();
  }

  resetEffects() {
    this.particles.clear();
    for (const r of [...this.ribbons, ...this.foes]) if (!(r instanceof Mark)) r.clear();
    this.war.clear();
    this.streaks.mesh.visible = this.cone.mesh.visible = false;
    this.smokeN = 0;
    this.vel.set(0, 0, 0);
    this.kit.clear();
    this.arms.clear();
    this.ult.clear();
    this.foeUlt.clear();
  }

  setSession(s: FlightSession | null) {
    if (this.gates) {
      this.scene.remove(this.gates.mesh);
      this.gates.dispose();
      this.gates = null;
    }
    this.resetEffects();
    if (s?.course.gates.length) {
      this.gates = new GateRings(s.course);
      this.scene.add(this.gates.mesh);
    }
    this.focusFoe = false;
    this.master = null;
    this.bulk = s?.size ?? 1;
    this.carrier.object.scale.setScalar(this.bulk);
    this.ocean.setShip(this.bulk);
    this.turret.object.visible = false;
    this.duel = s?.duel ?? null;
    for (const r of this.foes) {
      r.object.visible = false;
      r.foe = null;
    }
    for (const x of this.duel?.foes ?? []) this.assign(x);
    this.war.setup(s);
    if (!s) this.jet.setState({ speed: 0, firing: false, heat: 0, missiles: null });
    this.jet.object.visible = true;
    this.view = 'chase';
    this.lookBack = false;
    this.jet.setCockpitView(false);
    // 自機の材質を入れ替える ULT(幻影)は、入れ替えた姿でも一度描いておく
    this.foeUlt.setup(null, [], () => {});
    this.ult.setup(s, s?.duel ? [s.duel.ult.spec] : [], (o) => { this.warm(o); if (o === this.jet.object) this.rehearse(); });
    if (s?.duel) for (const o of [this.kit.group, this.arms.missiles.mesh, this.particles.mesh, this.cone.mesh, this.streaks.mesh, this.ribbons[0].mesh]) this.warm(o);
  }

  /** 敵機の形と塗装を、相手に合わせる */
  private dress(r: FoeRig, o: OpponentDef) {
    r.object.scale.setScalar(o.scale ?? FOE_SCALE);
    if (r.id === o.id) return;
    this.foeUlt.clear();
    r.jet.setLoadout(o.loadout);
    r.id = o.id;
  }

  /** 連戦と母艦戦で、あとから出てくる相手すべての形、塗装、ULT を、出撃前に一度ずつ描いておく */
  rehearseCast(s: FlightSession) {
    const r = this.foes.find((x) => x instanceof FoeRig)!;
    for (const o of s.battle ? castOf(s.battle.grade) : Gauntlet.cast) {
      this.dress(r, o);
      this.foeUlt.setup(s, o.ults ?? [], (x) => { this.warm(x); if (x === r.object) this.rehearse(); });
      this.rehearse();
    }
    this.foeUlt.setup(null, [], () => {});
    if (!s.battle) {
      this.dress(r, s.duel!.def);
      return;
    }
    // 乗り換える機体も、ULT の演出ごと先に描いておく。最後に、はじめに乗る機体へ戻す
    const { planes, at } = s.battle;
    for (const p of [...planes.filter((_, i) => i !== at), planes[at]]) {
      this.setLoadout(p.loadout);
      this.ult.setup(s, [computeBuild(p.loadout).ult], (o) => { this.warm(o); if (o === this.jet.object) this.rehearse(); });
      this.rehearse();
    }
  }

  /** 母艦戦で、別の機体に乗り換えた */
  board(s: FlightSession) {
    this.setLoadout(s.battle!.plane.loadout);
    this.ult.setup(s, [s.duel!.ult.spec], () => {});
    for (const r of this.ribbons) r.clear();
    this.jet.object.visible = true;
    this.jet.setGear(1);
    this.jet.setState({ speed: 0, firing: false, heat: 0, missiles: null });
    this.carrier.setCatapult(0);
    this.snapChase(s);
  }

  /** 材質を先に組み立てる。初めて画面に出た瞬間に、動きが止まるのを防ぐ */
  private warm(o: Object3D) {
    const rt = this.renderer.getRenderTarget();
    // 本番と同じ、画面ではない描き先へ向けておかないと、別の材質として組み立て直しになる
    this.renderer.setRenderTarget(this.warmTarget);
    this.renderer.compile(o, this.camera, this.scene);
    this.renderer.setRenderTarget(rt);
  }
  private warmTarget = new WebGLRenderTarget(1, 1);

  /**
   * 出撃前の暗転の間に、隠れている物も含めて、小さな描き先へ一度だけ描く。
   * 材質を組み立てておいても、GPU 側の準備は初めて描く瞬間に走り、戦闘中に数十ミリ秒止まることがあるため
   */
  rehearse() {
    const back: (() => void)[] = [], rt = this.renderer.getRenderTarget();
    this.scene.traverse((o) => {
      // 明かりの数が変わると、すべての材質が組み立て直しになる
      if (o instanceof Light) return;
      const { visible, frustumCulled } = o;
      back.push(() => { o.visible = visible; o.frustumCulled = frustumCulled; });
      o.visible = true;
      o.frustumCulled = false;
      if (!(o instanceof Mesh)) return;
      // まだ1つも出ていない粒や弾も、1つぶん描く(中身は 0 なので、大きさのない点になる)
      const g = o.geometry as InstancedBufferGeometry;
      if (o instanceof InstancedMesh && o.count === 0) {
        o.count = 1;
        back.push(() => { o.count = 0; });
      }
      if (g.instanceCount === 0) {
        g.instanceCount = 1;
        back.push(() => { g.instanceCount = 0; });
      }
    });
    this.renderer.setRenderTarget(this.warmTarget);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(rt);
    for (const f of back) f();
  }

  setLoadout(l: Partial<Loadout>) {
    // 幻影の途中で飛行をやめた場合に、入れ替えていた材質を先に戻す(あとから戻すと、新しい塗装を上書きする)
    this.ult.clear();
    this.jet.setLoadout(l);
  }

  showGates(on: boolean) {
    if (this.gates) this.gates.mesh.visible = on;
  }

  popGate(i: number) {
    this.gates?.pop(i);
  }

  /** 自機の墜落 */
  explode(at: Vector3, sea: boolean) {
    this.jet.object.visible = false;
    this.shake = 1;
    this.blast(at, 1, sea);
  }

  /** 火花。命中の手ごたえ。色は、当たった弾に合わせる */
  spark(at: Vector3) {
    const { color, vel } = this.hit;
    this.kit.flashes.add(at, vel, 1.4, 5, color, 0.16);
    this.kit.sparks.burst(at, vel, 5, 75, color, { life: 0.38, width: 1.2 });
    this.particles.add({ pos: at, size: 2, grow: 7, life: 0.7, color: SOOT, alpha: 0.5 });
  }

  /** 空中の小さな爆発(ミサイル)。小型のものは、火の玉と火花だけにする */
  pop(at: Vector3, hit: boolean) {
    const k = this.boom, { flashes, sparks } = this.kit;
    this.boom = 1;
    // 自機のそばの爆発は、機体と一緒に動かして弱める。空中に残すと、カメラが中を通り抜けて、画面が一瞬光る
    const mine = at.distanceTo(this.jet.object.position) < 70, base = mine ? this.vel : null, dim = mine ? 0.4 : 1;
    flashes.add(at, base, 4 * k, (hit ? 26 : 15) * k * (mine ? 0.6 : 1), FIRE, 0.32, dim);
    if (k < 0.7) {
      sparks.burst(at, base, 8, 70, FIRE, { life: 0.5, fall: 30, width: 1.3 });
      if (!mine) this.blast(at, 0.12, false);
      return;
    }
    flashes.add(at, base, 6 * k, 40 * k, SPARK, 0.4, 0.5 * dim, RING);
    sparks.burst(at, base, Math.round(14 * k), 110, SPARK, { life: 0.8, fall: 40, width: 1.6 });
    this.blast(at, (hit ? 0.55 : 0.32) * Math.min(1.5, k) * (mine ? 0.4 : 1), false);
    if (at.distanceTo(this.camera.position) < 120) this.shake = Math.max(this.shake, 0.5);
  }

  blast(at: Vector3, k: number, sea: boolean) {
    const vel = new Vector3(), flame = sea && surf.lava ? EMBER : FIRE;
    for (let i = 0; i < 90 * k; i++) {
      vel.set(Math.random() - 0.5, Math.random() * 0.9, Math.random() - 0.5).normalize().multiplyScalar((18 + Math.random() * 60) * (0.5 + k * 0.5));
      if (sea) this.particles.add(splash({ pos: at, vel, size: 6 + Math.random() * 8, grow: 14, life: 1.4 + Math.random() * 1.6, alpha: 0.7, drag: 1.6 }));
      if (i < 55 * k) this.particles.add({ pos: at, vel: vel.multiplyScalar(0.55), size: (5 + Math.random() * 9) * (0.4 + k * 0.6), grow: 12, life: 0.5 + Math.random() * 0.9, color: flame, alpha: 0.9, glow: 1, drag: 1.9 });
      if (i < 50 * k) this.particles.add({ pos: at, vel: vel.multiplyScalar(0.7), size: 9 * (0.4 + k * 0.6), grow: 15, life: 3 + Math.random() * 3, color: SOOT, alpha: 0.75, drag: 1.1 });
    }
  }

  /** 画面が回っている強さ 0..1。周辺を少し暗くして酔いを抑えるのに使う */
  get swing() {
    return this.view === 'chase' ? smoothstep(0.5, 1.6, this.rig.turn) : 0;
  }

  /** 自機の速さ */
  private readonly vel = new Vector3();

  /** 出撃中の機体と演出を、セッションの状態に合わせる */
  syncSession(s: FlightSession, dt: number) {
    const c = s.craft;
    const obj = this.jet.object;
    this.vel.copy(c.vel);
    obj.position.copy(s.viewPos);
    obj.quaternion.copy(s.viewQuat);
    const flying = s.phase === 'flight' || s.phase === 'climb';
    // 甲板を離れたら、上昇しながら元の大きさに戻す。カメラも同じだけ寄るので、画面の上では変わって見えない
    this.bulk = s.phase === 'ready' || s.phase === 'stroke' ? s.size : s.phase === 'climb' ? lerp(s.size, 1, smoothstep(0.2, 2.4, s.phaseTime)) : 1;
    obj.scale.setScalar(this.bulk);

    if (s.phase === 'ready' || s.phase === 'stroke') {
      obj.position.y += Math.sin(this.time * 23) * 0.012;
      this.jet.setGear(1);
      this.carrier.setCatapult(s.phase === 'ready' ? 0 : clamp((CAT_START - c.pos.z / s.size) / (CAT_START - CAT_END), 0, 1));
      this.carrier.setDeflector(1);
    } else {
      this.jet.setGear(s.phase === 'climb' ? 1 - smoothstep(0.4, 1.8, s.phaseTime) : 0);
    }
    const burner = c.boosting ? 1 : 0;
    // 幻影の間は、噴射の炎も弱く見せる
    this.jet.setBurner(s.phase === 'ready' ? 0 : burner * (s.duel?.player.hidden ? 0.45 : 1.3));
    this.jet.setControls(c.surf.pitch, c.surf.roll, c.surf.brake);
    const me = s.duel?.player;
    this.jet.setState({ speed: c.speed, firing: me?.firing ?? false, heat: me?.glow ?? 0, missiles: me ? me.missiles : null });
    this.jet.update(dt);
    this.gates?.update(dt);

    const steps = this.tickEmit(dt, 60);
    if (s.phase === 'ready' || s.phase === 'stroke') this.catapultSteam(steps, s.phase === 'stroke', s.size);
    if (s.phase === 'crashed' || s.phase === 'aboard' || s.phase === 'ended') {
      if (s.phase === 'aboard') obj.visible = false;
      for (const r of this.ribbons) r.mesh.visible = false;
      this.streaks.mesh.visible = false;
      return;
    }

    obj.updateMatrixWorld();
    const vapor = flying ? smoothstep(5, 8.5, c.g) * 0.5 : 0;
    this.ribbons[0].update(this.v.copy(this.jet.anchors.wingtipL).applyMatrix4(obj.matrixWorld), vapor, this.camera.position);
    this.ribbons[1].update(this.v.copy(this.jet.anchors.wingtipR).applyMatrix4(obj.matrixWorld), vapor, this.camera.position);

    if (s.smokeTime > 0) {
      const col = SHOW_SMOKE[Math.floor((10 - s.smokeTime) / 3.34) % 3];
      for (let i = 0; i < steps; i++) {
        this.v.set(0, -0.2, 9 + (i / Math.max(1, steps)) * c.speed * dt).applyMatrix4(obj.matrixWorld);
        this.particles.add({ pos: this.v, size: 2.2, grow: 2.6, life: 7, color: col, alpha: 0.5, vel: this.v2.set((Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, 0) });
      }
    }
    // 海面すれすれの水しぶき。溶岩では、火の粉が舞い上がる
    const low = 1 - smoothstep(9, 34, c.pos.y);
    if (flying && low > 0 && (this.terrain?.heightAt(c.pos.x, c.pos.z) ?? -1) < 0) {
      for (let i = 0; i < steps; i++) {
        const side = i % 2 ? 1 : -1, back = 14 + Math.random() * 5;
        this.v.set(c.pos.x + c.right.x * side * (2 + Math.random() * 4) - c.fwd.x * back, 0.6, c.pos.z + c.right.z * side * (2 + Math.random() * 4) - c.fwd.z * back);
        this.v2.set(c.right.x * side * 9, 7 + Math.random() * 9, c.right.z * side * 9).addScaledVector(c.vel, 0.12);
        this.particles.add(splash({ pos: this.v, vel: this.v2, size: 1.6, grow: 9, life: 1.1, alpha: 0.42 * low, drag: 1.4 }));
      }
    }
    this.cone.update(dt, obj.position, obj.quaternion);
    const fast = smoothstep(200, 560, c.speed);
    this.streaks.update(c.vel, c.speed, flying && !s.seat ? (0.15 + 0.85 * fast) * smoothstep(170, 260, c.speed) * this.speedFx : 0);
    // 旋回中は景色が横に流れるので、放射状のぼかしは弱める
    const steady = 1 - smoothstep(0.25, 0.9, this.rig.turn) * 0.7;
    this.rush = s.seat ? 0 : (flying ? fast * 0.062 + (c.boosting ? 0.02 : 0) : s.phase === 'stroke' ? 0.03 : 0) * this.speedFx * steady;
  }

  /** 空中戦の出来事のうち、見た目に関わるもの。火花(spark)と爆発(pop)は、このあとに呼ばれる */
  onDuel(e: DuelEvent, s: FlightSession) {
    const d = s.duel!;
    switch (e.type) {
      case 'spawn':
        this.enlist(e.foe, s);
        break;
      case 'hit':
        this.hit.color = e.by === 'ult' ? tint(d.ult.spec.color) : this.arms.blaze ?? tint(d.player.gun.look.color);
        this.hit.vel.copy(e.foe.fighter.craft.vel);
        break;
      case 'boom':
        this.boom = this.arms.boomSize(e.pos) ?? (d.ult.bits.length ? 0.65 : 1);
        break;
      case 'split':
        this.arms.split(e.pos);
        break;
      case 'intercept':
        this.arms.intercept(e.pos, d.ult.phase ? tint(d.ult.spec.color) : tint(d.player.gun.look.color));
        break;
      case 'dying':
      case 'down': {
        // とどめの光。爆発の煙(blast)は、このあとに呼ばれる
        const end = e.type === 'down', at = end ? e.pos : e.foe.fighter.viewPos, vel = end ? null : e.foe.fighter.craft.vel, c = e.by === 'ult' ? tint(d.ult.spec.color) : SPARK;
        this.kit.flashes.add(at, vel, 8, end ? 52 : 26, c, end ? 0.5 : 0.35, 0.9);
        this.kit.flashes.add(at, vel, 10, end ? 110 : 60, c, end ? 0.8 : 0.5, 0.8, RING);
        this.kit.sparks.burst(at, vel, end ? 46 : 22, end ? 190 : 130, c, { life: end ? 1.5 : 0.8, fall: 60, width: 2 });
        break;
      }
      case 'ram':
        if (e.side === 'enemy') break;
        // 当たる半径が広いほど、手前で当たるので、すれ違うまでに時間がかかる
        (this.rigOf(e.foe) as FoeRig).pierced = (d.ult.spec.size + 36) / 480;
        break;
      case 'blink':
        if (e.side === 'enemy') {
          (this.rigOf(e.foe) as FoeRig).clear();
          break;
        }
        // 跳んだ先へ、カメラも一緒に移す。翼端の雲は、前の場所とつながらないよう切る
        for (const r of this.ribbons) r.clear();
        this.snapChase(s);
        break;
    }
    this.ult.on(e);
    this.foeUlt.on(e);
    this.war.on(e);
  }
  /** 敵に、空いている絵を割り当てる。機体の形や塗装が替わったら true */
  private assign(x: Foe) {
    const { foes } = this, idle = (v: FoeRig | Mark) => v.foe === x || !v.foe || v.foe.down || !this.duel!.foes.includes(v.foe);
    if (x.gear) {
      let m = foes.find((v): v is Mark => v instanceof Mark && idle(v));
      if (!m) foes.push((m = new Mark()));
      m.foe = x;
      return false;
    }
    const free = () => foes.find((v): v is FoeRig => v instanceof FoeRig && v.foe === x) ?? foes.find((v): v is FoeRig => v instanceof FoeRig && idle(v));
    let r = free();
    if (!r) {
      this.crew(foes.filter((v) => v.jet).length + 1);
      r = foes[foes.length - 1] as FoeRig;
    }
    r.foe = x;
    r.pierced = 0;
    r.clear();
    const same = r.id === x.def.id;
    this.dress(r, x.def);
    return !same;
  }

  /** 現れた敵に、機体の絵を割り当てる。連戦では、遠くに現れたところで姿を替える */
  private enlist(x: Foe, s: FlightSession) {
    if (this.assign(x)) this.ult.swap();
    if (x !== this.duel!.boss || !x.def.ults) return;
    this.master = x;
    this.foeUlt.setup(s, x.def.ults, () => {});
  }
  /** 次に出す火花の色と、当たった相手の速さ。次の爆発の大きさ */
  private readonly hit = { color: SPARK, vel: new Vector3() };
  private boom = 1;

  /** 敵機、弾、ミサイル、フレア、煙を、戦闘の状態に合わせる */
  syncDuel(d: Duel, dt: number) {
    this.foeEmit += dt * 60;
    const steps = Math.min(4, Math.floor(this.foeEmit));
    this.foeEmit -= Math.floor(this.foeEmit);
    for (const r of this.foes) this.syncFoe(r, d, steps, dt);
    if (d.player.alive) this.damageSmoke(d.player.craft.pos, d.player.craft.fwd, d.player.hp / d.player.maxHp, steps, false);

    this.kit.begin();
    // 計算は一定の間隔で進むので、描く時刻とは少しずれる。そのぶんを戻さないと、弾が細かく震えて見える
    const me = d.player.craft, lag = Math.min(1 / 60, me.pos.distanceTo(this.jet.object.position) / Math.max(1, me.speed));
    const cockpit = this.view === 'cockpit';
    this.arms.update(d, this.jet.object, this.foes, this.camera.position, lag, cockpit, dt);
    this.status.update(d, this.foes, this.camera.position, dt);
    this.ult.update(dt, cockpit, lag);
    this.foeUlt.update(dt, false, lag);
    this.war.sync(d, this.camera.position, dt);
    if (d.seat === 'turret') this.turret.update(this.camera, this.kit, d.shots !== this.shots, dt);
    this.shots = d.shots;
    for (const f of d.flares) {
      for (let i = 0; i < Math.min(steps, 1); i++) {
        this.particles.add({ pos: f.pos, vel: f.vel, size: 3.2, grow: -4, life: 0.3, color: SPARK, alpha: 1, glow: 1 });
        this.particles.add({ pos: f.pos, size: 1.4, grow: 3, life: 1.6, color: WHITE, alpha: 0.4 });
      }
    }
    this.kit.end(dt);
  }
  private foeEmit = 0;

  private syncFoe(r: FoeRig | Mark, d: Duel, steps: number, dt: number) {
    const x = r.foe, obj = r.object;
    if (r instanceof Mark) {
      obj.visible = !!x && x.alive;
      if (!x) return;
      obj.position.copy(x.fighter.viewPos);
      obj.quaternion.copy(x.fighter.viewQuat);
      return;
    }
    r.pierced -= dt;
    // カメラが敵機の中を通り抜ける一瞬は描かない(画面が機体の色で埋まってしまう)
    obj.visible = !!x && d.active && !x.down && r.pierced <= 0 && x.fighter.viewPos.distanceTo(this.camera.position) > 14;
    if (!x || !obj.visible) {
      for (const b of r.ribbons) b.mesh.visible = false;
      return;
    }
    const e = x.fighter, c = e.craft, falling = x.dying >= 0;
    obj.position.copy(e.viewPos);
    obj.quaternion.copy(e.viewQuat);
    r.jet.setBurner(c.boosting && !falling ? 1.3 : 0);
    r.jet.setControls(c.surf.pitch, c.surf.roll, c.surf.brake);
    r.jet.setState({ speed: c.speed, firing: e.firing, heat: e.glow, missiles: e.missiles });
    r.jet.update(dt);
    obj.updateMatrixWorld();
    const vapor = falling ? 0 : smoothstep(4, 7, c.g) * 0.55, { wingtipL, wingtipR } = r.jet.anchors;
    r.ribbons[0].update(this.v.copy(wingtipL).applyMatrix4(obj.matrixWorld), vapor, this.camera.position);
    r.ribbons[1].update(this.v.copy(wingtipR).applyMatrix4(obj.matrixWorld), vapor, this.camera.position);
    this.damageSmoke(e.viewPos, c.fwd, falling ? 0 : e.hp / e.maxHp, steps, falling);
  }

  /** 傷ついた機体が引く煙。残りが少ないほど黒く、最後は火が混じる */
  private damageSmoke(p: Vector3, fwd: Vector3, hp: number, steps: number, burning: boolean) {
    if (hp > 0.65 && !burning) return;
    for (let i = 0; i < steps; i++) {
      if (!burning && Math.random() > 1.1 - hp * 0.8) continue;
      this.v.copy(p).addScaledVector(fwd, -8 - Math.random() * 4);
      this.particles.add({ pos: this.v, size: burning ? 4 : 1.6, grow: burning ? 7 : 4, life: burning ? 2.6 : 1.5, color: hp < 0.35 || burning ? SOOT : HAZE, alpha: burning ? 0.8 : 0.5 });
      if (burning || hp < 0.3) this.particles.add({ pos: this.v, size: burning ? 4.5 : 1.6, grow: 2, life: 0.32, color: FIRE, alpha: 0.9, glow: 1 });
    }
  }

  private tickEmit(dt: number, rate: number) {
    this.emit += dt * rate;
    const n = Math.floor(this.emit);
    this.emit -= n;
    return n;
  }

  private catapultSteam(n: number, stroke: boolean, k: number) {
    for (let i = 0; i < n; i++) {
      this.smokeN++;
      if (!stroke && this.smokeN % 3) continue;
      const z = lerp(CAT_START + 4, CAT_END, Math.random() ** (stroke ? 1 : 1.7));
      this.v.set(CAT_X + (Math.random() - 0.5) * 0.8, DECK_Y + 0.3, z).multiplyScalar(k);
      this.v2.set(0.6 + Math.random() * 1.6, 0.8 + Math.random() * 1.6, 5 + Math.random() * 4).multiplyScalar(k);
      this.particles.add({ pos: this.v, vel: this.v2, size: 0.9 * k, grow: 2.3 * k, life: 1.5 + Math.random() * 1.6, color: WHITE, alpha: stroke ? 0.42 : 0.24, drag: 0.4 });
    }
  }

  /** 甲板に置いた状態にする */
  parkOnDeck() {
    const o = this.jet.object, k = this.bulk;
    o.position.set(CAT_X, DECK_Y + GEAR_H, CAT_START).multiplyScalar(k);
    o.scale.setScalar(k);
    o.quaternion.identity();
    o.visible = true;
    this.jet.setGear(1);
    this.jet.setBurner(0);
    this.jet.setControls(0, 0, 0);
  }

  /** カメラを目標へ寄せる。rate を省くと、瞬時に移す */
  aim(pos: Vector3, look: Vector3, up: Vector3, fov: number, dt: number, rate = 0) {
    const cam = this.camera;
    this.nearBy(1);
    const k = rate ? damp(rate, dt) : 1;
    this.camPos.lerp(pos, k);
    cam.position.copy(this.camPos);
    cam.up.copy(up);
    cam.lookAt(look);
    if (rate) cam.quaternion.copy(this.camQuat.slerp(cam.quaternion, k));
    else this.camQuat.copy(cam.quaternion);
    this.setFov(fov, k);
  }

  private setFov(f: number, k: number) {
    this.fov = lerp(this.fov, f, k);
    // 縦長の画面では、左右が狭くなりすぎないよう縦の画角を広げる
    const tall = Math.max(1, 1.15 / this.camera.aspect) ** 0.6;
    const v = (Math.atan(Math.tan((this.fov * Math.PI) / 360) * tall) * 360) / Math.PI;
    if (Math.abs(this.camera.fov - v) > 0.01) {
      this.camera.fov = v;
      this.camera.updateProjectionMatrix();
    }
  }

  private chaseTarget(s: FlightSession) {
    const c = s.craft, t = this.target;
    t.speed = c.speed;
    t.boosting = c.boosting;
    t.brake = c.surf.brake;
    t.rolling = c.rolling;
    t.assist = c.assist || s.phase !== 'flight';
    t.extra = this.jet.camera;
    t.size = this.bulk;
    t.pos = s.viewPos;
    t.quat = s.viewQuat;
    return t;
  }

  snapChase(s: FlightSession) {
    this.rig.snap(this.chaseTarget(s));
    this.updateChase(s, 0, true);
  }

  /** 飛行中のカメラ。追従視点の動きは ChaseRig が決める */
  updateChase(s: FlightSession, dt: number, snap = false) {
    const c = s.craft, cam = this.camera;
    const cockpit = this.view === 'cockpit' && s.phase !== 'crashed';
    this.jet.setCockpitView(cockpit);
    this.nearBy(cockpit ? 0.12 : 1);
    this.rig.tilt = this.tilt;
    const foe = this.focusFoe && s.duel?.active && !s.duel.down && !cockpit ? s.duel.enemy.viewPos : null;
    this.rig.update(this.chaseTarget(s), dt, this.lookBack && !foe, foe);
    // 画角は速さに合わせてゆっくり広げる。急に変えると酔いやすい
    const fov = this.baseFov + (smoothstep(180, 560, c.speed) * 13 + (c.boosting ? 4 : 0)) * this.speedFx;

    if (cockpit) {
      cam.quaternion.copy(s.viewQuat);
      cam.position.copy(this.jet.anchors.eye).applyQuaternion(s.viewQuat).add(s.viewPos);
      if (this.lookBack) cam.quaternion.multiply(this.q.setFromAxisAngle(this.v2.set(0, 1, 0), Math.PI));
      this.setFov(fov + 6, snap ? 1 : damp(2, dt));
    } else {
      cam.position.copy(this.rig.pos);
      cam.quaternion.copy(this.rig.quat);
      const floor = Math.max(1.5, (this.terrain?.heightAt(cam.position.x, cam.position.z) ?? 0) + 2);
      if (cam.position.y < floor) cam.position.y = floor;
      this.setFov(fov, snap ? 1 : damp(2, dt));
    }
    // 揺れは射出や爆発のような出来事だけに使う。飛行中ずっと揺らすと酔う
    const buffet = this.shake * 0.03 + (s.phase === 'stroke' ? 0.006 : 0);
    if (buffet > 0) {
      const t = this.time * 17;
      this.q.set(noise2(t, 1) * buffet, noise2(t, 7) * buffet, noise2(t, 13) * buffet, 1).normalize();
      cam.quaternion.multiply(this.q);
    }
    this.camPos.copy(cam.position);
    this.camQuat.copy(cam.quaternion);
  }

  /** 砲手の席からの眺め。向きは照準そのもの。機体に載っているときは、機体の後ろの上から見る */
  updateSeat(s: FlightSession, dt: number, snap = false) {
    const cam = this.camera, turret = s.seat === 'turret';
    this.outside();
    this.nearBy(1);
    cam.quaternion.copy(s.aimQuat);
    cam.position.copy(s.aimPos);
    if (turret) cam.position.y += 2.6;
    else {
      const back = 25 + this.jet.camera * 1.5;
      cam.position.addScaledVector(this.v.set(0, 0, 1).applyQuaternion(cam.quaternion), back).addScaledVector(this.v.set(0, 1, 0).applyQuaternion(cam.quaternion), back * 0.3);
    }
    this.setFov(turret ? 50 : 49, snap ? 1 : damp(4, dt));
    this.turret.object.visible = turret;
    this.camPos.copy(cam.position);
    this.camQuat.copy(cam.quaternion);
  }
  private shots = 0;
  /** 砲手の席に着いた、または操縦に戻った。カメラを一度で移す */
  changeSeat(s: FlightSession) {
    this.turret.object.visible = false;
    if (s.seat) this.updateSeat(s, 0, true);
    else this.snapChase(s);
  }

  /** 音速を超えた瞬間の演出 */
  sonicBoom() {
    this.cone.fire();
  }

  /** カメラの手前の限界(m)。操縦席の中を映すときだけ、近くする。近いままだと、遠くの島と海がちらつく */
  private nearBy(near: number) {
    if (this.camera.near === near) return;
    this.camera.near = near;
    this.camera.updateProjectionMatrix();
  }

  /** 機体の外から見る。操縦席の視点だったら、機体の絵を戻す */
  private outside() {
    this.jet.setCockpitView(false);
    this.turret.object.visible = this.streaks.mesh.visible = false;
    this.rush = 0;
  }

  /** 船を、少し離れた所からゆっくり回って見る(母艦戦の乗り換えと決着)。t: 見始めてからの秒数  low: 画面の下に板が出ている  size: 船の大きさの倍率 */
  watchShip(at: Vector3, t: number, low: boolean, size: number) {
    this.outside();
    const tall = smoothstep(1.2, 0.5, this.camera.aspect), far = (275 + tall * 285) * size, a = 0.95 + t * 0.03;
    this.v.set(at.x + Math.sin(a) * far, 0, at.z + Math.cos(a) * far);
    this.v.y = Math.max((82 + tall * 60) * size, (this.terrain?.heightAt(this.v.x, this.v.z) ?? 0) + 30);
    this.aim(this.v, this.look.set(at.x, low ? -far * 0.16 : 24 * size, at.z), this.v2.set(0, 1, 0), this.baseFov, 0);
  }

  /** 墜落地点から距離を取り、少し上から見下ろす */
  watchCrash(s: FlightSession, dt: number) {
    this.outside();
    const c = s.craft;
    const flat = this.v2.set(c.fwd.x, 0, c.fwd.z).normalize();
    this.v.copy(c.pos).addScaledVector(flat, -105);
    this.v.y = Math.max(c.pos.y + 34, (this.terrain?.heightAt(this.v.x, this.v.z) ?? 0) + 12);
    this.look.copy(c.pos).y += 8;
    this.aim(this.v, this.look, this.v2.set(0, 1, 0), this.baseFov, dt, 5);
  }

  /** 毎フレームの共通処理。影の範囲は focus の周りだけにする */
  update(dt: number, focus: Vector3, shadowRadius: number) {
    this.time += dt;
    atmo.uTime.value += dt;
    this.shake = Math.max(0, this.shake - dt * 0.8);
    this.carrier.update(dt);
    this.particles.update(dt, this.camera.position);
    this.motes.update(this.vel.length());
    // 溶岩の照り返しは、高く上がるほど弱まる
    if (surf.lava) this.hemi.groundColor.copy(atmo.uUnder.value).multiplyScalar(0.35 + 1.1 * Math.exp(-Math.max(0, focus.y) / 260));

    const cam = this.sun.shadow.camera;
    if (cam.right !== shadowRadius) {
      Object.assign(cam, { left: -shadowRadius, right: shadowRadius, top: shadowRadius, bottom: -shadowRadius, near: 1, far: shadowRadius * 6 + 400 });
      cam.updateProjectionMatrix();
    }
    // 影の揺れを防ぐため、影テクスチャの1画素単位で動かす
    const texel = (shadowRadius * 2) / this.sun.shadow.mapSize.x;
    const dir = atmo.uSunDir.value;
    this.v.set(0, 1, 0).cross(dir).normalize();
    this.v2.copy(dir).cross(this.v).normalize();
    const a = Math.round(focus.dot(this.v) / texel) * texel, b = Math.round(focus.dot(this.v2) / texel) * texel;
    this.sun.target.position.copy(this.v).multiplyScalar(a).addScaledVector(this.v2, b).addScaledVector(dir, focus.dot(dir));
    this.sun.position.copy(this.sun.target.position).addScaledVector(dir, shadowRadius * 3 + 200);
    this.sun.target.updateMatrixWorld();
  }

  /** 本描画の前に呼ぶ。雲を別の解像度で計算する */
  prepass(w: number, h: number) {
    this.camera.updateMatrixWorld();
    uPx.value = 2 / (this.camera.projectionMatrix.elements[5] * h);
    this.clouds.render(this.renderer, this.scene, this.camera, w, h);
  }
}
