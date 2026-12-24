import { BufferGeometry, Color, DoubleSide, FrontSide, type Material, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, type Object3D, ShaderMaterial, Vector2 } from 'three';
import { ATMO_GLSL, atmo } from './atmosphere';
import { inkMaterial } from './fx/ink';

/** 描かない材質。元の部品は、見えないまま場所と動きだけを子の板に伝える */
const HIDDEN = new MeshBasicMaterial({ visible: false });
/** 光の境目が走る範囲(機体の前後の端より少し外) */
const FRONT = -12, REAR = 14;

const RIPPLE = /* glsl */ `
  uniform float uTime;
  /** 水面のような、ゆっくりした揺れ */
  vec3 ripple(vec3 p) { return vec3(0.0, 0.035, 0.0) * sin(p.z * 1.4 - uTime * 4.0 + 1.6 * sin(p.x * 0.8 + uTime * 1.2)); }`;

interface Part {
  mesh: Mesh;
  /** 元の材質と影。必ずここへ戻す */
  material: Material;
  cast: boolean;
  /** 境目より後ろ(まだ変わっていない側)だけを描く、元の材質の写し */
  cut: Material;
  /** 半透明の姿と、その奥の部品を隠すための下塗り */
  skins: Mesh[];
}

/**
 * 機体を、水面のように揺らぐ半透明にする。
 * 機体のモデルには手を入れず、部品をたどって材質を差し替える。clear で、必ず元へ戻す
 */
export class Ghost {
  private parts: Part[] = [];
  private k = 0;
  private readonly u = { uCut: { value: new Vector2(FRONT, 1) }, uColor: { value: new Color() }, uRush: { value: 0 }, uEdge: { value: 1 } };
  private readonly skin: ShaderMaterial;
  private readonly mask: ShaderMaterial;

  constructor() {
    const vertexShader = /* glsl */ `
      ${RIPPLE}
      varying vec3 vN, vV, vL;
      void main() {
        vL = position;
        vec4 w = modelMatrix * vec4(position + ripple(position), 1.0);
        vN = mat3(modelMatrix) * normal; vV = cameraPosition - w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`;
    // 下塗り: 奥の部品が透けて重ならないよう、いちばん手前の面の奥行きだけを先に書く
    this.mask = new ShaderMaterial({
      transparent: true, colorWrite: false, side: DoubleSide, uniforms: { ...this.u, uTime: atmo.uTime }, vertexShader,
      fragmentShader: 'uniform vec2 uCut; varying vec3 vL; void main() { if ((vL.z - uCut.x) * uCut.y > 0.0) discard; gl_FragColor = vec4(0.0); }',
    });
    this.skin = inkMaterial({
      side: FrontSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
      uniforms: { ...atmo, ...this.u }, vertexShader,
      fragmentShader: /* glsl */ `
        uniform vec2 uCut; uniform vec3 uColor; uniform float uRush, uEdge; varying vec3 vN, vV, vL;
        ${ATMO_GLSL}
        void main() {
          float side = (vL.z - uCut.x) * uCut.y;
          if (side > 1.3) discard;
          vec3 v = normalize(vV), n = normalize(vN);
          // 細かな波で面の向きを揺らし、水面のように光らせる
          float a = sin(vL.z * 1.5 - uTime * 4.2 + 1.7 * sin(vL.x * 0.9 + uTime * 1.3)), b = sin(vL.x * 1.9 + vL.z * 0.8 + uTime * 3.1 + a);
          n = normalize(n + 0.24 * vec3(a, b, a * b));
          float f = pow(max(0.0, 1.0 - abs(dot(n, v))), 2.5), glint = pow(max(0.0, 0.5 + 0.5 * a * b), 7.0);
          float body = step(side, 0.0);
          vec3 c = uColor * (0.06 + 1.15 * f * uEdge + 0.4 * glint) + skyColor(reflect(-v, n)) * 0.13;
          float al = 0.11 + 0.5 * f + 0.12 * glint;
          // 疾影: 機首から尾へ、光の帯が次々に吹き抜ける
          float gust = smoothstep(2.4, 0.0, abs(mod(vL.z - uTime * 38.0, 12.0) - 6.0)) * uRush;
          c += uColor * gust * 0.8; al += gust * 0.25;
          // 境目の光
          float line = smoothstep(1.3, 0.0, abs(side));
          c = c * body + (uColor * 2.4 + vec3(1.3)) * line * line; al = al * body + line * 0.8;
          gl_FragColor = vec4(c, min(al, 1.0));
        }`,
    });
  }

