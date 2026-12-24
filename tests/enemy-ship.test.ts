import { Mesh, Vector3, type BufferGeometry, type InstancedBufferGeometry } from 'three';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ENEMY_SHIP } from '../src/data/fleet';
import { EnemyShip } from '../src/render/enemy-ship';
import type { Bones } from '../src/render/enemy-ship-kit';

/** 甲板の絵を描く canvas の代わり。何を呼ばれても黙って受け流す */
beforeAll(() => {
  const quiet: unknown = new Proxy(() => quiet, { get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : quiet), set: () => true });
  vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => quiet }) });
});
afterAll(() => vi.unstubAllGlobals());

const parts = ENEMY_SHIP.parts.map((p, i) => ({ ...p, i, at: new Vector3(...p.at) }));
const bodyOf = (s: EnemyShip) => s.object.children.find((o) => o instanceof Mesh && o.geometry.hasAttribute('aRig')) as Mesh<BufferGeometry>;

/** 部位 i の、無事な姿の頂点(船の座標、砲は艦首向き)。当たり判定の縦棒からの距離を添える */
function points(s: EnemyShip, i: number) {
  const g = bodyOf(s).geometry, pos = g.getAttribute('position'), rig = g.getAttribute('aRig'), { at, half } = parts[i], out: { p: Vector3; bone: number; d: number }[] = [];
  for (let n = 0; n < pos.count; n++) {
    if (rig.getY(n) !== i + 1 || rig.getW(n) === 2) continue;
    const p = new Vector3().fromBufferAttribute(pos, n), y = Math.min(at.y + half, Math.max(at.y - half, p.y));
    out.push({ p, bone: rig.getX(n), d: Math.hypot(p.x - at.x, p.y - y, p.z - at.z) });
  }
  return out;
}

describe('敵の母艦の形', () => {
  it('砲台と発射機の胴は当たり判定にほぼ収まり、判定より小さすぎもしない', () => {
    const s = new EnemyShip();
    for (const { i, kind, r, at, name } of parts) {
      if (kind === 'bridge') continue;
      // 砲身は判定の外まで伸びてよく、台座は甲板の下まで続いていてよい
      const body = points(s, i).filter(({ p }) => p.y > ENEMY_SHIP.deck && (kind === 'sam' || p.z > at.z - r - 0.6));
      expect(body.length, name).toBeGreaterThan(300);
      expect(Math.max(...body.map((x) => x.d)), name).toBeLessThan(r * 1.3);
      for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) expect(Math.max(...body.map(({ p }) => (p.x - at.x) * x + (p.z - at.z) * z)), name).toBeGreaterThan(r * 0.85);
      expect(Math.max(...body.map(({ p }) => p.y)), name).toBeGreaterThan(at.y + 3);
    }
  });

  it('艦橋の塔は、装甲を閉じた姿も炉心も、当たり判定の柱に沿う', () => {
    const s = new EnemyShip(), { i, at, r, half } = parts.find((p) => p.kind === 'bridge')!, all = points(s, i);
    // かぶとの上の角やアンテナは除く
    const wall = all.filter(({ p }) => p.y > at.y - half && p.y < at.y + half).map((x) => Math.hypot(x.p.x - at.x, x.p.z - at.z));
    expect(Math.max(...wall)).toBeLessThan(r * 1.16);
    expect(Math.max(...wall)).toBeGreaterThan(r * 0.9);
    expect(Math.min(...all.map((x) => x.p.y))).toBeLessThan(at.y - half);
    expect(Math.max(...all.map((x) => x.p.y))).toBeGreaterThan(at.y + half + r * 0.8);
  });

  it('船体は、長さ・幅・甲板の高さの枠に収まる', () => {
    const s = new EnemyShip(), g = bodyOf(s).geometry;
    g.computeBoundingBox();
    const { min, max } = g.boundingBox!;
    expect(max.x).toBeLessThan(ENEMY_SHIP.width + 1.5);
    expect(min.x).toBeGreaterThan(-ENEMY_SHIP.width - 1.5);
    expect(min.z).toBeGreaterThan(-ENEMY_SHIP.length - 4);
    expect(max.z).toBeLessThan(ENEMY_SHIP.length + 14);
    expect(max.x - min.x).toBeGreaterThan(ENEMY_SHIP.width * 1.9);
    expect(max.z - min.z).toBeGreaterThan(ENEMY_SHIP.length * 1.95);
  });

  it('描画は20回、三角形は9万を超えない', () => {
    let calls = 0, tris = 0;
    new EnemyShip().object.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      const g = o.geometry as InstancedBufferGeometry;
      calls++;
      tris += ((g.index?.count ?? g.getAttribute('position').count) / 3) * (g.isInstancedBufferGeometry ? g.instanceCount : 1);
    });
    expect(calls).toBeLessThanOrEqual(20);
    expect(tris).toBeLessThan(90_000);
  });

  it('壊れた値(NaN)の頂点や、長さのない法線がない', () => {
    new EnemyShip().object.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      for (const a of Object.values(o.geometry.attributes)) expect(Array.from((a as { array: ArrayLike<number> }).array).every(Number.isFinite)).toBe(true);
      const n = o.geometry.getAttribute('normal');
      if (!o.geometry.hasAttribute('aRig')) return;
      let bad = 0;
      for (let i = 0; i < n.count; i++) if (Math.abs(Math.hypot(n.getX(i), n.getY(i), n.getZ(i)) - 1) > 0.01) bad++;
      expect(bad).toBe(0);
    });
  });
});

