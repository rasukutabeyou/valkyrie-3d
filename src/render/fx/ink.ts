import {
  Color, DoubleSide, DynamicDrawUsage, Group, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, Mesh, Object3D, PlaneGeometry, Quaternion, ShaderMaterial, Vector3, type ShaderMaterialParameters,
} from 'three';
import { ATMO_GLSL, atmo } from '../atmosphere';
import { Beams, type Particles } from '../effects';

/** 1m 先にある1画素の大きさ(m)。遠くの細い光が消えないよう、最小の太さを決めるのに使う */
export const uPx = { value: 0.003 };

/** 光と煙の材質。描く色は、濃さを掛けたあとの値(premultiplied)で出す。背景を暗くできるので、白い雲の上でも色が残る */
export const inkMaterial = (o: ShaderMaterialParameters) => new ShaderMaterial({ transparent: true, depthWrite: false, premultipliedAlpha: true, side: DoubleSide, ...o });

const NONE = new Vector3();
const ink = { r: 1, g: 1, b: 1 };
type Rgb = { r: number; g: number; b: number };

/** 四角い板を、点の数だけ並べて描くための入れ物。1点ぶんの数値は stride 個 */
function plates(max: number, stride: number, names: string[]) {
  const geo = new InstancedBufferGeometry(), q = new PlaneGeometry(1, 1);
  geo.index = q.index;
  geo.setAttribute('position', q.attributes.position);
  const data = new Float32Array((max + 1) * stride), buf = new InstancedInterleavedBuffer(data, stride, 1);
  buf.setUsage(DynamicDrawUsage);
  names.forEach((name, i) => geo.setAttribute(name, new InterleavedBufferAttribute(buf, 4, i * 4)));
  geo.instanceCount = 0;
  return { geo, data, buf };
}

/** near: この距離(m)より近い線は消し、far から先ではそのまま描く。目の前を横切る線で画面が光るのを防ぐ */
const stripVertex = (near: string, far: string) => /* glsl */ `
  attribute vec4 aP0, aT0, aC0, aP1, aT1, aC1; uniform float uPx; uniform vec3 uSunDir;
  varying vec4 vC; varying vec2 vQ; varying vec3 vP; varying vec2 vSun;
  void main() {
    float e = position.y + 0.5, w = mix(abs(aP0.w), abs(aP1.w), e);
    vec3 P = mix(aP0.xyz, aP1.xyz, e), toC = P - cameraPosition;
    float d = length(toC), wide = max(w, d * uPx);
    vec3 side = cross(normalize(mix(aT0.xyz, aT1.xyz, e) + 1e-6), toC / max(d, 1e-3));
    side /= max(length(side), 1e-4);
    vC = mix(aC0, aC1, e);
    vC.a *= mix(1.0, w / wide, 0.6) * smoothstep(${near}, ${far}, d);
    vQ = vec2(position.x * 2.0, mix(aT0.w, aT1.w, e));
    vP = P + side * vQ.x * wide;
    vSun = vec2(dot(side, uSunDir), -dot(toC, uSunDir) / max(d, 1e-3));
    // 線の終わりと、次の線の始まりはつながない
    gl_Position = aP0.w < 0.0 ? vec4(0.0) : projectionMatrix * viewMatrix * vec4(vP, 1.0);
  }`;

const glowStrip = () => inkMaterial({
  uniforms: { uPx, uSunDir: atmo.uSunDir },
  vertexShader: stripVertex('3.0', '18.0'),
  fragmentShader: /* glsl */ `
    varying vec4 vC; varying vec2 vQ;
    void main() {
      float t = max(0.0, 1.0 - abs(vQ.x)), a = smoothstep(0.0, 0.6, t);
      gl_FragColor = vec4(vC.rgb * (a * 0.9 + 2.6 * t * t * t) + vec3(1.6 * pow(t, 5.0)), a * 0.7) * vC.a;
    }`,
});

