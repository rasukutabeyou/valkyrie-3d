import { Color, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, Vector3, type Object3D } from 'three';
import { clamp, lerp, smoothstep } from '../../sim/noise';
import { patchMaterial } from '../atmosphere';
import { Kit as Parts } from '../carrier-kit';
import { BALL, RING, STAR, type Kit } from './ink';
import { splash, surf } from './splash';

/** 船の演出: 傷み具合(ShipDamage)、対艦ミサイル(Torpedoes)、近接防御、対空砲の発射炎 */

/** 燃え続ける炎は、白く飛ばないよう暗めの赤橙にする(粒の中心は4倍に明るく描かれる) */
const FLAME = new Color(0.6, 0.145, 0.022), BLAST = new Color(0.86, 0.27, 0.05), FIRE = new Color(1, 0.42, 0.1), HOT = new Color(1, 0.7, 0.32), SOOT = new Color(0.1, 0.092, 0.09), ASH = new Color(0.3, 0.29, 0.285);
const TRACER = new Color(1, 0.8, 0.42), FLAK = new Color(1, 0.62, 0.24), TRAIL = new Color(0.66, 0.64, 0.64);
/** 風。雲の流れる向きにそろえる */
const WIND = new Vector3(-7, 0, -2.4);
/** 煙が昇る速さ(m/s) */
const RISE = 20;
/** 粒は、この船だけで同時に CAP 個まで。燃え続ける火と煙は STEADY 個までにして、爆発のぶんを空けておく */
export const CAP = 290;
const STEADY = 205;
/** 沈む間は、爆発と水しぶきのほうを優先する */
const SINKING = 150;
/** 光は、火に MAX_FIRES 個、爆発に MAX_FLASH 個まで */
const MAX_FIRES = 11, MAX_FLASH = 8;

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const V3 = (x: number, y: number, z: number) => new Vector3(x, y, z);
const UP = V3(0, 1, 0);
/** 計算の途中に使う入れ物 */
const A = new Vector3(), B = new Vector3(), D = new Vector3();

/** 火の手が上がる場所。味方の空母(carrier.ts)と、敵艦。空母は、右舷前方のカタパルトの上に煙が流れない後ろ半分と左舷に置く */
export const CARRIER_SPOTS: Vector3[] = [V3(-35, 13, 88), V3(29.8, 45, 55), V3(5, 20.5, 121), V3(-37, 16, 8), V3(31, 20.5, 97), V3(-21, 20.5, 44)];
/** 狙うべき砲台と艦橋を煙で隠さないよう、そのあいだに置く */
export const ENEMY_SPOTS: Vector3[] = [V3(23.4, 43.6, 61.5), V3(-31.5, 12, 6), V3(4, 20.5, -74), V3(33, 13, -56), V3(-10, 20.5, 92), V3(-35, 14, -45), V3(16, 20.5, 121)];

/**
 * 火元。at は船の座標。壊れた部位のあとにも残る。
 * age: 燃え始めてからの秒数(煙の柱が伸びる長さ) out: 海に沈んで消えてからの秒数 last: 最後に燃えていた所(世界座標)
 */
interface Fire { at: Vector3; size: number; heat: number; age: number; out: number; last: Vector3; flame: number; smoke: number }
const fire = (at: Vector3, size: number, heat: number): Fire => ({ at, size, heat, age: 0, out: 0, last: new Vector3(), flame: Math.random(), smoke: Math.random() });
interface Boom { t: number; at: Vector3; size: number }

/** 船1隻の傷み具合の演出(味方の空母と敵艦の両方で使う)。火、煙、爆発、沈没 */
export class ShipDamage {
  private readonly fires: Fire[];
  /** 壊れた部位に残る火 */
  private readonly wrecks: Fire[] = [];
  /** 少し遅れて続く爆発。at は船の座標 */
  private readonly queue: Boom[] = [];
  /** 船の位置がまだ分からないうちに頼まれた爆発。at は世界座標 */
  private readonly waiting: Boom[] = [];
  /** 出した粒と光が消える時刻 */
  private readonly ends: number[] = [];
  private readonly flashEnds: number[] = [];
  private time = 0;
  private spray = 0;
  /** 燃え続ける火と煙に使ってよい粒の数 */
  private room = STEADY;
  private sunk = 0;
  private object: Object3D | null = null;
  /** 船の大きさの倍率。火や爆発も、船に合わせて大きくする */
  private get size() {
    return this.object?.scale.x ?? 1;
  }
  /** 沈める前の姿勢と、最後に自分で動かした姿勢 */
  private readonly home = { p: new Vector3(), q: new Quaternion() };
  private readonly last = { p: new Vector3(), q: new Quaternion() };
  private tilted = false;
  private readonly eye = new Vector3();
  private readonly p = new Vector3();
  private readonly v = new Vector3();
  private readonly w = new Vector3();
  private readonly q = new Quaternion();

