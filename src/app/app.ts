import { WebGLRenderer } from 'three';
import { GameAudio } from '../audio/audio';
import { save } from '../data/save';
import { HangarScene } from '../render/hangar';
import { insetCamera, Pipeline } from '../render/pipeline';
import { World } from '../render/world';
import { MAX_BANK } from '../sim/aircraft';
import type { FlightResult, FlightSession, Handling } from '../sim/session';
import { Input } from './input';
import { parentOf, ROUTES } from './routes';
import type { Screen } from './screen';

/** マウスの感度100%で、1画素あたりに狙う向きが動く角度(rad) */
const MOUSE_STEP = (0.045 * Math.PI) / 180;
/** マウスのある機器か(指で触るスマホやタブレットではない) */
export const HAS_MOUSE = !matchMedia('(pointer: coarse)').matches;

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const nextPaint = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));

/** 画面の切り替え、メインループ、共有オブジェクトの持ち主 */
export class App {
  readonly renderer: WebGLRenderer;
  readonly input = new Input();
  readonly audio = new GameAudio();
  readonly world: World;
  readonly pipeline: Pipeline;
  private hangarScene: HangarScene | null = null;

  /** 発艦 → 飛行 → 結果 で受け渡す */
  session: FlightSession | null = null;
  result: FlightResult | null = null;

  path = '';
  screen: Screen | null = null;
  private busy = false;
  private broken = false;
  private queued: string | null = null;
  private last = 0;
  /** 格納庫から始めた射撃訓練の最中か。「戦闘」の画面で選んだ任務と相手は、変えずに残す */
  training = false;
  private readonly ui = document.getElementById('ui')!;
  private readonly curtain = document.getElementById('curtain')!;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    const q = save.data.settings.quality;
    this.world = new World(this.renderer, q);
    this.pipeline = new Pipeline(this.renderer, this.world.scene, this.world.camera, q);
    this.world.setLoadout(save.data.loadout);
    this.applySettings();

