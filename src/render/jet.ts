import { BufferAttribute, BufferGeometry, Color, Group, Mesh, type Object3D, type ShaderMaterial, Vector3 } from 'three';
import { DEFAULT_LOADOUT, partById, type BodyId, type Loadout } from '../data/parts';
import type { Airframe, Hinge, JetState } from './airframe';
import { EAGLE_FRAME } from './airframes/eagle';
import { SWALLOW_FRAME } from './airframes/swallow';
import { addonsFor, sweepAngle, type Addon } from './jet-addons';
import { flameMaterial, glassMaterial, hudGlassMaterial, liveryMaterials } from './jet-materials';
import { parkedGeometry, STD_FRAME } from './jet-parts';

/** 機体の形の一覧 */
export const AIRFRAMES: Record<BodyId, Airframe> = { std: STD_FRAME, swallow: SWALLOW_FRAME, eagle: EAGLE_FRAME };

/** 排気炎の形状。中心線からの向きと半径を属性で持ち、長さはシェーダーが決める */
const flames = new Map<Airframe, BufferGeometry>();
function flameGeometry(f: Airframe) {
  const hit = flames.get(f);
  if (hit) return hit;
  const pos: number[] = [], fl: number[] = [], dir: number[] = [], idx: number[] = [];
  const N = 28;
  for (const { at, r: R } of f.nozzles) {
    const vert = (z: number, part: number, t: number, r: number, a: number | null) => {
      pos.push(at.x, at.y, z);
      fl.push(part, t, r, at.x);
      dir.push(a === null ? 0 : Math.sin(a), a === null ? 0 : -Math.cos(a));
      return pos.length / 3 - 1;
    };
    const disc = (z: number, part: number, t: number, r: number) => {
      const c = vert(z, part, t, r, null);
      const first = pos.length / 3;
      for (let j = 0; j <= N; j++) vert(z, part, t, r, (j / N) * Math.PI * 2);
      for (let j = 0; j < N; j++) idx.push(c, first + j, first + j + 1);
    };
    const shell = (z: number, part: number, r: number, m: number) => {
      const first = pos.length / 3;
      for (let i = 0; i <= m; i++) for (let j = 0; j <= N; j++) vert(z, part, i / m, r, (j / N) * Math.PI * 2);
      for (let i = 0; i < m; i++) for (let j = 0; j < N; j++) {
        const a = first + i * (N + 1) + j;
        idx.push(a, a + 1, a + N + 1, a + 1, a + N + 2, a + N + 1);
      }
    };
    disc(at.z - 1.1, 0, 0, R);
    shell(at.z - 0.12, 1, R, 30);
    shell(at.z - 0.12, 2, R * 0.62, 40);
    for (let i = 0; i < 9; i++) disc(at.z - 0.12, 3, i * 0.1, R);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('aFlame', new BufferAttribute(new Float32Array(fl), 4));
  g.setAttribute('aDir', new BufferAttribute(new Float32Array(dir), 2));
  g.setIndex(idx);
  flames.set(f, g);
  return g;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** 蝶番の位置で回る入れ物。中の形状は機体座標のまま置ける */
export class Pivot {
  readonly group = new Group();
  private readonly axis: Vector3;
  private readonly inner = new Group();
  /** side: 右 +1、左 -1(軸も鏡写しになる) */
  constructor(h: Hinge, side: number) {
    this.group.position.set(h.pivot.x * side, h.pivot.y, h.pivot.z);
    this.inner.position.copy(this.group.position).negate();
    this.axis = side > 0 ? h.axis.clone() : new Vector3(h.axis.x, -h.axis.y, -h.axis.z);
    this.group.add(this.inner);
  }
  add(...o: Object3D[]) {
    this.inner.add(...o);
    return this;
  }
  turn(a: number) {
    this.group.quaternion.setFromAxisAngle(this.axis, a);
  }
  /** 中に置いた点 p が、回ったあとにある場所 */
  carry(p: Vector3, out: Vector3) {
    return out.copy(p).sub(this.group.position).applyQuaternion(this.group.quaternion).add(this.group.position);
  }
}

type Moving = 'flap' | 'aileron' | 'stab' | 'rudder' | 'canard' | 'mainGear' | 'noseDoor' | 'mainDoor' | 'wing';

/** 機体の形1つぶんの、メッシュと可動部 */
class Rig {
  readonly group = new Group();
  readonly painted: Mesh[] = [];
  readonly marked: Mesh[] = [];
  readonly crew: Object3D[] = [];
  readonly gearSet = new Group();
  readonly options: Record<string, Object3D[]> = {};
  readonly pivots: Partial<Record<Moving, Pivot[]>> = {};
  readonly brake: Pivot;
  readonly nozzle: Pivot;
  readonly nose: Pivot;
  readonly round: Mesh;
  readonly flame: Mesh;

  constructor(readonly frame: Airframe, flame: ShaderMaterial) {
    const g = frame.parts(), h = frame.hinges;
    const pair = (hinge: Hinge, geos: BufferGeometry[], parents: Object3D[] = [this.group, this.group]) => geos.map((x, i) => {
      const p = new Pivot(hinge, i ? -1 : 1).add(this.paint(x));
      parents[i].add(p.group);
      return p;
    });
    const opt = (key: string, geos: BufferGeometry[], parents: Object3D[] = [this.group, this.group]) => {
      this.options[key] = geos.map((x, i) => {
        const m = this.paint(x);
        parents[i].add(m);
        return m;
      });
    };
    this.group.add(this.paint(g.hull), this.mark(g.decals));

    // 主翼の外側は、可変翼で丸ごと動く
    const wing = (this.pivots.wing = [1, -1].map((s) => new Pivot(h.sweep, s)));
    const wings = wing.map((p) => {
      const box = new Group();
      p.add(box);
      this.group.add(p.group);
      return box;
    });
    this.wings = wings;
    g.outerWing.forEach((x, i) => wings[i].add(this.paint(x)));
    g.outerDecals.forEach((x, i) => wings[i].add(this.mark(x)));
    opt('rail', g.rail, wings);
    opt('winglet', g.winglet, wings);
    opt('conformal', [g.conformal]);
    opt('scoop', [g.scoop]);

    this.pivots.flap = pair(h.flap, g.flap);
    this.pivots.aileron = pair(h.aileron, g.aileron, wings);
    this.pivots.stab = pair(h.stab, g.stab);
    this.pivots.rudder = pair(h.rudder, g.rudder);
    this.pivots.canard = pair(h.canard, g.canard);
    this.options.canard = this.pivots.canard.map((p) => p.group);
    this.brake = new Pivot(h.brake, 1).add(this.paint(g.brake));
    this.group.add(this.brake.group);

    this.round = this.paint(g.nozzleRound);
    this.round.updateMorphTargets();
    this.nozzle = new Pivot(h.nozzle, 1).add(...g.nozzleFlaps.map((x) => this.paint(x)));
    const base = this.paint(g.nozzleBase);
    this.group.add(this.round, base, this.nozzle.group);
    this.options.round = [this.round];
    this.options.vector = [base, this.nozzle.group];

    // 脚まわり
    this.nose = new Pivot(h.noseGear, 1).add(this.paint(g.noseGear));
    this.gearSet.add(this.nose.group, this.paint(g.bays));
    const set = [this.gearSet, this.gearSet];
    this.pivots.mainGear = pair(h.mainGear, g.mainGear, set);
    this.pivots.noseDoor = pair(h.noseDoor, g.noseDoors, set);
    this.pivots.mainDoor = pair(h.mainDoor, g.mainDoors, set);
    this.group.add(this.gearSet);

    // 操縦士と風防
    const crew = this.paint(g.crew), glass = glassMesh(g.glass);
    this.crew.push(crew, glass);
    const hud = new Mesh(g.hudGlass, hudGlassMaterial());
    hud.renderOrder = 8;
    this.group.add(crew, hud, glass);

    this.flame = new Mesh(flameGeometry(frame), flame);
    this.flame.frustumCulled = false;
    this.flame.renderOrder = 8;
    this.group.add(this.flame);
  }
  /** 主翼の外側に付けるものの入れ物 [右, 左] */
  readonly wings: Group[];

  paint(g: BufferGeometry) {
    const m = paintMesh(g);
    this.painted.push(m);
    return m;
  }
  private mark(g: BufferGeometry) {
    const m = markMesh(g);
    this.marked.push(m);
    return m;
  }
  show(key: string, on: boolean) {
    for (const o of this.options[key] ?? []) o.visible = on;
  }
}

function paintMesh(g: BufferGeometry) {
  const m = new Mesh(g);
  m.castShadow = m.receiveShadow = true;
  return m;
}
function markMesh(g: BufferGeometry) {
  const m = new Mesh(g);
  m.receiveShadow = true;
  m.renderOrder = 6; // 雲の合成(5)より後
  return m;
}
function glassMesh(g: BufferGeometry) {
  const m = new Mesh(g, glassMaterial());
  m.renderOrder = 9;
  return m;
}

/**
 * 戦闘機のモデル。機首 -Z、右 +X、上 +Y、単位 m。脚を出したとき車輪の下端が y = -2.35。
 * 装備の body で機体の形が、そのほかの装備で外付けの部品と塗装が替わる。
 * detail 'parked' は主翼を畳んだ軽い駐機用で、標準機の形だけを持ち、動く部分は無い。
 */
export class JetModel {
  readonly object = new Group();
  /** モデル座標での取り付け位置。翼端は、可変翼と一緒に動く */
  readonly anchors = { wingtipL: new Vector3(), wingtipR: new Vector3(), eye: new Vector3() };
  /** カメラを、標準機より何 m 引くか */
  get camera() {
    return this.rig?.frame.camera ?? 0;
  }
  readonly state: JetState = { pitch: 0, roll: 0, brake: 0, burner: 0, gear: 1, speed: 0, firing: false, heat: 0, missiles: null };
  private readonly rigs: Partial<Record<BodyId, Rig>> = {};
  private rig: Rig | null = null;
  private parked: { body: Mesh; decal: Mesh } | null = null;
  private readonly flameMat = flameMaterial();
  private extras: { box: Group; addon: Addon }[] = [];
  private shown = 0;
  private vector = false;
  private swing = false;
  private cockpit = false;

  constructor(readonly detail: 'full' | 'parked' = 'full') {
    this.object.name = `jet-${detail}`;
    if (detail === 'parked') {
      const g = parkedGeometry();
      this.parked = { body: paintMesh(g.body), decal: markMesh(g.decal) };
      this.object.add(this.parked.body, this.parked.decal, glassMesh(g.glass));
    }
    this.setLoadout(DEFAULT_LOADOUT);
  }

  setLoadout(part: Partial<Loadout>) {
    const l: Loadout = { ...DEFAULT_LOADOUT, ...part };
    const body = (partById(l.body).look?.body as BodyId) ?? 'std';
    const mat = liveryMaterials(l.livery, this.parked ? STD_FRAME : AIRFRAMES[body]);
    if (this.parked) {
      this.parked.body.material = mat.body;
      this.parked.decal.material = mat.decal;
      return;
    }
    const rig = (this.rigs[body] ??= new Rig(AIRFRAMES[body], this.flameMat));
    if (rig !== this.rig) {
      this.rig?.group.removeFromParent();
      this.rig = rig;
      this.object.add(rig.group);
    }
    // 外付けの部品を付け直す
    for (const x of this.extras) x.box.removeFromParent();
    this.extras = addonsFor(l, rig.frame).map((addon) => {
      const box = new Group(), m = paintMesh(addon.geo);
      m.material = mat.body;
      box.add(m);
      (addon.on ? rig.wings[addon.on === 'wingR' ? 0 : 1] : rig.group).add(box);
      return { box, addon };
    });
    for (const m of rig.painted) m.material = mat.body;
    for (const m of rig.marked) m.material = mat.decal;
    const wing = partById(l.wing).look ?? {}, tank = partById(l.tank).look ?? {}, eng = partById(l.engine).look ?? {};
    this.vector = !!eng.vector;
    this.swing = !!wing.swing;
    rig.show('canard', !!wing.canard);
    rig.show('winglet', !!wing.winglet);
    // 可変翼では、畳んだときに翼端のミサイルが外を向いてしまうので付けない
    rig.show('rail', !wing.winglet && !this.swing);
    rig.show('conformal', !!tank.conformal);
    rig.show('scoop', !!tank.scoop);
    rig.show('round', !this.vector);
    rig.show('vector', this.vector);
    (this.flameMat.uniforms.uColor.value as Color).set((eng.flame as number) ?? 0xff8a3c);
    this.flameMat.uniforms.uFlat.value = this.vector ? 1 : 0;
    for (const o of rig.crew) o.visible = !this.cockpit;
    this.applyGear();
    this.pose(0);
  }

  /** 1 = 脚下げ、0 = 格納。扉 → 脚の順に動く */
  setGear(t: number) {
    this.state.gear = Math.min(1, Math.max(0, t));
    this.applyGear();
    this.applyControls();
  }

  /** pitch +1 で機首上げ、roll +1 で右ロール、brake 0..1 */
  setControls(pitch: number, roll: number, brake: number) {
    Object.assign(this.state, { pitch, roll, brake });
    this.applyControls();
  }

  /** 0 = 消炎、1 = 全開。発艦時など 1 を少し超えてもよい */
  setBurner(power: number) {
    this.state.burner = power;
  }

  /** 速さや武器の状態。可変翼の角度、翼の下のミサイルの数などに使う */
  setState(s: Partial<Pick<JetState, 'speed' | 'firing' | 'heat' | 'missiles'>>) {
    Object.assign(this.state, s);
  }

  setCockpitView(on: boolean) {
    this.cockpit = on;
    for (const o of this.rig?.crew ?? []) o.visible = !on;
  }

  update(dt: number) {
    if (!this.rig) return;
    this.shown += (this.state.burner - this.shown) * (1 - Math.exp(-14 * dt));
    this.flameMat.uniforms.uTime.value = (this.flameMat.uniforms.uTime.value + dt) % 1000;
    this.flameMat.uniforms.uPower.value = this.shown;
    this.rig.flame.visible = this.shown > 0.01;
    if (this.rig.round.morphTargetInfluences) this.rig.round.morphTargetInfluences[0] = smooth(0.05, 0.8, this.shown);
    this.pose(dt);
  }

  /** 速さや武器の状態で動く部品 */
  private pose(dt: number) {
    const { pivots, frame } = this.rig!, a = this.swing ? -sweepAngle(this.state.speed) : 0;
    for (const p of pivots.wing!) p.turn(a);
    pivots.wing![0].carry(frame.anchors.wingtipR, this.anchors.wingtipR);
    pivots.wing![1].carry(frame.anchors.wingtipL, this.anchors.wingtipL);
    this.anchors.eye.copy(frame.anchors.eye);
    for (const { box, addon } of this.extras) addon.move?.(box, this.state, dt);
  }

  private applyGear() {
    const r = this.rig;
    if (!r) return;
    const { gear } = this.state;
    r.gearSet.visible = gear > 0.004;
    const door = smooth(0, 0.35, gear), leg = smooth(0.18, 1, gear);
    r.nose.turn((1 - leg) * 1.62);
    for (const q of r.pivots.mainGear!) q.turn((1 - leg) * -1.5);
    for (const q of r.pivots.noseDoor!) q.turn((1 - door) * -1.5);
    for (const q of r.pivots.mainDoor!) q.turn((1 - door) * -1.5);
  }

  private applyControls() {
    const r = this.rig;
    if (!r) return;
    const { pitch, roll, brake, gear } = this.state, p = r.pivots;
    const droop = gear * 0.42;
    [1, -1].forEach((s, i) => {
      p.flap![i]?.turn(droop - roll * s * 0.16);
      p.aileron![i]?.turn(droop * 0.45 - roll * s * 0.42);
      p.stab![i]?.turn(-pitch * 0.34 - roll * s * 0.14);
      p.canard![i]?.turn(pitch * 0.36);
      // 減速板を開くと、2枚の方向舵はハの字に開く。1枚だけなら動かさない
      p.rudder![i]?.turn(roll * s * 0.2 + (p.rudder!.length > 1 ? brake * 0.4 : 0));
    });
    r.brake.turn(-brake * 0.95);
    r.nozzle.turn(-pitch * 0.28);
    this.flameMat.uniforms.uPitch.value = this.vector ? -pitch * 0.8 : 0;
  }
}
