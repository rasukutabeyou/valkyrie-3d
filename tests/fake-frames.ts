import { BufferAttribute, BufferGeometry, Vector3 } from 'three';
import type { Airframe, Hinge, JetParts, Mounts } from '../src/render/airframe';
import { V, both, finish, foilPiece, lathe, loft, merge, profile, superRing, taperBox } from '../src/render/geo';
import { K } from '../src/render/jet-materials';

/**
 * 取り付け位置の数値だけを変えた、仮の機体。部品が標準機の寸法を前提にしていないかを調べる。
 * 形は、取り付け位置から作った簡単な筒と板
 */
const range = (a: number, b: number, n: number) => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
const nothing = () => {
  const g = new BufferGeometry();
  for (const [k, n] of [['position', 3], ['normal', 3], ['aKind', 1]] as const) g.setAttribute(k, new BufferAttribute(new Float32Array(3 * n), n));
  return g;
};

function body(m: Mounts) {
  const { gun, spine, belly, side, nozzle, wing } = m, w = belly.half * 2, z0 = Math.min(spine.z0, belly.z0), tail = nozzle.at.z - 0.6;
  // 機首から尾部まで。z、上の面、下の面、半幅
  const top = (z: number) => spine.y(Math.min(spine.z1, Math.max(spine.z0, z))), bottom = (z: number) => belly.y(Math.min(belly.z1, Math.max(belly.z0, z)));
  const hull = profile([
    [gun.at.z - 1.3, gun.at.y - gun.r, gun.at.y - gun.r - 0.02, 0.02], [gun.at.z, gun.at.y, gun.at.y - gun.r * 2, gun.r],
    ...range(z0, tail, 8).map((z) => [z, top(z), bottom(z), w]),
  ]);
  const ring = (z: number) => { const [, t, b, hw] = hull(z); return superRing(z, 0, (t + b) / 2, hw, (t - b) / 2, (t - b) / 2, 2.4, 32); };
  const wingFoil = [{ le: wing.root.clone().setX(0), chord: wing.rootChord, th: wing.th }, { le: wing.root, chord: wing.rootChord, th: wing.th }, { le: wing.tip, chord: wing.tipChord, th: wing.th }];
  const list = [loft(range(gun.at.z - 1.3, tail, 40).map(ring), { capB: true }), ...both(foilPiece(wingFoil, 0, 1, 12, K.paint, V(0, 1, 0)))];
  // エンジン。外側の側面までの太さの筒
  const pod = lathe([[0, side.z0], [side.x(side.z0) - nozzle.at.x, side.z0 + 0.01], ...range(side.z0 + 0.3, side.z1, 10).map((z) => [side.x(z) - nozzle.at.x, z] as [number, number]), [nozzle.r, side.z1 + 0.1], [nozzle.r * 0.8, nozzle.at.z], [0, nozzle.at.z - 0.3]], 32, (i) => (i > 11 ? K.nozzle : K.paint), nozzle.at.x, nozzle.at.y);
  list.push(...(nozzle.at.x > 0 ? both(pod) : [pod]));
  for (const p of m.pylons) list.push(...both(taperBox(V(p.x, p.y + 0.3, p.z - 0.9), 0.1, 0.44, V(p.x, p.y + 0.3, p.z + 0.8), 0.1, 0.44, K.dark)));
  return finish(merge(list), 40);
}