  constructor(private readonly kit: Kit, spots: Vector3[]) {
    this.fires = spots.map((at) => fire(at, 1, 0));
  }

  update(object: Object3D, hp: number, sink: number, eye: Vector3, dt: number) {
    this.time += dt;
    this.object = object;
    this.eye.copy(eye);
    for (const list of [this.ends, this.flashEnds]) for (let i = list.length - 1; i >= 0; i--) if (list[i] <= this.time) list.splice(i, 1);
    this.pose(object, clamp(sink, 0, 1));
    object.updateWorldMatrix(true, false);

    for (const { at, size } of this.waiting.splice(0)) this.burst(at, size);
    for (let i = this.queue.length - 1; i >= 0; i--) {
      const b = this.queue[i];
      if (b.t > this.time) continue;
      this.queue.splice(i, 1);
      this.pop(object.localToWorld(this.w.copy(b.at)), b.size);
    }
    const n = this.fires.length;
    this.fires.forEach((f, i) => {
      // 前から順に燃え始め、燃え広がるのに2秒ほどかかる
      const from = 1 - (i + 0.7) / (n + 0.4), want = sink > 0 ? 1 : smoothstep(from, from - 0.12, hp);
      f.heat += clamp(want - f.heat, -dt * 0.5, dt * 0.5);
      f.age = f.heat > 0.02 ? f.age + dt : 0;
    });
    for (const f of this.wrecks) {
      f.age += dt;
      f.heat = Math.min(1, f.heat + dt * 0.5);
    }
    this.room = sink > 0 ? SINKING : STEADY;
    let lit = 0;
    for (const f of [...this.wrecks, ...this.fires]) if (f.heat > 0.02) this.burn(f, dt, lit++ < MAX_FIRES);
    if (sink > 0) this.founder(object, sink, dt);
    this.sunk = sink;
  }

  /** 1か所の火と煙 */
  private burn(f: Fire, dt: number, light: boolean) {
    const p = this.object!.localToWorld(this.p.copy(f.at)), k = f.heat;
    // 沈んだ火は消えて、しばらく湯気になる
    if (p.y < 0.5) {
      f.smoke += p.y > -14 ? dt * 2.4 : 0;
      for (; f.smoke > 1; f.smoke--) this.spout(this.w.set(p.x + rand(-6, 6), 1.5, p.z + rand(-6, 6)), this.v.set(rand(-3, 3), rand(7, 12), rand(-3, 3)).addScaledVector(WIND, 0.6), rand(6, 9), 9, 2.4, 0.4, 0.6, this.room);
      f.out += dt;
      this.plume(f.last, f, (0.65 + 0.35 * k) * f.size * this.size, k);
      return;
    }
    f.out = 0;
    f.last.copy(p);
    const s = (0.65 + 0.35 * k) * f.size * this.size;
    f.flame += dt * 7 * k;
    for (; f.flame > 1; f.flame--) {
      this.w.set(p.x + rand(-2.6, 2.6) * s, p.y + rand(-0.5, 1.6), p.z + rand(-2.6, 2.6) * s);
      this.puff(this.w, this.v.set(rand(-1.5, 1.5), rand(7, 13) * s, rand(-1.5, 1.5)).addScaledVector(WIND, 0.5), rand(4.5, 7) * s, 5 * s, rand(0.45, 0.68), FLAME, 0.9, 1, 0.4, this.room);
    }
    f.smoke += dt * 1.3 * lerp(0.5, 1, k);
    for (; f.smoke > 1; f.smoke--) {
      this.w.set(p.x + rand(-1.5, 1.5), p.y + 7 * s, p.z + rand(-1.5, 1.5));
      this.puff(this.w, this.v.set(rand(-1.6, 1.6), RISE * rand(0.85, 1.1), rand(-1.6, 1.6)).add(WIND), rand(9, 12) * s, rand(5.4, 7.4) * s, rand(8.5, 11), SOOT, 0.85 * lerp(0.6, 1, k), 0, 0.02, this.room);
    }
    this.plume(p, f, s, k);
    if (!light) return;
    const flick = 0.72 + 0.16 * Math.sin(this.time * 11 + f.at.x) + 0.12 * Math.sin(this.time * 17.3 + f.at.z);
    this.kit.glows.add(this.w.set(p.x, p.y + 2.6 * s, p.z), 13 * s, FLAME, 0.8 * k * flick * this.dim(p, 12), BALL, 2);
  }

