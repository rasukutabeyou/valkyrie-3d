import { HalfFloatType, Vector2, Vector4, WebGLRenderTarget, type Color, type PerspectiveCamera, type Scene, type WebGLRenderer } from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { Quality } from '../data/save';
import { Adapt } from './adapt';

/** 速度感のための放射ブラー、周辺減光、暗転、画面全体の色 */
const FinishShader = {
  uniforms: { tDiffuse: { value: null }, uBlur: { value: 0 }, uFade: { value: 0 }, uSwing: { value: 0 }, uCenter: { value: new Vector2(0.5, 0.5) }, uVeil: { value: new Vector4() }, uMono: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform float uBlur, uFade, uSwing, uMono; uniform vec2 uCenter; uniform vec4 uVeil; varying vec2 vUv;
    void main() {
      vec2 d = vUv - uCenter;
      float r = length(d);
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      float k = uBlur * smoothstep(0.22, 0.75, r);
      if (k > 0.001) {
        for (int i = 1; i < 8; i++) c += texture2D(tDiffuse, vUv - d * k * float(i) / 8.0).rgb;
        c /= 8.0;
      }
      c *= 1.0 - 0.34 * smoothstep(0.35, 0.95, r);
      // 画面が大きく回る間は、流れの速い周辺を落とす
      c *= 1.0 - uSwing * 0.5 * smoothstep(0.3, 0.72, r);
      c = mix(c, vec3(dot(c, vec3(0.25, 0.6, 0.15))), uMono);
      c = mix(c, uVeil.rgb, uVeil.a);
      gl_FragColor = vec4(c * (1.0 - uFade), 1.0);
    }`,
};

export const QUALITY: Record<Quality, { pixelRatio: number; samples: number; shadow: number; cloudSteps: number; cloudScale: number; detail: number; bloom: boolean }> = {
  low: { pixelRatio: 2, samples: 0, shadow: 1024, cloudSteps: 26, cloudScale: 0.25, detail: 0.6, bloom: false },
  mid: { pixelRatio: 2, samples: 4, shadow: 2048, cloudSteps: 40, cloudScale: 0.34, detail: 0.85, bloom: true },
  high: { pixelRatio: 2, samples: 4, shadow: 4096, cloudSteps: 60, cloudScale: 0.5, detail: 1, bloom: true },
};

/** 間に合わないときに下げていく、画素の細かさの段(画質の設定の値から始まる) */
const STEPS = [1.5, 1.2, 1];
/** 前に間に合った段。次に開いたときは、そこから始める */
const RES_KEY = 'valkyrie-3d-v2-res';

export class Pipeline {
  private composer!: EffectComposer;
  private renderPass!: RenderPass;
  private bloom!: UnrealBloomPass;
  private finish!: ShaderPass;
  width = 1;
  height = 1;
  blur = 0;
  swing = 0;
  /** 室内は照明が近く、にじみすぎるので弱める */
  indoor = false;
  fade = 0;
  /** 画面全体の演出(World.screen)。null なら何もしない */
  screen: { veil: Color; amount: number; mono: number } | null = null;
  private swingShown = 0;
  private adapt!: Adapt;
  private quality: Quality = 'low';

  constructor(readonly renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, quality: Quality) {
    this.setQuality(quality, scene, camera);
  }

  /** again: 設定で選び直した。前に下げた段は忘れて、細かいほうから始める */
  setQuality(q: Quality, scene: Scene, camera: PerspectiveCamera, again = false) {
    const o = QUALITY[q];
    this.composer?.dispose();
    this.quality = q;
    const top = Math.min(devicePixelRatio, o.pixelRatio);
    let known: { q?: Quality; level?: number } = {};
    try {
      if (again) localStorage.removeItem(RES_KEY);
      known = JSON.parse(localStorage.getItem(RES_KEY) ?? '{}') ?? {};
    } catch { /* 読めなければ、細かいほうから始める */ }
    this.adapt = new Adapt([top, ...STEPS.filter((x) => x < top)], known.q === q ? known.level : 0);
    this.renderer.setPixelRatio(this.adapt.ratio);
    this.composer = new EffectComposer(this.renderer, new WebGLRenderTarget(4, 4, { type: HalfFloatType, samples: o.samples }));
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.renderPass = new RenderPass(scene, camera);
    this.bloom = new UnrealBloomPass(new Vector2(4, 4), 0.2, 0.6, 1.9);
    this.bloom.enabled = o.bloom;
    // 海のきらめきなどで、まれに無限大の画素が出る。そのままにじませると、1コマだけ画面に白い円が広がるので、上限を付ける
    const bright = this.bloom.materialHighPassFilter;
    bright.fragmentShader = bright.fragmentShader.replace('65504.0', '40.0');
    this.finish = new ShaderPass(FinishShader);
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloom);
    this.composer.addPass(this.finish);
    this.composer.addPass(new OutputPass());
    this.resize(this.width, this.height);
  }

  /** 飛行中に1コマごとに呼ぶ。dt は実際にかかった時間。間に合わない機種では、解像度を下げる */
  keepUp(dt: number) {
    if (this.adapt.tick(dt)) this.redo();
  }

  /** 出撃のたびに、暗転の間に呼ぶ。一時的に重かっただけなら、下げた解像度を1段ずつ戻す */
  retry() {
    if (this.adapt.retry()) this.redo();
  }

  /** 変わった解像度で、描き先を作り直す */
  private redo() {
    this.renderer.setPixelRatio(this.adapt.ratio);
    this.composer.setPixelRatio(this.adapt.ratio);
    this.resize(this.width, this.height);
    try { localStorage.setItem(RES_KEY, JSON.stringify({ q: this.quality, level: this.adapt.level })); } catch { /* 保存できなくても、次に測り直せばよい */ }
  }

  resize(w: number, h: number) {
    this.width = w;
    this.height = h;
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
  }

  render(scene: Scene, camera: PerspectiveCamera, dt: number) {
    this.renderPass.scene = scene;
    this.renderPass.camera = camera;
    this.bloom.strength = this.indoor ? 0.07 : 0.2;
    this.finish.uniforms.uBlur.value = this.blur;
    this.finish.uniforms.uFade.value = this.fade;
    const s = this.screen, veil = this.finish.uniforms.uVeil.value as Vector4;
    if (s) veil.set(s.veil.r, s.veil.g, s.veil.b, s.amount);
    else veil.set(0, 0, 0, 0);
    this.finish.uniforms.uMono.value = s?.mono ?? 0;
    this.swingShown += (this.swing - this.swingShown) * Math.min(1, dt * 5);
    this.finish.uniforms.uSwing.value = this.swingShown;
    this.composer.render(dt);
  }
}

/**
 * UI の板に隠れない側へ、絵の中心をずらす。
 * left / bottom は板が占めるピクセル数
 */
export function insetCamera(cam: PerspectiveCamera, w: number, h: number, left: number, bottom: number) {
  cam.aspect = w / h;
  // 見える幅が狭くなるぶん、少し引いて全体を収める
  cam.zoom = 0.6 + 0.4 * ((w - left) / w);
  if (left || bottom) cam.setViewOffset(w, h, -left / 2, bottom / 2, w, h);
  else cam.clearViewOffset();
  cam.updateProjectionMatrix();
}
