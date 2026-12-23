import { Box3, BufferGeometry, Group, Mesh, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { computeBuild, DEFAULT_LOADOUT, PARTS, type BodyId, type PartDef } from '../src/data/parts';
import type { Airframe, JetState } from '../src/render/airframe';
import { AIRFRAMES, Pivot } from '../src/render/jet';
import { addonsFor, sweepAngle, type Addon } from '../src/render/jet-addons';

/** 標準機のほかに、小型で単発のツバメと、大型で双胴のオオワシでも調べる */
const FRAMES = PARTS.filter((p) => p.slot === 'body').map((p): [string, PartDef, Airframe] => [p.name, p, AIRFRAMES[p.look!.body as BodyId]]);
const STATE: JetState = { pitch: 0, roll: 0, brake: 0, burner: 0, gear: 0, speed: 0, firing: false, heat: 0, missiles: null };
/** 外付けの部品で見た目が変わる装備 */
const DRESSED = PARTS.filter((p) => ['engine', 'wing', 'tank', 'gun', 'missile'].includes(p.slot));

const tris = (g: BufferGeometry) => g.getAttribute('position').count / 3;
/** その装備だけを替えたときに付く部品。ミサイル以外では、標準ミサイルを除く */
const added = (p: PartDef, f: Airframe) => {
  const base = new Set(addonsFor(DEFAULT_LOADOUT, f).map((a) => a.geo));
  return addonsFor({ ...DEFAULT_LOADOUT, [p.slot]: p.id }, f).filter((a) => p.slot === 'missile' || !base.has(a.geo));
};
const place = (a: Addon, s: Partial<JetState>) => {
  const o = new Group().add(new Mesh(a.geo));
  a.move?.(o, { ...STATE, ...s }, 0.016);
  o.updateMatrixWorld(true);
  return o;
};

// ------------------------------------------------------------ 触れているかを調べる道具

const CELL = 0.06;
/** 面の通る場所を覚えておく、細かいます目 */
class Touch {
  private readonly cells = new Set<string>();
  /** 三角形の上を、ます目より細かい間隔でたどる */
  private *walk(a: Vector3, b: Vector3, c: Vector3) {
    const n = Math.max(1, Math.ceil(Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / (CELL * 0.8)));
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) yield [0, 1, 2].map((k) => Math.floor((a.getComponent(k) + ((b.getComponent(k) - a.getComponent(k)) * i + (c.getComponent(k) - a.getComponent(k)) * j) / n) / CELL));
  }
  add(t: Vector3[]) {
    for (let i = 0; i < t.length; i += 3) for (const [x, y, z] of this.walk(t[i], t[i + 1], t[i + 2])) this.cells.add(`${x},${y},${z}`);
  }
  near(t: Vector3[]) {
    for (let i = 0; i < t.length; i += 3) for (const [x, y, z] of this.walk(t[i], t[i + 1], t[i + 2])) {
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) if (this.cells.has(`${x + dx},${y + dy},${z + dz}`)) return true;
    }
    return false;
  }
}
const points = (o: Mesh | BufferGeometry) => {
  const g = o instanceof Mesh ? o.geometry : o, a = g.getAttribute('position');
  return Array.from({ length: a.count }, (_, i) => { const v = new Vector3().fromBufferAttribute(a, i); return o instanceof Mesh ? v.applyMatrix4(o.matrixWorld) : v; });
};
/** 頂点を共有する三角形ごとにまとめる */
function pieces(p: Vector3[]) {
  const id = new Map<string, number>(), up: number[] = [];
  const root = (i: number): number => (up[i] === i ? i : (up[i] = root(up[i])));
  const at = p.map((v) => {
    const k = v.toArray().map((x) => Math.round(x * 5000)).join();
    let i = id.get(k);
    if (i === undefined) { id.set(k, (i = up.length)); up.push(i); }
    return i;
  });
  for (let i = 0; i < at.length; i += 3) for (const j of [1, 2]) up[root(at[i + j])] = root(at[i]);
  const out = new Map<number, Vector3[]>();
  for (let i = 0; i < at.length; i++) { const r = root(at[i]); (out.get(r) ?? out.set(r, []).get(r)!).push(p[i]); }
  return [...out.values()];
}
const bodies = new Map<Airframe, Touch>();
const bodyOf = (f: Airframe) => {
  let t = bodies.get(f);
  if (!t) {
    bodies.set(f, (t = new Touch()));
    const g = f.parts();
    for (const x of [g.hull, g.nozzleRound, g.brake, ...g.outerWing, ...g.flap, ...g.aileron, ...g.stab, ...g.rail]) t.add(points(x));
  }
  return t;
};
/** 機体にも、機体に付いた部品にも触れていないかたまり */
function floating(list: Vector3[][], f: Airframe) {
  const body = bodyOf(f), own = new Touch();
  let rest = list;
  for (;;) {
    const next = rest.filter((p) => {
      if (!body.near(p) && !own.near(p)) return true;
      own.add(p);
      return false;
    });
    if (!next.length || next.length === rest.length) return next;
    rest = next;
  }
}
const middle = (p: Vector3[]) => p.reduce((s, v) => s.add(v), new Vector3()).divideScalar(p.length).toArray().map((x) => +x.toFixed(2)).join(', ');

