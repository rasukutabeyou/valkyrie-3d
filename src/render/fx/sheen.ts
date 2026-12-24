import { Color, Mesh, ShaderMaterial, type Object3D } from 'three';
import { atmo } from '../atmosphere';
import type { JetModel } from '../jet';
import { inkMaterial } from './ink';
import { bakeShape } from './shades';

/** 機体の前後の端より少し外(m)。光の帯は、この間を機首から尾へ流れる */
const NOSE = -11, TAIL = 11;

/** 機体の表面に重ねる、薄い光の膜。輪郭が光り、光の帯が機首から尾へ流れる */
export class Sheen {
  readonly mesh: Mesh;
  private readonly u = { uColor: { value: new Color() }, uRim: { value: 0 }, uBand: { value: 0 }, uAt: { value: 0 }, uWide: { value: 1 }, uVein: { value: 0 }, uTime: atmo.uTime, uNoise: atmo.uNoise };

  constructor(jet: JetModel) {
    // 甲板で用意しても脚が写らないよう、しまった姿で写し取る
    const { gear } = jet.state;
    jet.setGear(0);
    const shape = bakeShape(jet.object, 0.3);
    jet.setGear(gear);
    this.mesh = new Mesh(shape, inkMaterial({
      uniforms: this.u,
      vertexShader: /* glsl */ `
        varying vec3 vN, vV, vL;
        void main() {
          vL = position;
          vec4 w = modelMatrix * vec4(position + normal * 0.06, 1.0);
          vN = mat3(modelMatrix) * normal; vV = cameraPosition - w.xyz;
          // 写し取った形は少し粗いので、手前へ寄せて、機体の面に埋もれないようにする
          w.xyz += normalize(vV) * 0.45;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; uniform float uRim, uBand, uAt, uWide, uVein, uTime; uniform sampler2D uNoise; varying vec3 vN, vV, vL;
        void main() {
          float f = clamp(1.0 - abs(dot(vN, vV)) / max(length(vN) * length(vV), 1e-4), 0.0, 1.0), rim = f * f;
          float band = uBand * exp(-pow((vL.z - uAt) / uWide, 2.0));
          // 血の筋のような、うねる模様
          float n = texture2D(uNoise, vec2(vL.x * 0.06 + vL.y * 0.05, vL.z * 0.045 - uTime * 0.16)).a, vein = uVein * smoothstep(0.075, 0.0, abs(n - 0.5));
          float a = uRim * (0.015 + 0.7 * rim * f) + band * (0.12 + 0.5 * f) + vein * (0.3 + 0.35 * f);
          if (a < 0.004) discard;
          gl_FragColor = vec4(uColor * (a * 1.7 - vein * 0.5) + vec3(uRim * rim * rim * 0.55 * (1.0 - min(uVein, 1.0) * 0.7) + band * f * 0.6 + vein * 0.06), min(a, 1.0) * 0.72);
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
    this.mesh.visible = false;
  }

  /** rim: 輪郭の濃さ  band: 帯の濃さ  at: 帯の位置(機首 0 → 尾 1)  vein: 血の筋の濃さ */
  set(jet: Object3D, color: Color, rim: number, band = 0, at = 0, wide = 1.6, vein = 0) {
    const { u, mesh } = this;
    mesh.visible = jet.visible && rim + band + vein > 0.01;
    if (!mesh.visible) return;
    u.uColor.value.copy(color);
    u.uRim.value = rim;
    u.uBand.value = band;
    u.uAt.value = NOSE + (TAIL - NOSE) * at;
    u.uWide.value = wide;
    u.uVein.value = vein;
    mesh.position.copy(jet.position);
    mesh.quaternion.copy(jet.quaternion);
  }
  hide() {
    this.mesh.visible = false;
  }
  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as ShaderMaterial).dispose();
  }
}