  /** 煙の柱の芯。粒だけではまばらになるので、途切れない黒い帯を中に通す。遠くからでも柱に見える。火が消えると、根元から上へ離れていく */
  private plume(p: Vector3, f: Fire, s: number, k: number) {
    const { smoke } = this.kit, N = 11, sway = f.at.x + f.at.z, top = Math.min(10 * lerp(0.5, 1, k), f.age);
    if (f.out >= top) return;
    for (let j = 0; j <= N; j++) {
      const u = j / N, age = lerp(f.out, top, u), out = age * (0.55 + 0.2 * Math.sin(this.time * 0.35 + age * 0.4 + sway));
      smoke.point(
        p.x + WIND.x * age + out * Math.sin(age * 0.9 + sway - this.time * 0.5), p.y + 3 + RISE * age, p.z + WIND.z * age + out * Math.cos(age * 0.8 + sway - this.time * 0.4),
        (2.6 + 3.3 * age ** 0.92) * s, (RISE * (age - this.time)) * 0.7, SOOT, 0.92 * k * smoothstep(0, 0.08, u) * Math.max(0, 1 - age / top) ** 0.8,
      );
    }
    smoke.cut();
  }

  /** 沈む間の爆発と水しぶき */
  private founder(o: Object3D, sink: number, dt: number) {
    // 決まった進み具合のところで、船のあちこちが順に爆発する
    BOOMS.forEach(([at, x, y, z, size]) => {
      if (this.sunk < at && sink >= at && this.queue.length < 8) this.queue.push({ t: this.time, at: V3(x, y, z), size });
    });
    // 甲板の縁が海にかかっている所から、水が噴き上がる
    const wild = smoothstep(0.08, 0.4, sink) * (1 - smoothstep(0.93, 1, sink));
    this.spray += dt * 32 * wild;
    for (; this.spray > 1; this.spray--) {
      const p = o.localToWorld(this.w.set((Math.random() < 0.5 ? -1 : 1) * rand(20, 34), 17, rand(-140, 150)));
      if (p.y > 13 * this.size || p.y < -22 * this.size) continue;
      p.y = 1;
      this.spout(p, this.v.set(rand(-7, 7), rand(12, 30), rand(-7, 7)), rand(7, 12), rand(9, 15), rand(1.4, 2.3), 0.62, 0.7);
    }
    // 沈みきる瞬間に、海が大きく盛り上がる
    if (this.sunk < 0.86 && sink >= 0.86) for (let i = 0; i < 26; i++) {
      o.localToWorld(this.w.set(rand(-22, 22), 0, rand(-120, 40))).setY(1);
      this.spout(this.w, this.v.set(rand(-9, 9), rand(16, 42), rand(-9, 9)), rand(9, 15), rand(10, 16), rand(1.8, 2.8), 0.6, 0.55);
    }
  }

  /** 船の姿勢に、沈没の傾きと沈み込みを足す。使う側が置き直したら、それを元の姿勢とみなす */
  private pose(o: Object3D, s: number) {
    const { home, last } = this;
    if (!this.tilted || !o.position.equals(last.p) || !o.quaternion.equals(last.q)) {
      if (!s && !this.tilted) return;
      home.p.copy(o.position);
      home.q.copy(o.quaternion);
    }
    this.tilted = s > 0;
    // 艦尾から先に、右へ傾きながら沈む。はじめは持ちこたえ、だんだん速くなる
    const drop = 3 * smoothstep(0, 0.3, s) + 85 * Math.pow(Math.max(0, s - 0.24) / 0.76, 2.1);
    const pitch = 0.42 * smoothstep(0.14, 0.95, s), roll = -0.1 * smoothstep(0, 0.35, s) - 0.14 * smoothstep(0.3, 1, s);
    o.position.copy(home.p).setY(home.p.y - drop * o.scale.x);
    o.quaternion.copy(home.q).multiply(this.q.setFromAxisAngle(this.v.set(1, 0, 0), pitch)).multiply(this.q.setFromAxisAngle(this.v.set(0, 0, 1), roll));
    last.p.copy(o.position);
    last.q.copy(o.quaternion);
  }

