import { AdditiveBlending, BufferAttribute, BufferGeometry, DoubleSide, Mesh, ShaderMaterial } from 'three';
import { atmo } from './atmosphere';

const FOLDS = 3, ALONG = 210, UP = 5;

/** 北の空にかかるオーロラ。ひだの寄った光の幕を、カメラから見て同じ遠さに吊るす */
export class Aurora {
  readonly mesh: Mesh;

  constructor() {
    const g = new BufferGeometry(), at = new Float32Array(FOLDS * (ALONG + 1) * (UP + 1) * 3), idx: number[] = [];
    let o = 0;
    for (let c = 0; c < FOLDS; c++) {
      const first = o / 3;
      for (let i = 0; i <= ALONG; i++) for (let j = 0; j <= UP; j++) at.set([i / ALONG, j / UP, c], (o += 3) - 3);
      for (let i = 0; i < ALONG; i++) for (let j = 0; j < UP; j++) {
        const a = first + i * (UP + 1) + j, b = a + UP + 1;
        idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    g.setAttribute('position', new BufferAttribute(at, 3));
    g.setIndex(idx);
    this.mesh = new Mesh(g, new ShaderMaterial({
      transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending, uniforms: atmo,
      vertexShader: /* glsl */ `
        uniform float uTime; varying vec3 vQ; varying float vFade;
        void main() {
          float v = position.y, c = position.z, t = uTime * 0.045, ph = c * 2.3;
          // 方角(0 が北)と遠さ。大きく蛇行し、そこへ細かいひだを寄せる
          float s = mix(-1.35, 1.3, position.x), a = s;
          // 東の空の高いところから、西の水平線へ下りていく。途中で大きく折り返す
          float far = 13500.0 + c * 3600.0 - 5200.0 * smoothstep(-0.7, 0.9, s) * (1.0 - c * 0.42);
          far *= 1.0 + 0.2 * sin(s * 2.7 + t * 0.8 + ph) + 0.09 * sin(s * 6.1 - t * 0.6 + ph * 1.7);
          a += 0.13 * sin(s * 6.1 - t * 0.6 + ph * 1.7 + 1.2);
          float fold = s * 15.0 + sin(s * 4.0 + ph) * 2.4 + t * 1.1 + ph;
          a += 0.05 * sin(fold);
          far *= 1.0 + 0.05 * cos(fold);
          float low = 2700.0 + 900.0 * sin(s * 2.3 + ph + t * 0.4) + c * 500.0 + 330.0 * sin(fold * 0.43 + t);
          float tall = 6900.0 + 2300.0 * sin(s * 3.3 + ph * 2.0 - t * 0.5);
          vec3 p = vec3(sin(a) * far, low + tall * pow(v, 1.4), -cos(a) * far + v * 2300.0);
          vQ = vec3(s * 1.3 + 0.03 * sin(fold), v, c);
          vFade = smoothstep(1.32, 0.75, abs(s)) * smoothstep(0.03, 0.2, normalize(p).y);
          gl_Position = projectionMatrix * viewMatrix * vec4(p + cameraPosition * vec3(1.0, 0.75, 1.0), 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uNoise; uniform vec3 uAurora; uniform float uTime; varying vec3 vQ; varying float vFade;
        void main() {
          float s = vQ.x, v = vQ.y, c = vQ.z;
          // 縦の光の筋。ゆっくり横へ流れ、濃淡が移っていく
          float ray = texture2D(uNoise, vec2(s * 1.9 + uTime * 0.0021 + c * 0.37, v * 0.035 + 0.11 * c)).a;
          float fine = texture2D(uNoise, vec2(s * 7.3 - uTime * 0.0032, 0.6 + v * 0.02 + 0.2 * c)).r;
          float glow = texture2D(uNoise, vec2(s * 0.42 - uTime * 0.0011, 0.3 + c * 0.21)).r;
          float lively = smoothstep(0.36, 0.66, glow), k = smoothstep(0.34, 0.74, ray * 0.6 + fine * 0.4) * lively;
          float hem = smoothstep(0.0, 0.04, v), body = hem * exp(-v * mix(9.5, 3.3, k)) * smoothstep(1.0, 0.55, v);
          // 裾は明るい緑、上へ行くほど青緑から紫へ
          vec3 violet = vec3(0.36, 0.13, 0.62) * uAurora.g * 2.2;
          vec3 col = mix(uAurora * 1.75, violet, smoothstep(0.14, 0.62, v + (1.0 - k) * 0.12));
          col += vec3(0.5, 0.06, 0.34) * uAurora.g * smoothstep(0.07, 0.0, v) * hem * 0.8;
          gl_FragColor = vec4(col * body * (0.05 + 0.75 * k) * (0.25 + 0.95 * lively) * vFade, 1.0);
        }`,
    }));
    this.mesh.frustumCulled = false;
    // 空のあと、雲より先に描く
    this.mesh.renderOrder = -5;
    this.mesh.visible = false;
  }
}
