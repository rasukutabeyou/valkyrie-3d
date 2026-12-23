import { Mesh, Vector3 } from 'three';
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
