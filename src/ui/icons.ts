import type { BodyId } from '../data/parts';
import type { UltKind } from '../sim/arms';

const p = (d: string) => `<path d="${d}"/>`;
const dot = (x: number, y: number, r: number) => `<circle cx="${x}" cy="${y}" r="${r}"/>`;
const turn = (deg: number, body: string) => `<g transform="rotate(${deg} 12 12)">${body}</g>`;

/** 操作ボタンの絵。24×24 の線画で、線の太さと丸みは CSS(.icon)でそろえる */
const ICONS = {
  // 弾丸と、両脇を流れる光の筋
  gun: p('M12 2.5c2.2 1.9 3.2 4.3 3.2 7.2V21H8.8V9.7c0-2.9 1-5.3 3.2-7.2zM8.8 16.5h6.4M4 8.5v9M20 8.5v9'),
  missile: turn(45, p('M12 .8c2 2 2.9 4.4 2.9 7.2v8.6H9.1V8c0-2.8.9-5.2 2.9-7.2zM9.1 11.6 5.6 15.4v3.4l3.5-2.2M14.9 11.6l3.5 3.8v3.4l-3.5-2.2M12 19.8v3.4')),
  boost: p('M5 12.5 12 5.5l7 7M5 19.5l7-7 7 7'),
  brake: p('M5 4.5l7 7 7-7M5 11.5l7 7 7-7'),
  // 火の玉が、尾を引いて散る
  flare: p('M12 2.5V15M12 4c0 5.2-2 8.4-5.4 10.4M12 4c0 5.2 2 8.4 5.4 10.4') + dot(5, 16.2, 1.8) + dot(12, 18.6, 1.8) + dot(19, 16.2, 1.8),
  // 後ろから見た機体が、右へ回る
  roll: p('M20.4 15.6A8.9 8.9 0 1 1 20.4 9.4M22 4.2l-1.6 5.4-5.4-1.5') + turn(18, dot(12, 13, 1.5) + p('M10.5 13H7.2M13.5 13h3.3M12 11.5V9.4')),
  // 敵を囲む角
  focus: p('M3.5 8V3.5H8M16 3.5h4.5V8M20.5 16v4.5H16M8 20.5H3.5V16M12 8.2l3.8 3.8-3.8 3.8L8.2 12z'),
  view: p('M2 12c2.7-4.4 6-6.6 10-6.6s7.3 2.2 10 6.6c-2.7 4.4-6 6.6-10 6.6S4.7 16.4 2 12z') + dot(12, 12, 2.9),
  menu: p('M8.5 5.5v13M15.5 5.5v13'),
  smoke: p('M3.5 7.5c2.8-2.6 5.7 2.6 8.5 0s5.7 2.6 8.5 0M3.5 12.5c2.8-2.6 5.7 2.6 8.5 0s5.7 2.6 8.5 0M3.5 17.5c2.8-2.6 5.7 2.6 8.5 0s5.7 2.6 8.5 0'),
  plate: p('M12 2.4c2.6 2 5.2 2.9 8.2 3.1.3 7.2-2.2 12.7-8.2 16.1C6 18.2 3.5 12.7 3.8 5.5 6.8 5.3 9.4 4.4 12 2.4z'),
  refill: p('M13.5 2.5 5.5 14H12l-1.5 7.5L18.5 10H12z'),

  // --- 砲手の席 ---
  // 斜め上を向いた2連装の砲
  turret: p('M9.4 13.2 15.6 3.2M12.9 14.6 19.2 4.6M3.6 20.8h16.8M6.2 20.8c0-4.2 2.4-6.9 5.8-6.9s5.8 2.7 5.8 6.9'),
  // 船のまわりを回る
  orbit: p('M20.6 13.4a8.8 8.8 0 1 1-2.2-7.5M18.9 2.2v4.2h-4.2M7.6 12.4h8.8l-1.6 3.4H9.2zM12 12.4V8.6'),
  // 上から見た機体
  fly: p('M12 2.2l1.9 6.6 7.3 7v2.4l-7-1.8-.8 5.2h-2.8l-.8-5.2-7 1.8v-2.4l7.3-7z'),

  // --- ULT ---
  // 機首から伸びる光の柱と、先の閃光
  laser: p('M3 21 13.4 10.6M2.6 16 9.8 8.8M8 21.4l7.2-7.2M17 1.8v3.4M17 9.6V13M11.4 7.4h3.2M19.4 7.4h3.2M20.4 4l-1.5 1.5M20.4 10.8l-1.5-1.5'),
  // 輪郭が途切れた機体
  stealth: `<path stroke-dasharray="2.7 2.9" d="M12 2.2l1.9 6.6 7.3 7v2.4l-7-1.8-.8 5.2h-2.8l-.8-5.2-7 1.8v-2.4l7.3-7z"/>`,
  bird: p('M12 22c-1.7-2.3-2-4.7-1.1-7C6.2 14.7 2.6 11.2 1.6 5.2 5.4 5.8 8.3 7.2 10.4 9.6 10.6 7 11 5 12 3.2c1 1.8 1.4 3.8 1.6 6.4 2.1-2.4 5-3.8 8.8-4.4-1 6-4.6 9.5-9.3 9.8.9 2.3.6 4.7-1.1 7z'),
  emp: p('M13.4 3.4 7.8 13H12l-1.4 7.6L16.2 11H12zM4.6 6a10 10 0 0 0 0 12M19.4 6a10 10 0 0 1 0 12'),
  // 輪になって飛ぶ3機
  bits: [0, 120, 240].map((a) => turn(a, p('M12 1.4l2.9 5.1-2.9-1.2-2.9 1.2zM16.4 4.9a8.4 8.4 0 0 1 3.7 5'))).join(''),
  // 今いる所から、敵の後ろへ跳ぶ
  blink: `<circle cx="5" cy="17.6" r="2.7" stroke-dasharray="2 2.2"/>` + p('M5.6 11.6C6.8 5.4 12.6 3 17 7.2M18 2.4v5.2h-5.2M18.4 12.6l3.2 8.4-3.2-2-3.2 2z'),
  barrage: p('M12 21.5V5M8.6 7.6 12 3l3.4 4.6M7.2 21.5c0-5.4-1-8.6-3.4-11.3M2.4 14.4l.6-5 4.6 1.6M16.8 21.5c0-5.4 1-8.6 3.4-11.3M21.6 14.4l-.6-5-4.6 1.6'),
  frenzy: [0, 72, 144, 216, 288].map((a) => turn(a, p('M12 9.6C9 7.6 9.2 3.4 12 1.8c2.8 1.6 3 5.8 0 7.8z'))).join('') + dot(12, 12, 1.3),
  chrono: dot(12, 12.8, 8.4) + p('M12 8v4.8l3.4 2.2M9.6 1.8h4.8M12 1.8v2.6'),
  // 六角の壁に包まれた機体
  shield: p('M12 1.6l9 5.2v10.4l-9 5.2-9-5.2V6.8zM12 6.4l1.2 4 4 3.7v1.5l-3.9-1-.4 2.7h-1.8l-.4-2.7-3.9 1v-1.5l4-3.7z'),
  // 鐘と、広がる音
  bless: p('M12 4.4c3.1 0 4.9 2.3 4.9 5.5v3.9l1.8 2.9H5.3l1.8-2.9V9.9c0-3.2 1.8-5.5 4.9-5.5zM12 2v2.4M10 19.6a2.1 2.1 0 0 0 4 0M3.9 5.2a9 9 0 0 0-1.7 5.4M20.1 5.2a9 9 0 0 1 1.7 5.4'),
  // 2本の牙と、したたる魂
  leech: p('M2.6 3h18.8M4.6 3c0 5.2 1 9 3 11.4 2-2.4 3-6.2 3-11.4M13.4 3c0 5.2 1 9 3 11.4 2-2.4 3-6.2 3-11.4M12 14.6c1.8 2 2.7 3.3 2.7 4.5a2.7 2.7 0 0 1-5.4 0c0-1.2.9-2.5 2.7-4.5z'),
  // 光の羽を広げた機体
  over: p('M12 5.6l1.4 4.7 4.8 4.4v1.8l-4.7-1.2-.5 3.6h-2l-.5-3.6-4.7 1.2v-1.8l4.8-4.4zM12 1.4v1.4M7.3 8.7 4.4 2.6M4.7 11.6 1.4 6.4M16.7 8.7l2.9-6.1M19.3 11.6l3.3-5.2M9.4 22.4h5.2'),
} satisfies Record<UltKind | string, string>;

