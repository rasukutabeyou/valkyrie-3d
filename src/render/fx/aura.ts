import { InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, Vector3, type Color, type Object3D } from 'three';
import { inkMaterial, uPx } from './ink';

const N = 44;
/** 機体のまわりで、光の筋が1点へ集まる(溜め)、または四方へ散る(開始、終了)。機体に付いて動く */
export class Aura {
  readonly mesh: Mesh;
  private readonly u = { uT: { value: 0 }, uIn: { value: 1 }, uR: { value: 14 }, uK: { value: 1 }, uFocus: { value: new Vector3() }, uColor: { value: new Vector3() }, uPx };
  private secs = 1;
  private t = 1;

  constructor() {
    const g = new InstancedBufferGeometry(), q = new PlaneGeometry(1, 1);
    g.index = q.index;
    g.setAttribute('position', q.attributes.position);
    g.setAttribute('aSeed', new InstancedBufferAttribute(Float32Array.from({ length: N * 4 }, () => Math.random()), 4));
    g.instanceCount = N;
    this.mesh = new Mesh(g, inkMaterial({
      uniforms: this.u,
      vertexShader: /* glsl */ `
        attribute vec4 aSeed; uniform float uT, uIn, uR, uK, uPx; uniform vec3 uFocus; varying vec2 vQ; varying float vK;
        void main() {
          float a = aSeed.x * 6.2832, z = aSeed.y * 2.0 - 1.0, wait = aSeed.z * 0.55;
          vec3 dir = vec3(cos(a) * sqrt(1.0 - z * z), sin(a) * sqrt(1.0 - z * z), z * 0.8);
          float q = clamp((uT - wait * uIn) / (1.0 - 0.55 * uIn), 0.0, 1.0);
          float R = uR * (0.55 + 0.45 * aSeed.w);
          // 集まるときはだんだん速く、散るときはだんだん遅く
          float r = uIn > 0.5 ? R * (1.0 - q * q) : R * (1.0 - pow(1.0 - q, 2.6));
          vec3 p = (modelMatrix * vec4(uFocus + dir * r, 1.0)).xyz, ax = normalize(mat3(modelMatrix) * dir), toC = p - cameraPosition;
          vec3 side = normalize(cross(ax, toC) + 1e-6);
          float d = length(toC);
          p += ax * position.y * R * 0.42 * (uIn > 0.5 ? 0.35 + q : 1.0 - 0.8 * q) + side * position.x * max(0.22, d * uPx * 2.4);
          vQ = position.xy * 2.0;
          // 操縦席から見たとき、目の前を太い光が横切らないようにする
          vK = uK * smoothstep(2.0, 9.0, d) * smoothstep(0.0, 0.25, q) * (uIn > 0.5 ? smoothstep(1.0, 0.85, q) : (1.0 - q) * (1.0 - q));
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; varying vec2 vQ; varying float vK;
        void main() {
          float t = max(0.0, 1.0 - abs(vQ.x)) * max(0.0, 1.0 - vQ.y * vQ.y), a = smoothstep(0.0, 0.5, t);
          gl_FragColor = vec4(uColor * (a + 3.0 * t * t * t) + vec3(1.6 * pow(t, 4.0)), a * 0.75) * vK;
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 14;
    this.mesh.visible = false;
  }
  /** focus: 集まる(散る)中心。機体から見た座標 */
  play(mode: 'gather' | 'burst', color: Color, focus: Vector3, r: number, secs: number, k = 1) {
    this.u.uIn.value = mode === 'gather' ? 1 : 0;
    this.u.uColor.value.set(color.r, color.g, color.b);
    this.u.uFocus.value.copy(focus);
    this.u.uR.value = r;
    this.u.uK.value = k;
    this.secs = secs;
    this.t = 0;
  }
  clear() {
    this.t = 1;
    this.mesh.visible = false;
  }
  update(dt: number, jet: Object3D) {
    this.t = Math.min(1, this.t + dt / this.secs);
    this.mesh.visible = this.t < 1;
    this.u.uT.value = this.t;
    this.mesh.position.copy(jet.position);
    this.mesh.quaternion.copy(jet.quaternion);
  }
}
