import { Vector3, type PerspectiveCamera } from 'three';
import { clamp } from '../sim/noise';

const FONT = '"Barlow Condensed", "Hiragino Sans", "Noto Sans JP", "Noto Sans CJK JP", "Yu Gothic UI", sans-serif';
export const MAIN = '#e6fff0', DIM = 'rgba(236,255,244,.82)', MARK = '#ffd21f', WARN = '#ff7a5c', PLATE = 'rgba(14,20,26,.62)', INK = '#12181d', HEAT = '#ffb648';

/** 書体の指定。大きさごとに用意の時間がかかるので、整数にそろえて種類を減らす */
export const face = (weight: number, size: number) => `${weight} ${Math.round(size)}px ${FONT}`;

export interface Spot { x: number; y: number; r: number }
/** 画面の大きさと置き場所。u: 文字と線の大きさの倍率  wide: 横向きのスマホ  tx, ty: 左上の隅  nose: 機首の先が映るところ  lefty: 操作ボタンが左にある */
export interface View { touch: boolean; lefty: boolean; time: number; u: number; small: boolean; wide: boolean; tx: number; ty: number; nose: { x: number; y: number; behind: boolean } }
/** 横向きのスマホで、操作ボタンが左にあるとき。左上の3行目から下はボタンに隠れるので、そのぶんを、1行目の右のここから並べる(u 倍する前の px) */
export const ASIDE = 210;
/** 3D の点が画面のどこに映るか。vx と vy は、画面の外にあるときの方向 */
export type Shown = { x: number; y: number; behind: boolean; vx: number; vy: number };

/** 計器に出る言葉。ここにない文字が出ても困らないが、初めて出る瞬間に少し止まることがある */
const WORDS = 'ミサイル接近今左右へ急旋回またはフレア引きつけて捕捉されている後ろを取敵が姿消している見えない機首で操る遠い近好麻痺ひるみ鈍り撃冷却中溜め発動もう一度来る別いULT×.0123456789,機体母艦残り砲台を壊す橋守時間へ戻って乗換撃対大型着弾まで秒%:km敵攻次迎座旋射発射動読外氷熱加溶高飛雲太陽背逆光、あかくこせとにのぶらウクゲスブマリロー力呪速遅起';
let warmed = '';
/** 計器が日本語を書くときの、太さと大きさ(画面の倍率をかける前) */
const SIZES: Record<number, number[]> = { 600: [14, 15, 16, 17, 18, 19, 20], 700: [15, 17, 18, 19, 20, 21, 23, 25, 26, 28, 32, 40] };
/**
 * 計器の文字を、出撃前の暗転の間に一度書いておく。
 * 初めて使う漢字やカタカナは、書体を探すのに数十ミリ秒かかり、戦闘中に止まって見えることがある。
 * 計器と同じ所に貼った状態で書かないと、WebKit では別の書体として扱われ、控えが使われない
 */
export function warmText(names: string[]) {
  const text = [...new Set(WORDS + names.join(''))].join('');
  if (text === warmed) return;
  warmed = text;
  const c = document.createElement('canvas'), g = c.getContext('2d')!, small = Math.min(innerWidth, innerHeight) < 520, u = small ? 0.8 : clamp(innerHeight / 860, 0.85, 1.25);
  c.width = c.height = 64;
  c.className = 'hud';
  document.getElementById('ui')?.append(c);
  for (const font of new Set(Object.entries(SIZES).flatMap(([weight, list]) => list.map((size) => face(Number(weight), size * u))))) {
    g.font = font;
    g.fillText(text, 0, 40);
    g.strokeText(text, 0, 40);
  }
  c.remove();
}

/** 計器を描く、いちばん下の道具。文字、線、丸、矢印と、3D の点を画面に映す計算 */
export abstract class Paint {
  readonly el = document.createElement('canvas');
  readonly g = this.el.getContext('2d')!;
  w = 0;
  h = 0;
  /** 切り欠きで隠れる左右の幅(px)と、操作ボタンが占めるところ */
  left = 0;
  right = 0;
  pads: Spot[] = [];
  /** 縦向きのスマホの、速度と高度の数字。矢印を重ねない */
  readonly nums: Spot[] = [];
  /** カメラの正面が映るところ(px)。スマホの縦向きでは、画面の真ん中より上にある */
  readonly mid = { x: 0, y: 0 };
  private readonly v = new Vector3();

  /** 画面の大きさが変わった */
  protected resized() {}

  fit() {
    const d = Math.min(devicePixelRatio, 2);
    if (this.w !== innerWidth || this.h !== innerHeight || this.el.width !== Math.round(innerWidth * d)) {
      this.w = innerWidth;
      this.h = innerHeight;
      this.el.width = Math.round(this.w * d);
      this.el.height = Math.round(this.h * d);
      this.resized();
    }
    this.g.setTransform(d, 0, 0, d, 0, 0);
    this.g.clearRect(0, 0, this.w, this.h);
  }

  text(s: string, x: number, y: number, size: number, align: CanvasTextAlign = 'left', color = MAIN, weight = 600) {
    const g = this.g;
    g.font = face(weight, size);
    g.textAlign = align;
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = Math.max(2, size * 0.11);
    g.strokeStyle = 'rgba(8,20,28,.5)';
    g.strokeText(s, x, y);
    g.fillStyle = color;
    g.fillText(s, x, y);
  }