export type IconId = keyof typeof ICONS;

/** SVG を作る。body は中身 */
export function svg(body: string, box: string, cls: string) {
  const t = document.createElement('template');
  t.innerHTML = `<svg class="${cls}" viewBox="${box}" aria-hidden="true">${body}</svg>`;
  return t.content.firstElementChild as SVGSVGElement;
}

export const icon = (id: IconId) => svg(ICONS[id], '0 0 24 24', 'icon');

/** 真上から見た機体。機首が上で、右半分の点(x, z の順。単位は m)だけを持ち、左は鏡写しにする */
interface TopView {
  /** 輪郭は、3D モデル(render/airframes)を真上から見た形から取った。形を大きく変えたら、ここも直す */
  edge: number[];
  /** 胴と胴の間の、向こうが見える所 */
  hole?: number[];
  glass: number[];
  /** 差し色の帯。垂直尾翼と、翼端 */
  bands: number[][];
}
export const BODIES: Record<BodyId, TopView> = {
  std: {
    edge: [0, -9.2, 0.45, -7.7, 0.74, -5, 1.09, -4, 1.54, -2.15, 1.9, -1.9, 1.98, -0.9, 5.9, 1.64, 6, 1.8, 5.96, 3.66, 2, 3.6, 2.44, 5.1, 2.44, 5.85, 4.49, 7.46, 4.49, 8.6, 1.74, 7.86, 1.46, 8.04, 0.66, 8.04, 0.4, 6.9, 0, 7.3],
    glass: [0, -6.3, 0.3, -5.9, 0.55, -4.4, 0.49, -2.6, 0, -2.45],
    bands: [[1.5, 3.9, 2.35, 6.5], [5.96, 1.7, 5.96, 3.6]],
  },
  swallow: {
    edge: [0, -7.6, 0.29, -6.3, 0.51, -4.66, 0.61, -3.1, 1.06, -2, 1.24, 1.1, 1.5, 1.12, 4.74, -1.24, 5.02, -1.5, 4.96, -0.16, 1.2, 4.5, 2.14, 5.89, 2.86, 7.34, 0.91, 6.06, 0.6, 6.3, 0.36, 6.56, 0, 6.56],
    glass: [0, -5.55, 0.29, -5.04, 0.46, -3.8, 0.41, -1.8, 0, -1.7],
    bands: [[0, 2.2, 0, 5.7], [4.96, -1.35, 4.92, -0.2]],
  },
  eagle: {
    edge: [0, -10.5, 0.45, -8.7, 0.89, -5.9, 1, -3, 1.75, -2.6, 1.84, -3.6, 3.2, -3.75, 3.4, -1.95, 5.1, -1.16, 8.14, 0.19, 8.09, 3.44, 3.55, 3.5, 3.36, 8.16, 3.09, 9.56, 2.21, 9.56, 2.05, 8.94, 0, 8.94],
    hole: [0, 4.8, 0.5, 3.5, 1.78, 3.55, 1.85, 7.4, 0, 7.4],
    glass: [0, -7.45, 0.41, -6.86, 0.59, -5.6, 0.59, -3.6, 0.49, -2.2, 0, -2.1],
    bands: [[2.65, 5.9, 2.65, 8.7], [8.05, 0.35, 8.02, 3.35]],
  },
};