describe.each(FRAMES)('外付けの部品(%s)', (_, body, f) => {
  it.each(DRESSED.map((p) => [p.name, p] as const))('%s: 形が正しく、機体から浮いていない', (_name, p) => {
    const list = added(p, f);
    for (const { geo } of list) {
      for (const k of ['position', 'normal', 'aKind']) {
        const a = geo.getAttribute(k);
        expect(a.count).toBe(geo.getAttribute('position').count);
        expect((a.array as Float32Array).every(Number.isFinite)).toBe(true);
      }
    }
    expect(list.reduce((n, a) => n + tris(a.geo), 0)).toBeLessThanOrEqual(4000);
    const parts = list.flatMap((a) => pieces(points(place(a, {}).children[0] as Mesh)));
    expect(floating(parts, f).map(middle)).toEqual([]);
    // 単発の機体で、左右の部品が同じ場所に重なっていない
    const boxes = parts.map((q) => [Math.min, Math.max].flatMap((m) => [0, 1, 2].map((k) => q.reduce((s, v) => m(s, v.getComponent(k)), m === Math.min ? Infinity : -Infinity).toFixed(3))).join());
    expect(new Set(boxes).size).toBe(boxes.length);
  });

  it.each(DRESSED.filter((p) => p.slot === 'missile').map((p) => [p.name, p] as const))('%s: 積める数だけ並び、撃つたびに左右交互に減る', (_name, p) => {
    // 積める数は、機体によって1発ずつ変わる
    const l = { ...DEFAULT_LOADOUT, body: body.id, missile: p.id }, b = computeBuild(l), n = Math.max(1, b.missile.count + b.stats.missiles);
    const list = addonsFor(l, f).filter((a) => a.move && !place(a, { missiles: 0 }).visible && place(a, {}).visible);
    expect(list.length).toBe(n);
    const box = list.map((a) => new Box3().setFromObject(place(a, {})));
    for (let left = n; left >= 0; left--) expect(list.filter((a) => place(a, { missiles: left }).visible).length).toBe(left);
    for (let left = n; left > 0; left--) {
      const gone = list.findIndex((a) => place(a, { missiles: left }).visible && !place(a, { missiles: left - 1 }).visible);
      expect(Math.sign(box[gone].getCenter(new Vector3()).x)).toBe(left % 2 ? 1 : -1);
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) expect(box[i].clone().expandByScalar(-0.015).intersectsBox(box[j])).toBe(false);
  });

  it('可変翼が動いても、翼の下のミサイルは前を向いたまま', () => {
    const sweep = f.hinges.sweep, l = { ...DEFAULT_LOADOUT, wing: 'wing-swing' };
    for (const [i, on] of (['wingR', 'wingL'] as const).entries()) {
      const list = addonsFor(l, f).filter((a) => a.on === on && !place(a, { missiles: 0 }).visible);
      expect(list.length).toBeGreaterThan(0);
      for (const speed of [0, 330, 600]) for (const a of list) {
        const wing = new Pivot(sweep, i ? -1 : 1).add(place(a, { speed }));
        wing.turn(-sweepAngle(speed));
        wing.group.updateMatrixWorld(true);
        expect(new Vector3(0, 0, -1).transformDirection(wing.group.children[0].children[0].matrixWorld).z).toBeCloseTo(-1, 5);
      }
    }
  });

  it('動かしても、位置が壊れない', () => {
    for (const p of DRESSED) for (const a of added(p, f)) for (const s of [{ pitch: 1, roll: -1, brake: 1, burner: 1.3, gear: 1, speed: 600, firing: true, heat: 1, missiles: 0 }, { pitch: -1, roll: 1, speed: 120 }]) {
      expect(place(a, s).matrixWorld.elements.every(Number.isFinite), p.name).toBe(true);
    }
  });
});
