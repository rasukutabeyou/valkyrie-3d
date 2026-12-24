import {
  AddEquation, Camera, CustomBlending, Data3DTexture, DepthTexture, GLSL3, HalfFloatType, LinearFilter, Matrix4, Mesh, MeshBasicMaterial, NearestFilter, OneFactor,
  OrthographicCamera, PlaneGeometry, RedFormat, RepeatWrapping, Scene, ShaderMaterial, SrcAlphaFactor, UnsignedByteType, UnsignedIntType, Vector2, Vector3, WebGLRenderTarget,
  type PerspectiveCamera, type WebGLRenderer,
} from 'three';
import { rng } from '../sim/noise';
import { ATMO_GLSL, atmo } from './atmosphere';

/** 雲に隠れる可能性のある、不透明で遠くにもある物(島、空母)を置くレイヤー */
export const OCCLUDER_LAYER = 1;

let volume: Data3DTexture | null = null;
/** 端がつながる3Dの粒状ノイズ。雲の輪郭を削る */
function cloudVolume() {
  if (volume) return volume;
  const S = 48;
  const cells = [4, 8, 16].map((p, k) => {
    const r = rng(900 + k);
    return { p, pts: Float32Array.from({ length: p * p * p * 3 }, () => r()) };
  });
  const worley = (c: { p: number; pts: Float32Array }, x: number, y: number, z: number) => {
    const { p, pts } = c;
    x *= p; y *= p; z *= p;
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    let m = 9;
    for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const o = ((((zi + k + p) % p) * p + ((yi + j + p) % p)) * p + ((xi + i + p) % p)) * 3;
      const dx = xi + i + pts[o] - x, dy = yi + j + pts[o + 1] - y, dz = zi + k + pts[o + 2] - z;
      const d = dx * dx + dy * dy + dz * dz;
      if (d < m) m = d;
    }
    return 1 - Math.sqrt(m);
  };
  const d = new Uint8Array(S * S * S);
  for (let z = 0; z < S; z++) for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, w = z / S;
    const n = worley(cells[0], u, v, w) * 0.58 + worley(cells[1], u, v, w) * 0.28 + worley(cells[2], u, v, w) * 0.14;
    d[(z * S + y) * S + x] = Math.max(0, Math.min(255, (n * 1.35 - 0.12) * 255));
  }
  volume = new Data3DTexture(d, S, S, S);
  volume.format = RedFormat;
  volume.type = UnsignedByteType;
  volume.wrapS = volume.wrapT = volume.wrapR = RepeatWrapping;
  volume.minFilter = volume.magFilter = LinearFilter;
  volume.unpackAlignment = 1;
  volume.needsUpdate = true;
  return volume;
}

/** レイマーチングの雲。低解像度で計算し、シーン内の全画面板で重ねる。 */
export class Clouds {
  /** 本編シーンに入れる合成用の板 */
  readonly composite: Mesh;
  private readonly rt = new WebGLRenderTarget(4, 4, { type: HalfFloatType, depthBuffer: false });
  private readonly depthRt = new WebGLRenderTarget(4, 4, { minFilter: NearestFilter, magFilter: NearestFilter });
  private readonly pass = new Scene();
  private readonly ortho = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly depthMat = new MeshBasicMaterial({ colorWrite: false });
  private readonly mat: ShaderMaterial;
  private readonly compMat: ShaderMaterial;
  private scale = 0.5;