  /** 対艦ミサイルの命中 */
  hit(at: Vector3, big: boolean) {
    const k = (big ? 1.5 : 1) * Math.sqrt(this.size);
    this.flash(at, 7 * k, 34 * k, FIRE, 0.42, 0.9);
    this.flash(at, 8 * k, 62 * k, HOT, 0.45, 0.3, RING);
    this.kit.sparks.burst(at, null, Math.round(26 * k), 190 * k, HOT, { life: 1.2, fall: 60, width: 0.85 });
    this.fireball(at, Math.round(13 * k), 9 * k, 40 * k);
    this.smoke(at, Math.round(10 * k), 11 * k, 26 * k);
    // 水線の近くに当たると、水柱が上がる
    if (at.y < 14 * this.size) for (let i = 0; i < 12 * k; i++) this.spout(this.w.set(at.x + rand(-4, 4), 1, at.z + rand(-4, 4)), this.v.set(rand(-9, 9), rand(20, 52) * k, rand(-9, 9)), rand(6, 10) * k, rand(9, 14), rand(1.5, 2.5), 0.62, 0.7);
    // 少し遅れて、中で誘爆する
    if (this.object) for (let i = 0; i < (big ? 3 : 1); i++) this.later(at, 0.18 + i * 0.22, 8 * k, 0.95 * k);
  }

  /** 部位が壊れた爆発。size は 1 が砲台、2.5 が艦橋 */
  burst(at: Vector3, size: number) {
    if (!this.object) {
      this.waiting.push({ t: 0, at: at.clone(), size });
      return;
    }
    // 艦橋のような大きい爆発は、粒の数を増やさず、1つずつを大きくして見せ場にする
    const k = Math.sqrt(size * this.size), grand = size > 1.5, g = grand ? 1.5 : 1;
    this.flash(at, 7 * k, 34 * k * g, FIRE, 0.5, 0.95);
    this.flash(at, 8 * k, 70 * k, HOT, 0.5, 0.32, RING);
    this.kit.sparks.burst(at, null, Math.round(34 * k), 210 * g, HOT, { life: 1.6, fall: 60, width: 0.9 });
    this.fireball(at, Math.round(15 * k), 9.5 * k * g, 40 * k * g, g);
    this.smoke(at, Math.round(9 * k), 11 * k * g, 26 * k * g);
    if (grand) for (let i = 0; i < 14; i++) {
      // 火柱
      this.w.set(at.x + rand(-6, 6), at.y + rand(-4, 8), at.z + rand(-6, 6));
      this.puff(this.w, this.v.set(rand(-8, 8), rand(30, 95), rand(-8, 8)), rand(15, 24), 24, rand(1, 1.9), BLAST, 0.92, 1, 1.1);
    }
    // 誘爆が続き、あとには火が残る。大きいほど長く続く
    const more = Math.round(2 + size * 1.6);
    for (let i = 0; i < more; i++) this.later(at, 0.14 + i * 0.2 + Math.random() * 0.1, 6 * k, rand(0.7, 1.1) * k);
    if (this.wrecks.length >= 7) this.wrecks.shift();
    this.wrecks.push(fire(this.object.worldToLocal(at.clone()), clamp(0.72 * k, 0.72, 1.2), 0.4));
  }

  clear() {
    this.queue.length = this.waiting.length = this.wrecks.length = this.ends.length = this.flashEnds.length = 0;
    for (const f of this.fires) f.heat = f.age = 0;
    if (this.tilted && this.object) this.pose(this.object, 0);
    this.sunk = this.spray = 0;
    this.object = null;
  }

  /** いま出ている粒の数 */
  get count() {
    return this.ends.length;
  }

