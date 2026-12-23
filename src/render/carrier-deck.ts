import { CAT_END, CAT_START, CAT_X } from '../sim/session';
import { rng } from '../sim/noise';
import { digit8, type P2 } from './carrier-kit';
import { canvasTexture } from './textures';

/** 飛行甲板の輪郭 (x, z)。艦首右舷から時計回り */
export const OUTLINE: P2[] = [
  [21.5, -158], [24.5, -154], [30, -120], [34, -94], [36, -72], [36, 118], [32.5, 148], [27, 160],
  [-22, 160], [-29, 146], [-38, 104], [-38, -32], [-35.5, -42], [-25.5, -52], [-23.5, -72], [-22, -154], [-19.5, -158],
];
/** 着艦区域の中心線: 艦尾側と艦首側 */
export const RUNWAY = { aft: [4.5, 158] as P2, fore: [-26.5, -42] as P2, half: 12 };
export const CAT2_X = -9;

/** テクスチャ1枚が覆う範囲(m)。前後2枚で甲板全体 */
export const TILE_W = 80;
export const TILE_L = 160;

export function runwayX(z: number) {
  const { aft, fore } = RUNWAY;
  return aft[0] + ((z - aft[1]) / (fore[1] - aft[1])) * (fore[0] - aft[0]);
}
export const runwayAngle = Math.atan2(RUNWAY.aft[0] - RUNWAY.fore[0], RUNWAY.aft[1] - RUNWAY.fore[1]);

