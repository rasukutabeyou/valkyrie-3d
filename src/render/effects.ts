import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, CylinderGeometry, DoubleSide, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, PlaneGeometry,
  Quaternion, ShaderMaterial, Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Course } from '../sim/course';
import { ATMO_GLSL, atmo, patchMaterial } from './atmosphere';

const MAX = 4200;

export interface Puff {
  pos: Vector3;
  vel?: Vector3;
  size: number;
  grow: number;
  life: number;
  color: Color;
  alpha: number;
  /** 0: 煙(日光で照らされる) 1: 火(自分で光る) */
  glow?: number;
  drag?: number;
}

type Live = Required<Puff> & { age: number; seed: number };

/** 煙・水しぶき・火花をまとめて1回の描画で出す */
export class Particles {
  readonly mesh: Mesh;
  private readonly center = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  private readonly tint = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  private readonly misc = new InstancedBufferAttribute(new Float32Array(MAX * 2), 2);
  private readonly list: Live[] = [];
  private readonly free: Live[] = [];
  private readonly far = new Float32Array(MAX);
  private readonly order = new Uint16Array(MAX);
  private readonly geo = new InstancedBufferGeometry();

  constructor() {
    const q = new PlaneGeometry(1, 1);
    this.geo.index = q.index;
    this.geo.setAttribute('position', q.attributes.position);
    this.geo.setAttribute('uv', q.attributes.uv);
    for (const a of [this.center, this.tint, this.misc]) a.setUsage(DynamicDrawUsage);
    this.geo.setAttribute('aCenter', this.center);
    this.geo.setAttribute('aTint', this.tint);
    this.geo.setAttribute('aMisc', this.misc);
    this.geo.instanceCount = 0;
    this.mesh = new Mesh(this.geo, new ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: atmo,
      vertexShader: /* glsl */ `
        attribute vec4 aCenter, aTint; attribute vec2 aMisc;
        varying vec2 vUv; varying vec4 vTint; varying vec2 vMisc; varying vec3 vP; varying float vNear; varying float vY;
        void main() {
          vUv = uv; vTint = aTint; vMisc = aMisc;
          float a = aMisc.x * 40.0;
          vec2 q = mat2(cos(a), sin(a), -sin(a), cos(a)) * position.xy * aCenter.w;
          vec4 mv = viewMatrix * vec4(aCenter.xyz, 1.0);
          vNear = smoothstep(1.5, 6.0 + aCenter.w * 0.35, -mv.z);
          mv.xy += q;
          vP = aCenter.xyz;
          vY = aCenter.y + viewMatrix[1][0] * q.x + viewMatrix[1][1] * q.y;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv; varying vec4 vTint; varying vec2 vMisc; varying vec3 vP; varying float vNear; varying float vY;
        ${ATMO_GLSL}
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          float n = texture2D(uNoise, vUv * 0.22 + vMisc.x * 7.0).g * 0.65 + texture2D(uNoise, vUv * 0.6 + vMisc.x * 3.0).a * 0.35;
          float a = smoothstep(1.0, 0.15, r + (0.5 - n) * 0.9) * vTint.a * vNear * smoothstep(0.0, 4.0, vY); // 海面で直線に切れないよう薄める
          if (a < 0.004) discard;
          vec3 smoke = vTint.rgb * (uHorizon * 0.5 + uSunColor * (0.13 + 0.12 * (1.0 - r) + 0.1 * n));
          vec3 fire = vTint.rgb * mix(1.0, 4.0, smoothstep(0.75, 0.0, r));
          vec3 c = mix(applyHaze(smoke, vP, cameraPosition), fire, vMisc.y);
          gl_FragColor = vec4(c, a);
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 12;
  }

  /** 上限を超えたら、いちばん古いものから消す */
  add(p: Puff) {
    const q = this.free.pop() ?? (this.list.length >= MAX ? this.list.shift()! : { pos: new Vector3(), vel: new Vector3(), color: new Color() } as Live);
    q.pos.copy(p.pos);
    if (p.vel) q.vel.copy(p.vel);
    else q.vel.set(0, 0, 0);
    q.color.copy(p.color);
    q.size = p.size;
    q.grow = p.grow;
    q.life = p.life;
    q.alpha = p.alpha;
    q.glow = p.glow ?? 0;
    q.drag = p.drag ?? 0;
    q.age = 0;
    q.seed = Math.random();
    this.list.push(q);
  }

  clear() {
    this.free.push(...this.list.splice(0));
    this.geo.instanceCount = 0;
  }

  update(dt: number, eye: Vector3) {
    let n = 0;
    for (const p of this.list) {
      p.age += dt;
      if (p.age >= p.life) {
        this.free.push(p);
        continue;
      }
      p.vel.multiplyScalar(Math.exp(-p.drag * dt));
      p.pos.addScaledVector(p.vel, dt);
      p.size += p.grow * dt;
      this.far[n] = p.pos.distanceToSquared(eye);
      this.order[n] = n;
      this.list[n++] = p;
    }
    this.list.length = n;
    this.geo.instanceCount = n;
    this.mesh.visible = n > 0;
    if (!n) return;
    // 遠いものから順に描く
    const far = this.far, order = this.order.subarray(0, n).sort((a, b) => far[b] - far[a]);
    for (let k = 0; k < n; k++) {
      const p = this.list[order[k]], t = p.age / p.life;
      this.center.setXYZW(k, p.pos.x, p.pos.y, p.pos.z, p.size);
      this.tint.setXYZW(k, p.color.r, p.color.g, p.color.b, p.alpha * Math.min(1, p.age * 14) * (1 - t) * (1 - t * 0.35));
      this.misc.setXY(k, p.seed, p.glow);
    }
    for (const a of [this.center, this.tint, this.misc]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * a.itemSize);
      a.needsUpdate = true;
    }
  }
}

/** 翼端の飛行機雲。カメラを向く帯 */
export class Ribbon {
  readonly mesh: Mesh;
  private readonly pts: { p: Vector3; a: number }[] = [];
  private readonly pos: BufferAttribute;
  private readonly alpha: BufferAttribute;
  private readonly side = new Vector3();
  private readonly dir = new Vector3();
  constructor(private readonly width = 0.2, private readonly count = 70) {
    const g = new BufferGeometry();
    this.pos = new BufferAttribute(new Float32Array(count * 6), 3).setUsage(DynamicDrawUsage);
    this.alpha = new BufferAttribute(new Float32Array(count * 4), 2).setUsage(DynamicDrawUsage);
    g.setAttribute('position', this.pos);
    g.setAttribute('aA', this.alpha);
    const idx: number[] = [];
    for (let i = 0; i < count - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    g.setIndex(idx);
    this.mesh = new Mesh(g, new ShaderMaterial({
      transparent: true, depthWrite: false, side: DoubleSide, uniforms: atmo,
      vertexShader: 'attribute vec2 aA; varying vec2 vA; void main(){ vA = aA; gl_Position = projectionMatrix * viewMatrix * vec4(position,1.0); }',
      fragmentShader: `varying vec2 vA; ${ATMO_GLSL} void main(){ float s = 1.0 - abs(vA.y); gl_FragColor = vec4(uHorizon * 0.65 + uSunColor * 0.2, vA.x * s); }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 11;
  }
  clear() {
    this.pts.length = 0;
    this.mesh.visible = false;
  }
  update(head: Vector3, strength: number, eye: Vector3) {
    const last = this.pts[0];
    if (!last || last.p.distanceToSquared(head) > 9) this.pts.unshift({ p: head.clone(), a: strength });
    else { last.p.copy(head); last.a = strength; }
    if (this.pts.length > this.count) this.pts.length = this.count;
    const n = this.pts.length;
    this.mesh.visible = n > 2 && this.pts.some((q) => q.a > 0.01);
    if (!this.mesh.visible) return;
    for (let i = 0; i < this.count; i++) {
      const k = Math.min(i, n - 1), q = this.pts[k];
      this.dir.copy(this.pts[Math.max(0, k - 1)].p).sub(this.pts[Math.min(n - 1, k + 1)].p);
      this.side.copy(q.p).sub(eye).cross(this.dir).normalize().multiplyScalar(this.width * (1 + k * 0.035));
      this.pos.setXYZ(i * 2, q.p.x + this.side.x, q.p.y + this.side.y, q.p.z + this.side.z);
      this.pos.setXYZ(i * 2 + 1, q.p.x - this.side.x, q.p.y - this.side.y, q.p.z - this.side.z);
      const a = i < n ? q.a * Math.pow(1 - i / this.count, 1.4) : 0;
      this.alpha.setXY(i * 2, a, 1);
      this.alpha.setXY(i * 2 + 1, a, -1);
    }
    this.pos.needsUpdate = this.alpha.needsUpdate = true;
  }
}

/** コースのゲート。次の1つだけが強く光る */
export class GateRings {
  readonly mesh: Mesh;
  private readonly state: InstancedBufferAttribute;
  private readonly flash: Float32Array;
  constructor(private readonly course: Course) {
    const n = course.gates.length;
    const g = new InstancedBufferGeometry();
    const q = new PlaneGeometry(2.3, 2.3);
    g.index = q.index;
    g.setAttribute('position', q.attributes.position);
    const center = new Float32Array(n * 3), rot = new Float32Array(n * 4);
    const quat = new Quaternion(), z = new Vector3(0, 0, 1);
    course.gates.forEach((gt, i) => {
      gt.pos.toArray(center, i * 3);
      quat.setFromUnitVectors(z, gt.dir.clone().negate()).toArray(rot, i * 4);
    });
    g.setAttribute('aC', new InstancedBufferAttribute(center, 3));
    g.setAttribute('aQ', new InstancedBufferAttribute(rot, 4));
    this.state = new InstancedBufferAttribute(new Float32Array(n * 2), 2).setUsage(DynamicDrawUsage);
    this.flash = new Float32Array(n);
    g.setAttribute('aS', this.state);
    g.instanceCount = n;
    this.mesh = new Mesh(g, new ShaderMaterial({
      transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending,
      uniforms: { ...atmo, uR: { value: course.radius } },
      vertexShader: /* glsl */ `
        attribute vec3 aC; attribute vec4 aQ; attribute vec2 aS; uniform float uR;
        varying vec2 vQ; varying vec2 vS; varying float vD;
        void main() {
          vQ = position.xy; vS = aS;
          vec3 p = vec3(position.xy * uR * (1.0 + aS.y * 0.5), 0.0);
          p += 2.0 * cross(aQ.xyz, cross(aQ.xyz, p) + aQ.w * p);
          vec4 mv = viewMatrix * vec4(p + aC, 1.0);
          vD = -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime; varying vec2 vQ; varying vec2 vS; varying float vD;
        void main() {
          float r = length(vQ), ang = atan(vQ.y, vQ.x) / 6.28318;
          float px = max(fwidth(r), 1e-4);
          float w = max(0.017, px * 1.3);
          float ring = smoothstep(w + px, w, abs(r - 1.0));
          float seg = fract(ang * 8.0 + uTime * 0.12 * step(0.5, vS.x));
          float next = step(1.5, vS.x), soon = step(0.5, vS.x) * (1.0 - next);
          float cut = mix(1.0, smoothstep(0.0, 0.03, seg) * smoothstep(0.80, 0.77, seg), next);
          float inner = smoothstep(px * 1.4, 0.0, abs(r - 0.35)) * step(0.55, fract(ang * 24.0)) * next;
          float halo = exp(-abs(r - 1.0) * 13.0) * 0.16;
          vec3 yellow = vec3(1.0, 0.63, 0.05), white = vec3(0.75, 0.9, 1.0);
          vec3 c = yellow * next * (ring * cut * 3.4 + halo * 1.1 + inner * 0.8) + white * soon * (ring * 0.9 + halo * 0.2);
          c += vec3(1.0, 0.8, 0.35) * vS.y * (ring * 7.0 + halo * 3.0);
          c *= smoothstep(8.0, 60.0, vD);
          gl_FragColor = vec4(c, 1.0);
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
  }
  pop(i: number) {
    this.flash[i] = 1;
  }
  update(dt: number) {
    this.course.gates.forEach((_, i) => {
      this.flash[i] = Math.max(0, this.flash[i] - dt * 1.8);
      const k = i - this.course.next;
      this.state.setXY(i, k === 0 ? 2 : k === 1 || k === 2 ? 1 : 0, this.flash[i]);
    });
    this.state.needsUpdate = true;
  }
  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as ShaderMaterial).dispose();
  }
}

/**
 * 空気中の細かい水滴。世界に固定されていて、機体の横を流れ去る。
 * 海や島が遠い高空でも、自分の速さが分かる手がかりになる。
 */
export class AirStreaks {
  readonly mesh: Mesh;
  private readonly mat: ShaderMaterial;
  constructor(count = 400) {
    const g = new InstancedBufferGeometry();
    const q = new PlaneGeometry(1, 1);
    g.index = q.index;
    g.setAttribute('position', q.attributes.position);
    g.setAttribute('aP', new InstancedBufferAttribute(Float32Array.from({ length: count * 3 }, () => Math.random()), 3));
    g.instanceCount = count;
    this.mat = new ShaderMaterial({
      transparent: true, depthWrite: false, side: DoubleSide,
      uniforms: { ...atmo, uVel: { value: new Vector3(0, 0, -1) }, uLen: { value: 0 }, uA: { value: 0 } },
      vertexShader: /* glsl */ `
        attribute vec3 aP; uniform vec3 uVel; uniform float uLen; varying float vA; varying vec2 vQ;
        void main() {
          const float B = 150.0;
          vec3 c = (fract(aP - cameraPosition / B + 0.5) - 0.5) * B + cameraPosition;
          vec3 toC = c - cameraPosition;
          vec3 side = normalize(cross(uVel, toC) + 1e-5);
          float d = length(toC);
          vec3 p = c + uVel * position.y * uLen + side * position.x * (0.045 + d * 0.0019);
          float off = length(cross(uVel, toC));
          // 視線の正面と、機体に重なるほど近い所には出さない
          vA = smoothstep(9.0, 24.0, off) * smoothstep(B * 0.5, B * 0.3, d);
          vQ = position.xy * 2.0;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uA; uniform vec3 uHorizon; uniform vec3 uSunColor; varying float vA; varying vec2 vQ;
        void main() { gl_FragColor = vec4(uHorizon * 0.9 + uSunColor * 0.22, uA * vA * (1.0 - abs(vQ.x)) * (1.0 - vQ.y * vQ.y)); }`,
    });
    this.mesh = new Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 13;
    this.mesh.visible = false;
  }
  /** strength 0..1 */
  update(vel: Vector3, speed: number, strength: number) {
    this.mesh.visible = strength > 0.01;
    this.mat.uniforms.uVel.value.copy(vel).normalize();
    this.mat.uniforms.uLen.value = speed * 0.028;
    this.mat.uniforms.uA.value = strength * 0.62;
  }
}

/** 音速を超えた瞬間に機体を包む、円すい形の雲 */
export class VaporCone {
  readonly mesh: Mesh;
  private readonly mat: ShaderMaterial;
  private t = 1;
  constructor() {
    const g = new CylinderGeometry(1.6, 9.5, 8, 48, 6, true);
    g.rotateX(Math.PI / 2);
    this.mat = new ShaderMaterial({
      transparent: true, depthWrite: false, side: DoubleSide, uniforms: { ...atmo, uK: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
        varying vec2 vUv; uniform float uK; uniform float uTime; uniform sampler2D uNoise; uniform vec3 uHorizon, uSunColor;
        void main() {
          float n = texture2D(uNoise, vec2(vUv.x * 2.0, vUv.y * 0.35 + uTime * 0.9)).a * 0.6 + texture2D(uNoise, vec2(vUv.x * 5.0, vUv.y + uTime * 1.7)).g * 0.4;
          float a = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.45, vUv.y) * smoothstep(0.25, 0.7, n) * uK;
          gl_FragColor = vec4(uHorizon * 0.7 + uSunColor * 0.22, a * 0.62);
        }`,
    });
    this.mesh = new Mesh(g, this.mat);
    this.mesh.renderOrder = 11;
    this.mesh.visible = false;
  }
  fire() {
    this.t = 0;
  }
  update(dt: number, pos: Vector3, quat: Quaternion) {
    this.t += dt / 0.75;
    this.mesh.visible = this.t < 1;
    if (!this.mesh.visible) return;
    this.mesh.position.copy(pos);
    this.mesh.quaternion.copy(quat);
    this.mesh.translateZ(1 + this.t * 5);
    this.mesh.scale.setScalar(0.75 + this.t * 0.55);
    this.mat.uniforms.uK.value = Math.sin(Math.min(1, this.t * 1.15) * Math.PI);
  }
}

const BEAMS = 640;

/** 曳光弾、火花、ミサイルの炎。先が明るく、後ろへ細く消える線をまとめて描く */
export class Beams {
  readonly mesh: Mesh;
  private readonly geo = new InstancedBufferGeometry();
  private readonly pos = new InstancedBufferAttribute(new Float32Array(BEAMS * 4), 4).setUsage(DynamicDrawUsage);
  private readonly dir = new InstancedBufferAttribute(new Float32Array(BEAMS * 4), 4).setUsage(DynamicDrawUsage);
  private readonly col = new InstancedBufferAttribute(new Float32Array(BEAMS * 4), 4).setUsage(DynamicDrawUsage);
  private n = 0;
  constructor() {
    const q = new PlaneGeometry(1, 1);
    this.geo.index = q.index;
    this.geo.setAttribute('position', q.attributes.position);
    this.geo.setAttribute('aP', this.pos);
    this.geo.setAttribute('aD', this.dir);
    this.geo.setAttribute('aC', this.col);
    this.mesh = new Mesh(this.geo, new ShaderMaterial({
      transparent: true, depthWrite: false, premultipliedAlpha: true, side: DoubleSide,
      vertexShader: /* glsl */ `
        attribute vec4 aP, aD, aC; varying vec4 vC; varying vec2 vQ;
        void main() {
          vec3 toC = aP.xyz - cameraPosition;
          float d = length(toC);
          vec3 side = normalize(cross(aD.xyz, toC) + 1e-6);
          vec3 p = aP.xyz + aD.xyz * (position.y - 0.5) * aD.w + side * position.x * (0.2 + d * 0.004) * aP.w;
          vC = aC; vQ = vec2(position.x * 2.0, position.y + 0.5);
          vC.a *= smoothstep(2.0, 10.0, distance(p, cameraPosition)); // 目の前をかすめる線は消す
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      // 縁は弾の色を濃く塗り、芯は白く飛ばす。加算だけで描くと、白い雲の上で見えなくなる
      fragmentShader: /* glsl */ `
        varying vec4 vC; varying vec2 vQ;
        void main() {
          // 輪郭をなめらかにする処理では、板の少し外側も計算される。負の数の pow は壊れた値になるので、先に収める
          float t = max(0.0, 1.0 - abs(vQ.x)), k = clamp(vQ.y, 0.0, 1.0) * vC.a, a = smoothstep(0.0, 0.5, t);
          gl_FragColor = vec4(vC.rgb * (a + 5.0 * t * t * t) + vec3(2.2 * pow(t, 4.0) * clamp(vQ.y, 0.0, 1.0)), a * 0.8) * k;
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 13;
  }
  begin() {
    this.n = 0;
  }
  /** p: 先端  d: 向き  len: 後ろへ伸びる長さ(m)  w: 太さの倍率  k: 明るさ */
  add(p: Vector3, d: Vector3, len: number, c: { r: number; g: number; b: number }, w = 1, k = 1) {
    if (this.n >= BEAMS) return;
    this.pos.setXYZW(this.n, p.x, p.y, p.z, w);
    this.dir.setXYZW(this.n, d.x, d.y, d.z, len);
    this.col.setXYZW(this.n, c.r, c.g, c.b, k);
    this.n++;
  }
  end() {
    this.geo.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    if (!this.n) return;
    for (const a of [this.pos, this.dir, this.col]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.n * 4);
      a.needsUpdate = true;
    }
  }
}

const MISSILES = 48;
/** 飛んでいるミサイルの本体 */
export class MissileMeshes {
  readonly mesh: InstancedMesh;
  private n = 0;
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly s = new Vector3();
  constructor() {
    const parts = [
      new CylinderGeometry(0.13, 0.13, 2.8, 10),
      new CylinderGeometry(0.01, 0.13, 0.5, 10).translate(0, 1.65, 0),
      new PlaneGeometry(0.9, 0.5).translate(0, -1.1, 0),
      new PlaneGeometry(0.9, 0.5).rotateY(Math.PI / 2).translate(0, -1.1, 0),
    ];
    this.mesh = new InstancedMesh(mergeGeometries(parts), patchMaterial(new MeshStandardMaterial({ color: 0xe4e6e4, roughness: 0.5, side: DoubleSide }), { key: 'missile' }), MISSILES);
    this.mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(MISSILES * 3).fill(1), 3);
    this.mesh.frustumCulled = false;
    this.begin();
    this.end();
  }
  begin() {
    this.n = 0;
  }
  add(p: Vector3, dir: Vector3, scale: number, c: { r: number; g: number; b: number }) {
    if (this.n >= MISSILES) return;
    this.q.setFromUnitVectors(UP, dir);
    this.mesh.setMatrixAt(this.n, this.m.compose(p, this.q, this.s.setScalar(1.5 * scale)));
    this.mesh.instanceColor!.setXYZ(this.n, c.r, c.g, c.b);
    this.n++;
  }
  end() {
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    this.mesh.instanceMatrix.needsUpdate = this.mesh.instanceColor!.needsUpdate = true;
  }
}
const UP = new Vector3(0, 1, 0);
