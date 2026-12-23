import {
  BackSide, Box3, BufferGeometry, Color, DirectionalLight, DoubleSide, Float32BufferAttribute, Group, HalfFloatType, HemisphereLight, InstancedMesh, Matrix4,
  Mesh, MeshBasicMaterial, MeshStandardMaterial, PMREMGenerator, PerspectiveCamera, Plane, PlaneGeometry, Scene, ShaderMaterial, SpotLight, Vector3,
  Vector4, WebGLRenderTarget, type WebGLRenderer,
} from 'three';
import { DEFAULT_LOADOUT, partById, type BodyId, type Loadout } from '../data/parts';
import { GEAR_H } from '../sim/session';
import { clamp, damp, rng, smoothstep } from '../sim/noise';
import type { Mounts } from './airframe';
import { patchMaterial } from './atmosphere';
import { Kit, digit8, type P2 } from './carrier-kit';
import { AIRFRAMES, JetModel } from './jet';
import { canvasTexture, noiseTexture } from './textures';

export type HangarFocus = 'overview' | 'body' | 'engine' | 'wing' | 'tank' | 'gun' | 'missile' | 'ult' | 'livery' | 'supply';

/** 区画の寸法。機体は原点で -Z を向く。左舷(-X)の扉が海へ開いている */
const W = 17, L0 = -27, L1 = 34, H = 11;
const DOOR = { z0: -11, z1: 15, h: 8.4 };

const WALL = 0xc3c8c6, WALL_LOW = 0x64727a, STEEL = 0x9aa3a6, BEAM = 0xaeb5b4, DARK = 0x25292c, BLACK = 0x121415, YELLOW = 0xdba813, RED = 0xb03325, WHITE = 0xdfe1dc, GREEN = 0x3f7f57, BLUE = 0x2f5f97;

/**
 * カメラの構え。on(機体の取り付け位置。無ければ機体の中心)から at だけずれた点を、方位 az(0=機首側, 正=右舷側)・仰角 el・距離 dist で見る。
 * w × h(m)は、そこで必ず画面に収める広さ。値は標準機のもので、ほかの機体では大きさに合わせて伸び縮みする
 */
interface Shot { on?: (m: Mounts) => Vector3; at: [number, number, number]; az: number; el: number; dist: number; w: number; h: number }
const SHOTS: Record<HangarFocus, Shot> = {
  overview: { at: [0, 0.2, 0], az: 0.66, el: 0.075, dist: 20.5, w: 18.5, h: 7.2 },
  body: { at: [0, 0.2, 0], az: 0.66, el: 0.2, dist: 21, w: 17, h: 7.4 },
  engine: { on: (m) => m.nozzle.at, at: [-1, 0.6, -2], az: 2.35, el: 0.16, dist: 13, w: 10.5, h: 5.2 },
  wing: { on: (m) => m.wing.root, at: [0.2, 0, 1.6], az: 2.35, el: 0.36, dist: 16, w: 13, h: 6 },
  tank: { on: (m) => new Vector3(0, m.spine.y(0), 0), at: [0, -0.4, 0.4], az: 0.8, el: 0.5, dist: 14, w: 11, h: 5.8 },
  gun: { on: (m) => m.gun.at, at: [0.2, 0.1, 3.9], az: 0.72, el: 0.17, dist: 13, w: 9.4, h: 4.2 },
  missile: { on: (m) => m.pylons[0], at: [0.6, 0, -0.4], az: 0.8, el: 0.02, dist: 11.5, w: 7.2, h: 3.8 },
  ult: { at: [0, 0, 0], az: 0.3, el: 0.12, dist: 19, w: 14, h: 6.8 },
  livery: { at: [0, 0, -0.9], az: 1.2, el: 0.08, dist: 17, w: 18.6, h: 6.4 },
  supply: { at: [14.6, 1.6, -14.5], az: -1.95, el: 0.12, dist: 7.4, w: 6, h: 3.6 },
};
/** カナードは、後ろからだと主翼に隠れるので、前から見る */
const CANARD: Shot = { on: (m) => m.wing.root, at: [0, 0, -1.4], az: 0.86, el: 0.36, dist: 16, w: 14, h: 6 };
/** 標準機の全長(m)と、機体を回り込む速さの上限(rad/秒)。速く回すと画面に酔いやすい */
const STD_LENGTH = 17.9, TURN = 2;

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/* ---------- 床 ---------- */
function floorTexture() {
  return canvasTexture(2048, 4096, (g, w, h) => {
    const s = w / (W * 2);
    g.setTransform(s, 0, 0, h / (L1 - L0), W * s, (-L0 * h) / (L1 - L0));
    const r = rng(9);
    g.fillStyle = '#5b656a';
    g.fillRect(-W, L0, W * 2, L1 - L0);
    for (let i = 0; i < 130; i++) {
      g.fillStyle = r() < 0.5 ? `rgba(30,36,40,${0.03 + r() * 0.08})` : `rgba(150,160,162,${0.02 + r() * 0.07})`;
      g.fillRect(-W + r() * W * 2, L0 + r() * (L1 - L0), 1 + r() * 7, 1 + r() * 9);
    }
    // 機体の下の駐機枠
    g.fillStyle = '#4c565b';
    g.fillRect(-8.3, -11.6, 16.6, 22.8);
    const line = (p: P2[], lw: number, c: string, dash: number[] = []) => {
      g.strokeStyle = c; g.lineWidth = lw; g.setLineDash(dash); g.beginPath();
      p.forEach((q, i) => (i ? g.lineTo(...q) : g.moveTo(...q)));
      g.stroke(); g.setLineDash([]);
    };
    const Y = '#dcaa1c', Wt = '#d9dcd7';
    line([[-8.3, -11.6], [8.3, -11.6], [8.3, 11.2], [-8.3, 11.2], [-8.3, -11.6]], 0.16, Y);
    line([[0, L0], [0, L1]], 0.14, Y);
    line([[-1.6, -4.5], [1.6, -4.5]], 0.12, Wt); line([[-3.2, 2.6], [3.2, 2.6]], 0.12, Wt);
    // 通路
    for (const x of [10.6, 13.0]) line([[x, L0], [x, L1]], 0.12, Wt);
    for (const x of [-10.6]) line([[x, L0], [x, DOOR.z0 - 1], [x - 4.6, DOOR.z0 - 1]], 0.12, Wt);
    // 扉の危険帯
    g.save();
    g.beginPath(); g.rect(-W, DOOR.z0, 1.5, DOOR.z1 - DOOR.z0); g.clip();
    g.fillStyle = Y; g.fillRect(-W, DOOR.z0, 1.5, DOOR.z1 - DOOR.z0);
    g.strokeStyle = '#1b1d1f'; g.lineWidth = 0.55;
    for (let z = DOOR.z0 - 2; z < DOOR.z1 + 2; z += 1.55) { g.beginPath(); g.moveTo(-W - 0.4, z); g.lineTo(-W + 2, z + 2.4); g.stroke(); }
    g.restore();
    // 区画番号
    g.fillStyle = Wt; g.globalAlpha = 0.85;
    digit8(g, 4.5, -10.6, 1.35, 2.3, 0.34); digit8(g, 6.2, -10.6, 1.35, 2.3, 0.34);
    g.globalAlpha = 1;
    // タイヤ跡と油じみ
    for (let i = 0; i < 60; i++) {
      const x = -9 + r() * 18, z = L0 + r() * 50, l = 4 + r() * 12;
      g.strokeStyle = `rgba(18,20,22,${0.05 + r() * 0.1})`; g.lineWidth = 0.16;
      for (const o of [0, 0.42]) { g.beginPath(); g.moveTo(x + o, z); g.quadraticCurveTo(x + o + (r() - 0.5) * 3, z + l / 2, x + o + (r() - 0.5) * 5, z + l); g.stroke(); }
    }
    for (let i = 0; i < 60; i++) {
      const x = -14 + r() * 28, z = L0 + r() * (L1 - L0), q = 0.1 + r() * r() * 0.9;
      const o = g.createRadialGradient(x, z, 0, x, z, q);
      o.addColorStop(0, `rgba(14,16,18,${0.12 + r() * 0.3})`); o.addColorStop(1, 'rgba(14,16,18,0)');
      g.fillStyle = o; g.fillRect(x - q, z - q, q * 2, q * 2);
    }
  });
}