  private later(at: Vector3, wait: number, spread: number, size: number) {
    this.queue.push({ t: this.time + wait, at: this.object!.worldToLocal(V3(at.x + rand(-1, 1) * spread, at.y + rand(-0.3, 0.8) * spread, at.z + rand(-1, 1) * spread)), size });
  }
  /** 続いて起こる、小さめの爆発 */
  private pop(at: Vector3, k: number) {
    if (at.y < -2) {
      // 海の中で起きた爆発は、水柱だけが見える
      for (let i = 0; i < 9 * k; i++) this.spout(this.p.set(at.x + rand(-5, 5), 1, at.z + rand(-5, 5)), this.v.set(rand(-7, 7), rand(14, 34) * k, rand(-7, 7)), rand(5, 8) * k, rand(8, 12), rand(1.2, 2), 0.55, 0.7);
      return;
    }
    this.flash(at, 4 * k, 19 * k, FIRE, 0.34, 0.8);
    this.kit.sparks.burst(at, null, Math.round(9 * k), 150, HOT, { life: 1, fall: 55, width: 0.8 });
    this.fireball(at, Math.round(6 * k), 5.5 * k, 22 * k);
    this.smoke(at, Math.round(3 * k), 7 * k, 14 * k);
  }
  private fireball(at: Vector3, n: number, size: number, speed: number, slow = 1) {
    for (let i = 0; i < n; i++) {
      this.v.set(rand(-1, 1), rand(-0.2, 1.1), rand(-1, 1)).normalize().multiplyScalar(speed * rand(0.3, 1));
      this.puff(at, this.v, size * rand(0.7, 1.4), 13 * slow, rand(0.5, 1.15) * slow, BLAST, 0.92, 1, 2);
    }
  }
  private smoke(at: Vector3, n: number, size: number, speed: number) {
    for (let i = 0; i < n; i++) {
      this.v.set(rand(-1, 1), rand(0.1, 1.2), rand(-1, 1)).normalize().multiplyScalar(speed * rand(0.4, 1)).add(WIND);
      this.puff(at, this.v, size * rand(0.8, 1.3), 9, rand(2.2, 3.8), i % 3 ? SOOT : ASH, 0.6, 0, 0.9);
    }
  }

  /** 水しぶき。溶岩の空域では、火の粉と煙になる */
  private spout(pos: Vector3, vel: Vector3, size: number, grow: number, life: number, alpha: number, drag: number, cap = CAP) {
    const s = splash({ pos, vel, size, grow, life, alpha });
    this.puff(pos, vel, s.size, s.grow, s.life, s.color, s.alpha, s.glow, drag, cap);
  }
  /** 上限を超えない範囲で、粒を1つ出す */
  private puff(pos: Vector3, vel: Vector3, size: number, grow: number, life: number, color: Color, alpha: number, glow = 0, drag = 0, cap = CAP) {
    if (this.ends.length >= cap) return;
    this.ends.push(this.time + life);
    // 目の前の炎は薄くする
    this.kit.particles.add({ pos, vel, size, grow, life, color, alpha: glow ? alpha * this.dim(pos, size) : alpha, glow, drag });
  }
  /** カメラのそばの光は弱める。半径の数倍まで近づくと、画面の大半が光ってしまうため */
  private dim(at: Vector3, r: number) {
    return lerp(0.25, 1, smoothstep(r * 2, r * 8, at.distanceTo(this.eye)));
  }
  private flash(at: Vector3, r0: number, r1: number, c: Color, life: number, k: number, shape = BALL) {
    if (this.flashEnds.length >= MAX_FLASH) return;
    this.flashEnds.push(this.time + life);
    const d = this.dim(at, r1);
    this.kit.flashes.add(at, null, r0, r1 * lerp(0.6, 1, d), c, life, k * d, shape);
  }
}

/** 沈没の爆発 [進み, 船の座標 x, y, z, 大きさ]。艦尾の火薬庫から始まり、艦首へ走る */
const BOOMS: [number, number, number, number, number][] = [
  [0.005, 6, 22, 104, 2.4], [0.05, -20, 20, 70, 1.6], [0.1, 30, 14, 40, 1.8], [0.15, -26, 14, 6, 1.8], [0.2, 14, 22, -20, 2.2], [0.26, 24, 30, 50, 2.2], [0.32, -18, 21, -40, 1.8],
  [0.38, 28, 14, -58, 1.9], [0.45, 4, 21, -84, 2.4], [0.53, -16, 20, 20, 1.8], [0.6, 20, 26, 0, 2.4], [0.68, 0, 18, -110, 2.1], [0.76, -8, 18, -80, 1.9], [0.83, 4, 16, -120, 1.8],
];

