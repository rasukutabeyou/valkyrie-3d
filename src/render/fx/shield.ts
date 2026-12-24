import { BufferAttribute, BufferGeometry, Color, Group, IcosahedronGeometry, Mesh, Vector3, Vector4, type Object3D } from 'three';
import type { DuelEvent } from '../../sim/duel';
import { damp } from '../../sim/noise';
import { ATMO_GLSL, atmo } from '../atmosphere';
import { AIRFRAMES } from '../jet';
import { toward, type Fx, type Stage } from './fx';
import { inkMaterial, RING } from './ink';

const V = (x: number, y: number, z: number) => new Vector3(x, y, z);
const HITS = 3, PLATES = 3;
/** 割れた破片が飛び散って消えるまでの秒数 */
const SHATTER = 0.85;

/** 六角の面(12枚だけ五角)で覆った球。aCell は面の中心の向き、aInfo は [中心 0 → 縁 1, 面ごとの乱数] */
function shellGeometry() {
  const at = new IcosahedronGeometry(1, 2).getAttribute('position'), cells = new Map<string, { c: Vector3; around: Vector3[] }>(), p = V(0, 0, 0);
  // 三角形の網を裏返す: 頂点が面の中心に、三角形の中心が面の角になる
  for (let i = 0; i < at.count; i += 3) {
    const tri = [0, 1, 2].map((k) => p.fromBufferAttribute(at, i + k).clone()), mid = V(0, 0, 0).add(tri[0]).add(tri[1]).add(tri[2]).normalize();
    for (const c of tri) {
      const key = c.toArray().map((x) => Math.round(x * 100)).join();
      let cell = cells.get(key);
      if (!cell) cells.set(key, (cell = { c, around: [] }));
      cell.around.push(mid);
    }
  }
  const pos: number[] = [], cell: number[] = [], info: number[] = [];
  let n = 0;
  for (const { c, around } of cells.values()) {
    const x = V(0.3, 1, 0.2).cross(c).normalize(), y = c.clone().cross(x), turn = (v: Vector3) => Math.atan2(v.dot(y), v.dot(x)), seed = (Math.sin(++n * 12.9898) * 43758.5453) % 1;
    around.sort((a, b) => turn(a) - turn(b)).forEach((a, i) => {
      for (const [v, e] of [[c, 0], [a, 1], [around[(i + 1) % around.length], 1]] as const) {
        pos.push(v.x, v.y, v.z);
        cell.push(c.x, c.y, c.z);
        info.push(e, Math.abs(seed));
      }
    });
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('aCell', new BufferAttribute(new Float32Array(cell), 3));
  g.setAttribute('aInfo', new BufferAttribute(new Float32Array(info), 2));
  return g;
}

/** 残りの回数を表す六角の板。6つの三角に割れて散る。aInfo は [中心 0 → 縁 1, 板の番号, 破片の番号] */
function plateGeometry() {
  const pos: number[] = [], info: number[] = [];
  for (let k = 0; k < PLATES; k++) for (let i = 0; i < 6; i++) {
    const at = (j: number) => [Math.sin((j / 6) * Math.PI * 2), Math.cos((j / 6) * Math.PI * 2), 0];
    pos.push(0, 0, 0, ...at(i), ...at(i + 1));
    info.push(0, k, i, 1, k, i, 1, k, i);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('aInfo', new BufferAttribute(new Float32Array(info), 3));
  return g;
}

const SPIN = /* glsl */ `
  vec3 spin(vec3 p, vec3 ax, float a) { return p * cos(a) + cross(ax, p) * sin(a) + ax * dot(ax, p) * (1.0 - cos(a)); }`;

/** 結界: 機体を包む六角の壁。防ぐたびに波紋が走り、残りの回数を表す板が1枚砕ける */
export class ShieldFx implements Fx {
  readonly group = new Group();
  private readonly u = {
    ...atmo, uColor: { value: new Color() }, uSize: { value: V(1, 1, 1) }, uAim: { value: V(0, 0, -1) }, uHit: { value: Array.from({ length: HITS }, () => new Vector4(0, 0, 1, 9)) },
    uGrow: { value: 0 }, uBreak: { value: 0 }, uMirror: { value: 0 }, uWarm: { value: 0 }, uInside: { value: 0 },
    /** 光の強さ。張ったときと防いだときに強まり、ふだんは機体が見やすいように抑える */
    uLevel: { value: 1 },
    /** 板ごとの、機体から見た位置(右、上)、砕け具合(0: 無傷 → 1: 消えた)、あるかどうか */
    uPlate: { value: Array.from({ length: PLATES }, () => new Vector4()) },
  };
  private readonly shell: Mesh;
  private readonly plates: Mesh;
  private next = 0;
  private broken = false;
  private time = 0;
  /** uLevel が追いかける強さ。画面が急に明るくならないよう、0.1秒かけて追いつく */
  private lit = 1;
  /** 撃った相手へ返る光の筋 */
  private rays: { from: Vector3; to: Object3D; t: number }[] = [];
  private readonly p = V(0, 0, 0);
  private readonly v = V(0, 0, 0);

  constructor() {
    this.shell = new Mesh(shellGeometry(), inkMaterial({
      uniforms: this.u,
      vertexShader: /* glsl */ `
        attribute vec3 aCell; attribute vec2 aInfo;
        uniform vec3 uSize; uniform vec4 uHit[${HITS}]; uniform float uGrow, uBreak, uTime;
        varying float vE, vGlow, vK; varying vec3 vN, vP, vCell;
        ${SPIN}
        void main() {
          float r = aInfo.y, glow = 0.0, chip = 0.0, back = 1.0;
          for (int i = 0; i < ${HITS}; i++) {
            float t = uHit[i].w, ang = acos(clamp(dot(aCell, uHit[i].xyz), -1.0, 1.0));
            // 当たった所から反対側へ、波紋が走る
            float q = (ang - t * 3.4) / 0.3;
            glow += exp(-q * q) * max(0.0, 1.0 - t / 1.05) * 1.25 + smoothstep(0.9, 0.0, ang) * max(0.0, 1.0 - t / 0.3);
            // 当たった所の面は砕けて飛び、しばらくすると、また張られる
            if (ang + r * 0.16 < 0.5) {
              chip = max(chip, t < 0.95 ? clamp(t / 0.6, 0.0, 1.0) : 0.0);
              if (t < 1.35) back = min(back, max(step(t, 0.6), smoothstep(0.95, 1.35, t)));
            }
          }
          // 張られるときは、機首から尾へ、1枚ずつはまっていく
          float on = smoothstep(0.0, 0.32, uGrow * 1.6 - (aCell.z * 0.5 + 0.5) * 0.95 - r * 0.3) * back;
          vec3 c = aCell * uSize, n = normalize(aCell / uSize), ax = normalize(vec3(r - 0.5, fract(r * 7.3) - 0.5, fract(r * 3.7) - 0.5) + 1e-3);
          float fly = max(chip, uBreak), far = 1.0 - (1.0 - fly) * (1.0 - fly);
          vec3 p = c + spin((position * uSize - c) * 0.955 * (0.35 + 0.65 * on) * (1.0 - 0.6 * far), ax, fly * (2.0 + 4.0 * r));
          p += n * (far * (2.5 + 5.0 * r) + 0.45 * min(glow, 1.0) + (1.0 - on) * 1.6);
          vec4 w = modelMatrix * vec4(p, 1.0);
          vE = aInfo.x; vCell = aCell; vP = w.xyz;
          vN = mat3(modelMatrix) * n;
          // すべての面が一度に砕けるときは、画面が光って見えないように、弱く光らせる
          vGlow = mix(glow + 0.9 * step(0.001, chip), 0.35, smoothstep(0.0, 0.1, uBreak));
          vK = on * (1.0 - fly * fly);
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor, uAim; uniform float uMirror, uWarm, uInside, uLevel, uBreak;
        varying float vE, vGlow, vK; varying vec3 vN, vP, vCell;
        ${ATMO_GLSL}
        void main() {
          vec3 toC = cameraPosition - vP, v = normalize(toC), n = normalize(vN);
          float d = length(toC), f = 1.0 - abs(dot(n, v)), rim = f * f, px = fwidth(vE);
          float line = smoothstep(0.86 - px, 0.94, vE), glow = min(vGlow, 1.4);
          // ときどき、面の上を光が流れる
          float sheen = pow(max(0.0, sin(dot(vCell, vec3(0.5, 0.9, 1.6)) * 1.5 - uTime * 1.5)), 14.0);
          float haze = uWarm * texture2D(uNoise, vCell.xy * 0.22 + vec2(vCell.z * 0.15, -uTime * 0.09)).g;
          float a = (line * (0.13 + 0.5 * rim + 0.22 * sheen) * (1.0 - 0.4 * uWarm) + rim * rim * 0.24 + haze * (0.05 + 0.4 * rim)) * uLevel + glow * (line * 0.7 + 0.26 * (1.0 - vE * 0.4)) + sheen * 0.05;
          vec3 c = uColor * a * 1.5 + vec3(line * glow * 0.75 + line * sheen * 0.25);
          // 照り返し: 面が鏡になって、空を映す
          vec3 sky = skyColor(reflect(-v, n)) * mix(vec3(1.0), uColor, 0.45);
          float m = uMirror * (0.1 + 0.42 * rim) * (1.0 - 0.5 * line) * uLevel;
          c += sky * m * 0.75; a += m * 0.55;
          // 照準の先(機首の向き)と、カメラのすぐ前は空けておく
          float clear = smoothstep(0.03, 0.16, acos(clamp(dot(-v, uAim), -1.0, 1.0))) * smoothstep(3.0, 13.0, d) * mix(1.0, 0.45, uInside) * (1.0 - 0.6 * uInside * smoothstep(0.0, 0.05, uBreak));
          gl_FragColor = vec4(c, min(a, 0.85)) * vK * clear;
        }`,
    }));
    this.plates = new Mesh(plateGeometry(), inkMaterial({
      uniforms: this.u,
      vertexShader: /* glsl */ `
        attribute vec3 aInfo; uniform vec4 uPlate[${PLATES}]; uniform float uTime, uGrow, uMirror, uInside;
        varying float vE, vK, vHot; varying vec2 vQ;
        ${SPIN}
        void main() {
          int k = int(aInfo.y + 0.5);
          float q = uPlate[k].z, on = uPlate[k].w * smoothstep(0.35, 1.0, uGrow), s = 1.0 - (1.0 - q) * (1.0 - q), h = aInfo.z * 1.0472 + 0.5236;
          // 照り返しの板は、縦に長い鏡の形
          vec3 local = position * vec3(mix(1.0, 0.66, uMirror), mix(1.0, 1.25, uMirror), 1.0) * 1.9 * on;
          vec3 cut = vec3(sin(h), cos(h), 0.0);
          local = spin(local - cut * 0.9, normalize(vec3(cut.y, -cut.x, 0.6)), s * 3.2) * (1.0 - 0.5 * q) + cut * (0.9 + s * 3.6);
          vec3 p = vec3(uPlate[k].x, uPlate[k].y + 0.2 * sin(uTime * 1.3 + aInfo.y * 2.1), mix(1.0, -22.0, uInside));
          p += spin(local, vec3(0.0, 1.0, 0.0), uPlate[k].x * -0.045);
          vec4 w = modelMatrix * vec4(p, 1.0);
          vE = aInfo.x; vQ = position.xy; vK = on * (1.0 - q); vHot = 1.0 - smoothstep(0.0, 0.5, q) * step(0.0001, q); vHot = q > 0.0 ? vHot : 0.0;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; uniform float uTime, uWarm; varying float vE, vK, vHot; varying vec2 vQ;
        void main() {
          float px = fwidth(vE), rim = smoothstep(0.84 - px, 0.9, vE), inner = smoothstep(px * 1.5 + 0.03, 0.0, abs(vE - 0.6)), r = length(vQ);
          float glint = pow(max(0.0, sin(vQ.x * 2.2 + vQ.y * 1.4 - uTime * 1.7)), 10.0), core = uWarm * exp(-r * r * 6.0);
          float a = 0.17 + rim * 0.68 + inner * 0.34 + glint * 0.2 + core * 0.4 + vHot * 0.5;
          gl_FragColor = vec4(uColor * (a * 1.35) + vec3(rim * 0.4 + glint * 0.2 + core * 0.35 + vHot * 0.8), min(a, 0.9)) * vK;
        }`,
    }));
    for (const m of [this.shell, this.plates]) {
      m.frustumCulled = false;
      m.renderOrder = 12;
      this.group.add(m);
    }
    this.clear();
  }

  clear() {
    this.u.uGrow.value = this.u.uBreak.value = 0;
    this.broken = false;
    this.rays = [];
    for (const h of this.u.uHit.value) h.w = 9;
    this.group.visible = false;
  }

  /** 残りの回数を表す板。機体の下に弧を描いて並べ、照準の先と翼には重ねない。操縦席からは、計器板の左右に出す */
  private arrange(g: Stage, dt: number) {
    const S = this.u.uSize.value, n = g.spec.count;
    this.u.uPlate.value.forEach((v, i) => {
      const a = (i - (n - 1) / 2) * 0.68;
      if (g.cockpit) [v.x, v.y] = [[-9.4, 9.4, 14.2][i], -3.6];
      else [v.x, v.y] = [-Math.sin(a) * (S.x + 1), -Math.cos(a) * (S.y + 2.9)];
      if (v.z > 0) v.z = Math.min(1, v.z + dt / 0.6);
    });
  }

  /** 機体の大きさに合わせた、壁の大きさ。上は、照準の先にかからない高さに抑える */
  private size(g: Stage) {
    const { anchors, mounts } = AIRFRAMES[g.me.body];
    return this.u.uSize.value.set(anchors.wingtipR.x + 4, 4.6, Math.max(12.4, 3.8 - mounts.gun.at.z));
  }

  on(e: DuelEvent, g: Stage) {
    const U = this.u, { kit, color } = g, o = g.jet.object;
    if (e.type === 'ult') {
      if (e.phase === 'start') {
        this.clear();
        U.uPlate.value.forEach((v, i) => v.set(0, 0, 0, i < g.spec.count ? 1 : 0));
        this.lit = 1.2;
      }
    } else if (e.type === 'ward') {
      // 攻撃が来た側。機体から見た向きで覚える
      const dir = this.v.subVectors(e.pos, o.position).applyQuaternion(o.quaternion.clone().invert()).normalize(), S = this.size(g);
      U.uHit.value[this.next].set(dir.x, dir.y, dir.z, 0);
      this.next = (this.next + 1) % HITS;
      g.at(dir.x * S.x, dir.y * S.y, dir.z * S.z, this.p);
      const vel = g.me.craft.vel;
      kit.flashes.add(this.p, o, 1.2, 5.5, color, 0.26, g.cockpit ? 0.3 : 0.7);
      kit.flashes.add(this.p, o, 2, 8, color, 0.45, g.cockpit ? 0.3 : 0.75, RING);
      this.lit = 1.2;
      kit.sparks.burst(this.p, vel, 22, 48, color, { life: 0.7, width: 1.5, dir: this.v.copy(dir).applyQuaternion(o.quaternion), cone: 1.2 });
      // 攻撃が来た側に近い板から砕く
      const near = (v: Vector4) => v.x * dir.x + v.y * dir.y, [hit] = U.uPlate.value.filter((v) => v.w > 0 && !v.z).sort((a, b) => near(b) - near(a));
      if (hit) hit.z = 1e-3;
      if (!e.left) this.broken = true;
    } else if (e.type === 'hit' && e.by === 'ult' && g.spec.power > 0) {
      // 照り返し: 弾が返っていく
      const to = (g.foes.find((x) => x.foe === e.foe) ?? g.foe).object;
      if (this.rays.length < 6) this.rays.push({ from: this.v.subVectors(e.pos, o.position).applyQuaternion(o.quaternion.clone().invert()).normalize().clone(), to, t: 0 });
    }
  }

  update(g: Stage, dt: number) {
    const U = this.u, { u, color, kit, spec } = g, on = u.phase === 'active', o = g.jet.object;
    this.time += dt;
    for (const h of U.uHit.value) h.w += dt;
    this.arrange(g, dt);
    if (this.broken) U.uBreak.value = Math.min(1, U.uBreak.value + dt / SHATTER);
    // 割れるときは破片が飛び、時間切れのときは、張られたときと逆に1枚ずつ消える
    else U.uGrow.value = toward(U.uGrow.value, on ? 1 : 0, on ? 2.4 : 2, dt);
    this.group.visible = U.uGrow.value > 0.002 && U.uBreak.value < 1;
    for (const r of this.rays) {
      r.t += dt / 0.16;
      const S = U.uSize.value;
      g.at(r.from.x * S.x, r.from.y * S.y, r.from.z * S.z, this.p);
      if (r.t < 1) kit.lines.line(this.p, r.to.position, 0.3, color, 0.9 * (1 - r.t), 0.7 * (1 - r.t), 0.8);
    }
    this.rays = this.rays.filter((r) => r.t < 1);
    if (!this.group.visible) return;
    this.size(g);
    U.uColor.value.copy(color);
    U.uAim.value.copy(g.me.nose.fwd);
    U.uMirror.value += ((spec.power > 0 ? 1 : 0) - U.uMirror.value) * (dt ? damp(20, dt) : 1);
    this.lit = toward(this.lit, 0.62, 0.75, dt);
    U.uLevel.value = Math.min(this.lit, U.uLevel.value + dt * 6);
    U.uWarm.value = spec.extra;
    U.uInside.value = g.cockpit ? 1 : 0;
    this.group.position.copy(o.position);
    this.group.quaternion.copy(o.quaternion);
  }
}