/** 平面鏡。床のつやに使う低解像度の映り込みを、毎フレーム描く */
class FloorMirror {
  readonly target = new WebGLRenderTarget(1024, 640, { type: HalfFloatType, samples: 0 });
  readonly matrix = new Matrix4();
  private readonly cam = new PerspectiveCamera();
  private readonly plane = new Plane();
  private readonly clip = new Vector4();
  private readonly q = new Vector4();
  private busy = false;

  attach(floor: Mesh) {
    floor.onBeforeRender = (renderer, scene, camera) => {
      if (this.busy) return;
      const c = this.cam;
      // 床 y=0 で上下に折り返したカメラ
      const flip = new Matrix4().makeScale(1, -1, 1);
      c.matrixAutoUpdate = false;
      c.matrixWorld.multiplyMatrices(flip, camera.matrixWorld).multiply(new Matrix4().makeScale(1, -1, 1));
      c.matrixWorldInverse.copy(c.matrixWorld).invert();
      c.matrixWorldAutoUpdate = false;
      c.projectionMatrix.copy(camera.projectionMatrix);
      // 中心のずれ(setViewOffset)も上下反転に合わせる
      c.projectionMatrix.elements[9] *= -1;
      this.matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
      // 床より下を切り捨てる斜めの近接面
      this.plane.set(new Vector3(0, 1, 0), 0).applyMatrix4(c.matrixWorldInverse);
      this.clip.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant);
      const e = c.projectionMatrix.elements;
      this.q.set((Math.sign(this.clip.x) + e[8]) / e[0], (Math.sign(this.clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
      this.clip.multiplyScalar(2 / this.clip.dot(this.q));
      e[2] = this.clip.x; e[6] = this.clip.y; e[10] = this.clip.z + 1; e[14] = this.clip.w;
      c.projectionMatrixInverse.copy(c.projectionMatrix).invert();

      const rt = renderer.getRenderTarget(), auto = renderer.shadowMap.autoUpdate, tone = renderer.toneMapping;
      this.busy = true;
      floor.visible = false;
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(this.target);
      renderer.clear();
      renderer.render(scene, c);
      renderer.setRenderTarget(rt);
      renderer.shadowMap.autoUpdate = auto;
      renderer.toneMapping = tone;
      floor.visible = true;
      this.busy = false;
    };
  }
}

/** 空母の格納庫。中央の機体を、選んだ部位に合わせて映す */
export class HangarScene {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(36, 1.6, 0.1, 400);
  readonly jet = new JetModel();
  private readonly cur = { at: new Vector3(), az: 0, el: 0, dist: 10, w: 16, h: 6 };
  private readonly goal = { at: new Vector3(), az: 0, el: 0, dist: 10, w: 16, h: 6 };
  private focus: HangarFocus = 'overview';
  /** いまの機体の取り付け位置と、中心、標準機と比べた大きさ */
  private mounts = AIRFRAMES.std.mounts;
  private readonly middle = new Vector3();
  private size = 1;
  private canard = false;
  /** 板に隠れず、機体を見せられる枠(px)。null なら画面全体 */
  private room: { x: number; y: number; w: number; h: number } | null = null;
  private userAz = 0;
  private userEl = 0;
  private idle = 0;
  private time = 0;
  private readonly fan = new Group();
  /** 輪止め [前輪, 右の主輪, 左の主輪] */
  private readonly chocks: Mesh[] = [];
  private readonly outsideGain = { value: 1 };

  constructor(renderer: WebGLRenderer) {
    const s = this.scene;
    s.background = new Color(0x0b0d0e);
    noiseTexture();

    this.buildRoom();
    this.buildProps();
    this.buildOutside();
    const lamps = this.buildFixtures();

    // 機体を入れる前に、格納庫そのものを環境光として写し取る
    const hemi = new HemisphereLight(0xe8eef2, 0x5a6468, 1.5);
    s.add(hemi);
    this.buildLights();
    const pm = new PMREMGenerator(renderer);
    // 照明器具の映り込みを強めに撮り、表示時は抑える
    lamps.color.setScalar(16);
    this.outsideGain.value = 3.2;
    s.environment = pm.fromScene(s, 0.012, 0.1, 300, { position: new Vector3(0, 3.2, 0) }).texture;
    s.environmentIntensity = 0.85;
    lamps.color.setScalar(4.5);
    this.outsideGain.value = 1.0;
    pm.dispose();
    hemi.intensity = 0.55;

    this.jet.setGear(1);
    this.jet.object.position.y = GEAR_H;
    s.add(this.jet.object);
    for (const [x, z, h] of [[-9.6, 25.5, 2.5], [8.4, 26.5, -2.45]]) {
      const j = new JetModel('parked');
      j.setGear(1);
      j.object.position.set(x, GEAR_H, z);
      j.object.rotation.y = h;
      s.add(j.object);
    }
    this.setLoadout(DEFAULT_LOADOUT);
    this.setFocus('overview', true);
  }

  setLoadout(l: Partial<Loadout>) {
    this.jet.setLoadout(l);
    const frame = AIRFRAMES[partById(l.body ?? DEFAULT_LOADOUT.body).look!.body as BodyId], { nose, main: [x, z] } = frame.wheels;
    this.mounts = frame.mounts;
    this.canard = !!partById(l.wing ?? DEFAULT_LOADOUT.wing).look?.canard;
    [[0, nose], [x, z], [-x, z]].forEach(([cx, cz], i) => this.chocks[i].position.set(cx, 0, cz));
    const box = new Box3().setFromObject(this.jet.object);
    this.size = (box.max.z - box.min.z) / STD_LENGTH;
    box.getCenter(this.middle).setY(GEAR_H - 0.1);
    this.aim();
  }

  setFocus(f: HangarFocus, instant = false) {
    this.focus = f;
    this.userAz = this.userEl = 0;
    this.idle = 0;
    this.aim();
    if (instant) {
      const { at, ...rest } = this.goal;
      this.cur.at.copy(at);
      Object.assign(this.cur, rest);
      this.applyCamera();
    }
  }

  /** 機体を見せる枠(px) */
  setRoom(x: number, y: number, w: number, h: number) {
    this.room = { x, y, w, h };
  }

  /** いまの機体の形に合わせて、カメラの行き先を決める */
  private aim() {
    const { on, at, az, el, dist, w, h } = this.focus === 'wing' && this.canard ? CANARD : SHOTS[this.focus], g = this.goal;
    const k = this.focus === 'supply' ? 1 : this.size;
    g.at.set(...at).multiplyScalar(k);
    if (on) g.at.add(on(this.mounts)).setY(g.at.y + GEAR_H);
    else if (this.focus !== 'supply') g.at.add(this.middle);
    Object.assign(g, { az, el, dist: dist * k, w: w * k, h: h * k });
  }

  /** 利用者のドラッグ(px) */
  orbit(dx: number, dy: number) {
    this.userAz -= dx * 0.005;
    this.userEl = clamp(this.userEl + dy * 0.004, -0.5, 1.1);
    this.idle = 0;
  }

  update(dt: number) {
    this.time += dt;
    this.idle += dt;
    const c = this.cur, g = this.goal, k = damp(2.6, dt);
    const drift = this.focus === 'overview' ? Math.sin(this.time * 0.13) * 0.2 : Math.sin(this.time * 0.2) * 0.045;
    const limit = this.focus === 'supply' ? 0.5 : Infinity;
    this.userAz = clamp(this.userAz, -limit, limit);
    c.at.lerp(g.at, k);
    c.az += clamp(wrap(g.az + drift + this.userAz - c.az) * k, -TURN * dt, TURN * dt);
    c.el += (clamp(g.el + this.userEl, 0.02, 1.0) - c.el) * k;
    // 機体を回り込む途中は少し引いて、突き抜けを避ける
    const swing = Math.abs(wrap(g.az + this.userAz - c.az));
    c.dist += (g.dist + smoothstep(0.5, 2, swing) * 4 - c.dist) * k;
    c.w += (g.w - c.w) * k;
    c.h += (g.h - c.h) * k;
    this.applyCamera();
    this.fan.children.forEach((f) => (f.rotation.y += dt * 5));
    this.jet.update(dt);
  }

  private applyCamera() {
    const c = this.cur;
    const p = this.camera.position;
    p.set(Math.sin(c.az) * Math.cos(c.el), Math.sin(c.el), -Math.cos(c.az) * Math.cos(c.el)).multiplyScalar(c.dist).add(c.at);
    p.x = clamp(p.x, -W + 0.8, W - 1.2);
    p.y = clamp(p.y, 0.45, H - 2.2);
    p.z = clamp(p.z, L0 + 0.8, L1 - 1);
    const cam = this.camera, sw = innerWidth, sh = innerHeight, { x, y, w, h } = this.room ?? { x: 0, y: 0, w: sw, h: sh };
    cam.lookAt(c.at);
    // 枠の中央に、w × h(m)が収まる画角にする
    const perPx = Math.max(c.w / w, c.h / h) / p.distanceTo(c.at);
    cam.fov = (Math.atan((perPx * sh) / 2) * 360) / Math.PI;
    cam.aspect = sw / sh;
    cam.zoom = 1;
    cam.setViewOffset(sw, sh, (sw - w) / 2 - x, (sh - h) / 2 - y, sw, sh);
  }

  /* ---------- 建屋 ---------- */
  private readonly paint = patchMaterial(new MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.1 }), {
    key: 'hangar-paint',
    uniforms: { uGrain: { value: noiseTexture() } },
    fragmentHead: 'uniform sampler2D uGrain;',
    color: 'diffuseColor.rgb *= 0.88 + 0.24 * texture2D(uGrain, vec2(vWPos.x + vWPos.z, vWPos.y * 0.7) * 0.06).a;',
  }, false);

