import { InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, type ShaderMaterial, type Vector3 } from 'three';
import type { StageDef } from '../data/stages';
import { smoothstep } from '../sim/noise';
import { ATMO_GLSL, atmo } from './atmosphere';
import { ventOf } from './basalt';
import { inkMaterial, uPx } from './fx/ink';
import { HEAT_GLSL } from './lava';

const board = (count: number, seeds: number) => {
  const g = new InstancedBufferGeometry(), q = new PlaneGeometry(2, 2);
  g.index = q.index;
  g.setAttribute('position', q.attributes.position);
  g.setAttribute('aP', new InstancedBufferAttribute(Float32Array.from({ length: count * seeds }, () => Math.random()), seeds));
  g.instanceCount = count;
  return g;
};

/**
 * 空気中を漂う、雪と火の粉。カメラのまわりだけに散らし、端まで来た粒は反対側へ回す。
 * 速く飛ぶと画面を流れて酔いやすいので、数を絞り、速いほど薄くする
 */
export class Motes {
  readonly mesh: Mesh;
  private readonly mat: ShaderMaterial;
  private ember = false;

  constructor() {
    this.mat = inkMaterial({
      uniforms: { ...atmo, uPx, uEmber: { value: 0 }, uA: { value: 0 } },
      vertexShader: /* glsl */ `
        attribute vec4 aP; uniform float uTime, uPx, uEmber; varying vec2 vQ; varying float vA, vHeat;
        void main() {
          // 雪は 90m 四方の箱の中を舞い降り、火の粉は溶岩から 140m の高さまで昇る
          float B = mix(90.0, 430.0, uEmber), t = uTime;
          vec3 drift = mix(vec3(-2.6, -1.5, -0.9), vec3(-1.4, 0.0, -0.5), uEmber) * t, eye = cameraPosition;
          vec3 c = (fract(aP.xyz + (drift - eye) / B + 0.5) - 0.5) * B + eye;
          float rise = fract(aP.y + t * (0.035 + 0.03 * aP.w));
          c.y = mix(c.y, rise * 140.0 + 1.0, uEmber);
          c += vec3(sin(t * 0.9 + aP.w * 40.0), 0.4 * sin(t * 1.3 + aP.x * 40.0), cos(t * 0.7 + aP.z * 40.0)) * mix(0.7, 2.6, uEmber);
          vec4 mv = viewMatrix * vec4(c, 1.0);
          float d = length(mv.xyz), r = max(mix(0.035, 0.16, uEmber) * (0.6 + 0.8 * aP.w), d * uPx * mix(0.7, 0.9, uEmber));
          vQ = position.xy;
          vHeat = 1.0 - rise;
          vA = smoothstep(B * 0.5, B * 0.3, d) * smoothstep(mix(2.0, 16.0, uEmber), mix(9.0, 50.0, uEmber), d) * mix(0.75, vHeat * (0.55 + 0.45 * sin(t * (2.0 + aP.w * 2.0) + aP.x * 50.0)), uEmber);
          mv.xy += position.xy * r;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uEmber, uA; varying vec2 vQ; varying float vA, vHeat;
        ${ATMO_GLSL} ${HEAT_GLSL}
        void main() {
          float a = smoothstep(1.0, 0.25, length(vQ)) * vA * uA;
          vec3 snow = uHorizon * 0.7 + uZenith * 0.9 + uSunColor * 0.09;
          gl_FragColor = vec4(mix(snow * a, heatColor(0.45 + 0.5 * vHeat) * a, uEmber), a * mix(1.0, 0.35, uEmber));
        }`,
    });
    this.mesh = new Mesh(board(230, 4), this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 12;
    this.mesh.visible = false;
  }

  setStage(s: StageDef) {
    this.mesh.visible = !!s.motes;
    this.ember = s.motes === 'ember';
    this.mat.uniforms.uEmber.value = this.ember ? 1 : 0;
    (this.mesh.geometry as InstancedBufferGeometry).instanceCount = this.ember ? 170 : 230;
  }
  /** speed: 見ているものの速さ(m/s) */
  update(speed: number) {
    this.mat.uniforms.uA.value = 1 - smoothstep(60, 260, speed) * (this.ember ? 0.5 : 0.8);
  }
}

/** 峰から昇る噴煙。根元は火口の火に照らされ、風に流されながら広がる。いつもカメラのほうを向く、1枚の帯 */
export class Plume {
  readonly mesh: Mesh;
  private readonly mat: ShaderMaterial;

  constructor() {
    const g = new PlaneGeometry(2, 1, 4, 26).translate(0, 0.5, 0);
    this.mat = inkMaterial({
      uniforms: { ...atmo, uVent: { value: { x: 0, y: 0, z: 0 } } },
      vertexShader: /* glsl */ `
        uniform vec3 uVent; varying vec2 vQ; varying vec3 vP; varying float vR;
        void main() {
          float h = position.y, r = 150.0 + 1250.0 * pow(h, 0.85);
          vec3 axis = uVent + vec3(-3300.0 * h * h, 3600.0 * h, -1100.0 * h * h);
          vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), axis - cameraPosition));
          vP = axis + side * position.x * r;
          vQ = vec2(position.x, h); vR = r;
          gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vQ; varying vec3 vP; varying float vR;
        ${ATMO_GLSL}
        void main() {
          float h = vQ.y, x = vQ.x, t = uTime;
          // もくもくとした塊が、昇りながらふくらむ
          vec2 q = vec2(x, log(h + 0.09) * 1.5 - t * 0.011);
          float n = texture2D(uNoise, q * vec2(0.17, 0.21) + 0.3).g * 0.62 + texture2D(uNoise, q * vec2(0.43, 0.5) - t * 0.002).g * 0.38;
          float a = smoothstep(1.0, 0.45, abs(x) + (0.5 - n) * 0.9) * smoothstep(0.0, 0.02, h) * smoothstep(1.0, 0.3, h) * 0.97;
          if (a < 0.004) discard;
          // 塊の丸みに沿った陰影。根元は火口の火で赤く、上は月明かりで縁が見える
          float lump = clamp(n * 1.5 - 0.3 + 0.2 * x, 0.0, 1.0);
          vec3 c = mix(vec3(0.034, 0.027, 0.027), vec3(0.17, 0.125, 0.115), lump * lump);
          c += vec3(1.3, 0.25, 0.04) * exp(-h * 11.0) * (0.25 + lump) + vec3(0.3, 0.055, 0.02) * exp(-h * 3.4) * lump;
          gl_FragColor = vec4(applyHaze(c, vP, cameraPosition) * a, a);
        }`,
    });
    this.mat.fragmentShader = `uniform vec3 uVent;\n${this.mat.fragmentShader}`;
    this.mesh = new Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    // 雲より先に描く
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
  }

  setStage(s: StageDef) {
    const cone = s.islands.find((d) => d.kind === 'cone');
    this.mesh.visible = !!cone;
    if (cone) Object.assign(this.mat.uniforms.uVent.value as Vector3, ventOf(cone));
  }
}
