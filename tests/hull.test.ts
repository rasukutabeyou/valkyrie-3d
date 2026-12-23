import { DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { expect, it, vi } from 'vitest';
import { DEFAULT_LOADOUT } from '../src/data/parts';
import { HULLS } from '../src/sim/hull';

/** 機体の模様を描く Canvas の代わり。形だけを調べるので、絵は要らない */
const ctx = new Proxy({}, {
  get: (_, k) => {
    if (k === 'createImageData' || k === 'getImageData') return (w: number, h: number) => ({ data: new Uint8ClampedArray(Math.max(4, (w || 1) * (h || 1) * 4)), width: w, height: h });
    if (k === 'measureText') return () => ({ width: 10 });
    if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
    return () => undefined;
  },
  set: () => true,
});

it.each(['std', 'swallow', 'eagle'] as const)('当たり判定の形が、描いている機体と合っている: %s', async (body) => {
  vi.stubGlobal('document', { createElement: () => ({ width: 1, height: 1, style: {}, getContext: () => ctx }) });
  const { JetModel } = await import('../src/render/jet');
  const jet = new JetModel();
  jet.setLoadout({ ...DEFAULT_LOADOUT, body: `body-${body}` });
  jet.setGear(0);
  jet.update(5);
  jet.object.updateMatrixWorld(true);
  const { bars } = HULLS[body];
  expect(bars.length).toBeLessThanOrEqual(8);
  /** 判定の表面までの距離。中なら負 */
  const gap = (p: Vector3) => Math.min(...bars.map((h) => {
    const ab = h.b.clone().sub(h.a), t = Math.min(1, Math.max(0, p.clone().sub(h.a).dot(ab) / ab.lengthSq()));
    return p.distanceTo(h.a.clone().addScaledVector(ab, t)) - h.r;
  }));
  const pts: Vector3[] = [];
  jet.object.traverse((o) => {
    if (!(o instanceof Mesh) || !o.visible) return;
    const a = o.geometry.getAttribute('position');
    for (let i = 0; i < a.count; i += 7) pts.push(new Vector3().fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld));
  });
  const gaps = pts.map(gap).sort((a, b) => a - b);
  console.log(`${body} 頂点 ${pts.length}個  判定の外にはみ出す割合 ${((gaps.filter((g) => g > 0).length / gaps.length) * 100).toFixed(0)}%  悪い方5% ${gaps[Math.floor(gaps.length * 0.95)].toFixed(2)}m  最大 ${gaps[gaps.length - 1].toFixed(2)}m`);
  expect(pts.length).toBeGreaterThan(1000);
  // 描いている機体は、判定からほとんどはみ出さない
  expect(gaps[Math.floor(gaps.length * 0.95)]).toBeLessThan(0.9);
  expect(gaps[gaps.length - 1]).toBeLessThan(2.2);
  // 判定の棒の両端に、機体の実物がある(何もない所に当たり判定がない)
  for (const h of bars) for (const end of [h.a, h.b]) expect(Math.min(...pts.map((p) => p.distanceTo(end)))).toBeLessThan(h.r + 0.7);
});

it.each(['std', 'swallow', 'eagle'] as const)('外付けの部品を付ける場所が、機体の表面にある: %s', async (body) => {
  vi.stubGlobal('document', { createElement: () => ({ width: 1, height: 1, style: {}, getContext: () => ctx }) });
  const { AIRFRAMES } = await import('../src/render/jet');
  const { mounts: m, parts, nozzles } = AIRFRAMES[body], g = parts(), mat = new MeshBasicMaterial({ side: DoubleSide });
  const solid = [g.hull, ...g.outerWing, ...g.flap, ...g.aileron].map((x) => new Mesh(x, mat));
  /** o から d の向きに見て、最初に当たる所 */
  const hit = (o: Vector3, d: Vector3) => new Raycaster(o, d).intersectObjects(solid)[0]?.point ?? new Vector3(NaN, NaN, NaN);
  const up = new Vector3(0, 1, 0), down = new Vector3(0, -1, 0);
  // 背中と腹。中心線には灯火やアンテナがあるので、少し横で測る
  for (let t = 0; t <= 1; t += 0.1) for (const k of [0.3, 1]) {
    const s = m.spine, b = m.belly, zs = s.z0 + (s.z1 - s.z0) * t, zb = b.z0 + (b.z1 - b.z0) * t;
    expect(Math.abs(hit(new Vector3(s.half * k, 9, zs), down).y - s.y(zs)), `背中 z=${zs}`).toBeLessThan(0.17);
    expect(Math.abs(hit(new Vector3(b.half * k, -9, zb), up).y - b.y(zb)), `腹 z=${zb}`).toBeLessThan(0.17);
  }
  // 主翼の前縁と厚み
  for (const t of [0.12, 0.4, 0.7, 0.95]) {
    const p = m.wing.root.clone().lerp(m.wing.tip, t), chord = m.wing.rootChord + (m.wing.tipChord - m.wing.rootChord) * t;
    expect(hit(new Vector3(p.x, p.y, -30), new Vector3(0, 0, 1)).z, `前縁 ${t}`).toBeCloseTo(p.z, 1);
    expect(hit(new Vector3(p.x, 9, p.z + chord * 0.3), down).y - p.y).toBeLessThan(chord * m.wing.th * 0.5 + 0.02);
  }
  // ミサイルを吊る位置のすぐ上に、パイロンがある
  expect(m.pylons.length).toBeGreaterThanOrEqual(2);
  for (const p of m.pylons) expect(hit(p, up).y - p.y).toBeLessThan(0.16);
  // 炎と排気口が、同じ場所にある
  expect(nozzles[0].at.distanceTo(m.nozzle.at)).toBeLessThan(0.05);
});