export function fakeFrame(id: Airframe['id'], mounts: Mounts, eye: Vector3, sweepX: number): Airframe {
  let made: JetParts | null = null;
  const pivot = V(sweepX, mounts.wing.root.y, mounts.wing.root.z + mounts.wing.rootChord * 0.55);
  const at = (z: number, axis = V(1, 0, 0)): Hinge => ({ pivot: V(0, 0, z), axis });
  const hingeLine = (a: number, b: number): Hinge => {
    const p = (x: number) => { const { root, tip, rootChord, tipChord } = mounts.wing, t = (x - root.x) / (tip.x - root.x); return V(x, root.y + (tip.y - root.y) * t, root.z + (tip.z - root.z) * t + (rootChord + (tipChord - rootChord) * t) * 0.755); };
    return { pivot: p(a), axis: p(b).sub(p(a)).normalize() };
  };
  const { root, tip } = mounts.wing;
  return {
    id, mounts,
    hinges: {
      sweep: { pivot, axis: V(0, 1, 0) }, flap: hingeLine(root.x + 0.3, sweepX), aileron: hingeLine(sweepX, tip.x), stab: at(5), rudder: at(5, V(0, 1, 0)), canard: at(-5), brake: { pivot: V(0, 1, mounts.spine.z0 + 2.3), axis: V(1, 0, 0) },
      nozzle: at(mounts.nozzle.at.z - 0.8), noseGear: at(-5), mainGear: at(1), noseDoor: at(-5, V(0, 0, 1)), mainDoor: at(1, V(0, 0, 1)),
    },
    nozzles: (mounts.nozzle.at.x > 0 ? [1, -1] : [1]).map((s) => ({ at: mounts.nozzle.at.clone().setX(mounts.nozzle.at.x * s), r: mounts.nozzle.r * 0.8 })),
    anchors: { wingtipL: V(-tip.x, tip.y, tip.z + 1), wingtipR: V(tip.x, tip.y, tip.z + 1), eye },
    parts: () => (made ??= {
      hull: body(mounts), outerWing: [nothing(), nothing()], rail: [nothing(), nothing()], flap: [nothing(), nothing()], aileron: [nothing(), nothing()], stab: [nothing(), nothing()], rudder: [nothing(), nothing()], brake: nothing(),
      canard: [nothing(), nothing()], winglet: [nothing(), nothing()], conformal: nothing(), scoop: nothing(), nozzleRound: nothing(), nozzleBase: nothing(), nozzleFlaps: [nothing()], crew: nothing(), hudGlass: nothing(), glass: nothing(),
      noseGear: nothing(), noseDoors: [nothing(), nothing()], mainGear: [nothing(), nothing()], mainDoors: [nothing(), nothing()], bays: nothing(), decals: nothing(), outerDecals: [nothing(), nothing()],
    }),
  };
}

const curve = (rows: number[][]) => { const p = profile(rows); return (z: number) => p(z)[1]; };

/** 小型・単発・前進翼。排気口は中央に1つ */
export const SMALL = fakeFrame('swallow', {
  wing: { root: V(0.85, 0.15, 0.7), rootChord: 3.2, tip: V(5.1, 0.25, -1.3), tipChord: 1.5, th: 0.055 },
  spine: { z0: -0.5, z1: 3.8, half: 0.3, y: curve([[-0.5, 0.85], [1.5, 0.82], [3.8, 0.66]]) },
  belly: { z0: -3.4, z1: 3.2, half: 0.32, y: curve([[-3.4, -0.58], [0, -0.62], [3.2, -0.56]]) },
  side: { z0: -0.9, z1: 4.8, y: 0, x: curve([[-0.9, 0.78], [1.5, 0.8], [4.8, 0.66]]) },
  nozzle: { at: V(0, 0.02, 6.4), r: 0.56 },
  gun: { at: V(0, 0.12, -6.3), r: 0.3 },
  pylons: [V(2.0, -0.45, 1.3), V(3.6, -0.4, 0.55)],
}, V(0, 0.95, -3), 2.8);

/** 大型・双胴・幅16m。エンジンの胴が外へ離れている */
export const LARGE = fakeFrame('eagle', {
  wing: { root: V(3.45, 0.3, -1.6), rootChord: 5.4, tip: V(8.1, 0.35, 1.3), tipChord: 2.5, th: 0.06 },
  spine: { z0: -1.6, z1: 2.8, half: 0.5, y: curve([[-1.6, 1.12], [1, 1.05], [2.8, 0.8]]) },
  belly: { z0: -5.6, z1: 2.6, half: 0.5, y: curve([[-5.6, -0.85], [0, -0.92], [2.6, -0.7]]) },
  side: { z0: -2.4, z1: 8, y: 0.1, x: curve([[-2.4, 3.3], [2, 3.5], [8, 3.35]]) },
  nozzle: { at: V(2.6, 0.12, 9.7), r: 0.74 },
  gun: { at: V(0, 0.1, -8.6), r: 0.42 },
  pylons: [V(4.4, -0.5, 1.2), V(5.7, -0.48, 1.8), V(6.9, -0.45, 2.3)],
}, V(0, 1.25, -5), 5.3);
