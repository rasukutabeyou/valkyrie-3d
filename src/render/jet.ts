import { BufferAttribute, BufferGeometry, Color, Group, Mesh, type Object3D, type ShaderMaterial, Vector3 } from 'three';
import { DEFAULT_LOADOUT, partById, type Loadout } from '../data/parts';
import { flameMaterial, glassMaterial, hudGlassMaterial, liveryMaterials } from './jet-materials';
import { HINGES, NOZ, jetParts, parkedGeometry, type Hinge } from './jet-parts';

/** 排気炎の形状。中心線からの向きと半径を属性で持ち、長さはシェーダーが決める */
let flameGeo: BufferGeometry | null = null;
function flameGeometry() {
  if (flameGeo) return flameGeo;
  const pos: number[] = [], fl: number[] = [], dir: number[] = [], idx: number[] = [];
  const vert = (cx: number, z: number, part: number, t: number, r: number, a: number | null) => {
    pos.push(cx, NOZ.y, z);
    fl.push(part, t, r, cx);
    dir.push(a === null ? 0 : Math.sin(a), a === null ? 0 : -Math.cos(a));
    return pos.length / 3 - 1;
  };
  const N = 28;
  for (const cx of [NOZ.x, -NOZ.x]) {
    const disc = (z: number, part: number, t: number, r: number) => {
      const c = vert(cx, z, part, t, r, null);
      const first = pos.length / 3;
      for (let j = 0; j <= N; j++) vert(cx, z, part, t, r, (j / N) * Math.PI * 2);
      for (let j = 0; j < N; j++) idx.push(c, first + j, first + j + 1);
    };
    const shell = (z: number, part: number, r: number, m: number) => {
      const first = pos.length / 3;
      for (let i = 0; i <= m; i++) for (let j = 0; j <= N; j++) vert(cx, z, part, i / m, r, (j / N) * Math.PI * 2);
      for (let i = 0; i < m; i++) for (let j = 0; j < N; j++) {
        const a = first + i * (N + 1) + j;
        idx.push(a, a + 1, a + N + 1, a + 1, a + N + 2, a + N + 1);
      }
    };
    disc(6.95, 0, 0, 0.5);
    shell(NOZ.z1 - 0.12, 1, 0.5, 30);
    shell(NOZ.z1 - 0.12, 2, 0.31, 40);
    for (let i = 0; i < 9; i++) disc(NOZ.z1 - 0.12, 3, i * 0.1, 0.5);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('aFlame', new BufferAttribute(new Float32Array(fl), 4));
  g.setAttribute('aDir', new BufferAttribute(new Float32Array(dir), 2));
  g.setIndex(idx);
  return (flameGeo = g);
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** 蝶番の位置で回る入れ物。中の形状は機体座標のまま置ける */
class Pivot {
  readonly group = new Group();
  private readonly axis: Vector3;
  private readonly inner = new Group();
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
}

/**
 * 戦闘機のモデル。機首 -Z、右 +X、上 +Y、単位 m。脚を出したとき車輪の下端が y = -2.35。
 * detail 'parked' は主翼を畳んだ軽い駐機用で、動く部分は持たない。
 */
export class JetModel {
  readonly object = new Group();
  /** モデル座標での取り付け位置 */
  readonly anchors = {
    wingtipL: new Vector3(-6.15, 0.2, 3.7),
    wingtipR: new Vector3(6.15, 0.2, 3.7),
    nozzleL: new Vector3(-NOZ.x, NOZ.y, NOZ.z1),
    nozzleR: new Vector3(NOZ.x, NOZ.y, NOZ.z1),
    eye: new Vector3(0, 1.1, -4.1),
  };

  private readonly painted: Mesh[] = [];
  private readonly marked: Mesh[] = [];
  private readonly crew: Object3D[] = [];
  private readonly gearSet = new Group();
  private readonly options: Record<string, Object3D[]> = {};
  private readonly flame: Mesh | null = null;
  private flameMat: ShaderMaterial | null = null;
  private round: Mesh | null = null;
  private pivots: Partial<Record<'flap' | 'aileron' | 'stab' | 'rudder' | 'canard' | 'mainGear' | 'noseDoor' | 'mainDoor', [Pivot, Pivot]>> = {};
  private brakePivot: Pivot | null = null;
  private nozzlePivot: Pivot | null = null;
  private nosePivot: Pivot | null = null;
  private gear = 1;
  private ctl = { pitch: 0, roll: 0, brake: 0 };
  private burner = 0;
  private shown = 0;
  private vector = false;

  constructor(readonly detail: 'full' | 'parked' = 'full') {
    this.object.name = `jet-${detail}`;
    if (detail === 'parked') {
      const g = parkedGeometry();
      this.object.add(this.paint(g.body), this.mark(g.decal), this.glass(g.glass));
    } else {
      this.flame = this.assemble();
    }
    this.setLoadout(DEFAULT_LOADOUT);
    this.setGear(1);
    this.setControls(0, 0, 0);
  }

  setLoadout(l: Loadout) {
    const mat = liveryMaterials(l.livery);
    for (const m of this.painted) m.material = mat.body;
    for (const m of this.marked) m.material = mat.decal;
    const wing = partById(l.wing).look ?? {}, tank = partById(l.tank).look ?? {}, eng = partById(l.engine).look ?? {};
    this.vector = !!eng.vector;
    this.show('canard', !!wing.canard);
    this.show('winglet', !!wing.winglet);
    this.show('rail', !wing.winglet);
    this.show('conformal', !!tank.conformal);
    this.show('scoop', !!tank.scoop);
    this.show('round', !this.vector);
    this.show('vector', this.vector);
    if (this.flameMat) {
      (this.flameMat.uniforms.uColor.value as Color).set((eng.flame as number) ?? 0xff8a3c);
      this.flameMat.uniforms.uFlat.value = this.vector ? 1 : 0;
    }
  }

  /** 1 = 脚下げ、0 = 格納。扉 → 脚の順に動く */
  setGear(t: number) {
    this.gear = Math.min(1, Math.max(0, t));
    const p = this.pivots;
    if (!this.nosePivot || !p.mainGear) return;
    this.gearSet.visible = this.gear > 0.004;
    const door = smooth(0, 0.35, this.gear), leg = smooth(0.18, 1, this.gear);
    this.nosePivot.turn((1 - leg) * 1.62);
    p.mainGear.forEach((q) => q.turn((1 - leg) * -1.5));
    p.noseDoor!.forEach((q) => q.turn((1 - door) * -1.5));
    p.mainDoor!.forEach((q) => q.turn((1 - door) * -1.5));
    this.applyControls();
  }

  /** pitch +1 で機首上げ、roll +1 で右ロール、brake 0..1 */
  setControls(pitch: number, roll: number, brake: number) {
    this.ctl.pitch = pitch;
    this.ctl.roll = roll;
    this.ctl.brake = brake;
    this.applyControls();
  }

  /** 0 = 消炎、1 = 全開。発艦時など 1 を少し超えてもよい */
  setBurner(power: number) {
    this.burner = power;
  }

  setCockpitView(on: boolean) {
    for (const o of this.crew) o.visible = !on;
  }

  update(dt: number) {
    if (!this.flameMat || !this.flame) return;
    this.shown += (this.burner - this.shown) * (1 - Math.exp(-14 * dt));
    this.flameMat.uniforms.uTime.value = (this.flameMat.uniforms.uTime.value + dt) % 1000;
    this.flameMat.uniforms.uPower.value = this.shown;
    this.flame.visible = this.shown > 0.01;
    if (this.round?.morphTargetInfluences) this.round.morphTargetInfluences[0] = smooth(0.05, 0.8, this.shown);
  }

  private show(key: string, on: boolean) {
    for (const o of this.options[key] ?? []) o.visible = on;
  }

  private applyControls() {
    const { pitch, roll, brake } = this.ctl;
    const p = this.pivots;
    if (!p.flap) return;
    const droop = this.gear * 0.42;
    [1, -1].forEach((s, i) => {
      p.flap![i].turn(droop - roll * s * 0.16);
      p.aileron![i].turn(droop * 0.45 - roll * s * 0.42);
      p.stab![i].turn(-pitch * 0.34 - roll * s * 0.14);
      p.canard![i].turn(pitch * 0.36);
      p.rudder![i].turn(roll * s * 0.2 + brake * 0.4);
    });
    this.brakePivot!.turn(-brake * 0.95);
    this.nozzlePivot!.turn(-pitch * 0.28);
    if (this.flameMat) this.flameMat.uniforms.uPitch.value = this.vector ? -pitch * 0.8 : 0;
  }

  private paint(g: BufferGeometry, visible = true) {
    const m = new Mesh(g);
    m.castShadow = m.receiveShadow = true;
    m.visible = visible;
    this.painted.push(m);
    return m;
  }
  private mark(g: BufferGeometry) {
    const m = new Mesh(g);
    m.receiveShadow = true;
    m.renderOrder = 6; // 雲の合成(5)より後
    this.marked.push(m);
    return m;
  }
  private glass(g: BufferGeometry) {
    const m = new Mesh(g, glassMaterial());
    m.renderOrder = 9;
    return m;
  }

  private assemble() {
    const g = jetParts('full');
    const pair = (h: Hinge, geos: BufferGeometry[], parent: Object3D = this.object): [Pivot, Pivot] => {
      const r = geos.map((x, i) => new Pivot(h, i ? -1 : 1).add(this.paint(x))) as [Pivot, Pivot];
      parent.add(r[0].group, r[1].group);
      return r;
    };
    this.object.add(this.paint(g.hull), ...g.outerWing.map((x) => this.paint(x)), this.mark(g.decals), ...g.outerDecals.map((x) => this.mark(x)));
    const opt = (key: string, geos: BufferGeometry[]) => {
      this.options[key] = geos.map((x) => this.paint(x));
      this.object.add(...this.options[key]);
    };
    opt('rail', g.rail);
    opt('winglet', g.winglet);
    opt('conformal', [g.conformal]);
    opt('scoop', [g.scoop]);

    this.pivots.flap = pair(HINGES.flap, g.flap);
    this.pivots.aileron = pair(HINGES.aileron, g.aileron);
    this.pivots.stab = pair(HINGES.stab, g.stab);
    this.pivots.rudder = pair(HINGES.rudder, g.rudder);
    this.pivots.canard = pair(HINGES.canard, g.canard);
    this.options.canard = this.pivots.canard.map((p) => p.group);
    this.brakePivot = new Pivot(HINGES.brake, 1).add(this.paint(g.brake));
    this.object.add(this.brakePivot.group);

    this.round = this.paint(g.nozzleRound);
    this.round.updateMorphTargets();
    this.nozzlePivot = new Pivot(HINGES.nozzle, 1).add(...g.nozzleFlaps.map((x) => this.paint(x)));
    const base = this.paint(g.nozzleBase);
    this.object.add(this.round, base, this.nozzlePivot.group);
    this.options.round = [this.round];
    this.options.vector = [base, this.nozzlePivot.group];

    // 脚まわり
    this.nosePivot = new Pivot(HINGES.noseGear, 1).add(this.paint(g.noseGear));
    this.gearSet.add(this.nosePivot.group, this.paint(g.bays));
    this.pivots.mainGear = pair(HINGES.mainGear, g.mainGear, this.gearSet);
    this.pivots.noseDoor = pair(HINGES.noseDoor, g.noseDoors, this.gearSet);
    this.pivots.mainDoor = pair(HINGES.mainDoor, g.mainDoors, this.gearSet);
    this.object.add(this.gearSet);

    // 操縦士と風防
    const crew = this.paint(g.crew);
    const glass = this.glass(g.glass);
    this.crew.push(crew, glass);
    const hud = new Mesh(g.hudGlass, hudGlassMaterial());
    hud.renderOrder = 8;
    this.object.add(crew, hud, glass);

    this.flameMat = flameMaterial();
    const flame = new Mesh(flameGeometry(), this.flameMat);
    flame.frustumCulled = false;
    flame.renderOrder = 8;
    this.object.add(flame);
    return flame;
  }
}