/** 甲板の塗装を描く。座標は m のまま使える */
function paint(g: CanvasRenderingContext2D) {
  const r = rng(5);
  const line = (pts: P2[], w: number, color: string, dash: number[] = [], alpha = 1) => {
    g.save();
    g.globalAlpha = alpha;
    g.strokeStyle = color;
    g.lineWidth = w;
    g.setLineDash(dash);
    g.beginPath();
    pts.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p)));
    g.stroke();
    g.restore();
  };
  const WHITE = '#d3d6d2', YELLOW = '#d8a91c', RED = '#a63a2c';

  g.fillStyle = '#43494c';
  g.fillRect(-40, -160, 80, 320);

  // 塗り直しの継ぎはぎ
  for (let i = 0; i < 260; i++) {
    const w = 3 + r() * 13, h = 4 + r() * 20;
    g.fillStyle = r() < 0.5 ? `rgba(22,26,28,${0.05 + r() * 0.13})` : `rgba(128,136,138,${0.03 + r() * 0.09})`;
    g.fillRect(-40 + r() * 80, -160 + r() * 320, w, h);
  }

  // 着艦区域は濃い
  g.save();
  g.translate(RUNWAY.aft[0], RUNWAY.aft[1]);
  g.rotate(-runwayAngle);
  // ここから先は x: 滑走路の横、-y: 前方
  g.fillStyle = 'rgba(24,27,29,0.42)';
  g.fillRect(-RUNWAY.half, -204, RUNWAY.half * 2, 206);
  for (let i = 0; i < 150; i++) {
    const x = (r() + r() + r() - 1.5) * 7, y = -28 - r() * 60, l = 8 + r() * 46;
    g.strokeStyle = `rgba(8,9,10,${0.12 + r() * 0.24})`;
    g.lineWidth = 0.22 + r() * 0.22;
    g.beginPath();
    g.moveTo(x, y);
    g.quadraticCurveTo(x + (r() - 0.5) * 1.5, y - l * 0.5, x + (r() - 0.5) * 5, y - l);
    g.stroke();
  }
  g.fillStyle = WHITE;
  g.globalAlpha = 0.88;
  g.fillRect(-RUNWAY.half - 0.35, -204, 0.7, 206);
  g.fillRect(RUNWAY.half - 0.35, -204, 0.7, 206);
  g.fillRect(-0.45, -204, 0.9, 206);
  g.fillStyle = YELLOW;
  for (let y = -200; y < 0; y += 12) g.fillRect(-0.45, y, 0.9, 6);
  g.fillStyle = WHITE;
  for (let i = 0; i < 6; i++) {
    g.fillRect(-10.6 + i * 1.7, -9, 0.95, 8);
    g.fillRect(10.6 - 0.95 - i * 1.7, -9, 0.95, 8);
  }
  g.globalAlpha = 1;
  g.restore();

  // 危険区域の線(赤白)
  const foul: P2[] = [[runwayX(158) + 14.5, 158], [runwayX(-20) + 14.8, -20], [runwayX(-20) + 11, -40]];
  line(foul, 0.55, WHITE);
  line(foul, 0.55, RED, [2.2, 2.2]);

  // 甲板の縁
  const edge = [...OUTLINE, OUTLINE[0]].map(([x, z]) => [x * 0.968, z * 0.992] as P2);
  line(edge, 0.3, WHITE, [], 0.75);

  // カタパルト
  const cat = (x: number, z0: number, z1: number) => {
    const grad = g.createLinearGradient(x - 5, 0, x + 5, 0);
    grad.addColorStop(0, 'rgba(12,13,14,0)');
    grad.addColorStop(0.5, 'rgba(12,13,14,0.5)');
    grad.addColorStop(1, 'rgba(12,13,14,0)');
    g.fillStyle = grad;
    g.fillRect(x - 5, z1 - 3, 10, z0 - z1 + 6);
    for (let i = 0; i < 46; i++) {
      const sx = x + (r() < 0.5 ? -1 : 1) * (1.5 + (r() - 0.5) * 0.7), y = z0 - r() * (z0 - z1);
      line([[sx, y], [sx + (r() - 0.5) * 0.7, Math.max(z1, y - 10 - r() * 40)]], 0.18 + r() * 0.15, '#0b0c0d', [], 0.12 + r() * 0.2);
    }
    g.fillStyle = '#6e7576';
    g.fillRect(x - 0.95, z1, 1.9, z0 - z1);
    g.fillStyle = '#0c0d0e';
    g.fillRect(x - 0.12, z1, 0.24, z0 - z1);
    for (const s of [-1, 1]) line([[x + s * 7.6, z0 + 6], [x + s * 7.6, z1]], 0.22, s > 0 ? RED : WHITE, [3, 1.5], 0.85);
    // 射出位置
    line([[x - 5.5, z0 - 6.2], [x - 1.3, z0 - 6.2]], 0.28, YELLOW);
    line([[x + 1.3, z0 - 6.2], [x + 5.5, z0 - 6.2]], 0.28, YELLOW);
  };
  cat(CAT_X, CAT_START + 6, CAT_END - 5);
  cat(CAT2_X, CAT_START + 12, CAT_END + 4);
  // 射出位置までの誘導線
  line([[CAT_X, CAT_START + 34], [CAT_X, CAT_START + 6]], 0.22, YELLOW, [2.4, 1.2], 0.9);
  line([[-2, 36], [2, 8], [CAT_X, -14]], 0.22, YELLOW, [2.4, 1.2], 0.8);
  line([[-2, 20], [-6, 0], [CAT2_X, -20], [CAT2_X, -36]], 0.22, YELLOW, [2.4, 1.2], 0.8);

  // 艦首の番号
  g.fillStyle = WHITE;
  g.globalAlpha = 0.92;
  digit8(g, -5.9, -143, 5.3, 13, 1.35);
  digit8(g, 0.6, -143, 5.3, 13, 1.35);
  g.globalAlpha = 1;

  // エレベーター
  const lift = (x0: number, z0: number, x1: number, z1: number) => {
    g.fillStyle = 'rgba(16,18,20,0.28)';
    g.fillRect(x0, z0, x1 - x0, z1 - z0);
    line([[x1, z0], [x0, z0], [x0, z1], [x1, z1]], 0.42, YELLOW);
    line([[x1, z0], [x0, z0], [x0, z1], [x1, z1]], 0.42, '#1a1c1d', [1.1, 1.1]);
  };
  lift(20.5, -62, 36, -38);
  lift(20.5, -26, 36, -2);
  lift(20.5, 76, 36, 100);
  lift(-38, 100, -25, 76);

  // 駐機位置のしるし
  g.fillStyle = WHITE;
  for (let z = -140; z < 150; z += 14) {
    const x = z < 5 || z > 66 ? 18.6 : 19.5;
    g.beginPath(); g.arc(x, z, 0.28, 0, 7); g.fill();
  }
  // 艦橋前の番号枠と安全線
  line([[20.6, 3], [20.6, 64], [36, 64]], 0.3, YELLOW, [], 0.9);
  line([[36, 3], [20.6, 3]], 0.3, YELLOW, [], 0.9);

  // 油じみ
  for (let i = 0; i < 160; i++) {
    const x = -34 + r() * 68, z = -150 + r() * 305, s = 0.25 + r() * r() * 1.8;
    const o = g.createRadialGradient(x, z, 0, x, z, s);
    o.addColorStop(0, `rgba(10,11,12,${0.15 + r() * 0.35})`);
    o.addColorStop(1, 'rgba(10,11,12,0)');
    g.fillStyle = o;
    g.fillRect(x - s, z - s, s * 2, s * 2);
  }
  // 前後に走るタイヤ跡
  for (let i = 0; i < 90; i++) {
    const x = -20 + r() * 42, z = -20 + r() * 150, l = 10 + r() * 30, b = (r() - 0.5) * 12;
    for (const s of [0, 0.5]) line([[x + s, z], [x + s + b * 0.4, z - l * 0.5], [x + s + b, z - l]], 0.14, '#0a0b0c', [], 0.06 + r() * 0.12);
  }
}

/** z0 から TILE_L ぶんの甲板テクスチャ */
export function deckTexture(z0: number) {
  return canvasTexture(2048, 4096, (g, w) => {
    const s = w / TILE_W;
    g.setTransform(s, 0, 0, s, (TILE_W / 2) * s, -z0 * s);
    paint(g);
  });
}
