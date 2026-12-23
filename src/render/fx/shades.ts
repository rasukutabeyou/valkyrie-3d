import { BufferAttribute, BufferGeometry, Color, InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, type Object3D, Quaternion, ShaderMaterial, Vector3, type Material } from 'three';
import { atmo } from '../atmosphere';
import { inkMaterial } from './ink';

/**
 * いまの姿の機体を、軽い1つの形状に写し取る。近い頂点をまとめて、三角形を減らす。
 * 残像のように、輪郭が分かればよいものに使う
 */
export function bakeShape(root: Object3D, cell = 0.34) {
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert(), m = new Matrix4(), p = new Vector3();
  const pos: number[] = [], idx: number[] = [], ids = new Map<number, number>();
  // 出現前の敵機は、根元が非表示になっている。中の部品だけを見る
  for (const part of root.children) part.traverseVisible((o) => {
    if (!(o instanceof Mesh) || o.material instanceof ShaderMaterial || (o.material as Material).transparent) return;
    const g = o.geometry as BufferGeometry, at = g.getAttribute('position'), ix = g.index;
    m.multiplyMatrices(inv, o.matrixWorld);
    const id = (i: number) => {
      p.fromBufferAttribute(at, ix ? ix.getX(i) : i).applyMatrix4(m);
      const key = (Math.round(p.x / cell) + 128) * 65536 + (Math.round(p.y / cell) + 128) * 256 + Math.round(p.z / cell) + 128;
      let k = ids.get(key);
      if (k === undefined) {
        ids.set(key, (k = pos.length / 3));
        pos.push(p.x, p.y, p.z);
      }
      return k;
    };
    for (let i = 0, n = ix ? ix.count : at.count; i + 2 < n; i += 3) {
      const a = id(i), b = id(i + 1), c = id(i + 2);
      if (a !== b && b !== c && a !== c) idx.push(a, b, c);
    }
  });
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const MAX = 12;
/** 機体の形をした光の残像。begin → add → end で、毎フレーム描き直す */
export class Shades {
  readonly mesh: InstancedMesh;
  private readonly k = new InstancedBufferAttribute(new Float32Array(MAX), 1);
  private readonly tint = { value: new Color() };
  private readonly m = new Matrix4();
  private readonly s = new Vector3();
  private n = 0;

  constructor(shape: BufferGeometry) {
    shape.setAttribute('aK', this.k);
    this.mesh = new InstancedMesh(shape, inkMaterial({
      uniforms: { uColor: this.tint, uNoise: atmo.uNoise, uTime: atmo.uTime },
      vertexShader: /* glsl */ `
        attribute float aK; varying vec3 vN, vV, vL; varying float vK;
        void main() {
          vL = position; vK = aK;
          vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vN = mat3(instanceMatrix) * normal; vV = cameraPosition - w.xyz;
          // カメラが残像の中を通り抜けても、画面が光で埋まらないようにする
          vK *= smoothstep(10.0, 34.0, length(vV));
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; uniform sampler2D uNoise; uniform float uTime; varying vec3 vN, vV, vL; varying float vK;
        void main() {
          float f = clamp(1.0 - abs(dot(vN, vV)) / max(length(vN) * length(vV), 1e-4), 0.0, 1.0), n = texture2D(uNoise, vec2(vL.x * 0.05 + vL.y * 0.07, vL.z * 0.035 - uTime * 0.12)).g;
          // 薄れるときは、まだらに溶けていく
          float a = smoothstep(0.0, 0.3, vK * 1.3 - n * (1.0 - vK)) * vK;
          if (a < 0.004) discard;
          vec3 c = uColor * (0.35 + 1.5 * f * f) + vec3(0.9 * pow(f, 5.0));
          gl_FragColor = vec4(c, 0.3 + 0.55 * f) * a;
        }`,
    }), MAX);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
    this.end();
  }
  clear() {
    this.n = 0;
    this.end();
  }
  begin(color: Color) {
    this.tint.value.copy(color);
    this.n = 0;
  }
  add(p: Vector3, q: Quaternion, scale: number, k: number) {
    if (this.n >= MAX || k <= 0.01) return;
    this.mesh.setMatrixAt(this.n, this.m.compose(p, q, this.s.setScalar(scale)));
    this.k.setX(this.n++, k);
  }
  end() {
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    this.mesh.instanceMatrix.needsUpdate = this.k.needsUpdate = true;
  }
  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as ShaderMaterial).dispose();
    this.mesh.dispose();
  }
}