  /** 元の材質ごとの写し。捨てると、次に使うときに組み立て直しで止まるので、取っておく(塗装の数だけなので増え続けない) */
  private readonly cuts = new Map<Material, Material>();

  /** この機体の部品を調べて、差し替えの準備をする */
  attach(root: Object3D) {
    this.detach();
    const { cuts } = this, found: Mesh[] = [];
    root.traverse((o) => {
      // 噴射の炎(ShaderMaterial)は、そのまま残す
      if (o instanceof Mesh && !(o.material instanceof ShaderMaterial)) found.push(o);
    });
    for (const mesh of found) {
      const material = mesh.material as Material;
      let cut = cuts.get(material);
      if (!cut) cuts.set(material, (cut = this.cutCopy(material)));
      // 印や計器のガラスのような薄い飾りは、半透明の姿には要らない
      const plain = !material.transparent || material instanceof MeshPhysicalMaterial;
      const skins = plain ? [this.mask, this.skin].map((m, i) => {
        const s = new Mesh(mesh.geometry as BufferGeometry, m);
        s.renderOrder = 6.4 + i * 0.3;
        s.visible = false;
        mesh.add(s);
        return s;
      }) : [];
      this.parts.push({ mesh, material, cast: mesh.castShadow, cut, skins });
    }
  }

  /** 境目より前(後ろ)を描かないようにした、元の材質の写し */
  private cutCopy(m: Material) {
    const c = m.clone(), { uCut } = this.u;
    c.onBeforeCompile = (sh, r) => {
      m.onBeforeCompile(sh, r);
      if (!sh.fragmentShader.includes('vOPos')) return;
      sh.uniforms.uCut = uCut;
      sh.fragmentShader = sh.fragmentShader.replace('void main() {', 'uniform vec2 uCut;\nvoid main() {\n  if ((vOPos.z - uCut.x) * uCut.y < 0.0) discard;');
    };
    c.customProgramCacheKey = () => `${m.customProgramCacheKey()}|cut`;
    return c;
  }

  /**
   * k: 0 ふつう → 1 半透明。間は、機首から尾へ光の境目が走る。
   * on: 消えていくところか、姿を現すところか  rush: 吹き抜ける光の帯  edge: 輪郭の強さ
   */
  set(k: number, on: boolean, color: Color, rush = 0, edge = 1) {
    const { uCut } = this.u;
    this.u.uColor.value.copy(color);
    this.u.uRush.value = rush;
    this.u.uEdge.value = edge;
    // 半透明なのは、消えるときは境目より前、現れるときは後ろ
    if (on) uCut.value.set(FRONT + (REAR - FRONT) * k, 1);
    else uCut.value.set(REAR + (FRONT - REAR) * k, -1);
    if (k === this.k) return;
    const stage = (x: number) => (x <= 0 ? 0 : x >= 1 ? 2 : 1), now = stage(k);
    if (now !== stage(this.k)) for (const p of this.parts) {
      p.mesh.material = now === 0 ? p.material : now === 1 ? p.cut : HIDDEN;
      p.mesh.castShadow = now < 2 && p.cast;
      for (const s of p.skins) s.visible = now > 0;
    }
    this.k = k;
  }

  /** 元の材質へ戻す */
  clear() {
    this.set(0, true, this.u.uColor.value);
  }
  detach() {
    this.clear();
    for (const p of this.parts) {
      for (const s of p.skins) s.removeFromParent();
    }
    this.parts = [];
  }
}
