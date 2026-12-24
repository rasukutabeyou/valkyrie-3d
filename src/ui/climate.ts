import { rng, smoothstep } from '../sim/noise';
import type { Climate } from '../sim/climate';
import { h } from './dom';
import { DIM, HEAT, MAIN, MARK, WARN, type Paint } from './paint';

const ICE = '#a8e6ff';
/** 帯に添える言葉を出す強さ */
const HIGH = 0.55;

/** 計器の1行が占める高さ。穏やかな空域では 0 */
export const rowOf = (c: Climate, u: number) => (c.id === 'calm' ? 0 : 17 * u);
/** 計器の1行。帯は、付いた氷か、受けている熱。雲と逆光は、効いているときだけ言葉で出す */
export function climateRow(p: Paint, c: Climate, x: number, y: number, u: number, blink: boolean, short = false) {
  const say = (name: string, note: string, color: string) => {
    p.text(name, x, y + 4 * u, 15 * u, 'left', color);
    if (!short) p.text(note, x + (name.length + 0.6) * 15 * u, y + 4 * u, 15 * u, 'left', MAIN);
  };
  if (c.id === 'frost' || c.id === 'heat') {
    const ice = c.id === 'frost', hot = c.level > HIGH, color = ice ? ICE : c.level > 0.85 ? WARN : HEAT;
    p.text(ice ? '氷' : '熱', x, y + 4 * u, 15 * u, 'left', hot ? color : DIM);
    p.bar(x + 36 * u, y, 118 * u, 6 * u, c.level, hot && blink && ice ? '#ffffff' : color);
    if (hot && !short) p.text(ice ? '加速で溶ける' : '高く飛ぶ', x + 162 * u, y + 4 * u, 14 * u, 'left', color);
  } else if (c.id === 'cloud' && c.level > 0.5) say('雲の中', '捕捉されない', MARK);
  else if (c.id === 'glare' && c.level > 0.5) say('太陽を背に', '敵の捕捉が遅い', MARK);
  else if (c.id === 'glare' && c.blind > 0.5) say('逆光', '捕捉が遅い', HEAT);
}

/** 画面の縁に付く氷。隅から枝分かれしながら伸びる結晶を、一度だけ描いておく */
function frostArt() {
  const c = document.createElement('canvas'), W = (c.width = Math.round(innerWidth / 1.5)), H = (c.height = Math.round(innerHeight / 1.5)), g = c.getContext('2d')!, r = rng(5), deep = Math.min(W, H) * 0.3;
  for (const [x0, y0, x1, y1] of [[0, 0, deep, 0], [W, 0, W - deep, 0], [0, 0, 0, deep], [0, H, 0, H - deep]]) {
    const v = g.createLinearGradient(x0, y0, x1, y1);
    v.addColorStop(0, 'rgba(206,238,255,.42)');
    v.addColorStop(0.45, 'rgba(206,238,255,.1)');
    v.addColorStop(1, 'rgba(206,238,255,0)');
    g.fillStyle = v;
    g.fillRect(0, 0, W, H);
  }
  g.lineCap = 'round';
  const grow = (x: number, y: number, a: number, len: number, w: number) => {
    const n = Math.max(3, Math.round(len / 5));
    for (let i = 0; i < n; i++) {
      const s = len / n, x2 = x + Math.cos(a) * s, y2 = y + Math.sin(a) * s, k = 1 - i / n;
      g.strokeStyle = `rgba(232,249,255,${0.12 + 0.34 * k})`;
      g.lineWidth = Math.max(0.35, w * k);
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x2, y2);
      g.stroke();
      if (w > 0.6 && i > 0) for (const side of [-1, 1]) grow(x2, y2, a + side * 1.05, len * 0.34 * k, w * 0.45);
      [x, y, a] = [x2, y2, a + (r() - 0.5) * 0.16];
    }
  };
  for (let i = 0; i < 44; i++) {
    // 角に近いほど、長く伸びる
    const side = i % 4, t = r(), at = t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t), far = 0.45 + 1.1 * Math.abs(at - 0.5);
    const [x, y, a] = [[at * W, 0, Math.PI / 2], [W, at * H, Math.PI], [at * W, H, -Math.PI / 2], [0, at * H, 0]][side];
    grow(x, y, a + (r() - 0.5) * 0.9, deep * far * (0.35 + r() * 0.5), 1.5);
  }
  return c;
}

/** 画面の縁の、氷や熱の色。動かさず、濃さだけを変える */
export function climateEdge(c: Climate) {
  if (c.id !== 'frost' && c.id !== 'heat') return null;
  const el = h('div', { class: `weather ${c.id}`, attrs: { 'aria-hidden': 'true' } }, c.id === 'frost' ? frostArt() : null);
  let last = -1;
  /** k は、いまの強さ 0..1 */
  const update = (k: number) => {
    const v = Math.round((c.id === 'frost' ? smoothstep(0.12, 1, k) * 0.95 : k * 0.9) * 40) / 40;
    if (v !== last) el.style.opacity = `${(last = v)}`;
  };
  update(0);
  return { el, update };
}