  private put(m: Mesh, cast: boolean, receive = true) {
    m.castShadow = cast;
    m.receiveShadow = receive;
    this.scene.add(m);
    return m;
  }

  private buildRoom() {
    // 床
    const mirror = new FloorMirror();
    const floorMat = patchMaterial(new MeshStandardMaterial({ map: floorTexture(), roughness: 0.5, metalness: 0 }), {
      key: 'hangar-floor',
      uniforms: { uGrain: { value: noiseTexture() }, uMirror: { value: mirror.target.texture }, uMirrorM: { value: mirror.matrix } },
      fragmentHead: 'uniform sampler2D uGrain; uniform sampler2D uMirror; uniform mat4 uMirrorM;',
      color: /* glsl */ `
        vec2 fp = vWPos.xz;
        float fg = texture2D(uGrain, fp * 0.75).b;
        diffuseColor.rgb *= 0.84 + fg * 0.32;
        { vec2 q = (fract(fp / 2.4 + 0.5) - 0.5) * 2.4; float r_ = length(q), a_ = fwidth(r_) + 0.003;
          float pad = 1.0 - smoothstep(0.13 - a_, 0.13 + a_, r_);
          float bar = smoothstep(0.012, 0.024, min(abs(q.x), abs(q.y)));
          diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.01), vec3(0.16), (1.0 - bar) + smoothstep(0.10, 0.12, r_)), pad * 0.9); }`,
      roughness: 'roughnessFactor = clamp(roughnessFactor + (texture2D(uGrain, vWPos.xz * 0.05).a - 0.5) * 0.18, 0.36, 0.8);',
      emissive: /* glsl */ `
        { vec4 mp = uMirrorM * vec4(vWPos, 1.0);
          vec2 uv = mp.xy / mp.w;
          float up = max(dot(normalize(cameraPosition - vWPos), vec3(0.0, 1.0, 0.0)), 0.0);
          float turn = 6.2832 * fract(52.9829 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.00584))));
          float blur = mix(0.030, 0.010, up);
          vec3 rf = vec3(0.0);
          for (int i = 0; i < 16; i++) {
            float a = turn + float(i) * 2.39996, q = sqrt((float(i) + 0.5) / 16.0) * blur;
            rf += min(texture2D(uMirror, uv + vec2(cos(a) * 0.62, sin(a) * 1.25) * q).rgb, vec3(2.0));
          }
          float fr = 0.05 + 0.42 * pow(1.0 - up, 4.0);
          float patchy = 0.86 + 0.28 * texture2D(uGrain, vWPos.xz * 0.05).a;
          totalEmissiveRadiance += rf / 16.0 * fr * patchy; }`,
    }, false);
    const floor = new Mesh(new PlaneGeometry(W * 2, L1 - L0).rotateX(-Math.PI / 2), floorMat);
    floor.position.z = (L0 + L1) / 2;
    mirror.attach(floor);
    this.put(floor, false);

    const k = new Kit();
    const wall = (x0: number, z0: number, x1: number, z1: number, y0: number, y1: number, t = 0.3) => {
      const lx = Math.abs(x1 - x0) || t, lz = Math.abs(z1 - z0) || t;
      const cut = 1.35;
      if (y0 < cut) k.box(lx, cut - y0, lz, WALL_LOW, (x0 + x1) / 2, (cut + y0) / 2, (z0 + z1) / 2);
      const b = Math.max(y0, cut);
      k.box(lx, y1 - b, lz, WALL, (x0 + x1) / 2, (y1 + b) / 2, (z0 + z1) / 2);
    };
    wall(W, L0, W, L1, 0, H);
    wall(-W, L0, -W, DOOR.z0, 0, H);
    wall(-W, DOOR.z1, -W, L1, 0, H);
    wall(-W, DOOR.z0, -W, DOOR.z1, DOOR.h, H);
    wall(-W, L0, W, L0, 0, H);
    wall(-W, L1, W, L1, 0, H);
    k.box(W * 2, 0.3, L1 - L0, 0x9aa19f, 0, H + 0.1, (L0 + L1) / 2);

    // 壁の補強材
    const ribs: number[] = [];
    for (let z = L0 + 1.5; z < L1; z += 3) ribs.push(z);
    for (const s of [-1, 1]) for (const z of ribs) {
      if (s < 0 && z > DOOR.z0 - 0.8 && z < DOOR.z1 + 0.8) { k.box(0.42, H - DOOR.h - 0.6, 0.12, BEAM, s * (W - 0.32), (H + DOOR.h + 0.6) / 2, z); continue; }
      k.box(0.46, H, 0.1, BEAM, s * (W - 0.36), H / 2, z);
      k.box(0.08, H, 0.36, BEAM, s * (W - 0.6), H / 2, z);
    }
    for (const z0 of [L0, L1]) for (let x = -W + 2; x < W; x += 3) k.box(0.1, H, 0.46, BEAM, x, H / 2, z0 + (z0 < 0 ? 0.36 : -0.36));
    for (const y of [3.4, 6.6]) {
      k.box(0.3, 0.12, L1 - L0, BEAM, W - 0.3, y, (L0 + L1) / 2);
      k.box(0.3, 0.12, DOOR.z0 - L0 - 1, BEAM, -W + 0.3, y, (L0 + DOOR.z0) / 2 - 0.5);
      k.box(0.3, 0.12, L1 - DOOR.z1 - 1, BEAM, -W + 0.3, y, (L1 + DOOR.z1) / 2 + 0.5);
    }

    // 扉の枠と、脇に引き込んだ扉
    for (const z of [DOOR.z0 - 0.35, DOOR.z1 + 0.35]) k.box(1.0, DOOR.h + 0.7, 0.7, YELLOW, -W + 0.1, (DOOR.h + 0.7) / 2, z);
    k.box(1.0, 0.7, DOOR.z1 - DOOR.z0 + 1.4, YELLOW, -W + 0.1, DOOR.h + 0.35, (DOOR.z0 + DOOR.z1) / 2);
    for (let z = DOOR.z0; z < DOOR.z1; z += 1.6) k.box(1.03, 0.72, 0.7, BLACK, -W + 0.1, DOOR.h + 0.35, z + 0.4, 0, 0, 0);
    k.box(0.35, DOOR.h, 6.5, 0x7d898e, -W + 0.9, DOOR.h / 2, DOOR.z1 + 4.4);
    for (let i = 0; i < 6; i++) k.box(0.2, DOOR.h, 0.18, STEEL, -W + 1.15, DOOR.h / 2, DOOR.z1 + 1.6 + i * 1.15);

    // 天井のトラス。照明より上、機体の真上を横切る
    for (let z = L0 + 3; z < L1 - 1; z += 5) {
      k.box(W * 2 - 0.6, 0.12, 0.34, BEAM, 0, H - 0.12, z); k.box(W * 2 - 0.6, 0.12, 0.34, BEAM, 0, H - 1.35, z);
      for (let i = 0; i < 14; i++) {
        const x0 = -W + 0.6 + i * 2.35, x1 = x0 + 2.35;
        k.rod(i % 2 ? [x0, H - 0.15, z] : [x0, H - 1.32, z], i % 2 ? [x1, H - 1.32, z] : [x1, H - 0.15, z], 0.05, BEAM, 6);
      }
      for (const s of [-1, 1]) k.rod([s * (W - 3.2), H - 1.35, z], [s * (W - 0.5), H - 3.6, z], 0.08, BEAM, 6);
    }
    for (const x of [-10.5, 0, 10.5]) k.box(0.2, 0.34, L1 - L0, BEAM, x, H - 0.42, (L0 + L1) / 2);

    // 配管と電線
    const pipes: [number, number, number, number][] = [[W - 0.95, 8.6, 0.16, RED], [W - 0.95, 8.15, 0.1, GREEN], [W - 0.95, 7.8, 0.1, BLUE], [W - 0.9, 9.1, 0.22, STEEL], [-W + 0.95, 9.4, 0.16, RED], [-W + 0.95, 9.0, 0.1, STEEL]];
    for (const [x, y, r, c] of pipes) k.rod([x, y, L0 + 0.4], [x, y, L1 - 0.4], r, c, 10);
    for (const x of [-7, -6.7, 7.2]) k.rod([x, H - 1.55, L0 + 0.4], [x, H - 1.55, L1 - 0.4], 0.07, x === 7.2 ? RED : DARK, 8);
    k.box(0.5, 0.08, L1 - L0 - 1, STEEL, 4.8, H - 1.5, (L0 + L1) / 2);
    for (let i = 0; i < 5; i++) k.rod([4.62 + i * 0.09, H - 1.42, L0 + 1], [4.62 + i * 0.09, H - 1.42, L1 - 1], 0.035, i % 2 ? BLACK : 0x3a4044, 5);
    for (let z = L0 + 3; z < L1; z += 6) { k.rod([7.2, H - 1.55, z], [7.2, H - 1.95, z], 0.03, RED, 5); k.cyl(0.09, 0.05, 0.06, STEEL, 7.2, H - 1.97, z); }
    for (let z = L0 + 4.5; z < L1; z += 6) for (const [x, y, r] of [[W - 0.95, 8.6, 0.2], [W - 0.9, 9.1, 0.26]]) k.cyl(r, r, 0.14, STEEL, x, y, z, Math.PI / 2, 0, 10);

    // 右舷の高い通路
    k.box(1.5, 0.12, 34, STEEL, W - 1.2, 5.2, 9);
    for (let z = -7.5; z <= 26; z += 3) { k.rod([W - 1.95, 5.2, z], [W - 1.95, 6.3, z], 0.035, YELLOW, 6); k.rod([W - 1.9, 5.15, z], [W - 0.4, 3.9, z], 0.06, BEAM, 6); }
    for (const y of [5.75, 6.3]) k.rod([W - 1.95, y, -8], [W - 1.95, y, 26], 0.03, YELLOW, 6);
    for (const x of [W - 1.75, W - 1.25]) k.rod([x, 0, -8.1], [x, 6.3, -8.1], 0.035, YELLOW, 6);
    for (let y = 0.35; y < 5.2; y += 0.32) k.rod([W - 1.75, y, -8.1], [W - 1.25, y, -8.1], 0.022, YELLOW, 5);
    this.put(k.mesh(this.paint), true);

    // 壁の番号と注意書き
    const sign = (w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, x: number, y: number, z: number, ry: number) => {
      const m = new Mesh(new PlaneGeometry(w, h), new MeshStandardMaterial({ map: canvasTexture(Math.round(w * 160), Math.round(h * 160), draw), roughness: 0.6, transparent: true }));
      m.position.set(x, y, z); m.rotation.y = ry;
      this.put(m, false);
    };
    const jp = '"Hiragino Kaku Gothic ProN","Noto Sans CJK JP","Noto Sans JP","Yu Gothic",sans-serif';
    sign(4.2, 3.2, (g, w, h) => { g.clearRect(0, 0, w, h); g.fillStyle = '#2d3a42'; digit8(g, w * 0.04, h * 0.04, w * 0.42, h * 0.92, w * 0.11); digit8(g, w * 0.54, h * 0.04, w * 0.42, h * 0.92, w * 0.11); }, W - 0.17 - 0.52, 7.4 - 5.0 + 0.1, 12, -Math.PI / 2);
    sign(3.4, 0.8, (g, w, h) => { g.fillStyle = '#d8a81a'; g.fillRect(0, 0, w, h); g.fillStyle = '#15181a'; g.font = `700 ${h * 0.56}px ${jp}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('火気厳禁', w / 2, h * 0.54); }, -W + 0.68, 4.6, DOOR.z0 - 4.5, Math.PI / 2);
    sign(3.0, 0.7, (g, w, h) => { g.fillStyle = '#e6e8e3'; g.fillRect(0, 0, w, h); g.fillStyle = '#20303a'; g.font = `700 ${h * 0.56}px ${jp}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('備品庫', w / 2, h * 0.54); }, W - 0.68, 4.1, -17.7, -Math.PI / 2);
  }

