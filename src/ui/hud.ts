import { Vector3, type PerspectiveCamera } from 'three';
import { clamp, lerp, smoothstep } from '../sim/noise';
import { MACH } from '../sim/aircraft';
import type { Duel } from '../sim/duel';
import { DODGE, leadPoint } from '../sim/fighter';
import type { Foe } from '../sim/foe';
import type { FoeUlt } from '../sim/foe-ult';
import type { Gauntlet } from '../sim/gauntlet';
import type { FlightSession } from '../sim/session';
import { missileCue, ultView } from './status';

const FONT = '"Barlow Condensed", "Hiragino Sans", "Noto Sans JP", "Yu Gothic UI", sans-serif';
const MAIN = '#e6fff0', DIM = 'rgba(236,255,244,.82)', MARK = '#ffd21f', WARN = '#ff7a5c', PLATE = 'rgba(14,20,26,.62)', INK = '#12181d', HEAT = '#ffb648';

/** 書体の指定。大きさごとに用意の時間がかかるので、整数にそろえて種類を減らす */
const face = (weight: number, size: number) => `${weight} ${Math.round(size)}px ${FONT}`;

interface Spot { x: number; y: number; r: number }
/** 画面の大きさと置き場所。wide は横向きのスマホ */
interface View { touch: boolean; time: number; u: number; small: boolean; wide: boolean; tx: number; ty: number; nose: { x: number; y: number; behind: boolean } }

/** 計器に出る言葉。ここにない文字が出ても困らないが、初めて出る瞬間に少し止まることがある */
const WORDS = 'ミサイル接近今左右へ急旋回またはフレア引きつけて捕捉されている後ろを取敵が姿消している見えない機首で操る遠い近好麻痺ひるみ鈍り撃冷却中溜め発動もう一度来る別いULT×.0123456789,機体';
let warmed = '';
/**
 * 計器の文字を、出撃前の暗転の間に一度書いておく。
 * 初めて使う漢字やカタカナは、書体を探すのに数十ミリ秒かかり、戦闘中に止まって見えることがある
 */
export function warmText(names: string[]) {
  const text = [...new Set(WORDS + names.join(''))].join('');
  if (text === warmed) return;
  warmed = text;
  const c = document.createElement('canvas'), g = c.getContext('2d')!, small = Math.min(innerWidth, innerHeight) < 520, u = small ? 0.8 : clamp(innerHeight / 860, 0.85, 1.25);
  c.width = c.height = 64;
  for (const [weight, size] of [[600, 14], [600, 15], [600, 17], [600, 18], [600, 19], [600, 20], [700, 17], [700, 21], [700, 23], [700, 25], [700, 26], [700, 40]]) {
    g.font = face(weight, size * u);
    g.fillText(text, 0, 40);
    g.strokeText(text, 0, 40);
  }
}

/** 飛行中の計器。Canvas 2D で画面に重ねる */
export class Hud {
  readonly el = document.createElement('canvas');
  private readonly g = this.el.getContext('2d')!;
  private readonly v = new Vector3();
  private w = 0;
  private h = 0;
  /** 切り欠きで隠れる左右の幅(px)と、操作ボタンが占めるところ */
  private left = 0;
  private right = 0;
  private pads: Spot[] = [];
  /** 縦向きのスマホの、速度と高度の数字。矢印を重ねない */
  private readonly nums: Spot[] = [];
  /** カメラの正面が映るところ(px)。スマホの縦向きでは、画面の真ん中より上にある */
  private readonly mid = { x: 0, y: 0 };
  /** 敵が画面に見えているか。見えない間は、注視のボタンを目立たせる */
  seen = true;
  /** 狙う敵が替わった直後の、枠が寄っていく動き(残り 0..1) */
  private pickT = 0;
  /** 連戦: 数え上げて見せている得点、倍率が上がった光り(残り秒)、ボスの名乗り */
  private score = 0;
  private glowT = 0;
  private card: { title: string; sub: string; t: number } | null = null;

  /** arms は、選んだ機関銃とミサイルの名前。buttons は、操作ボタンの位置を返す(スマホだけ) */
  constructor(private readonly arms: { gun: string; missile: string }, private readonly buttons: () => Spot[]) {
    this.el.className = 'hud';
  }

  private fit() {
    const d = Math.min(devicePixelRatio, 2);
    if (this.w !== innerWidth || this.h !== innerHeight || this.el.width !== Math.round(innerWidth * d)) {
      this.w = innerWidth;
      this.h = innerHeight;
      this.el.width = Math.round(this.w * d);
      this.el.height = Math.round(this.h * d);
      this.checkT = 0;
    }
    this.g.setTransform(d, 0, 0, d, 0, 0);
    this.g.clearRect(0, 0, this.w, this.h);
  }

