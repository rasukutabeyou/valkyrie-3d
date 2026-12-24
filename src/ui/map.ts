import type { StageDef } from '../data/stages';
import { Course } from '../sim/course';
import { Terrain } from '../sim/terrain';

/** 見取り図の色。sea: 海か溶岩  shoal: 岸のきわ  land: 高さ(0..60)と日当たり(-1..1)から決まる陸の色  ink: コースの線 */
interface Palette { sea: number[]; shoal: number[]; land: (y: number, lit: number) => number[]; ink: string }
const SEA: Palette = { sea: [191, 208, 212], shoal: [170, 197, 200], land: (y, lit) => { const b = 150 - y + lit * 30; return [b, b + 5, b - 14]; }, ink: '#12181d' };
const ICE: Palette = { sea: [136, 168, 184], shoal: [104, 178, 188], land: (y, lit) => { const b = 218 + y * 0.35 + lit * 26; return [b - 6, b, b + 6]; }, ink: '#12181d' };
const LAVA: Palette = { sea: [58, 32, 27], shoal: [226, 92, 30], land: (y, lit) => { const b = 112 - y * 0.35 + lit * 24; return [b + 6, b - 4, b - 6]; }, ink: '#f4ead8' };

/** ステージの見取り図。北(空母の進む向き)が上 */
export function stageMap(s: StageDef, w = 220, h = 220) {
  const p = s.surface === 'lava' ? LAVA : s.sea.ice ? ICE : SEA;
  const c = document.createElement('canvas');
  c.width = w * 2;
  c.height = h * 2;
  c.className = 'map';
  const g = c.getContext('2d')!;
  const xs = [...s.gates.map((p) => p[0]), 0], zs = [...s.gates.map((p) => p[2]), 200];
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cz = (Math.min(...zs) + Math.max(...zs)) / 2;
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) * 1.18;
  const k = c.width / span;
  const px = (x: number) => (x - cx) * k + c.width / 2, pz = (z: number) => (z - cz) * k + c.height / 2;
  const t = new Terrain(s.islands, s.seed);
  const img = g.createImageData(c.width / 2, c.height / 2);
  const at = (i: number, j: number) => t.heightAt((i * 2 - c.width / 2) / k + cx, (j * 2 - c.height / 2) / k + cz);
  for (let j = 0; j < img.height; j++) for (let i = 0; i < img.width; i++) {
    const y = at(i, j);
    const col = y > 0 ? p.land(Math.min(60, Math.floor(y / 60) * 12), Math.max(-1, Math.min(1, (at(i - 1, j - 1) - y) * -0.03))) : y > -14 ? p.shoal : p.sea;
    img.data.set([...col, 255], (j * img.width + i) * 4);
  }
  const tmp = document.createElement('canvas');
  tmp.width = img.width;
  tmp.height = img.height;
  tmp.getContext('2d')!.putImageData(img, 0, 0);
  g.imageSmoothingEnabled = true;
  g.drawImage(tmp, 0, 0, c.width, c.height);

  const course = new Course(s.gates, s.gateRadius);
  g.strokeStyle = p.ink;
  g.lineWidth = 3;
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(px(0), pz(0));
  let last = { x: 0, z: 0, dx: 0, dz: -1 };
  for (const gt of course.gates) {
    const d = Math.hypot(gt.pos.x - last.x, gt.pos.z - last.z) * 0.36;
    g.bezierCurveTo(px(last.x + last.dx * d), pz(last.z + last.dz * d), px(gt.pos.x - gt.dir.x * d), pz(gt.pos.z - gt.dir.z * d), px(gt.pos.x), pz(gt.pos.z));
    last = { x: gt.pos.x, z: gt.pos.z, dx: gt.dir.x, dz: gt.dir.z };
  }
  g.stroke();
  course.gates.forEach((gt, i) => {
    g.beginPath();
    g.arc(px(gt.pos.x), pz(gt.pos.z), i === 0 ? 9 : 6, 0, 7);
    g.fillStyle = i === 0 ? '#f5c518' : p.ink;
    g.fill();
    if (i === 0) g.stroke();
  });
  g.fillStyle = p.ink;
  g.beginPath();
  g.moveTo(px(0), pz(0) - 15);
  g.lineTo(px(0) + 8, pz(0) + 12);
  g.lineTo(px(0) - 8, pz(0) + 12);
  g.fill();
  return c;
}