  /* ---------- 道具類 ---------- */
  private buildProps() {
    const k = new Kit();
    const wheels = (w: number, d: number, r: number) => { for (const x of [-w, w]) for (const z of [-d, d]) k.cyl(r, r, 0.07, BLACK, x, r, z, 0, Math.PI / 2, 12); };
    const toolCart = (x: number, z: number, ry: number, c: number) => k.at(x, 0, z, ry, () => {
      k.box(1.15, 0.82, 0.6, c, 0, 0.62, 0); k.box(1.2, 0.05, 0.65, DARK, 0, 1.06, 0);
      for (let i = 0; i < 4; i++) { k.box(1.05, 0.012, 0.02, BLACK, 0, 0.4 + i * 0.17, 0.302); k.box(0.3, 0.025, 0.03, STEEL, 0, 0.47 + i * 0.17, 0.315); }
      k.rod([0.62, 0.95, -0.22], [0.62, 0.95, 0.22], 0.018, STEEL); wheels(0.48, 0.22, 0.13);
      k.box(0.3, 0.1, 0.2, RED, -0.3, 1.13, 0.05); k.rod([0.05, 1.1, 0.15], [0.42, 1.1, -0.05], 0.018, STEEL); k.rod([0.1, 1.1, -0.14], [0.4, 1.1, -0.18], 0.014, STEEL); k.cyl(0.05, 0.05, 0.2, 0x4b87b8, 0.45, 1.18, 0.15);
    });
    toolCart(7.9, 6.4, -0.9, RED); toolCart(-6.3, 8.6, 2.3, RED); toolCart(12.0, 5.4, -1.35, BLUE); toolCart(-12.5, -14.6, 0.4, RED);

    // 工具板付き作業台
    for (const z of [3.2, 20]) k.at(W - 1.35, 0, z, -Math.PI / 2, () => {
      k.box(3.4, 0.07, 0.8, 0x7e6a4c, 0, 0.92, 0); k.box(3.3, 0.84, 0.7, 0x4e5c64, 0, 0.46, 0);
      for (let i = 0; i < 4; i++) { k.box(0.74, 0.7, 0.02, 0x5d6c75, -1.2 + i * 0.8, 0.46, 0.36); k.box(0.22, 0.03, 0.03, STEEL, -1.2 + i * 0.8, 0.72, 0.385); }
      k.box(3.4, 1.1, 0.05, 0x3f4c54, 0, 1.6, -0.36);
      for (let i = 0; i < 9; i++) k.rod([-1.5 + i * 0.37, 1.9, -0.31], [-1.5 + i * 0.37, 1.9 - 0.25 - (i % 3) * 0.13, -0.31], 0.022, i % 4 === 1 ? RED : STEEL);
      k.box(0.26, 0.24, 0.3, 0x3d6f94, 1.2, 1.08, 0); k.box(0.5, 0.2, 0.3, GREEN, -1.1, 1.06, 0); k.cyl(0.07, 0.07, 0.22, WHITE, 0.3, 1.07, 0.1);
    });

    // ミサイル台車
    const missile = (x: number, y: number, z: number, len: number, r: number) => {
      k.cyl(r, r, len, WHITE, x, y, z, Math.PI / 2, 0, 14); k.cyl(0.008, r, r * 5, 0x8d9599, x, y, z - len / 2 - r * 2.5, -Math.PI / 2, 0, 14);
      k.cyl(r * 1.02, r * 1.02, 0.07, YELLOW, x, y, z - len * 0.3, Math.PI / 2, 0, 14); k.cyl(r * 1.02, r * 1.02, 0.05, 0x6d4a28, x, y, z + len * 0.1, Math.PI / 2, 0, 14);
      for (const [f, s] of [[len * 0.44, 1], [-len * 0.12, 0.8]]) { k.box(r * 5.4 * s, 0.014, 0.26, 0xb9bfbd, x, y, z + f, 0, 0, 0.785); k.box(0.014, r * 5.4 * s, 0.26, 0xb9bfbd, x, y, z + f, 0, 0, 0.785); }
    };
    for (const [x, z, ry] of [[-7.2, -9.2, 0.45], [12.0, 11.8, 0.1]]) k.at(x, 0, z, ry, () => {
      k.box(1.1, 0.09, 2.6, YELLOW, 0, 0.42, 0); k.box(0.12, 0.12, 1.1, YELLOW, 0, 0.36, -1.8); k.rod([0, 0.38, -2.3], [0, 0.95, -2.75], 0.03, YELLOW);
      for (const dz of [-0.8, 0.8]) { k.box(1.2, 0.16, 0.1, DARK, 0, 0.55, dz); }
      wheels(0.52, 1.0, 0.24);
      missile(-0.3, 0.76, 0, 2.9, 0.105); missile(0.3, 0.76, 0, 2.9, 0.105); missile(0, 1.12, 0.05, 2.9, 0.105); k.box(0.8, 0.06, 0.08, DARK, 0, 0.92, -0.8); k.box(0.8, 0.06, 0.08, DARK, 0, 0.92, 0.8);
    });

    // 木箱と金属箱
    const crate = (x: number, y: number, z: number, w: number, h: number, d: number, c: number, ry: number) => k.at(x, y, z, ry, () => {
      k.box(w, h, d, c, 0, h / 2, 0);
      const e = 0.05, t = new Color(c).multiplyScalar(0.72).getHex();
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box(e * 1.6, h + 0.02, e * 1.6, t, sx * (w / 2 - e / 2), h / 2, sz * (d / 2 - e / 2));
      for (const yy of [0.04, h - 0.04]) { k.box(w + 0.03, 0.08, d + 0.03, t, 0, yy, 0); }
    });
    crate(-14.2, 0, -18.8, 1.8, 1.2, 1.3, 0x5c6b4e, 0.05); crate(-14.0, 1.2, -18.7, 1.5, 0.8, 1.1, 0x5c6b4e, -0.1); crate(-12.0, 0, -19.4, 1.3, 1.0, 1.3, 0x8a7350, 0.25);
    crate(-14.6, 0, 24, 1.8, 1.4, 1.8, 0x55636b, 0); crate(-12.6, 0, 19, 1.4, 1, 1.2, 0x8a7350, 0.4); crate(-14.4, 0, -22.4, 2.2, 1.7, 1.5, 0x55636b, 0);
    crate(10.6, 0, -23.8, 1.9, 1.3, 1.4, 0x5c6b4e, -0.1); crate(8.2, 0, -24.2, 1.6, 1.0, 1.2, 0x8a7350, 0.2); crate(3.4, 0, -24.6, 2.4, 1.6, 1.4, 0x55636b, 0);

    // 電源車と作業台
    k.at(-6.8, 0, -2.2, 0.25, () => {
      k.box(1.3, 0.95, 2.1, YELLOW, 0, 0.82, 0); k.box(1.1, 0.4, 0.04, DARK, 0, 0.92, -1.06); k.box(0.7, 0.32, 0.04, 0x20303a, 0, 0.98, 1.06);
      for (let i = 0; i < 6; i++) k.box(1.32, 0.02, 0.9, 0x8f6f10, 0, 0.62 + i * 0.09, -0.3);
      k.cyl(0.07, 0.07, 0.4, STEEL, 0.35, 1.45, 0.4); wheels(0.6, 0.7, 0.26); k.rod([0, 0.35, -1.1], [0, 0.7, -1.9], 0.035, DARK);
    });
    // 電源ケーブルと燃料ホース
    const hose = (p: [number, number, number][], r: number, c: number) => { for (let i = 0; i < p.length - 1; i++) k.rod(p[i], p[i + 1], r, c, 7, true); };
    const curve = (f: (t: number) => [number, number, number], n: number) => Array.from({ length: n + 1 }, (_, i) => f(i / n));
    hose(curve((t) => [-6.1 + t * 4.6, 0.05 + Math.pow(1 - t, 12) * 0.7, -1.8 - t * 1.6 + Math.sin(t * 7) * 0.5], 26), 0.035, BLACK);
    hose(curve((t) => [W - 1.1 - t * 8.6, 0.075 + Math.pow(1 - t, 14) * 1.0, 8.2 - t * 1.5 + Math.sin(t * 8.5) * 0.9], 40), 0.06, 0x5b2f6e);
    k.at(W - 0.95, 0, 8.2, -Math.PI / 2, () => { k.box(1.1, 1.7, 0.5, 0x6a3a80, 0, 1.05, 0); k.cyl(0.22, 0.22, 0.05, WHITE, -0.25, 1.5, 0.27, Math.PI / 2, 0, 16); k.cyl(0.22, 0.22, 0.05, WHITE, 0.28, 1.5, 0.27, Math.PI / 2, 0, 16); k.cyl(0.42, 0.42, 0.16, 0x4a2659, 0, 0.8, 0.32, Math.PI / 2, 0, 18); });

    // 搭乗梯子と黄色い作業足場
    k.at(-2.5, 0, -5.6, -Math.PI / 2, () => {
      for (const x of [-0.26, 0.26]) k.rod([x, 0, 1.05], [x, 2.55, 0.08], 0.035, YELLOW);
      for (let i = 1; i < 9; i++) { const t = i / 9; k.box(0.52, 0.035, 0.14, STEEL, 0, 2.55 * t, 1.05 - 0.97 * t); }
      for (const x of [-0.26, 0.26]) k.rod([x, 0.04, 0.15], [x, 1.6, 0.42], 0.025, YELLOW);
    });
    k.at(-10.4, 0, 12.6, 0.2, () => {
      k.box(2.2, 0.08, 1.4, STEEL, 0, 1.7, 0);
      for (const x of [-1.05, 1.05]) for (const z of [-0.65, 0.65]) k.rod([x, 0.1, z], [x, 2.7, z], 0.035, YELLOW);
      for (const y of [2.2, 2.7]) { for (const z of [-0.65, 0.65]) k.rod([-1.05, y, z], [1.05, y, z], 0.025, YELLOW); k.rod([-1.05, y, -0.65], [-1.05, y, 0.65], 0.025, YELLOW); }
      for (const z of [-0.65, 0.65]) { k.rod([-1.05, 0.2, z], [1.05, 1.6, z], 0.025, YELLOW); }
      for (let i = 0; i < 6; i++) k.box(0.5, 0.04, 0.22, STEEL, 1.35 + i * 0.16, 1.5 - i * 0.27, 0);
      wheels(1.0, 0.6, 0.12);
    });

    // 消火器と赤いホース箱
    for (const [x, z, ry] of [[W - 0.75, -10.3, -Math.PI / 2], [W - 0.75, 16, -Math.PI / 2], [-W + 0.8, -13.4, Math.PI / 2], [-W + 0.8, 30, Math.PI / 2]] as [number, number, number][]) k.at(x, 0, z, ry, () => {
      k.box(0.9, 1.0, 0.3, RED, 0, 1.6, 0); k.cyl(0.33, 0.33, 0.06, WHITE, 0, 1.62, 0.17, Math.PI / 2, 0, 20); k.cyl(0.09, 0.09, 0.08, RED, 0, 1.62, 0.2, Math.PI / 2, 0, 12);
      for (const dx of [-0.75, 0.75]) { k.cyl(0.1, 0.1, 0.55, RED, dx, 0.75, 0.05, 0, 0, 12); k.ball(0.1, RED, dx, 1.02, 0.05); k.box(0.12, 0.08, 0.06, BLACK, dx, 1.14, 0.05); }
    });
    // 輪止め。前輪と左右の主輪のぶんを作り、機体に合わせて動かす
    for (let i = 0; i < 3; i++) {
      const c = new Kit(), w = 0.34;
      for (const z of [-0.5, 0.5]) c.prism([[-w, z - 0.09], [w, z - 0.09], [w, z + 0.09], [-w, z + 0.09]], 0, 0.17, YELLOW, [[-w, z - 0.02], [w, z - 0.02], [w, z + 0.02], [-w, z + 0.02]]);
      const m = c.mesh(this.paint, false);
      this.chocks.push(m);
      this.scene.add(m);
    }

    this.buildSupplies(k);
    this.put(k.mesh(this.paint), true);

    // 換気扇
    for (const z of [-6, 14]) {
      const f = new Kit();
      f.cyl(0.18, 0.18, 0.25, DARK, 0, 0, 0);
      for (let i = 0; i < 5; i++) f.at(0, 0, 0, (i * Math.PI * 2) / 5, () => { f.box(1.1, 0.03, 0.3, STEEL, 0.7, 0, 0, 0, 0.35); });
      const m = f.mesh(this.paint, false);
      m.position.set(-9.5, H - 1.7, z);
      this.fan.add(m);
    }
    this.scene.add(this.fan);
  }

