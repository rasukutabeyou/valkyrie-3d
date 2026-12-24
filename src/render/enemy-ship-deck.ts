import { ENEMY_SHIP } from '../data/fleet';
import { rng } from '../sim/noise';
import type { P2 } from './carrier-kit';
import { KEEP, LANES, LIFT, OUTLINE } from './enemy-ship-hull';
import { canvasTexture } from './textures';

/** 絵が覆う範囲(m)。中心が船の中心 */
export const TILE_W = 80, TILE_L = 320;

const BLOOD = '#8e2419', BONE = '#b9beba', TAR = '#0b0c0e';

/** 三つ又の艦首をかたどった紋章。大きさ 1 で、上が艦首 */
export const CREST: P2[][] = [
  [[0, -1], [0.17, -0.42], [0.12, 0.62], [0, 0.95], [-0.12, 0.62], [-0.17, -0.42]],
  [[0.66, -0.78], [0.6, -0.05], [0.24, 0.42], [0.2, 0.12], [0.4, -0.18]],
  [[-0.66, -0.78], [-0.6, -0.05], [-0.24, 0.42], [-0.2, 0.12], [-0.4, -0.18]],
];

/** 飛行甲板の塗装。座標は船の (x, z) を m のまま使う */
function paint(g: CanvasRenderingContext2D) {
  const r = rng(23);
  const poly = (p: P2[], fill: string, a = 1) => {
    g.globalAlpha = a;
    g.fillStyle = fill;
    g.beginPath();
    p.forEach((q, i) => (i ? g.lineTo(...q) : g.moveTo(...q)));
    g.closePath();
    g.fill();
    g.globalAlpha = 1;
  };
  const line = (p: P2[], w: number, color: string, dash: number[] = [], a = 1) => {
    g.globalAlpha = a;
    g.strokeStyle = color;
    g.lineWidth = w;
    g.setLineDash(dash);
    g.beginPath();
    p.forEach((q, i) => (i ? g.lineTo(...q) : g.moveTo(...q)));
    g.stroke();
    g.setLineDash([]);
    g.globalAlpha = 1;
  };
  /** 縁が危険色の帯 */
  const hazard = (path: () => void, w: number) => {
    g.lineWidth = w;
    g.strokeStyle = TAR;
    g.beginPath(); path(); g.stroke();
    g.setLineDash([1.6, 1.6]);
    g.strokeStyle = BLOOD;
    g.beginPath(); path(); g.stroke();
    g.setLineDash([]);
  };

  g.fillStyle = '#33383b';
  g.fillRect(-40, -160, 80, 320);
  // 塗り直しの継ぎはぎと、甲板の板の継ぎ目
  for (let i = 0; i < 240; i++) {
    g.fillStyle = r() < 0.55 ? `rgba(10,12,14,${0.06 + r() * 0.16})` : `rgba(120,130,134,${0.03 + r() * 0.08})`;
    g.fillRect(-40 + r() * 80, -160 + r() * 320, 3 + r() * 14, 4 + r() * 22);
  }
  for (let z = -156; z < 160; z += 12) line([[-40, z], [40, z]], 0.22, TAR, [], 0.35);
  for (let x = -36; x < 40; x += 9) line([[x, -160], [x, 160]], 0.12, TAR, [], 0.3);

  // 発艦する2本の道
  for (const [[x0, z0], [x1, z1]] of LANES) {
    const L = Math.hypot(x1 - x0, z1 - z0);
    g.save();
    g.translate(x0, z0);
    g.rotate(Math.atan2(x1 - x0, z0 - z1));
    // ここから先は x: 道の横、-y: 前方
    g.fillStyle = 'rgba(6,7,8,0.55)';
    g.fillRect(-5.6, -L, 11.2, L);
    for (const s of [-1, 1]) {
      line([[s * 5.6, 0], [s * 5.6, -L]], 0.42, BONE, [], 0.8);
      line([[s * 4.9, 0], [s * 4.9, -L]], 0.3, BLOOD, [3, 2]);
    }
    // 前を指す矢羽
    for (let y = 14; y < L - 8; y += 21) poly([[-3.9, -y], [0, -y - 5.4], [3.9, -y], [3.9, -y - 3], [0, -y - 8.4], [-3.9, -y - 3]], BLOOD, 0.92);
    // 射出の溝と、こすれた跡
    g.fillStyle = '#5a6164'; g.fillRect(-0.8, -L, 1.6, L * 0.72);
    g.fillStyle = '#060708'; g.fillRect(-0.16, -L, 0.32, L * 0.72);
    for (let i = 0; i < 60; i++) { const x = (r() - 0.5) * 5, y = -r() * L; line([[x, y], [x + (r() - 0.5), y - 8 - r() * 30]], 0.2 + r() * 0.2, '#050506', [], 0.1 + r() * 0.25); }
    g.restore();
  }

  // 甲板の中ほどの紋章
  g.save();
  g.translate(-7, 104);
  g.scale(13, 17);
  for (const p of CREST) { poly(p, BONE, 0.85); }
  g.scale(0.86, 0.9);
  for (const p of CREST) poly(p, BLOOD);
  g.restore();

  // 砲台と発射機のまわりの立入禁止の輪。遠くからでも、砲台の場所が分かる
  for (const { at: [x, , z], kind } of ENEMY_SHIP.parts) {
    if (kind === 'bridge') continue;
    hazard(() => g.arc(x, z, 7.4, 0, 7), 1.1);
    line(Array.from({ length: 33 }, (_, i) => [x + Math.cos((i / 32) * 6.2832) * 8.3, z + Math.sin((i / 32) * 6.2832) * 8.3] as P2), 0.24, BONE, [], 0.7);
  }
  // 昇降機
  const x0 = -36.6, x1 = -20.5;
  poly([[x0, LIFT.z0], [x1, LIFT.z0], [x1, LIFT.z1], [x0, LIFT.z1]], TAR, 0.4);
  hazard(() => { g.moveTo(x0, LIFT.z0); g.lineTo(x1, LIFT.z0); g.lineTo(x1, LIFT.z1); g.lineTo(x0, LIFT.z1); }, 0.9);
  // 塔の前後を通る、立入禁止の線
  line([[9.4, -26], [9.4, 69], [34, 69]], 0.36, BLOOD, [3, 1.6]);
  line([[9.4, -26], [34, -26]], 0.36, BLOOD, [3, 1.6]);
  // 縁取り
  line([...OUTLINE, OUTLINE[0]].map(([x, z]) => [x * 0.965, z * 0.994] as P2), 0.34, BONE, [], 0.6);

  // 奥まった所の暗さ。塔のすそと砲台の根元
  g.save();
  g.filter = 'none';
  const soft = (path: () => void) => { for (let i = 0; i < 7; i++) { g.lineWidth = 1.4 + i * 1.7; g.strokeStyle = 'rgba(0,0,0,0.13)'; g.beginPath(); path(); g.stroke(); } };
  soft(() => { g.moveTo(...KEEP[0]); for (const q of [...KEEP.slice(1), KEEP[0]]) g.lineTo(...q); });
  for (const { at: [x, , z], kind } of ENEMY_SHIP.parts) if (kind !== 'bridge') soft(() => { g.moveTo(x + 5, z); g.arc(x, z, 5, 0, 7); });
  g.restore();

  // 油じみと焦げ
  for (let i = 0; i < 150; i++) {
    const x = -34 + r() * 68, z = -120 + r() * 270, s = 0.4 + r() * r() * 4;
    const o = g.createRadialGradient(x, z, 0, x, z, s);
    o.addColorStop(0, `rgba(5,5,6,${0.12 + r() * 0.35})`);
    o.addColorStop(1, 'rgba(5,5,6,0)');
    g.fillStyle = o;
    g.fillRect(x - s, z - s, s * 2, s * 2);
  }
}

export function deckTexture() {
  return canvasTexture(1024, 2048, (g, w, h) => {
    g.setTransform(w / TILE_W, 0, 0, h / TILE_L, w / 2, h / 2);
    paint(g);
  });
}