/** 機体の絵の塗り方。second は模様の2色目 */
export interface Skin {
  top: string;
  accent: string;
  second: string;
  pattern?: string;
}
/** 模様は、塗装の色見本と同じ見え方にそろえる(id は、画面の中で重ならないものを渡す) */
const WEAVES: Record<string, (s: Skin, id: string) => string> = {
  fade: (s, id) => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="-4" x2="0" y2="7"><stop stop-color="${s.top}"/><stop offset="1" stop-color="${s.second}"/></linearGradient>`,
  camo: (s, id) => `<pattern id="${id}" patternUnits="userSpaceOnUse" width="4.6" height="4.6" patternTransform="rotate(-32)"><path fill="${s.top}" d="M0 0h4.6v4.6H0z"/><path fill="${s.second}" d="M0 0h4.6v2H0z"/></pattern>`,
  petal: (s, id) => `<pattern id="${id}" patternUnits="userSpaceOnUse" width="2.6" height="2.6" patternTransform="rotate(30)"><path fill="${s.top}" d="M0 0h2.6v2.6H0z"/><circle fill="${s.second}" cx="1.3" cy="1.3" r=".6"/></pattern>`,
};
let made = 0;

/** 真上から見た機体の絵。3つの形を同じ縮尺で描くので、大きさの違いも見える */
export function bodyArt(body: BodyId, skin: Skin) {
  const { edge, hole, glass, bands } = BODIES[body], id = `skin-${made++}`, weave = skin.pattern && WEAVES[skin.pattern]?.(skin, id);
  const pts = (a: number[], side: number) => Array.from({ length: a.length / 2 }, (_, i) => `${a[i * 2] * side} ${a[i * 2 + 1]}`);
  const shape = (a: number[]) => `M${[...pts(a, 1), ...pts(a, -1).reverse()].join('L')}z`;
  const band = (a: number[]) => [1, -1].map((s) => `M${pts(a, s).join('L')}`).join('');
  return svg(`${weave ? `<defs>${weave}</defs>` : ''}<path class="skin" fill-rule="evenodd" fill="${weave ? `url(#${id})` : skin.top}" d="${shape(edge)}${hole ? shape(hole) : ''}"/>`
    + `<path class="bands" stroke="${skin.accent}" d="${bands.map(band).join('')}"/><path class="glass" d="${shape(glass)}"/>`, '-8.7 -11 17.4 21.2', 'plane-art');
}