  /** 備品棚。発煙剤の筒と補助ブースターの瓶を並べる */
  private buildSupplies(k: Kit) {
    const SMOKE = [0xe8e9e4, 0xc33a2c, 0x2f66a8, 0xe8e9e4];
    k.at(W - 1.15, 0, -14.6, -Math.PI / 2, () => {
      const w = 5.4;
      for (const x of [-w / 2, -w / 6, w / 6, w / 2]) for (const z of [-0.36, 0.36]) k.box(0.07, 2.9, 0.07, BLUE, x, 1.45, z);
      for (const y of [0.35, 1.15, 1.95, 2.75]) { k.box(w + 0.05, 0.05, 0.8, STEEL, 0, y, 0); k.box(w + 0.07, 0.1, 0.04, 0xc87f1c, 0, y - 0.03, 0.4); }
      for (const sx of [-1, 1]) k.rod([sx * w / 2, 0.4, -0.36], [sx * w / 2, 1.9, 0.36], 0.015, STEEL);
      // 発煙剤
      const can = (x: number, y: number, z: number, c: number) => {
        k.cyl(0.105, 0.105, 0.44, c, x, y + 0.24, z, 0, 0, 18); k.cyl(0.108, 0.108, 0.06, DARK, x, y + 0.13, z, 0, 0, 18); k.cyl(0.108, 0.108, 0.03, YELLOW, x, y + 0.35, z, 0, 0, 18);
        k.cyl(0.05, 0.1, 0.05, STEEL, x, y + 0.485, z, 0, 0, 16); k.cyl(0.03, 0.03, 0.06, STEEL, x, y + 0.53, z, 0, 0, 10); k.box(0.12, 0.018, 0.03, RED, x + 0.03, y + 0.565, z);
      };
      for (let i = 0; i < 12; i++) for (const z of [0.18, -0.12]) if (!(i === 4 && z > 0) && !(i === 9)) can(-w / 2 + 0.28 + i * 0.27, 1.18, z, SMOKE[Math.floor(i / 3)]);
      for (let i = 0; i < 7; i++) can(-w / 2 + 0.3 + i * 0.3, 1.98, 0.1, SMOKE[0]);
      // 補助ブースター
      const bottle = (x: number, y: number, z: number) => {
        k.cyl(0.17, 0.17, 0.42, 0x3e7d9e, x, y + 0.31, z, 0, 0, 20); k.ball(0.17, 0x3e7d9e, x, y + 0.52, z, 0.8); k.ball(0.17, 0x3e7d9e, x, y + 0.1, z, 0.55);
        k.cyl(0.174, 0.174, 0.07, WHITE, x, y + 0.36, z, 0, 0, 20); k.cyl(0.045, 0.06, 0.1, STEEL, x, y + 0.69, z, 0, 0, 12); k.cyl(0.075, 0.075, 0.03, RED, x, y + 0.75, z, 0, 0, 12);
        k.rod([x, y + 0.7, z], [x + 0.12, y + 0.7, z], 0.02, STEEL);
      };
      for (let i = 0; i < 4; i++) bottle(0.98 + i * 0.44, 1.18, 0.05);
      for (let i = 0; i < 3; i++) bottle(1.2 + i * 0.46, 0.38, 0.05);
      // 下段と上段の箱
      for (let i = 0; i < 3; i++) { k.box(0.72, 0.46, 0.6, i === 1 ? 0x6b7b5a : 0x54636b, -2.2 + i * 0.86, 0.62, 0); k.box(0.76, 0.07, 0.64, DARK, -2.2 + i * 0.86, 0.87, 0); k.box(0.16, 0.09, 0.03, STEEL, -2.2 + i * 0.86, 0.7, 0.31); }
      k.box(0.7, 0.4, 0.55, 0x8a7350, 0.35, 2.2, 0); k.box(0.9, 0.34, 0.55, 0x6b7b5a, 1.35, 2.17, 0); k.box(0.55, 0.5, 0.5, 0x54636b, 2.25, 2.25, 0); k.box(1.2, 0.36, 0.55, 0x54636b, -1.7, 2.96, 0); k.box(0.8, 0.5, 0.55, 0x8a7350, 1.6, 3.03, 0);
      // 手前の台車に出した品
      k.at(0.1, 0, 1.9, 0.18, () => {
        k.box(1.5, 0.06, 0.8, 0x56656d, 0, 0.74, 0); k.box(1.4, 0.05, 0.75, 0x56656d, 0, 0.28, 0);
        for (const x of [-0.7, 0.7]) for (const z of [-0.36, 0.36]) { k.rod([x, 0.12, z], [x, 0.86, z], 0.025, STEEL); k.cyl(0.08, 0.08, 0.05, BLACK, x, 0.08, z, 0, Math.PI / 2, 12); }
        can(-0.45, 0.77, 0.05, SMOKE[0]); can(-0.18, 0.77, -0.1, SMOKE[1]); can(0.06, 0.77, 0.12, SMOKE[2]); bottle(0.45, 0.77, 0);
        k.box(0.6, 0.3, 0.5, 0x6b7b5a, -0.25, 0.46, 0);
      });
    });
  }