describe('敵の母艦の動き', () => {
  const V3 = () => new Vector3();
  /** 砲口が中心から見てどちらにあるか。船の向きを変えても、船から見た向きで返す */
  const aim = (s: EnemyShip, i: number) => {
    const a = V3(), b = V3();
    s.update(0.016);
    // 連装なので、2つの砲口の真ん中で見る
    s.muzzle(i, a);
    s.muzzle(i, b);
    return s.object.worldToLocal(a.add(b).multiplyScalar(0.5)).sub(parts[i].at);
  };

  it('砲口は、右回りの向き(yaw)と上向きの角度(pitch)のとおりに動く', () => {
    const s = new EnemyShip();
    s.object.position.set(900, 0, -5300);
    s.object.rotation.y = 0.8;
    for (const { i, kind } of parts) {
      if (kind !== 'gun') continue;
      for (const [yaw, pitch] of [[0, 0], [Math.PI / 2, 0], [-1.2, 0.5], [2.6, 1.2]]) {
        s.setPart(i, { yaw, pitch, hp: 1 });
        const d = aim(s, i), flat = Math.hypot(d.x, d.z);
        expect(flat).toBeGreaterThan(4);
        // 砲身の付け根が中心から少し前にあるので、向きだけを比べる
        expect(Math.sin(Math.atan2(d.x, -d.z) - yaw)).toBeCloseTo(0, 1);
        expect(d.y).toBeCloseTo(0.7 + Math.sin(pitch) * 12.6, 1);
      }
    }
  });

  it('連装の砲口は交互に、発射機は8つの筒を順に返す', () => {
    const s = new EnemyShip();
    s.update(0.016);
    const seen = (i: number, n: number) => new Set(Array.from({ length: n }, () => s.muzzle(i, V3()).toArray().map((x) => x.toFixed(2)).join())).size;
    expect(seen(0, 10)).toBe(2);
    expect(seen(4, 16)).toBe(8);
  });

  it('壊れた砲台は、そのあと向きを指示されても動かない', () => {
    const s = new EnemyShip();
    s.setPart(0, { yaw: 1, pitch: 0.3, hp: 1 });
    const before = aim(s, 0);
    s.setPart(0, { yaw: -2, pitch: 0, hp: 0 });
    expect(aim(s, 0).distanceTo(before)).toBeLessThan(1e-6);
  });

  it('艦橋が壊れると塔が倒れ、耐久を戻すと元に戻る', () => {
    const s = new EnemyShip(), i = parts.findIndex((p) => p.kind === 'bridge');
    const inside = s as unknown as { bones: Bones; tower: { crown: number } };
    /** 塔のかぶとの高さ */
    const top = () => inside.bones.carry(inside.tower.crown, new Vector3(22, 60, 14)).y;
    s.update(0.016);
    expect(top()).toBeCloseTo(60, 3);
    s.setPart(i, { yaw: 0, pitch: 0, hp: 0 });
    for (let k = 0; k < 150; k++) s.update(1 / 60);
    expect(top()).toBeLessThan(40);
    s.setPart(i, { yaw: 0, pitch: 0, hp: 1 });
    s.update(0.016);
    expect(top()).toBeCloseTo(60, 3);
  });
});