  private text(s: string, x: number, y: number, size: number, align: CanvasTextAlign = 'left', color = MAIN, weight = 600) {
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
  private pair(value: string, unit: string, x: number, y: number, size: number, side: 'left' | 'right', color: string) {
    const g = this.g, small = Math.max(12, size * 0.35), left = side === 'left';
    g.font = face(700, left ? size : small);
    const gap = g.measureText(left ? value : unit).width + size * 0.12, far = left ? x + gap : x - gap;
    this.text(value, left ? x : far, y, size, side, color, 700);
    this.text(unit, left ? far : x, y + size * 0.17, small, side, DIM);
  }

  /** 暗い板を敷いた文字。赤い警告は、夕焼けの空の上だと板がないと読めない */
  private tag(s: string, x: number, y: number, size: number, color: string) {
    const g = this.g;
    g.font = face(700, size);
    const w = g.measureText(s).width + size * 0.9, h = size * 1.45;
    g.fillStyle = PLATE;
    g.fillRect(x - w / 2, y - h / 2, w, h);
    this.text(s, x, y, size, 'center', color, 700);
  }

  private line(pts: number[], color = MAIN, width = 1.6) {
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

  private circle(x: number, y: number, r: number, color = MAIN, width = 1.6) {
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
  private arc(x: number, y: number, side: 1 | -1, k: number, color: string, u: number, width: number) {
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

  private project(p: Vector3, cam: PerspectiveCamera) {
    this.v.copy(p).applyMatrix4(cam.matrixWorldInverse);
    const behind = this.v.z > -0.1;
    const { x: vx, y: vy } = this.v;
    this.v.applyMatrix4(cam.projectionMatrix);
    return { x: (this.v.x * 0.5 + 0.5) * this.w, y: (-this.v.y * 0.5 + 0.5) * this.h, behind, vx, vy };
  }

  clear() {
    this.fit();
  }

  draw(s: FlightSession, cam: PerspectiveCamera, info: { best: number | null; warn: boolean; touch: boolean; lefty: boolean; time: number; grab: boolean }) {
    this.fit();
    cam.updateMatrixWorld();
    const c = s.craft, { w, h, mid } = this;
    this.tmp.set(0, 0, -1).applyMatrix4(cam.projectionMatrix);
    mid.x = (this.tmp.x * 0.5 + 0.5) * w;
    mid.y = (-this.tmp.y * 0.5 + 0.5) * h;
    const small = Math.min(w, h) < 520;
    const u = small ? 0.8 : clamp(h / 860, 0.85, 1.25);
    const kt = Math.round(c.speed * 1.944), ft = Math.max(0, Math.round((c.pos.y * 3.281) / 10) * 10);

    // --- 機首と進行方向 ---
    // 空中戦では、敵と同じ距離での着弾位置を示す(カメラが機体の後ろ上にあるぶんのずれをなくす)
    const duel = s.duel?.active ? s.duel : null;
    const foeDist = duel && !duel.down ? duel.enemy.viewPos.distanceTo(s.viewPos) : Infinity, reach = clamp(foeDist, 40, 900);
    // 機銃の間合いでは、照準の十字だけを大きく出す(drawDuel)。進行方向の印は紛らわしいので隠す
    const gunning = !!duel && duel.dying < 0 && foeDist < duel.player.sight.range * 1.15;
    const nose = this.project(this.tmp.set(0, 0, -reach).applyQuaternion(s.viewQuat).add(s.viewPos), cam);
    if (!nose.behind && !gunning) this.line([nose.x - 12 * u, nose.y, nose.x - 4 * u, nose.y, nose.x + 4 * u, nose.y, nose.x + 12 * u, nose.y, nose.x, nose.y - 9 * u, nose.x, nose.y - 4 * u]);
    const vp = this.project(this.tmp.copy(s.viewPos).addScaledVector(c.vel, 900 / Math.max(1, c.speed)), cam);
    if (!vp.behind && !gunning) {
      this.circle(vp.x, vp.y, 5 * u, DIM);
      this.line([vp.x - 13 * u, vp.y, vp.x - 5 * u, vp.y, vp.x + 5 * u, vp.y, vp.x + 13 * u, vp.y, vp.x, vp.y - 10 * u, vp.x, vp.y - 5 * u], DIM);
    }

    if (s.pointer.active) this.pointed(s, cam, nose, reach, u);
    if (info.grab) this.tag('クリックすると、マウスで操縦できる', w / 2, h * 0.8, 18 * u, MAIN);

    // --- 水平儀 ---
    if (!nose.behind && !small) {
      for (let deg = -60; deg <= 60; deg += 10) {
        const el = (deg * Math.PI) / 180;
        if (Math.abs(el - c.pitch) > 0.3) continue;
        const hd = c.heading;
        this.tmp.set(Math.sin(hd) * Math.cos(el), Math.sin(el), -Math.cos(hd) * Math.cos(el));
        const a = this.project(this.tmp.clone().multiplyScalar(4000).add(cam.position), cam);
        if (a.behind) continue;
        const b = this.project(this.tmp.multiplyScalar(4000).add(cam.position).addScaledVector(this.side.set(Math.cos(hd), 0, Math.sin(hd)), 100), cam);
        const len = Math.hypot(b.x - a.x, b.y - a.y) || 1, dx = (b.x - a.x) / len, dy = (b.y - a.y) / len;
        const i = 84 * u, o = (deg === 0 ? 150 : 118) * u;
        this.line([a.x + dx * i, a.y + dy * i, a.x + dx * o, a.y + dy * o, a.x - dx * i, a.y - dy * i, a.x - dx * o, a.y - dy * o], DIM, 1.2);
        if (deg) this.text(String(deg), a.x + dx * (o + 14 * u), a.y + dy * (o + 14 * u), 13 * u, 'center', DIM, 500);
      }
    }

    // --- 速度と高度 ---
    // 横向きのスマホでは、左右の端を操作に使うので、速度と高度を、照準の横の操縦桿の側にまとめる
    const wide = small && w > h && info.touch;
    /** 左右の端。切り欠きを避ける */
    const tx = Math.max(small ? 14 : 30, this.left), rx = w - Math.max(small ? 14 : 30, this.right);
    const cy = wide ? Math.max(h * 0.38, 124) : small ? (info.touch ? mid.y - 60 : h * 0.36) : h * 0.5, sx = wide ? w * 0.5 - 210 : small ? tx : Math.max(tx, w * 0.5 - 440 * u);
    const ax = small ? rx : w - sx, alt = ft.toLocaleString('en-US'), sky = info.warn ? WARN : MAIN;
    this.nums.length = 0;
    if (small && info.touch && !wide) this.nums.push({ x: sx + 34, y: cy, r: 56 }, { x: ax - 34, y: cy, r: 56 });
    if (wide) {
      const side = info.lefty ? 'right' : 'left', x = info.lefty ? w - sx : sx;
      this.pair(String(kt), 'kt', x, cy, 46 * u, side, MAIN);
      this.pair(alt, 'ft', x, cy + 64 * u, 28 * u, side, sky);
      this.text(`M ${(c.speed / MACH).toFixed(2)}`, x, cy - 34 * u, 20 * u, side, c.speed > MACH ? MARK : DIM);
      this.text(`${c.g.toFixed(1)} G`, x, cy + 36 * u, 20 * u, side, c.g > 8.5 ? WARN : MAIN);
    } else {
      this.pair(String(kt), 'kt', sx, cy, 46 * u, 'left', MAIN);
      this.text(alt, ax, cy, 46 * u, 'right', sky, 700);
      this.text('ft', ax, cy + 32 * u, 16 * u, 'right', DIM);
      this.text(`M ${(c.speed / MACH).toFixed(2)}`, sx, cy - 34 * u, 20 * u, 'left', c.speed > MACH ? MARK : DIM);
      this.text(`${c.g.toFixed(1)} G`, sx, cy + 36 * u, 20 * u, 'left', c.g > 8.5 ? WARN : MAIN);
    }

    // --- アフターバーナー残量(スマホでは、加速のボタンの輪で見せる) ---
    if (!info.touch) {
      const by = cy + 58 * u, bw = 112 * u;
      this.bar(sx, by, bw, 7 * u, c.ab, c.boosting ? '#ff9d3c' : c.ab < 0.2 ? WARN : MAIN);
      this.text('AB', sx + bw + 8 * u, by + 4 * u, 14 * u, 'left', DIM);
    }

    // --- 方位 ---
    const hy = small ? 22 : 34, span = Math.min(w * 0.4, 420 * u), deg = ((c.heading * 180) / Math.PI + 360) % 360;
    if (!small) {
      for (let k = -40; k <= 40; k += 5) {
        const d = Math.round(deg / 5) * 5 + k, off = d - deg;
        const x = w / 2 + (off / 40) * (span / 2);
        if (Math.abs(off) > 40) continue;
        const major = ((d % 30) + 30) % 30 === 0;
        this.line([x, hy + 12 * u, x, hy + (major ? 20 : 16) * u], DIM, 1.2);
        if (major) {
          const n = ((d % 360) + 360) % 360;
          this.text(({ 0: 'N', 90: 'E', 180: 'S', 270: 'W' } as Record<number, string>)[n] ?? String(n / 10).padStart(2, '0'), x, hy, 16 * u, 'center', DIM);
        }
      }
      this.line([w / 2, hy + 24 * u, w / 2 - 5 * u, hy + 31 * u, w / 2, hy + 24 * u, w / 2 + 5 * u, hy + 31 * u]);
    }

    const co = s.course;
    const ty = small ? 24 : 36;
    if (s.duel) this.drawDuel(s, s.duel, cam, { ...info, u, small, wide, tx, ty, nose });
    // --- コース ---
    if (co.gates.length) {
    this.text(`ゲート ${co.next} / ${co.gates.length}`, tx, ty, 19 * u, 'left', MAIN);
    const mm = `${Math.floor(co.time / 60)}:${(co.time % 60).toFixed(1).padStart(4, '0')}`;
    this.text(mm, tx, ty + 31 * u, 34 * u, 'left', co.time > s.stage.par && !co.completed ? WARN : MAIN, 700);
    this.text(`目標 ${s.stage.par}秒${info.best ? `   自己ベスト ${info.best.toFixed(1)}秒` : ''}`, tx, ty + 58 * u, 15 * u, 'left', DIM);
    }

    // --- 消耗品 ---
    if (!info.touch) {
      this.text(`発煙剤 ×${s.supplies.smoke}   [1]`, rx, h - 58 * u, 17 * u, 'right', s.smokeTime > 0 ? MARK : s.supplies.smoke ? MAIN : DIM);
      this.text(`ブースター ×${s.supplies.booster}   [2]`, rx, h - 32 * u, 17 * u, 'right', s.supplies.booster ? MAIN : DIM);
    }

    // --- 次のゲートの目印 ---
    const gt = co.target;
    if (gt) {
      const d = gt.pos.distanceTo(c.pos);
      const p = this.project(gt.pos, cam);
      const mx = small ? 40 : 90, my = small ? 60 : 96;
      const inside = !p.behind && p.x > mx && p.x < w - mx && p.y > my && p.y < h - my;
      const label = d >= 1000 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d / 10) * 10} m`;
      if (inside) {
        if (d > 420) {
          const r = 13 * u;
          this.line([p.x - r, p.y - r * 0.4, p.x - r, p.y - r, p.x - r, p.y - r, p.x - r * 0.4, p.y - r, p.x + r, p.y - r * 0.4, p.x + r, p.y - r, p.x + r, p.y - r, p.x + r * 0.4, p.y - r,
            p.x - r, p.y + r * 0.4, p.x - r, p.y + r, p.x - r, p.y + r, p.x - r * 0.4, p.y + r, p.x + r, p.y + r * 0.4, p.x + r, p.y + r, p.x + r, p.y + r, p.x + r * 0.4, p.y + r], MARK, 2);
        }
        this.text(label, p.x, p.y + (d > 420 ? 28 : 0) * u, 17 * u, 'center', MARK);
      } else {
        this.arrow(p, label, MARK, u);
      }
    }
    if (info.warn && Math.floor(info.time * 5) % 2 === 0) this.tag('引き起こせ', w / 2, info.touch && h > w ? mid.y + 90 : h * 0.68, 32 * u, WARN);
  }

  /** 画面の外にあるものの方向を矢印で示す */
  private arrow(p: { vx: number; vy: number }, label: string, color: string, u: number, k = 0.36, lock?: { k: number; tag: string }) {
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

  /** マウスで指した向き。機首がここへ向かって動くので、離れている間は線でつなぐ */
  private pointed(s: FlightSession, cam: PerspectiveCamera, nose: { x: number; y: number; behind: boolean }, reach: number, u: number) {
    const g = this.g, { w, h } = this, p = this.project(this.tmp.copy(s.pointer.dir).multiplyScalar(reach).add(s.viewPos), cam);
    const pad = 26 * u;
    // 画面の外を指しているときは、その方向の端に出す
    if (p.behind || p.x < pad || p.x > w - pad || p.y < pad || p.y > h - pad) {
      const a = Math.atan2(-p.vy, p.vx), k = Math.min((w / 2 - pad) / Math.max(1e-3, Math.abs(Math.cos(a))), (h / 2 - pad) / Math.max(1e-3, Math.abs(Math.sin(a))));
      p.x = w / 2 + Math.cos(a) * k;
      p.y = h / 2 + Math.sin(a) * k;
    }
    const dx = p.x - nose.x, dy = p.y - nose.y, l = Math.hypot(dx, dy);
    if (nose.behind || l < 9 * u) return;
    const from = 24 * u, to = l - 9 * u;
    if (to > from) this.line([nose.x + (dx / l) * from, nose.y + (dy / l) * from, nose.x + (dx / l) * to, nose.y + (dy / l) * to], 'rgba(236,255,244,.5)', 1.2);
    this.circle(p.x, p.y, 7 * u, MAIN, 1.8);
    g.fillStyle = MAIN;
    g.beginPath();
    g.arc(p.x, p.y, 2 * u, 0, 7);
    g.fill();
  }

  /**
   * 機銃の照準。FPS と同じ十字で、撃ち続けて砲身が熱くなるほど開く。敵に当たる向きなら黄色、過熱すると赤になる。
   * beam は、閃光砲を使う間の光線の太さ(px)。機銃の間は 0
   */
  private crosshair(x: number, y: number, u: number, gun: { x: number; y: number; r: number; on: boolean } | null, d: Duel, beam: number) {
    const { heat, overheated, gun: spec } = d.player, grip = d.aim.grip, g = this.g;
    // 焼入れ弾は熱いほど強いので、過熱するまでは危険の色にしない
    const danger = !beam && (overheated || (heat > 0.85 && !spec.temper));
    const c = danger ? WARN : gun?.on ? MARK : MAIN, a = beam ? beam + 3 * u : (6 + heat * 9) * u, b = a + 10 * u;
    if (beam) this.circle(x, y, beam, c, 2);
    // 補助が効いている間は、照準から丸まで線でつなぐ
    if (gun && grip > 0.25 && !gun.on) {
      const dx = gun.x - x, dy = gun.y - y, l = Math.hypot(dx, dy) || 1, from = b + 3 * u, to = l - gun.r;
      if (to > from) this.line([x + (dx / l) * from, y + (dy / l) * from, x + (dx / l) * to, y + (dy / l) * to], 'rgba(255,210,31,.8)', 2);
    }
    this.line([x - b, y, x - a, y, x + a, y, x + b, y, x, y - b, x, y - a, x, y + a, x, y + b], c, 2.2);
    g.fillStyle = c;
    g.beginPath();
    g.arc(x, y, 1.8 * u, 0, 7);
    g.fill();
    if (this.hitT > 0) {
      const p = 9 * u, q = 20 * u;
      this.line([x - q, y - q, x - p, y - p, x + q, y - q, x + p, y - p, x - q, y + q, x - p, y + p, x + q, y + q, x + p, y + p], '#ffffff', 3);
    }
  }

  private bar(x: number, y: number, w: number, h: number, k: number, color: string) {
    const g = this.g;
    g.fillStyle = 'rgba(8,20,28,.45)';
    g.fillRect(x - 1, y - 1, w + 2, h + 2);
    g.fillStyle = color;
    g.fillRect(x, y, w * clamp(k, 0, 1), h);
  }

  /** 命中と被弾の表示時間 */
  private hitT = 0;
  private readonly hurts: { from: Vector3; t: number }[] = [];
  retarget() {
    this.pickT = 1;
  }
  hit() {
    this.hitT = 0.14;
  }
  hurt(from: Vector3) {
    this.hurts.push({ from, t: 1.1 });
    if (this.hurts.length > 6) this.hurts.shift();
  }
  /** 画面の余白を測り直すまで(秒)。スマホの向きを変えた直後は、値が遅れて決まることがある */
  private checkT = 0;
  tick(dt: number) {
    if ((this.checkT -= dt) <= 0) {
      const css = getComputedStyle(this.el);
      this.checkT = 1;
      this.left = parseFloat(css.getPropertyValue('--left')) || 0;
      this.right = parseFloat(css.getPropertyValue('--right')) || 0;
      this.pads = this.buttons();
    }
    this.hitT -= dt;
    this.glowT -= dt;
    this.pickT = Math.max(0, this.pickT - dt / 0.4);
    if (this.card && (this.card.t -= dt) <= 0) this.card = null;
    for (const x of this.hurts) x.t -= dt;
    while (this.hurts.length && this.hurts[0].t <= 0) this.hurts.shift();
  }

  /** 武器の残りと ULT。PC だけ、右下にまとめる(スマホはボタンの上に出す。touch.ts) */
  private weapons(d: Duel, x: number, u: number) {
    const me = d.player, W = 176 * u, y = (up: number) => this.h - up * u;
    this.text(`${me.overheated ? '冷却中' : this.arms.gun}   [J]`, x, y(150), 17 * u, 'right', me.overheated ? WARN : MAIN);
    this.bar(x - W, y(138), W, 5 * u, me.glow, this.heatColor(d));
    this.text(`${this.arms.missile} ×${me.missiles}   [K]`, x, y(118), 17 * u, 'right', me.missiles ? MAIN : DIM);
    // 使ったぶんの補充の進み
    if (d.reloading > 0) this.bar(x - W, y(106), W, 3 * u, d.reloading, DIM);
    this.text(`フレア ×${me.flares}   [F]`, x, y(87), 17 * u, 'right', me.flares ? MAIN : DIM);

    const v = ultView(d), name = d.ult.spec.name, g = this.g;
    if (v.state === 'ready') {
      // 押しどきは黄色い板にして、画面の隅にあっても目に入るようにする
      g.fillStyle = MARK;
      g.fillRect(x - W - 10 * u, y(216), W + 20 * u, 34 * u);
      g.fillStyle = INK;
      g.font = face(700, 21 * u);
      g.textAlign = 'right';
      g.fillText(`${d.ult.phase ? v.note : name}   [X]`, x, y(199));
    } else {
      const tail = v.left ? `残り${v.left}秒` : v.state === 'busy' ? v.note : v.state === 'far' ? `${v.note}   [X]` : '[X]';
      this.text(`${name}   ${tail}`, x, y(199), 20 * u, 'right', v.state === 'wait' ? DIM : MARK, 700);
    }
    this.bar(x - W, y(178), W, 7 * u, v.k, v.state === 'wait' ? MAIN : MARK);
  }

  /** 砲身の熱の色。焼入れ弾は熱いほど強いので、強いところを黄色で見せる */
  private heatColor(d: Duel) {
    const { glow, overheated, gun } = d.player;
    if (overheated) return WARN;
    return gun.temper ? (glow > 0.6 ? MARK : MAIN) : glow > 0.75 ? WARN : HEAT;
  }

  /**
   * 十字の左に ULT、右に砲身の熱。撃ちながらでも見えるよう、視線のそばに出す。
   * スマホではボタンの輪が受け持つので、ULT の効いている間と、熱さで強さが変わる焼入れ弾だけにする
   */
  private gauges(d: Duel, x: number, y: number, u: number, touch: boolean) {
    const v = ultView(d), me = d.player;
    if (touch ? v.state === 'busy' : v.state !== 'wait') this.arc(x, y, -1, v.k, v.state === 'far' ? DIM : v.left && v.k < 0.2 ? WARN : MARK, u, (v.state === 'busy' ? 4.5 : 2.5) * u);
    const c = this.heatColor(d), { temper } = me.gun;
    if (me.glow < 0.02 || (touch && !temper)) return;
    this.arc(x, y, 1, me.glow, c, u, 3 * u);
    if (temper) this.text(`×${me.temper.toFixed(1)}`, x + 46 * u, y - 42 * u, 16 * u, 'left', c, 700);
  }

  /** 手綱: 飛んでいるミサイルと十字を線で結び、機首で操っていることを見せる */
  private reins(d: Duel, cam: PerspectiveCamera, nose: { x: number; y: number; behind: boolean }, u: number) {
    for (const m of d.missiles) {
      if (m.side !== 'player' || m.spec.guide !== 'nose') continue;
      const p = this.project(m.pos, cam), r = 7 * u;
      if (p.behind) continue;
      if (!nose.behind) this.line([p.x, p.y, nose.x, nose.y], 'rgba(255,210,31,.55)', 1.4);
      this.line([p.x, p.y - r, p.x + r, p.y, p.x + r, p.y, p.x, p.y + r, p.x, p.y + r, p.x - r, p.y, p.x - r, p.y, p.x, p.y - r], MARK, 2);
    }
  }

  private drawDuel(s: FlightSession, d: Duel, cam: PerspectiveCamera, o: View) {
    this.cam = cam;
    const { u, small, tx, ty } = o, { w, h } = this, g = this.g;
    const me = d.player, foe = d.enemy, blink = Math.floor(o.time * 8) % 2 === 0;

    // スマホでは、お知らせやレーダーの場所を空けるため、名前と時間を1行に収める
    const tight = small && o.touch, run = s.run;
    const many = d.foes.length > 1, left = d.live.length;
    const clock = `${Math.floor(d.time / 60)}:${(d.time % 60).toFixed(1).padStart(4, '0')}`;
    this.text(`${run ? `${run.n}  ` : ''}${d.def.name}${many ? ` ×${left || 1}` : tight ? '' : `  ${d.def.rank}`}`, tx, ty, 19 * u, 'left', MAIN);
    if (run) this.tally(run, d, o);
    if (tight && run) { /* 時間の代わりに、得点を出す(tally) */ }
    else if (tight) this.text(clock, tx + 184 * u, ty, 27 * u, 'right', MAIN, 700);
    else this.text(clock, tx, ty + 31 * u, 34 * u, 'left', MAIN, 700);

    // --- 自機の耐久 ---
    const hy = ty + (tight ? 26 : 58) * u, hp = me.hp / me.maxHp;
    this.text('機体', tx, hy + 4 * u, 15 * u, 'left', DIM);
    this.bar(tx + 36 * u, hy, 118 * u, 8 * u, hp, hp < 0.35 ? WARN : MAIN);
    this.text(String(Math.ceil(me.hp)), tx + 162 * u, hy + 4 * u, 17 * u, 'left', hp < 0.35 ? WARN : MAIN);

    // --- 武器 ---
    // スマホでは、残りの数をボタンの上に出す(touch.ts)
    if (!o.touch) this.weapons(d, w - tx, u);

    // --- レーダー(機首が上) ---
    const R = (small ? 44 : 64) * u;
    const cx = o.wide ? tx + 205 * u + R : small ? tx + R : tx + R + 6, cy = o.wide ? ty - 8 + R : o.touch ? hy + 26 * u + R : h - R - 30 * u;
    g.fillStyle = 'rgba(8,20,28,.34)';
    g.beginPath();
    g.arc(cx, cy, R, 0, 7);
    g.fill();
    this.circle(cx, cy, R, DIM, 1.2);
    this.circle(cx, cy, R / 2, 'rgba(236,255,244,.32)', 1);
    this.line([cx, cy - 5 * u, cx, cy + 4 * u, cx - 5 * u, cy + 1 * u, cx + 5 * u, cy + 1 * u], MAIN, 1.8);
    const hd = s.craft.heading, cs = Math.cos(hd), sn = Math.sin(hd);
    const plot = (p: Vector3) => {
      const dx = p.x - s.viewPos.x, dz = p.z - s.viewPos.z;
      const x = (dx * cs + dz * sn) / 3200, y = (-dx * sn + dz * cs) / 3200, l = Math.max(1, Math.hypot(x, y));
      return { x: cx + (x / l) * R, y: cy + (y / l) * R };
    };
    for (const m of d.missiles) {
      const p = plot(m.pos);
      g.fillStyle = m.side === 'enemy' ? WARN : MAIN;
      g.fillRect(p.x - 2, p.y - 2, 4, 4);
    }
    // 大技の予告が始まったら、名乗りより予告を見せる
    if (this.card && !d.foeUlt?.phase) this.banner(this.card, o);
    if (!d.active || d.down) return;
    if (d.foeUlt) this.boss(d, o);
    /** 後ろを取っている敵。狙っていない敵なら、赤で知らせる */
    const six = d.onSix, other = six && six !== d.focus ? six : null;
    // 狙っている敵は、ほかの敵の印に隠れないよう、最後に描く
    for (const x of [...d.foes.filter((v) => v !== d.focus && v.alive), d.focus]) {
      const f = x.fighter, main = x === d.focus, z = (main ? 1 : 0.8) * u;
      if (f.hidden || x.down) continue;
      const p = plot(f.viewPos);
      g.save();
      g.translate(p.x, p.y);
      g.rotate(f.craft.heading - hd);
      g.fillStyle = main ? MARK : x === other ? WARN : MAIN;
      g.beginPath();
      g.moveTo(0, -7 * z);
      g.lineTo(5 * z, 5 * z);
      g.lineTo(0, 2.5 * z);
      g.lineTo(-5 * z, 5 * z);
      g.fill();
      g.restore();
    }
    if (many) this.others(d, s, cam, o, other);

    // --- 敵の枠 ---
    const dist = foe.viewPos.distanceTo(s.viewPos);
    const label = dist >= 1000 ? `${(dist / 1000).toFixed(1)} km` : `${Math.round(dist / 10) * 10} m`;
    const p = this.project(foe.viewPos, cam);
    const px = p.x, py = p.y;
    const seen = (this.seen = foe.hidden || !p.behind && px > 30 && px < w - 30 && py > 40 && py < h - 40);
    const guide = me.missile.guide, locked = me.lock >= 1 && me.missiles > 0 && guide !== 'nose', open = d.pilot.mode === 'rest';
    // 当たる見込みのある間合いでだけ、撃つよう促す
    const cue = missileCue(d), fire = guide === 'nose' ? '撃てる' : '捕捉', call = cue ? { ok: o.touch ? fire : `${fire} [K]`, far: '遠い', near: '近い' }[cue] : '';
    /** 敵の動きが止まる、鈍るもの。攻めどきなので、いちばん強いものを1つだけ出す */
    const chance = foe.shocked > 0 ? '麻痺' : foe.dazed > 0 ? 'ひるみ' : open ? '好機' : '', state = chance || (foe.jam > 0.03 ? `鈍り ${Math.round(foe.jam * 100)}%` : '');
    const focal = h / 2 / Math.tan((cam.fov * Math.PI) / 360);
    // 機銃の照準。丸の大きさは、弾が当たる範囲そのもの。中に機首が入れば当たる
    let gun: { x: number; y: number; r: number; on: boolean } | null = null;
    const aiming = d.dying < 0 && !foe.hidden && dist < me.sight.range * 1.15 && !d.ult.flying;
    if (aiming) {
      leadPoint(me, foe, this.tmp).sub(foe.craft.pos).add(foe.viewPos);
      const l = this.project(this.tmp, cam), reach = d.tolerance(dist);
      const off = this.tmp.sub(s.viewPos).angleTo(this.side.set(0, 0, -1).applyQuaternion(s.viewQuat));
      if (!l.behind && l.x > 0 && l.x < w && l.y > 0 && l.y < h) gun = { x: l.x, y: l.y, r: Math.max(7 * u, Math.tan(reach) * focal), on: off < reach && dist < me.sight.range };
    }
    // 残り火は、狙っている敵とは別の、後ろの敵を捕捉していることがある
    const rear = guide === 'rear' && me.missiles > 0 && me.lock > 0.04 ? { k: me.lock, tag: call } : undefined, apart = d.mark !== d.focus;
    if (rear && apart) this.arrow(this.project(d.mark.fighter.viewPos, cam), '', WARN, u, 0.36, rear);
    if (foe.hidden) { /* 姿を消したボス: 枠も矢印も出さない */ }
    else if (seen && d.dying < 0) {
      const r = clamp((11 / dist) * focal, 15 * u, 120), c = locked ? WARN : MAIN, k = r * 0.42;
      // 照準に入ったら、枠を消して敵機そのものを見せる
      if (!gun?.on) this.line([px - r, py - r + k, px - r, py - r, px - r, py - r, px - r + k, py - r, px + r, py - r + k, px + r, py - r, px + r, py - r, px + r - k, py - r,
        px - r, py + r - k, px - r, py + r, px - r, py + r, px - r + k, py + r, px + r, py + r - k, px + r, py + r, px + r, py + r, px + r - k, py + r], c, locked ? 2.6 : 1.8);
      // 文字は、照準の丸と重ならないところまで上下に逃がす
      const k2 = gun ? 1 - smoothstep(gun.r + 10 * u, gun.r + 70 * u, Math.abs(gun.x - px)) : 0;
      const hi = lerp(py - r, Math.min(py - r, gun ? gun.y - gun.r : 0), k2), lo = lerp(py + r, Math.max(py + r, gun ? gun.y + gun.r : 0), k2);
      this.text(label, px, lo + 14 * u, 17 * u, 'center', MAIN);
      this.bar(px - 26 * u, lo + 25 * u, 52 * u, 4 * u, foe.hp / foe.maxHp, foe.hp / foe.maxHp < 0.35 ? WARN : MAIN);
      if (this.pickT > 0) {
        // 狙う敵が替わった: 四角が外から寄ってくる
        const q = r * (1 + this.pickT ** 2 * 3);
        g.globalAlpha = 1 - this.pickT * 0.6;
        this.line([px - q, py - q, px + q, py - q, px + q, py - q, px + q, py + q, px + q, py + q, px - q, py + q, px - q, py + q, px - q, py - q], MARK, 2);
        g.globalAlpha = 1;
      }
      if (call && !apart) this.tag(call, px, hi - 17 * u, 17 * u, cue === 'ok' && locked ? WARN : MAIN);
      if (state) this.tag(state, px, hi - (call ? 45 : 17) * u, 17 * u, chance ? MARK : MAIN);
      // 捕捉中のひし形が、枠へ寄っていく
      if (me.lock > 0.04 && me.lock < 1 && me.missiles > 0 && !gun?.on) {
        const q = r * (1 + (1 - me.lock) * 2.2);
        this.line([px, py - q, px + q, py, px + q, py, px, py + q, px, py + q, px - q, py, px - q, py, px, py - q], 'rgba(255,106,77,.9)', 1.6);
      }
    } else if (d.dying < 0) this.arrow(p, label, chance || (many && this.pickT > 0) ? MARK : MAIN, u, 0.36, apart ? undefined : rear);

    if (gun) {
      const c = gun.on ? MARK : MAIN;
      if (seen) this.line([px, py, gun.x, gun.y], 'rgba(236,255,244,.35)', 1);
      this.circle(gun.x, gun.y, gun.r, c, gun.on ? 3 : 2);
      if (!gun.on) this.circle(gun.x, gun.y, 1.5 * u, c, 2);
    }
    if (aiming && !o.nose.behind) this.crosshair(o.nose.x, o.nose.y, u, gun, d, me.sight === me.gun ? 0 : Math.max(5 * u, (me.sight.size / dist) * focal));
    if (d.dying < 0 && !o.nose.behind) this.gauges(d, o.nose.x, o.nose.y, u, o.touch);
    this.reins(d, cam, o.nose, u);
    // --- 捕捉できる範囲(正面で捕捉するミサイルだけ) ---
    if (!o.nose.behind && me.missiles > 0 && !small && !guide) {
      const r = Math.tan(me.missile.cone) * focal;
      g.setLineDash([3, 10]);
      g.strokeStyle = 'rgba(236,255,244,.5)';
      g.lineWidth = 1.6;
      g.beginPath();
      g.arc(o.nose.x, o.nose.y, r, 0, 7);
      g.stroke();
      g.setLineDash([]);
    }

    // --- 危険 ---
    const inc = d.incoming('player'), omen = d.foeUlt;
    // 縦向きのスマホでは、照準のすぐ上の、レーダーと高度の間に出す
    const top = o.wide ? 0.13 * h : small ? this.mid.y - 120 : 0.17 * h;
    if (omen && this.warns(omen, d)) this.omen(omen, d, s, top, o);
    else if (inc) {
      // 曲がり始めると左右の見え方が変わるので、避けどきに入ったら向きを固定する
      if (this.dodge.ref !== inc.ref || inc.time > DODGE.from) this.dodge = { ref: inc.ref, turn: inc.turn };
      const right = this.dodge.turn > 0, way = right ? '右' : '左', now = inc.time < DODGE.from && inc.time > DODGE.to;
      // 縦向きのスマホでは、左右の速度と高度に重ならない幅にする
      const pw = Math.min((s.pointer.active ? 440 : 330) * u, w - (small && !o.wide ? 190 : 20));
      g.fillStyle = PLATE;
      g.fillRect(w / 2 - pw / 2, top - 20 * u, pw, (now && me.flares ? 114 : 92) * u);
      if (blink || now) this.text('ミサイル接近', w / 2, top, 26 * u, 'center', WARN, 700);

      // 届くまでの時間の帯。印が右へ進み、黄色のところが避けどき
      const gw = Math.min(260 * u, pw - 24), gx = w / 2 - gw / 2, gy = top + 21 * u, gh = 9 * u;
      const at = (t: number) => gx + gw * (1 - clamp(t / 3, 0, 1));
      this.bar(gx, gy, gw, gh, 1, 'rgba(236,255,244,.3)');
      g.fillStyle = now ? MARK : 'rgba(255,210,31,.62)';
      g.fillRect(at(DODGE.from), gy, at(DODGE.to) - at(DODGE.from), gh);
      const mx = at(inc.time);
      this.line([mx, gy - 5 * u, mx, gy + gh + 5 * u], WARN, 4 * u);

      const hint = (k: string) => (o.touch ? '' : ` [${k}]`);
      if (now) this.text(`今、${way}へ急旋回${s.pointer.active ? hint(`マウスを大きく${way}へ`) : s.craft.assist ? hint(`${right ? 'D' : 'A'} + Space`) : ''}`, w / 2, top + 52 * u, 25 * u, 'center', MARK, 700);
      if (now && me.flares) this.text(`またはフレア${hint('F')}`, w / 2, top + 78 * u, 17 * u, 'center', MAIN);
      if (inc.time >= DODGE.from) this.text(`引きつけて、${way}へ急旋回`, w / 2, top + 52 * u, Math.min(20 * u, pw / 12), 'center', MAIN);
      else if (!now && me.flares) this.text(`フレア${hint('F')}`, w / 2, top + 52 * u, 25 * u, 'center', MARK, 700);

      const m = this.project(inc.pos, cam);
      if (m.behind || m.x < 0 || m.x > w || m.y < 0 || m.y > h) this.arrow(m, '', WARN, u * 1.15, 0.29);
      else this.circle(m.x, m.y, 13 * u, WARN, 2.4);
    } else {
      const locking = d.live.some(({ fighter: f }) => f.lock > 0.35 && f.missiles > 0);
      if (me.hidden) this.tag('敵から見えていない', w / 2, top, 21 * u, MAIN);
      else if (foe.hidden) this.tag('敵が姿を消している', w / 2, top, 21 * u, WARN);
      else if (six) this.tag(other ? '別の敵が後ろにいる' : '後ろを取られている', w / 2, top, 23 * u, WARN);
      else if (locking && blink) this.tag('捕捉されている', w / 2, top, 23 * u, WARN);
      else if (d.missiles.some((m) => m.side === 'player' && m.spec.guide === 'nose')) this.tag('機首で操る', w / 2, top, 21 * u, MAIN);
    }

    // --- 撃たれた方向 ---
    for (const x of this.hurts) {
      const q = this.project(x.from, cam), a = Math.atan2(-q.vy, q.vx), R2 = Math.min(w, h) * 0.24;
      g.strokeStyle = `rgba(255,86,60,${Math.min(1, x.t) * 0.9})`;
      g.lineWidth = 7 * u;
      g.lineCap = 'butt';
      g.beginPath();
      g.arc(this.mid.x, this.mid.y, R2, a - 0.24, a + 0.24);
      g.stroke();
    }
  }
  /** 狙っていない敵。画面の中では細い角、外では小さな矢印で、いる方向だけを示す */
  private others(d: Duel, s: FlightSession, cam: PerspectiveCamera, o: View, six: Foe | null) {
    const { u } = o, { w, h } = this, focal = h / 2 / Math.tan((cam.fov * Math.PI) / 360);
    // 固まって飛んでいるときに文字が重ならないよう、近くにほかの敵がいれば、距離は省く
    const shown = d.dying < 0 && !d.enemy.hidden ? [this.project(d.enemy.viewPos, cam)] : [];
    for (const x of d.foes) {
      const f = x.fighter;
      if (x === d.focus || !x.alive || f.hidden) continue;
      const p = this.project(f.viewPos, cam), dist = f.viewPos.distanceTo(s.viewPos), c = x === six ? WARN : DIM;
      if (p.behind || p.x < 20 || p.x > w - 20 || p.y < 30 || p.y > h - 30) {
        this.arrow(p, '', c, u * (x === six ? 0.95 : 0.7), 0.3);
        continue;
      }
      const r = clamp((10 / dist) * focal, 10 * u, 90), k = r * 0.5;
      this.line([p.x - r, p.y + r - k, p.x - r, p.y + r, p.x - r, p.y + r, p.x - r + k, p.y + r, p.x + r, p.y - r + k, p.x + r, p.y - r, p.x + r, p.y - r, p.x + r - k, p.y - r], c, 1.4);
      if (shown.some((q) => !q.behind && Math.abs(q.x - p.x) < 78 * u && Math.abs(q.y - p.y) < 62 * u)) continue;
      shown.push(p);
      this.text(dist >= 1000 ? `${(dist / 1000).toFixed(1)} km` : `${Math.round(dist / 10) * 10} m`, p.x, p.y + r + 11 * u, 14 * u, 'center', c);
    }
  }

  /** 連戦で1機倒した */
  award() {
    this.glowT = 1.2;
  }
  /** ボスの名乗り */
  announce(title: string, sub: string) {
    this.card = { title, sub, t: 3 };
  }

  /** 得点と倍率。スマホの縦では1行目と2行目の右、横では耐久の下、PC では右上 */
  private tally(run: Gauntlet, d: Duel, o: View) {
    const { u, tx, ty } = o, tight = o.small && o.touch, up = this.glowT > 0;
    this.score += (run.score - this.score) * 0.14;
    if (Math.abs(run.score - this.score) < 6) this.score = run.score;
    const pts = Math.round(this.score / 10) * 10, score = pts.toLocaleString('en-US'), k = run.shown(d), mult = `×${k.toFixed(2)}`;
    // 傷ついて下がっている間は赤、上がった直後は黄色
    const c = up ? MARK : k < run.mult - 0.005 ? WARN : MAIN;
    if (!tight) {
      const x = this.w - tx;
      this.text(score, x, ty + 12 * u, 38 * u, 'right', up ? MARK : MAIN, 700);
      this.text(mult, x, ty + 44 * u, 22 * u, 'right', c, 700);
    } else if (o.wide) {
      this.text(score, tx, ty + 50 * u, 25 * u, 'left', up ? MARK : MAIN, 700);
      this.text(mult, tx + 184 * u, ty + 50 * u, 19 * u, 'right', c, 700);
    } else {
      const x = Math.min(this.w - 122, tx + 300 * u);
      this.text(score, x, ty, 25 * u, 'right', up ? MARK : MAIN, 700);
      this.text(mult, x, ty + 30 * u, 19 * u, 'right', c, 700);
    }
  }

  private banner(b: { title: string; sub: string; t: number }, o: View) {
    const g = this.g, { u } = o, y = this.h * (o.wide ? 0.3 : 0.32), W = o.wide ? Math.min(360, this.w - 480) : this.w, x = this.w / 2 - W / 2, k = Math.min(1, b.t / 0.4, (3 - b.t) / 0.2);
    g.save();
    g.globalAlpha = Math.max(0, k);
    g.fillStyle = PLATE;
    g.fillRect(x, y - 44 * u, W, 92 * u);
    g.fillStyle = WARN;
    g.fillRect(x, y - 44 * u, W, 3);
    g.fillRect(x, y + 48 * u - 3, W, 3);
    this.text(b.title, this.w / 2, y - 8 * u, 40 * u, 'center', MAIN, 700);
    this.text(b.sub, this.w / 2, y + 28 * u, 18 * u, 'center', MARK, 600);
    g.restore();
  }

  /** ボスの耐久。スマホでは画面の上端いっぱいの細い帯、PC では方位の下 */
  private boss(d: Duel, o: View) {
    const { fighter: b, def } = d.boss, k = b.hp / b.maxHp, { u } = o;
    if (o.small && o.touch) {
      const x = Math.max(6, this.left), W = this.w - x - Math.max(6, this.right);
      this.bar(x, 3, W, 5, k, WARN);
      return;
    }
    const W = Math.min(520 * u, this.w * 0.4);
    this.bar(this.w / 2 - W / 2, 74 * u, W, 8 * u, k, WARN);
    this.text(def.name, this.w / 2, 96 * u, 17 * u, 'center', MAIN);
  }

  /** 大技の予告を出す間か。撃ち終わるか、避ける必要がなくなるまで */
  private warns(f: FoeUlt, d: Duel) {
    if (d.player.immune || d.player.hidden) return false;
    return f.phase === 'charge' || (f.phase === 'active' && (f.spec.kind === 'laser' || (f.spec.kind === 'bird' && f.uses > 0)));
  }

  /** 大技の予告。溜まり具合の帯と、避け方。避けどきになったら、曲がる向きを出す */
  private omen(f: FoeUlt, d: Duel, s: FlightSession, top: number, o: View) {
    const g = this.g, { u } = o, { w } = this, { kind, name, hint } = f.spec, active = f.phase === 'active';
    const pw = Math.min(340 * u, w - (o.small && !o.wide ? 190 : 20)), gw = Math.min(260 * u, pw - 24);
    const now = { laser: active || f.omen > 0.35, bird: active && f.eta(d) < 1.35, blink: f.omen > 0.5, barrage: false, stealth: false }[kind as 'laser'] ?? false;
    // 曲がり始めると左右が入れ替わって見えるので、避けどきに入ったら向きを固定する
    if (!now || this.dodge.ref !== f) this.dodge = { ref: f, turn: f.dodge(d) };
    if (!now) this.dodge.ref = null;
    const right = this.dodge.turn > 0;
    g.fillStyle = PLATE;
    g.fillRect(w / 2 - pw / 2, top - 20 * u, pw, 92 * u);
    this.text(active ? name : `${name}が来る`, w / 2, top, Math.min(26 * u, pw / 7.5), 'center', WARN, 700);
    this.bar(w / 2 - gw / 2, top + 21 * u, gw, 9 * u, active ? 1 : f.omen, now ? MARK : WARN);
    const key = o.touch ? '' : s.pointer.active ? ` [マウスを大きく${right ? '右' : '左'}へ]` : s.craft.assist ? ` [${right ? 'D' : 'A'} + Space]` : '';
    if (now) this.text(`今、${right ? '右' : '左'}へ急旋回${key}`, w / 2, top + 52 * u, Math.min(25 * u, pw / (8 + key.length * 0.55)), 'center', MARK, 700);
    else this.text(hint, w / 2, top + 52 * u, Math.min(19 * u, (pw - 16) / hint.length), 'center', MAIN);
    // ボスのいる方向
    const p = this.project(f.foe.fighter.viewPos, this.cam!);
    if (p.behind || p.x < 0 || p.x > w || p.y < 0 || p.y > this.h) this.arrow(p, '', WARN, u * 1.15, 0.29);
  }
  private cam: PerspectiveCamera | null = null;

  /** 対処中のミサイルと、画面に出している回避の向き */
  private dodge: { ref: object | null; turn: number } = { ref: null, turn: 1 };
  private readonly tmp = new Vector3();
  private readonly side = new Vector3();
}