  /* ---------- 外の海 ---------- */
  private buildOutside() {
    const sky = new Mesh(new PlaneGeometry(300, 120), new ShaderMaterial({
      side: BackSide, depthWrite: false,
      vertexShader: 'varying vec3 vP; void main(){ vP = (modelMatrix * vec4(position,1.)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vP,1.); }',
      uniforms: { uGrain: { value: noiseTexture() }, uGain: this.outsideGain },
      fragmentShader: /* glsl */ `
        varying vec3 vP; uniform sampler2D uGrain; uniform float uGain;
        void main(){
          vec3 d = normalize(vP - cameraPosition);
          float h = d.y;
          vec3 sky = mix(vec3(0.80, 0.90, 0.98), vec3(0.23, 0.45, 0.78), 1.0 - exp(-max(h, 0.0) * 4.0));
          float c = texture2D(uGrain, vec2(d.z / max(-d.x, 0.1) * 0.22, h * 1.3 + 0.1)).r;
          sky = mix(sky, vec3(1.0, 0.99, 0.97), smoothstep(0.5, 0.72, c) * smoothstep(0.0, 0.12, h) * 0.75);
          float t = 14.0 / max(-h, 0.004);
          vec2 q = vec2(d.z, d.x) * t;
          float w = texture2D(uGrain, q * vec2(0.012, 0.03)).b + texture2D(uGrain, q * vec2(0.004, 0.012)).a;
          float far = exp(-t / 900.0);
          vec3 sea = mix(vec3(0.62, 0.76, 0.86), mix(vec3(0.03, 0.17, 0.27), vec3(0.16, 0.40, 0.50), smoothstep(0.75, 1.3, w)), far);
          sea += vec3(1.0) * smoothstep(1.18, 1.36, w) * far * 0.45;
          vec3 col = h > 0.0 ? sky : sea;
          gl_FragColor = vec4(col * uGain, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    sky.position.set(-90, 10, 2);
    sky.rotation.y = -Math.PI / 2;
    this.scene.add(sky);

    // エレベーター台(扉の外)
    const k = new Kit();
    const zc = (DOOR.z0 + DOOR.z1) / 2;
    k.box(13, 0.4, DOOR.z1 - DOOR.z0 - 0.4, 0x565f63, -W - 6.8, -0.24, zc);
    k.box(0.3, 0.12, DOOR.z1 - DOOR.z0 - 0.4, YELLOW, -W - 13.1, 0.02, zc);
    for (const z of [DOOR.z0 + 0.4, DOOR.z1 - 0.4]) { k.box(13, 0.1, 0.2, YELLOW, -W - 6.8, 0.0, z); for (let i = 0; i < 5; i++) k.rod([-W - 1 - i * 3, 0, z], [-W - 1 - i * 3, 1.1, z], 0.035, WHITE); for (const y of [0.6, 1.1]) k.rod([-W - 1, y, z], [-W - 13, y, z], 0.02, WHITE); }
    this.put(k.mesh(this.paint), false);
  }

  /* ---------- 照明 ---------- */
  private buildFixtures() {
    const housing = new Kit(), tube: number[] = [];
    const m = new Matrix4();
    const spots: Vector3[] = [];
    for (let z = L0 + 5.5; z < L1 - 2; z += 5) for (const x of [-11.5, -4, 4, 11.5]) spots.push(new Vector3(x, H - 1.7, z));
    for (const p of spots) { housing.box(0.55, 0.16, 3.0, 0xd6dad6, p.x, p.y + 0.1, p.z); housing.rod([p.x, p.y + 0.15, p.z - 1.1], [p.x, H - 0.1, p.z - 1.1], 0.015, DARK, 4); housing.rod([p.x, p.y + 0.15, p.z + 1.1], [p.x, H - 0.1, p.z + 1.1], 0.015, DARK, 4); }
    this.put(housing.mesh(this.paint, false), false);
    const g = new BufferGeometry();
    for (const [a, b, c, d] of [[-0.23, -1.42, 0.23, 1.42]]) tube.push(a, 0, b, c, 0, b, c, 0, d, a, 0, b, c, 0, d, a, 0, d);
    g.setAttribute('position', new Float32BufferAttribute(tube, 3));
    const mat = new MeshBasicMaterial({ color: 0xffffff, side: DoubleSide });
    const im = new InstancedMesh(g, mat, spots.length);
    const tint = new Color();
    spots.forEach((p, i) => {
      im.setMatrixAt(i, m.makeTranslation(p.x, p.y + 0.012, p.z));
      im.setColorAt(i, tint.set(Math.abs(p.x) > 10 ? 0xffe0b0 : 0xfff6e8));
    });
    im.frustumCulled = false;
    this.scene.add(im);

    return mat;
  }

  private buildLights() {
    // 扉の外からの日差し。床に扉の形の光が落ちる
    const day = new DirectionalLight(0xeaf3ff, 3.4);
    day.position.set(-34, 15.5, 7);
    day.target.position.set(-2, 0, 0.5);
    day.castShadow = true;
    day.shadow.mapSize.set(4096, 2048);
    Object.assign(day.shadow.camera, { left: -42, right: 42, top: 27, bottom: -22, near: 1, far: 95 });
    day.shadow.bias = -0.0004;
    day.shadow.normalBias = 0.04;
    day.shadow.radius = 3;
    this.scene.add(day, day.target);

    const spot = (pos: [number, number, number], at: [number, number, number], color: number, cd: number, angle: number, shadow: boolean) => {
      const l = new SpotLight(color, cd, 0, angle, 0.75, 2);
      l.position.set(...pos);
      l.target.position.set(...at);
      if (shadow) {
        l.castShadow = true;
        l.shadow.mapSize.set(2048, 2048);
        l.shadow.camera.near = 2;
        l.shadow.bias = -0.0004;
        l.shadow.normalBias = 0.03;
        l.shadow.radius = 5;
      }
      this.scene.add(l, l.target);
    };
    // 主光: 機首の右上から
    spot([10, 9.0, -13], [0, 2, -0.5], 0xfff2e0, 780, 0.72, true);
    // 右舷の側面を起こす光、後ろ上からの縁どり、尾部の補助
    spot([15.2, 7.6, 1], [0, 2.2, 0.5], 0xfff6ea, 380, 0.8, false);
    spot([6, 9.2, 15], [0, 2.4, 4], 0xfff0da, 420, 0.75, false);
    spot([-8.5, 7.4, 17], [-0.5, 2.4, 6], 0xf4f7ff, 560, 0.7, false);
    // 備品棚
    spot([10.6, 7.6, -13.2], [15.4, 1.5, -14.6], 0xfff0dc, 300, 0.75, false);
  }
}