  constructor() {
    this.depthRt.depthTexture = new DepthTexture(4, 4, UnsignedIntType);
    this.mat = new ShaderMaterial({
      glslVersion: GLSL3,
      depthTest: false,
      depthWrite: false,
      defines: { STEPS: 56, LIGHT_STEPS: 4 },
      uniforms: {
        ...atmo,
        uVol: { value: cloudVolume() },
        uDepth: { value: this.depthRt.depthTexture },
        uInvProj: { value: new Matrix4() },
        uCamWorld: { value: new Matrix4() },
        uEye: { value: new Vector3() },
      },
      vertexShader: 'out vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */ `
        precision highp sampler3D;
        in vec2 vUv;
        out vec4 outColor;
        uniform sampler3D uVol;
        uniform sampler2D uDepth;
        uniform mat4 uInvProj, uCamWorld;
        uniform vec3 uEye;
        ${ATMO_GLSL.replace(/texture2D/g, 'texture')}

        float density(vec3 p, bool fine) {
          float hf = (p.y - uCloud.y) / (uCloud.z - uCloud.y);
          if (hf < 0.0 || hf > 1.0) return 0.0;
          vec3 q = p + vec3(uTime * 6.0, -uTime * 1.5, uTime * 2.0);
          float n = texture(uVol, q * vec3(1.0, 1.35, 1.0) / 1250.0).r;
          // 高さごとに位置をずらし、壁のように切り立つのを防ぐ
          float cov = cloudCover(p.xz + (n - 0.5) * vec2(520.0, -380.0) * (0.35 + hf));
          if (cov < 0.01) return 0.0;
          // 底は平ら、上はもくもくと丸い。濃い場所ほど背が高い
          float tall = mix(0.12, 1.0, cov * cov);
          float shape = pow(cov, 0.7) * smoothstep(0.0, 0.06, hf) * (1.0 - smoothstep(tall * 0.25, tall, hf));
          float d = shape - (1.0 - n) * 0.66;
          if (d <= 0.0) return 0.0;
          if (fine) d -= ((1.0 - texture(uVol, q / 330.0).r) * 0.2 + (1.0 - texture(uVol, q.zxy / 118.0).r) * 0.1) * (1.0 - smoothstep(0.2, 0.55, d));
          return clamp(d * 2.6, 0.0, 1.0) * uCloudDensity;
        }

        void main() {
          vec4 far = uInvProj * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
          vec3 rd = normalize((uCamWorld * vec4(far.xyz / far.w, 0.0)).xyz);
          vec4 dp = uInvProj * vec4(vUv * 2.0 - 1.0, texture(uDepth, vUv).r * 2.0 - 1.0, 1.0);
          float limit = length(dp.xyz / dp.w);
          if (rd.y < 0.0) limit = min(limit, uEye.y / -rd.y);

          float t0, t1;
          float a = (uCloud.y - uEye.y) / rd.y, b = (uCloud.z - uEye.y) / rd.y;
          t0 = max(min(a, b), 0.0);
          t1 = min(min(max(a, b), limit), 21000.0);
          outColor = vec4(0.0, 0.0, 0.0, 1.0);
          if (t1 <= t0 || t0 > 21000.0) return;
          t1 = min(t1, t0 + 9000.0);

          float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          float stepLen = max((t1 - t0) / float(STEPS), 14.0);
          float mu = dot(rd, uSunDir);
          float phase = min(mix(0.8 / pow(1.2025 - 0.9 * mu, 1.5), 0.9 / pow(1.0625 + 0.5 * mu, 1.5), 0.5), 1.9);
          vec3 ambTop = uZenith * 0.75 + uHorizon * 0.55, ambLow = uHorizon * 0.42 + uZenith * 0.14;
          vec3 acc = vec3(0.0);
          float T = 1.0, t = t0 + stepLen * jitter, dSum = 0.0, wSum = 0.0;

          for (int i = 0; i < STEPS; i++) {
            if (t > t1 || T < 0.015) break;
            vec3 p = uEye + rd * t;
            float d = density(p, true);
            if (d > 0.003) {
              float od = 0.0, ls = 38.0;
              vec3 lp = p;
              for (int j = 0; j < LIGHT_STEPS; j++) {
                lp += uSunDir * ls;
                od += density(lp, false) * ls;
                ls *= 1.7;
              }
              float hf = (p.y - uCloud.y) / (uCloud.z - uCloud.y);
              // 多重散乱の近似: 減衰の弱い成分を足して、影側を真っ黒にしない
              float beer = exp(-od * 0.016) + 0.42 * exp(-od * 0.0042) + 0.12 * exp(-od * 0.001);
              float powder = 1.0 - 0.6 * exp(-d * 6.0);
              vec3 L = uSunColor * beer * phase * powder * mix(0.24, 0.115, smoothstep(0.15, 0.7, uSunDir.y)) + (mix(ambLow, ambTop, smoothstep(0.0, 0.8, hf)) + uUnder * 1.25 * exp(-hf * 6.0)) * 0.62;
              float ext = d * 0.021 * stepLen;
              float tr = exp(-ext);
              float w = T * (1.0 - tr);
              acc += w * L;
              dSum += w * t;
              wSum += w;
              T *= tr;
              t += stepLen;
            } else {
              t += stepLen * 1.35;
            }
          }
          if (wSum > 0.0) {
            vec3 at = uEye + rd * (dSum / wSum);
            float hz = hazeAmount(at, uEye);
            acc = mix(acc, skyColor(normalize(vec3(rd.x, max(rd.y, 0.015), rd.z))) * (1.0 - T), hz);
          }
          // 遠くの切れ目を目立たせない
          float edge = 1.0 - smoothstep(14000.0, 21000.0, t0);
          outColor = vec4(acc * edge, mix(1.0, T, edge));
        }`,
    });
    const quad = new Mesh(new PlaneGeometry(2, 2), this.mat);
    quad.frustumCulled = false;
    this.pass.add(quad);

    this.compMat = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: OneFactor,
      blendDst: SrcAlphaFactor,
      uniforms: { tCloud: { value: this.rt.texture }, uPx: { value: new Vector2() }, uNearZ: { value: 0 } },
      // 100m の位置に板を置く。それより手前の機体には雲が重ならず、輪郭も荒れない
      vertexShader: `uniform float uNearZ; varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, uNearZ, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D tCloud; uniform vec2 uPx; varying vec2 vUv;
        void main() {
          vec4 c = texture2D(tCloud, vUv) * 0.25;
          c += (texture2D(tCloud, vUv + uPx * vec2(1.0, 0.0)) + texture2D(tCloud, vUv - uPx * vec2(1.0, 0.0))
              + texture2D(tCloud, vUv + uPx * vec2(0.0, 1.0)) + texture2D(tCloud, vUv - uPx * vec2(0.0, 1.0))) * 0.125;
          c += (texture2D(tCloud, vUv + uPx) + texture2D(tCloud, vUv - uPx)
              + texture2D(tCloud, vUv + uPx * vec2(1.0, -1.0)) + texture2D(tCloud, vUv + uPx * vec2(-1.0, 1.0))) * 0.0625;
          gl_FragColor = c;
        }`,
    });
    this.composite = new Mesh(new PlaneGeometry(2, 2), this.compMat);
    this.composite.frustumCulled = false;
    this.composite.renderOrder = 5;
  }

  setQuality(steps: number, scale: number) {
    this.scale = scale;
    this.mat.defines.STEPS = steps;
    this.mat.defines.LIGHT_STEPS = steps > 40 ? 4 : 3;
    this.mat.needsUpdate = true;
  }

  render(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, w: number, h: number) {
    const rw = Math.max(2, Math.round(w * this.scale)), rh = Math.max(2, Math.round(h * this.scale));
    if (this.rt.width !== rw || this.rt.height !== rh) {
      this.rt.setSize(rw, rh);
      this.depthRt.setSize(rw, rh);
      this.compMat.uniforms.uPx.value.set(1.4 / rw, 1.4 / rh);
    }
    const prev = renderer.getRenderTarget();
    const layers = camera.layers.mask;
    const shadow = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;

    camera.layers.set(OCCLUDER_LAYER);
    scene.overrideMaterial = this.depthMat;
    renderer.setRenderTarget(this.depthRt);
    renderer.clear();
    renderer.render(scene, camera);
    scene.overrideMaterial = null;
    camera.layers.mask = layers;

    const u = this.mat.uniforms;
    (u.uInvProj.value as Matrix4).copy(camera.projectionMatrixInverse);
    (u.uCamWorld.value as Matrix4).copy(camera.matrixWorld);
    (u.uEye.value as Vector3).setFromMatrixPosition(camera.matrixWorld);
    renderer.setRenderTarget(this.rt);
    renderer.render(this.pass, this.ortho as Camera);
    renderer.setRenderTarget(prev);
    renderer.shadowMap.autoUpdate = shadow;

    const { near, far } = camera;
    this.compMat.uniforms.uNearZ.value = (far + near) / (far - near) - (2 * far * near) / (far - near) / 100;
  }
}