    addEventListener('resize', () => this.resize());
    addEventListener('hashchange', () => this.go(this.hashPath()));
    addEventListener('keydown', (e) => this.onKey(e));
    // 選んでいる項目の枠は、キーで操作している間だけ出す。Safari は、指で画面を移っただけでも枠を出すため
    const keys = (on: boolean) => document.documentElement.classList.toggle('keys', on);
    keys(HAS_MOUSE);
    addEventListener('keydown', () => keys(true), true);
    addEventListener('pointerdown', () => keys(false), true);
    // GPUが一時的に落ちて復帰した場合、作り直しが必要な物が多いので読み込み直す
    canvas.addEventListener('webglcontextlost', () => {
      this.curtain.classList.add('on');
      this.curtain.querySelector('p')!.textContent = '3D表示が中断されました。復帰しています';
    });
    canvas.addEventListener('webglcontextrestored', () => {
      const last = Number(sessionStorage.getItem('gl-reload') ?? 0);
      if (Date.now() - last > 60_000) {
        sessionStorage.setItem('gl-reload', String(Date.now()));
        location.reload();
      } else this.curtain.querySelector('p')!.textContent = '3D表示が繰り返し中断されています。ゲーム設定で画質を下げるか、ブラウザを再起動してください。';
    });
    document.addEventListener('pointerlockchange', () => {
      this.input.captured = document.pointerLockElement !== null;
      this.screen?.onCapture?.(this.input.captured);
    });
    document.addEventListener('mousemove', (e) => this.input.mouseMove(e.movementX, e.movementY));
    this.resize();
  }

  /** PC のマウスで操縦する設定か */
  get mouseSteer() {
    const s = save.data.settings;
    return s.mouse && s.assist && HAS_MOUSE;
  }

  /** マウスを画面に固定する。クリックやキーを押した直後でないと、ブラウザは許可しない。断られたら、次のクリックでまた試す */
  grabMouse() {
    if (!this.mouseSteer || document.pointerLockElement) return;
    const lock = (o?: { unadjustedMovement: boolean }) => Promise.resolve((this.ui.requestPointerLock as (o?: object) => Promise<void> | void).call(this.ui, o));
    // OS のマウス加速を切れるなら切る。動かした距離だけで向きが決まるので、FPS と同じ感覚になる
    lock({ unadjustedMovement: true }).catch((e) => (e?.name === 'NotSupportedError' ? lock() : undefined)).catch(() => {});
  }

  releaseMouse() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  /** 格納庫は初めて開くときに作る */
  get hangar(): HangarScene {
    if (!this.hangarScene) {
      this.hangarScene = new HangarScene(this.renderer);
      this.hangarScene.setLoadout(save.data.loadout);
    }
    return this.hangarScene;
  }

  async start() {
    await this.go(this.hashPath());
    this.last = performance.now();
    this.renderer.setAnimationLoop((t) => {
      if (this.broken) return;
      try {
        this.frame(t);
      } catch (e) {
        this.fail(e);
      }
    });
  }

  private hashPath() {
    const p = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
    return p in ROUTES ? p : '';
  }

  /** 画面を切り替える。背景の3Dが変わるときだけ暗転する */
  async go(path: string, opts: { cut?: boolean } = {}): Promise<void> {
    if (this.busy) {
      this.queued = path;
      return;
    }
    if (path === this.path && this.screen) return;
    this.busy = true;
    try {
      await this.change(path, opts);
    } catch (e) {
      // 起動時の失敗は main.ts が案内する。途中の失敗は、固まらせずにタイトルへ戻る道を出す
      if (!this.last) throw e;
      this.fail(e);
      return;
    }
    this.busy = false;
    if (this.queued !== null) {
      const q = this.queued;
      this.queued = null;
      await this.go(q);
    }
  }

  /** 続けられないエラーを伝え、読み込み直してタイトルへ戻れるようにする */
  private fail(e: unknown) {
    console.error(e);
    this.broken = true;
    this.audio.engine(null);
    this.curtain.classList.add('on');
    this.curtain.querySelector('p')!.textContent = `問題が起きて、続けられなくなりました(${e instanceof Error ? e.message : e})。所持金と記録は保存されています。`;
    if (this.curtain.querySelector('button')) return;
    const b = document.createElement('button');
    b.textContent = 'タイトルへ戻る';
    b.onclick = () => {
      history.replaceState(null, '', '#/');
      location.reload();
    };
    this.curtain.append(b);
  }

  private async change(path: string, opts: { cut?: boolean }) {
    const prev = this.screen;
    const next = ROUTES[path].create(this);
    const curtain = !opts.cut && (!prev || prev.view !== next.view || !!next.prepare);
    if (curtain && prev) {
      this.curtain.classList.add('on');
      await wait(260);
    }
    if (!path.startsWith('sortie/')) this.training = false;
    prev?.leave?.();
    prev?.el.remove();
    // 次の画面が決まるまでの間、片付けの済んだ画面を動かさない(音や演出が残る)
    this.screen = null;
    this.input.reset();
    if (curtain) await nextPaint();
    if (next.view === 'hangar') void this.hangar;
    next.prepare?.();
    const from = this.path;
    this.path = path;
    this.screen = next;
    if (this.hashPath() !== path) {
      // 発艦 → 飛行 → 結果 は履歴を1件にまとめ、ブラウザの「戻る」で「戦闘」の画面へ帰れるようにする
      const inFlow = ROUTES[path].menu === false && ROUTES[from]?.menu === false;
      history[inFlow ? 'replaceState' : 'pushState'](null, '', `#/${path}`);
    }
    document.title = path ? `${ROUTES[path].title} | VALKYRIE` : 'VALKYRIE';
    this.renderer.toneMappingExposure = next.view === 'hangar' ? 1 : (this.world.stage?.exposure ?? 1);
    this.pipeline.blur = this.pipeline.swing = 0;
    this.pipeline.screen = null;
    this.pipeline.indoor = next.view === 'hangar';
    this.ui.append(next.el);
    this.layout();
    next.enter?.();
    next.el.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true });
    if (curtain) {
      await nextPaint();
      this.curtain.classList.remove('on');
    }
  }

  back() {
    if (this.busy || this.screen?.onBack?.()) return;
    const p = parentOf(this.path);
    if (p === null) return;
    this.audio.back();
    void this.go(p);
  }

  applySettings() {
    const s = save.data.settings;
    this.input.invert = s.invertPitch;
    this.input.rollCap = Math.min(1, ((s.bank / 180) * Math.PI) / MAX_BANK / s.sensitivity);
    this.input.mouseGain = MOUSE_STEP * s.mouseSens;
    this.world.baseFov = s.fov;
    this.world.tilt = s.tilt;
    this.world.speedFx = s.speedFx;
    this.audio.setVolumes(s.master, s.engine, s.effects);
    // 飛行中に変えた設定も、すぐに効かせる
    this.session?.tune(this.handling());
  }

  handling(): Handling {
    const { assist, sensitivity, aimAssist, aimSens } = save.data.settings;
    return { assist, sensitivity, aimAssist, aimSens };
  }

  setQuality() {
    const q = save.data.settings.quality;
    this.world.setQuality(q);
    this.pipeline.setQuality(q, this.world.scene, this.world.camera, true);
    this.resize();
  }

  /** 機体の構成が変わったとき */
  applyLoadout(l = save.data.loadout) {
    this.world.setLoadout(l);
    this.hangarScene?.setLoadout(l);
  }

  get camera() {
    return this.screen?.view === 'hangar' ? this.hangar.camera : this.world.camera;
  }

  resize() {
    this.pipeline.resize(innerWidth, innerHeight);
    this.layout();
  }

  /** UIの板が占める広さを測り、3Dの中心をずらす */
  private layout() {
    const w = innerWidth, h = innerHeight;
    let left = 0, bottom = 0;
    const panel = this.screen?.inset ? this.screen.el.querySelector<HTMLElement>('.panel, .menu.big') : null;
    if (panel) {
      const r = panel.getBoundingClientRect();
      if (r.width > w * 0.8) bottom = h - r.top;
      else left = r.right;
    } else if (!HAS_MOUSE && h > w && (this.path === 'sortie/flight' || this.path === 'sortie/launch')) {
      // 縦向きのスマホでは、自機と照準を、下のボタンに重ならない高さへ上げる。操縦に替わる瞬間に動かないよう、発艦から上げておく
      bottom = Math.min(h * 0.2, 150);
    }
    insetCamera(this.camera, w, h, left, Math.min(bottom, h * 0.7));
  }

  private onKey(e: KeyboardEvent) {
    if (e.code === 'Escape' && !e.repeat) {
      e.preventDefault();
      this.back();
      return;
    }
    if (!e.repeat) this.screen?.onKey?.(e.code);
    const dir = { ArrowDown: 1, ArrowUp: -1 }[e.code];
    if (!dir || !this.screen || this.path === 'sortie/flight') return;
    const cur = document.activeElement as HTMLElement | null;
    if (cur instanceof HTMLInputElement || cur instanceof HTMLTextAreaElement) return;
    const list = [...this.screen.el.querySelectorAll<HTMLElement>('button:not(:disabled), input')].filter((b) => b.offsetParent !== null);
    if (!list.length) return;
    e.preventDefault();
    const i = cur ? list.indexOf(cur) : -1;
    list[(i + dir + list.length) % list.length].focus();
  }

  private frame(t: number) {
    const took = Math.max(0, (t - this.last) / 1000), dt = Math.min(0.05, took);
    this.last = t;
    const s = this.screen;
    if (!s) return;
    s.update(dt);
    if (this.screen !== s) return;
    if (s.view === 'hangar') {
      this.hangar.update(dt);
      this.pipeline.render(this.hangar.scene, this.hangar.camera, dt);
    } else {
      // 画面の大きさを変えると絵が消えるので、描く前に決める。後だと、1コマ黒くなる
      if (this.path === 'sortie/flight') this.pipeline.keepUp(took);
      this.world.prepass(this.pipeline.width * this.renderer.getPixelRatio(), this.pipeline.height * this.renderer.getPixelRatio());
      this.pipeline.render(this.world.scene, this.world.camera, dt);
    }
  }
}