/** 日の当たる側は明るく、反対側は陰る煙。色を明るくすると、炎に照らされて見える */
const smokeStrip = () => inkMaterial({
  uniforms: { ...atmo, uPx },
  vertexShader: stripVertex('7.0', '38.0'),
  fragmentShader: /* glsl */ `
    varying vec4 vC; varying vec2 vQ; varying vec3 vP; varying vec2 vSun;
    ${ATMO_GLSL}
    void main() {
      float x = vQ.x, r = abs(x), v = vQ.y;
      float n = texture2D(uNoise, vec2(v * 0.019, x * 0.1 + v * 0.004)).g * 0.62 + texture2D(uNoise, vec2(v * 0.05 + 0.4, x * 0.22 - v * 0.007)).a * 0.38;
      float a = smoothstep(1.0, 0.2, r + (0.5 - n) * 0.95) * vC.a;
      if (a < 0.004) discard;
      float lit = x * vSun.x + sqrt(max(0.0, 1.0 - r * r)) * vSun.y;
      vec3 c = vC.rgb * (uHorizon * 0.5 + uSunColor * (0.13 + 0.1 * lit + 0.12 * (n - 0.4)));
      gl_FragColor = vec4(applyHaze(max(c, vec3(0.0)), vP, cameraPosition) * a, a);
    }`,
});