/* ---------- 対艦ミサイル ---------- */
/** 機首が -Z の、翼の付いた太い弾。長さ 6.4m */
function torpedoGeometry() {
  const k = new Parts(), GREY = 0xb4babb, DARK = 0x2a2e31, RED = 0xb0261a, lie = -Math.PI / 2;
  k.cyl(0.36, 0.36, 4.2, GREY, 0, 0, 0.2, lie, 0, 12);
  k.cyl(0.22, 0.36, 0.7, DARK, 0, 0, -2.25, lie, 0, 12);
  k.cyl(0.02, 0.22, 0.55, DARK, 0, 0, -2.87, lie, 0, 12);
  for (const z of [-1.5, 1.7]) k.cyl(0.375, 0.375, 0.32, RED, 0, 0, z, lie, 0, 12);
  k.cyl(0.42, 0.44, 0.9, DARK, 0, 0, 2.7, lie, 0, 12);
  k.cyl(0.3, 0.38, 0.3, 0x111315, 0, 0, 3.25, lie, 0, 12);
  k.box(0.42, 0.3, 1.9, DARK, 0, -0.44, 0.5);
  for (const a of [Math.PI / 4, -Math.PI / 4]) {
    k.box(2.7, 0.06, 0.8, GREY, 0, 0, 0.1, 0, 0, a);
    k.box(1.9, 0.07, 0.62, RED, 0, 0, 2.6, 0, 0, a);
  }
  return k.geometry();
}

const MAX_TORPEDOES = 24, LANES = 14, POINTS = 38, STRIDE = 5;
/** 1発ぶんの煙の尾。通った点 [x, y, z, 時刻, 道のり] を覚えておき、帯にして描く */
class Lane {
  owner: object | null = null;
  seen = false;
  big = false;
  readonly pts = new Float32Array(POINTS * STRIDE);
  head = 0;
  n = 0;
  dist = 0;
  seed = 0;
  spray = 0;
  readonly tip = new Vector3();

  start(id: object, big: boolean) {
    this.owner = id;
    this.big = big;
    this.n = this.spray = 0;
    this.dist = Math.random() * 300;
    this.seed = Math.random() * 40;
  }
  push(p: Vector3, now: number) {
    const o = this.head * STRIDE;
    if (this.n) this.dist += Math.hypot(p.x - this.pts[o], p.y - this.pts[o + 1], p.z - this.pts[o + 2]);
    this.head = (this.head + 1) % POINTS;
    this.n = Math.min(POINTS, this.n + 1);
    this.pts.set([p.x, p.y, p.z, now, this.dist], this.head * STRIDE);
  }
  /** 新しいほうから j 番目の点の、pts の中の場所 */
  at(j: number) {
    return ((this.head - j + POINTS) % POINTS) * STRIDE;
  }
  get last() {
    return this.pts[this.head * STRIDE + 3];
  }
  get life() {
    return this.big ? 4 : 3;
  }
}

/** 対艦ミサイル。海面近くを飛ぶ大型の弾。毎フレーム begin → 飛んでいる数だけ add → end */
export class Torpedoes {
  readonly mesh: InstancedMesh;
  private n = 0;
  private time = 0;
  private readonly lanes = Array.from({ length: LANES }, () => new Lane());
  private readonly m = new Matrix4();
  private readonly s = new Vector3();
  private readonly c = new Color();
  /** add で受け取った順の、噴射口の位置と向き */
  private readonly jets = Array.from({ length: MAX_TORPEDOES }, () => ({ p: new Vector3(), dir: new Vector3(), speed: 0, big: false, lane: null as Lane | null }));