  /** 数字と、小さな単位。side は、そろえる側 */
  pair(value: string, unit: string, x: number, y: number, size: number, side: 'left' | 'right', color: string) {
    const g = this.g, small = Math.max(12, size * 0.35), left = side === 'left';
    g.font = face(700, left ? size : small);
    const gap = g.measureText(left ? value : unit).width + size * 0.12, far = left ? x + gap : x - gap;
    this.text(value, left ? x : far, y, size, side, color, 700);
    this.text(unit, left ? far : x, y + size * 0.17, small, side, DIM);
  }

  /** 暗い板を敷いた文字。赤い警告は、夕焼けの空の上だと板がないと読めない */
  tag(s: string, x: number, y: number, size: number, color: string) {
    const g = this.g;
    g.font = face(700, size);
    const w = g.measureText(s).width + size * 0.9, h = size * 1.45;
    g.fillStyle = PLATE;
    g.fillRect(x - w / 2, y - h / 2, w, h);
    this.text(s, x, y, size, 'center', color, 700);
  }

  line(pts: number[], color = MAIN, width = 1.6) {
    const g = this.g;
    for (const [c, w] of [['rgba(8,20,28,.35)', width + 2], [color, width]] as const) {
      g.strokeStyle = c;
      g.lineWidth = w;
      g.lineCap = 'round';
      g.beginPath();
      for (let i = 0; i < pts.length; i += 4) {
        g.moveTo(pts[i], pts[i + 1]);
        g.lineTo(pts[i + 2], pts[i + 3]);
      }
      g.stroke();
    }
  }

  circle(x: number, y: number, r: number, color = MAIN, width = 1.6) {
    const g = this.g;
    for (const [c, w] of [['rgba(8,20,28,.35)', width + 2], [color, width]] as const) {
      g.strokeStyle = c;
      g.lineWidth = w;
      g.beginPath();
      g.arc(x, y, r, 0, 7);
      g.stroke();
    }
  }

  /** 十字の脇に添える弧。下から上へ k だけ満ちる。side は -1 が左、1 が右 */
  arc(x: number, y: number, side: 1 | -1, k: number, color: string, u: number, width: number) {
    const g = this.g, half = 0.72, from = side > 0 ? half : Math.PI - half;
    g.lineCap = 'butt';
    for (const [c, w, end] of [['rgba(8,20,28,.42)', width + 2, 1], [color, width, clamp(k, 0, 1)]] as const) {
      g.strokeStyle = c;
      g.lineWidth = w;
      g.beginPath();
      g.arc(x, y, 54 * u, from, from - side * half * 2 * end, side > 0);
      g.stroke();
    }
  }

  project(p: Vector3, cam: PerspectiveCamera): Shown {
    this.v.copy(p).applyMatrix4(cam.matrixWorldInverse);
    const behind = this.v.z > -0.1;
    const { x: vx, y: vy } = this.v;
    this.v.applyMatrix4(cam.projectionMatrix);
    return { x: (this.v.x * 0.5 + 0.5) * this.w, y: (-this.v.y * 0.5 + 0.5) * this.h, behind, vx, vy };
  }

  /** 画面の外にあるものの方向を矢印で示す */
  arrow(p: { vx: number; vy: number }, label: string, color: string, u: number, k = 0.36, lock?: { k: number; tag: string }) {
    const g = this.g, { w, h } = this;
    const a = Math.atan2(-p.vy, p.vx);
    // 横向きのスマホでは、下のお知らせに隠れないよう、上下を少しつぶした円に沿わせる
    const flat = h < 520 && w > h ? 0.74 : 1;
    let R = Math.min(w, h) * k, x = 0, y = 0;
    // 操作ボタンに隠れるところなら、同じ向きのまま、中央へ寄せる
    do {
      x = this.mid.x + Math.cos(a) * R;
      y = this.mid.y + Math.sin(a) * R * flat;
      R -= 6;
    } while (R > 40 && this.pads.some((b) => Math.hypot(b.x - x, b.y - y) < b.r + 17 * u) || this.nums.some((b) => Math.hypot(b.x - x, b.y - y) < b.r));
    g.save();
    g.translate(x, y);
    g.rotate(a);
    g.beginPath();
    g.moveTo(16 * u, 0);
    g.lineTo(-8 * u, 11 * u);
    g.lineTo(-3 * u, 0);
    g.lineTo(-8 * u, -11 * u);
    g.closePath();
    g.lineWidth = 4;
    g.strokeStyle = 'rgba(8,20,28,.45)';
    g.stroke();
    g.fillStyle = color;
    g.fill();
    g.restore();
    const lx = x - Math.cos(a) * (lock ? 48 : 34) * u, ly = y - Math.sin(a) * (lock ? 38 : 26) * u;
    if (label) this.text(label, lx, ly, 17 * u, 'center', color);
    if (!lock) return;
    // 残り火: 後ろの敵の捕捉。矢印を囲む輪が満ちたら撃てる
    this.circle(x, y, 23 * u, 'rgba(236,255,244,.4)', 2);
    g.strokeStyle = WARN;
    g.lineWidth = 4 * u;
    g.lineCap = 'butt';
    g.beginPath();
    g.arc(x, y, 23 * u, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * lock.k);
    g.stroke();
    if (lock.tag) this.tag(lock.tag, lx, ly + (Math.sin(a) < -0.3 ? 25 : -25) * u, 17 * u, WARN);
  }

  bar(x: number, y: number, w: number, h: number, k: number, color: string) {
    const g = this.g;
    g.fillStyle = 'rgba(8,20,28,.45)';
    g.fillRect(x - 1, y - 1, w + 2, h + 2);
    g.fillStyle = color;
    g.fillRect(x, y, w * clamp(k, 0, 1), h);
  }
}