const STRIDE = 12;
/** カメラを向く帯。折れ線を何本でも、1回の描画で出す。begin → point を続けて呼び、1本ごとに cut → end */
export class Strips {
  readonly mesh: Mesh;
  private readonly p;
  private n = 0;
  private first = 0;
  constructor(private readonly max: number, material: ShaderMaterial, order: number) {
    this.p = plates(max, STRIDE, ['aP0', 'aT0', 'aC0', 'aP1', 'aT1', 'aC1']);
    this.mesh = new Mesh(this.p.geo, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
  }
  begin() {
    this.n = this.first = 0;
  }
  /** w: 太さの半分(m)  v: 線に沿った長さ(煙の模様に使う)  a: 濃さ。1 を超えると、より明るい */
  point(x: number, y: number, z: number, w: number, v: number, c: Rgb, a: number) {
    if (this.n >= this.max) return;
    const d = this.p.data, o = this.n++ * STRIDE;
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = w; d[o + 7] = v;
    d[o + 8] = c.r; d[o + 9] = c.g; d[o + 10] = c.b; d[o + 11] = a;
  }
  /** 1本の終わり。それぞれの点での線の向きを求める */
  cut() {
    const d = this.p.data, { first, n } = this;
    for (let i = first; i < n; i++) {
      const a = Math.max(first, i - 1) * STRIDE, b = Math.min(n - 1, i + 1) * STRIDE, o = i * STRIDE;
      for (let k = 0; k < 3; k++) d[o + 4 + k] = d[b + k] - d[a + k];
    }
    if (n > first) d[(n - 1) * STRIDE + 3] *= -1;
    this.first = n;
  }
  /** 2点を結ぶ、まっすぐな線 */
  line(a: Vector3, b: Vector3, w: number, c: Rgb, k: number, k2 = k, w2 = w) {
    this.point(a.x, a.y, a.z, w, 0, c, k);
    this.point(b.x, b.y, b.z, w2, 1, c, k2);
    this.cut();
  }
  end() {
    flush(this.p, this.n, STRIDE);
    this.p.geo.instanceCount = Math.max(0, this.n - 1);
    this.mesh.visible = this.n > 1;
  }
}

/** 使ったぶんだけを GPU へ送る */
function flush({ buf }: { buf: InstancedInterleavedBuffer }, n: number, stride: number) {
  buf.clearUpdateRanges();
  if (!n) return;
  buf.addUpdateRange(0, n * stride);
  buf.needsUpdate = true;
}

export const BALL = 0, RING = 1, STAR = 2;
const SPOT = 12;
/** カメラを向く、光の玉・輪・きらめき */
export class Glows {
  readonly mesh: Mesh;
  private readonly p;
  private n = 0;
  constructor(private readonly max = 220) {
    this.p = plates(max, SPOT, ['aP', 'aC', 'aS']);
    this.mesh = new Mesh(this.p.geo, inkMaterial({
      uniforms: { uPx },
      vertexShader: /* glsl */ `
        attribute vec4 aP, aC, aS; uniform float uPx; varying vec4 vC, vS; varying vec2 vQ;
        void main() {
          vec4 mv = viewMatrix * vec4(aP.xyz, 1.0);
          float r = max(aP.w, -mv.z * uPx * aS.z), c = cos(aS.y), s = sin(aS.y);
          vC = aC; vS = aS; vQ = position.xy * 2.0;
          // 光の中をカメラが通り抜けても、画面全体が光らないようにする
          vC.a *= smoothstep(0.35, 1.25, length(mv.xyz) / r);
          mv.xy += mat2(c, s, -s, c) * vQ * r;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec4 vC, vS; varying vec2 vQ;
        void main() {
          float r = length(vQ), t = max(0.0, 1.0 - r), a, hot;
          if (vS.x < 0.5) { a = t * t; hot = pow(t, 4.0); }
          else if (vS.x < 1.5) { float q = max(0.0, 1.0 - abs(r - 1.0 + vS.w) / vS.w); a = q * q; hot = pow(q, 5.0); }
          else {
            // 4方向へ伸びる光
            vec2 p = abs(vQ);
            float k = max(0.0, 1.0 - p.x * (1.0 + 13.0 * p.y) - p.y * 0.35) + max(0.0, 1.0 - p.y * (1.0 + 13.0 * p.x) - p.x * 0.35);
            a = min(1.0, k * k * 0.9) * smoothstep(1.0, 0.5, max(p.x, p.y)); hot = pow(min(1.0, k * 0.7), 5.0);
          }
          gl_FragColor = vec4(vC.rgb * (a * 1.3 + 4.0 * hot) + vec3(2.4 * hot * hot), a * 0.78) * vC.a;
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 14;
  }
  begin() {
    this.n = 0;
  }
  /** r: 半径(m)  k: 濃さ  px: 小さくなりすぎないための最小の半径(画素)  edge: 輪の太さ(半径に対する割合) */
  add(p: Vector3, r: number, c: Rgb, k: number, shape = BALL, px = 1.5, edge = 0.12, spin = 0) {
    if (this.n >= this.max || k <= 0.002) return;
    const d = this.p.data, o = this.n++ * SPOT;
    d[o] = p.x; d[o + 1] = p.y; d[o + 2] = p.z; d[o + 3] = r;
    d[o + 4] = c.r; d[o + 5] = c.g; d[o + 6] = c.b; d[o + 7] = k;
    d[o + 8] = shape; d[o + 9] = spin; d[o + 10] = px; d[o + 11] = edge;
  }
  end() {
    flush(this.p, this.n, SPOT);
    this.p.geo.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
  }
}

interface Spark { p: Vector3; v: Vector3; base: Vector3; c: Color; age: number; life: number; fall: number; w: number }
export interface SparkOpts {
  life?: number;
  /** 落ちる速さの増え方(m/s^2) */
  fall?: number;
  width?: number;
  /** 飛ぶ向きと、その広がり(0: まっすぐ 1: 四方八方) */
  dir?: Vector3;
  cone?: number;
}
const SPARKS = 420;
/** 飛び散る火花。もとになる機体と一緒に動きながら、筋を引いて散る */
export class Sparks {
  private readonly list: Spark[] = [];
  private readonly free: Spark[] = [];
  private readonly d = new Vector3();
  burst(at: Vector3, base: Vector3 | null, n: number, speed: number, color: Color, o: SparkOpts = {}) {
    for (let i = 0; i < n; i++) {
      const s = this.free.pop() ?? (this.list.length >= SPARKS ? this.list.shift()! : { p: new Vector3(), v: new Vector3(), base: new Vector3(), c: new Color(), age: 0, life: 1, fall: 0, w: 1 });
      s.v.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      if (o.dir) s.v.multiplyScalar(o.cone ?? 0.4).add(o.dir).normalize();
      s.v.multiplyScalar(speed * (0.35 + Math.random() * 0.65));
      s.p.copy(at);
      s.base.copy(base ?? NONE);
      s.c.copy(color);
      s.age = 0;
      s.life = (o.life ?? 0.45) * (0.5 + Math.random() * 0.5);
      s.fall = o.fall ?? 0;
      s.w = o.width ?? 1;
      this.list.push(s);
    }
  }
  clear() {
    this.free.push(...this.list.splice(0));
  }
  draw(dt: number, beams: Beams) {
    let n = 0;
    for (const s of this.list) {
      s.age += dt;
      if (s.age >= s.life) {
        this.free.push(s);
        continue;
      }
      s.v.multiplyScalar(Math.exp(-2.6 * dt));
      s.v.y -= s.fall * dt;
      s.p.addScaledVector(s.v, dt).addScaledVector(s.base, dt);
      const v = s.v.length(), k = 1 - s.age / s.life;
      beams.add(s.p, this.d.copy(s.v).divideScalar(v || 1), 0.6 + v * 0.05, s.c, s.w * (0.4 + 0.6 * k), Math.min(1, k * 2));
      this.list[n++] = s;
    }
    this.list.length = n;
  }
}

interface Flash { p: Vector3; base: Vector3; on: Object3D | null; c: Color; age: number; life: number; r0: number; r1: number; k: number; shape: number; spin: number }
/** ぱっと光って消える玉や輪。r0 から r1 へ広がりながら薄れる */
export class Flashes {
  private readonly list: Flash[] = [];
  private readonly free: Flash[] = [];
  private readonly p = new Vector3();
  private readonly q = new Quaternion();
  /** from: 一緒に動く速さ、または付いていく機体 */
  add(at: Vector3, from: Vector3 | Object3D | null, r0: number, r1: number, c: Rgb, life: number, k = 1, shape = BALL) {
    const f = this.free.pop() ?? { p: new Vector3(), base: new Vector3(), on: null, c: new Color(), age: 0, life: 1, r0: 1, r1: 1, k: 1, shape: 0, spin: 0 };
    f.p.copy(at);
    f.on = from instanceof Object3D ? from : null;
    f.base.copy(from instanceof Vector3 ? from : NONE);
    // 機体に付くものは、機体から見た位置で覚える
    if (f.on) f.p.sub(f.on.position).applyQuaternion(this.q.copy(f.on.quaternion).invert());
    f.c.setRGB(c.r, c.g, c.b);
    f.spin = Math.random() * 0.6 - 0.3;
    this.list.push(Object.assign(f, { r0, r1, life, k, shape, age: 0 }));
  }
  clear() {
    this.free.push(...this.list.splice(0));
  }
  draw(dt: number, glows: Glows) {
    let n = 0;
    for (const f of this.list) {
      f.age += dt;
      const t = f.age / f.life;
      if (t >= 1) {
        this.free.push(f);
        continue;
      }
      if (f.on) this.p.copy(f.p).applyQuaternion(f.on.quaternion).add(f.on.position);
      else this.p.copy(f.p.addScaledVector(f.base, dt));
      // 広がりは始めが速く、だんだん止まる。輪は大きいので、ふわっと現れるようにする
      const k = f.k * (1 - t) ** 1.5 * (f.shape === RING ? Math.min(1, f.age / 0.1) : 1);
      glows.add(this.p, f.r0 + (f.r1 - f.r0) * (1 - (1 - t) ** 2.4), f.c, k, f.shape, 2, 0.03 + 0.07 * (1 - t), f.spin);
      this.list[n++] = f;
    }
    this.list.length = n;
  }
}

/** 演出が共有する道具。毎フレーム begin → それぞれの演出が描き足す → end。描き足さなければ何も残らない */
export class Kit {
  readonly group = new Group();
  readonly beams = new Beams();
  readonly glows = new Glows();
  /** 光る線(稲妻、光線、軌跡)と、煙の尾 */
  readonly lines = new Strips(1100, glowStrip(), 13);
  readonly smoke = new Strips(2400, smokeStrip(), 11);
  readonly sparks = new Sparks();
  readonly flashes = new Flashes();
  constructor(readonly particles: Particles) {
    this.group.add(this.beams.mesh, this.glows.mesh, this.lines.mesh, this.smoke.mesh);
  }
  begin() {
    this.beams.begin();
    this.glows.begin();
    this.lines.begin();
    this.smoke.begin();
  }
  end(dt: number) {
    this.sparks.draw(dt, this.beams);
    this.flashes.draw(dt, this.glows);
    this.beams.end();
    this.glows.end();
    this.lines.end();
    this.smoke.end();
  }
  clear() {
    this.sparks.clear();
    this.flashes.clear();
    this.begin();
    this.end(0);
  }
}

/** 色 c を白 k ぶんだけ薄めた色。煙や、弱い光に使う。結果は次に呼ぶまで有効 */
export function pale(c: Rgb, k: number, gain = 1) {
  ink.r = (c.r + (1 - c.r) * k) * gain;
  ink.g = (c.g + (1 - c.g) * k) * gain;
  ink.b = (c.b + (1 - c.b) * k) * gain;
  return ink;
}