  constructor(private readonly kit: Kit) {
    const mat = patchMaterial(new MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.2 }), { key: 'torpedo' });
    this.mesh = new InstancedMesh(torpedoGeometry(), mat, MAX_TORPEDOES);
    this.mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(MAX_TORPEDOES * 3).fill(1), 3);
    this.mesh.frustumCulled = false;
    this.clear();
  }

  begin() {
    this.n = 0;
    for (const l of this.lanes) l.seen = false;
  }

  /** id: 同じ弾を見分けるもの(煙の尾をつなぐため)  dir: 進む向き  big: 敵艦の大型ミサイル(ふた回り大きい) */
  add(id: object, pos: Vector3, dir: Vector3, speed: number, big: boolean) {
    if (this.n >= MAX_TORPEDOES) return;
    const k = big ? 3.2 : 2, j = this.jets[this.n];
    // 翼が傾かないよう、上を向けたまま進む向きへ回す
    this.m.lookAt(A.set(0, 0, 0), dir, UP).scale(this.s.setScalar(k)).setPosition(pos);
    this.mesh.setMatrixAt(this.n, this.m);
    this.mesh.instanceColor!.setXYZ(this.n, big ? 0.62 : 1, big ? 0.5 : 1, big ? 0.48 : 1);
    this.n++;
    j.p.copy(pos).addScaledVector(dir, -3.4 * k);
    j.dir.copy(dir);
    j.speed = speed;
    j.big = big;
    // 空きがなければ、いちばん古い、撃ち終わった尾を使い回す
    let lane = this.lanes.find((l) => l.owner === id);
    if (!lane) {
      lane = this.lanes.find((l) => !l.owner && !l.n) ?? this.lanes.filter((l) => !l.owner).sort((a, b) => a.last - b.last)[0];
      lane?.start(id, big);
      lane?.push(j.p, this.time);
    }
    j.lane = lane ?? null;
    if (lane) lane.seen = true;
  }

  end(dt: number, eye: Vector3) {
    this.time += dt;
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    this.mesh.instanceMatrix.needsUpdate = this.mesh.instanceColor!.needsUpdate = true;
    for (let i = 0; i < this.n; i++) this.jet(this.jets[i], dt, eye);
    for (const l of this.lanes) if (l.n) this.trail(l);
  }

  clear() {
    this.n = 0;
    for (const l of this.lanes) {
      l.owner = null;
      l.n = 0;
    }
    this.mesh.count = 0;
    this.mesh.visible = false;
  }

  /** 噴射の炎と、海面に立つしぶき */
  private jet({ p, dir, speed, big, lane }: Torpedoes['jets'][number], dt: number, eye: Vector3) {
    const { beams, glows, particles } = this.kit, s = big ? 1.8 : 1, d = p.distanceTo(eye), k = smoothstep(14, 95, d);
    if (k > 0.02) {
      beams.add(p, dir, (9 + speed * 0.022) * s, BLAST, 5 * s, 1.1 * k);
      glows.add(p, 3.4 * s, BLAST, 0.95 * k, BALL, big ? 4 : 3);
      glows.add(p, 6 * s, BLAST, 0.6 * k, STAR, big ? 8 : 6);
    }
    if (!lane) return;
    lane.tip.copy(p);
    if (this.time - lane.last > lane.life / (POINTS - 3)) lane.push(p, this.time);
    if (p.y > 22 || d > 2600) return;
    lane.spray += dt * 11 * s * (1 - p.y / 22);
    for (; lane.spray > 1; lane.spray--) {
      A.set(p.x + rand(-1.5, 1.5), 0.8, p.z + rand(-1.5, 1.5));
      particles.add(splash({ pos: A, vel: B.set(rand(-5, 5), rand(5, 11) * s, rand(-5, 5)).addScaledVector(dir, speed * 0.1), size: 1.8 * s, grow: 7 * s, life: 0.95, alpha: 0.42, drag: 1.4 }));
    }
  }

  private trail(l: Lane) {
    const { smoke } = this.kit, now = this.time, s = l.big ? 1.75 : 1;
    if (!l.seen) l.owner = null;
    if (!l.owner && now - l.last > l.life) {
      l.n = 0;
      return;
    }
    for (let j = l.n - 1; j >= 0; j--) {
      const o = l.at(j), age = Math.max(0, now - l.pts[o + 3]);
      if (age > l.life) continue;
      const v = l.pts[o + 4], k = 1 - age / l.life, hot = Math.exp(-age * 7), sway = age * 1.1;
      smoke.point(
        l.pts[o] + Math.sin(v * 0.02 + l.seed) * sway + WIND.x * age * 0.5, l.pts[o + 1] + Math.sin(v * 0.016 + l.seed * 2) * sway + age * 1.6, l.pts[o + 2] + Math.cos(v * 0.018 + l.seed) * sway + WIND.z * age * 0.5,
        s * (0.9 + 2.5 * age ** 0.75), v, this.c.copy(l.big ? ASH : TRAIL).lerp(FIRE, hot).multiplyScalar(1 + hot * 4.5), 0.88 * k ** 1.2,
      );
    }
    if (l.owner) smoke.point(l.tip.x, l.tip.y, l.tip.z, 0.7 * s, l.dist + 8, this.c.copy(FIRE).multiplyScalar(5.5), 0.88);
    smoke.cut();
    // 通ったあとの海面に、白い筋が残る。上から見下ろしたときに、来る向きが分かる
    for (let j = l.n - 1; j >= 0; j -= 2) {
      const o = l.at(j), age = Math.max(0, now - l.pts[o + 3]), low = 1 - smoothstep(12, 34, l.pts[o + 1]);
      if (age > l.life * 0.8 || low < 0.02) continue;
      smoke.point(l.pts[o], 0.9, l.pts[o + 2], s * (1 + age * 2.6), l.pts[o + 4], surf.line, 0.62 * low * (1 - age / (l.life * 0.8)));
    }
    smoke.cut();
  }
}

/* ---------- 近接防御と対空砲 ---------- */
/** 決まった番号から決まる 0..1。毎フレーム呼ばれる関数が、何も覚えずに同じ散らばりを出すのに使う */
const hash = (n: number) => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); };

/** 近接防御の弾の速さ(m/s)と、間隔(秒)、同時に描く数の上限 */
const PD_SPEED = 1150, PD_GAP = 0.05, PD_MAX = 22;
/** 味方の空母の近接防御。撃っている間、毎フレーム呼ぶ。砲座から目標へ伸びる曳光弾の筋と、目標のまわりではじける光 */
export function pointDefense(kit: Kit, from: Vector3, to: Vector3, toVel: Vector3, t: number) {
  const far = from.distanceTo(to), T = far / PD_SPEED, gap = Math.max(PD_GAP, T / PD_MAX), first = Math.floor(t / gap);
  for (let i = 0; i < PD_MAX; i++) {
    const n = first - i, s = (t - n * gap) / T;
    if (s > 1) break;
    // この弾が届くころに目標がいる場所へ、まっすぐ飛ぶ。動く目標には、筋がしなって見える
    B.copy(to).addScaledVector(toVel, (1 - s) * T);
    const w = 3 + far * 0.004;
    B.x += (hash(n) - 0.5) * w; B.y += (hash(n + 0.3) - 0.5) * w; B.z += (hash(n + 0.7) - 0.5) * w;
    D.copy(B).sub(from).normalize();
    A.copy(from).lerp(B, s);
    kit.beams.add(A, D, Math.min(26, far * s), TRACER, 0.6, 0.9);
  }
  // 砲口の光と、目標のまわりではじける弾
  kit.glows.add(from, 1.6 + hash(Math.floor(t * 30)), TRACER, 0.75, STAR, 1.6, 0, hash(Math.floor(t * 30) + 0.5) * 3);
  for (let i = 0; i < 3; i++) {
    const u = t * 6.5 + i / 3, n = Math.floor(u) * 3 + i, k = 1 - (u - Math.floor(u));
    A.set(hash(n) - 0.5, hash(n + 0.2) - 0.5, hash(n + 0.4) - 0.5).multiplyScalar(20).add(to);
    kit.glows.add(A, 1.5 + (1 - k) * 4.5, FLAK, 0.85 * k * k, BALL, 1.6);
  }
}

/** 対空砲の発射炎。撃った瞬間に1回呼ぶ */
export function muzzleBlast(kit: Kit, at: Vector3, dir: Vector3, size: number) {
  A.copy(at).addScaledVector(dir, 1.4 * size);
  kit.flashes.add(A, null, 1.2 * size, 4.6 * size, FIRE, 0.12, 0.9, STAR);
  A.addScaledVector(dir, 1.2 * size);
  kit.flashes.add(A, null, 1.4 * size, 3.4 * size, HOT, 0.09, 0.9);
  kit.sparks.burst(at, null, 3, 95 * Math.sqrt(size), HOT, { life: 0.16, dir, cone: 0.22, width: 1.5 });
  kit.particles.add({ pos: A, vel: D.copy(dir).multiplyScalar(16).add(WIND), size: 1.8 * size, grow: 6 * size, life: 0.75, color: ASH, alpha: 0.34, drag: 2 });
}
