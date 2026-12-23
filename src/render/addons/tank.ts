import { partById } from '../../data/parts';
import type { Airframe } from '../airframe';
import { V, both, box, foilPiece, lathe, pipe, rod } from '../geo';
import { K, tint } from '../jet-materials';
import { bolt, edged, hoop, make, power, powered, range, slab, type Addon } from './kit';

const RED = tint(0xc4261a), DEEP_RED = tint(0xa81812);
/** 背中のいちばん前は、機関銃の部品(gun.ts)が使う。燃料の部品は、そのすぐ後ろから始める */
const BACK = 0.8;

/** 両端が丸い筒。bands は、色を変える帯の [始まり, 終わり, 材質]。前からの割合 0..1 で書く */
function capsule(x: number, y: number, z0: number, z1: number, r: number, kind: number, bands: [number, number, number][] = [], seg = 18) {
  const len = z1 - z0, cuts = [0, ...bands.flatMap(([a, b]) => [a, b]), 1].map((t) => z0 + r + (len - r * 2) * t);
  const nose = range(0, 4, 4).map((i): [number, number] => { const a = (i / 5) * (Math.PI / 2); return [r * Math.sin(a), z0 + r - r * Math.cos(a)]; });
  const tail = [...nose].reverse().map(([q, z]): [number, number] => [q, z0 + z1 - z]);
  const kindAt = (i: number) => { const j = i - nose.length; return j >= 0 && j < cuts.length - 1 && j % 2 ? bands[(j - 1) / 2][2] : kind; };
  return lathe([...nose, ...cuts.map((z): [number, number] => [r, z]), ...tail], seg, kindAt, x, y);
}

/** 攻勢タンク: 背中の両わきの、赤い帯のタンク。管が機首の機銃へつながる */
function attack(f: Airframe): Addon[] {
  const { spine: s, gun: g } = f.mounts, x = s.half + 0.15, z0 = s.z0 + BACK + 0.1, z1 = z0 + 2.0, y = s.y(z0 + 1) + 0.03, top = s.y(s.z0);
  const nose = (d: number, k: number) => V(g.r * (1 + 0.42 * d) * k, g.at.y - g.r * 0.85, g.at.z + d);
  return [{
    geo: make(f, 'attack', () => [
      capsule(x, y, z0, z1, 0.2, K.white, [[0.06, 0.2, RED], [0.42, 0.56, RED], [0.84, 0.98, RED]]),
      lathe([[0.1, z1 - 0.06], [0.1, z1 + 0.08], [0, z1 + 0.1]], 12, K.dark, x, y),
      ...[0.5, 1.45].map((d) => box(x - 0.05, y - 0.15, z0 + d, 0.36, 0.2, 0.12, K.dark)),
      // 背中から操縦席の脇へ延び、機体の中を通って、機首でまた外へ出る
      pipe([V(x, y, z0 + 0.1), V(x, y - 0.02, z0 - 0.3), V(x, top - s.half * 0.26, s.z0), V(x + 0.02, top - s.half * 0.46, s.z0 - 0.8), V(x + 0.04, top - s.half * 1.05, s.z0 - 1.6)], 0.052, 22, 8, RED),
      pipe([nose(2.1, 0.7), nose(1.6, 0.98), nose(0.9, 1.0), nose(0.3, 1.02), V(g.r * 0.45, g.at.y - 0.02, g.at.z - 0.08)], 0.045, 18, 8, RED),
      box(nose(1.1, 1).x, nose(1.1, 1).y, g.at.z + 1.1, 0.13, 0.13, 0.09, K.dark),
    ].flatMap(both)),
  }];
}

/** 共鳴タンク: 背中の筒を囲む3つの輪が、淡く光る。アフターバーナーを使うと明るくなる */
function resonance(f: Airframe): Addon[] {
  const s = f.mounts.spine, z0 = s.z0 + BACK, z1 = z0 + 1.55, y = s.y((z0 + z1) / 2) + 0.1, R = Math.max(0.42, s.half * 1.1);
  const rings = () => [0.3, 0.775, 1.25].map((d, i) => hoop(V(0, y, z0 + d), i === 1 ? R * 1.16 : R, i === 1 ? 0.05 : 0.04, K.reso, 40, 8));
  let shown = 0;
  return [
    { geo: make(f, 'reso', () => [
      capsule(0, y, z0, z1, 0.2, K.dark, [[0.02, 0.1, K.steel], [0.9, 0.98, K.steel]]),
      ...[0.3, 0.775, 1.25].flatMap((d) => both(box(R * 0.72, y - 0.1, z0 + d, R * 0.6, 0.06, 0.12, K.steel))),
      box(0, s.y(z0 + 0.7) - 0.02, z0 + 0.775, 0.5, 0.16, 1.3, K.dark),
    ]) },
    {
      geo: powered(make(f, 'reso/ring', rings, 60)),
      move(o, s, dt) {
        shown += (Math.min(1, s.burner) - shown) * (1 - Math.exp(-3 * dt));
        power(o, shown);
      },
    },
  ];
}

/** 冷却循環ライン: 背中の両わきを走る、青い管の輪 */
function coolant(f: Airframe): Addon[] {
  const s = f.mounts.spine, a = s.half + 0.02, b = a + 0.17, r = 0.062, front = s.z0 + 0.45, back = s.z1 - 0.1;
  const low = (x: number) => 0.02 + 0.45 * Math.max(0, x - s.half) * (1 + (x - s.half) * 3), at = (x: number, z: number, down = 0) => V(x, s.y(z) - low(x) - down, z);
  const zs = range(front + 0.35, back - 0.3, 5);
  return [{
    geo: make(f, 'coolant', () => [
      pipe([at(a, front, 0.35), at(a, front + 0.1, 0.05), ...zs.map((z) => at(a, z)), at((a + b) / 2, back), ...[...zs].reverse().map((z) => at(b, z)), at(b, front + 0.1, 0.05), at(b, front, 0.35)], r, 64, 7, K.coolant),
      ...range(0, 3, 3).map((i) => { const z = front + 0.5 + ((back - front - 0.9) * i) / 3; return box((a + b) / 2, at((a + b) / 2, z).y - 0.02, z, b - a + 0.2, 0.17, 0.1, K.dark); }),
      // 循環ポンプ
      rod(at((a + b) / 2, front + 0.02, 0.0), at((a + b) / 2, front + 0.36, -0.04), 0.15, 14, K.white),
      rod(at((a + b) / 2, front + 0.14, -0.012), at((a + b) / 2, front + 0.22, -0.025), 0.157, 14, K.coolant),
    ].flatMap(both), 50),
  }];
}

/** 背水タンク: 腹に抱えた赤い非常用タンク(腹の前のほうは、重機関砲が使う)。背中の後ろに、赤い起動用の小びんが付く */
function last(f: Airframe): Addon[] {
  const { belly: b, spine: s } = f.mounts, z0 = b.z0 + (b.z1 - b.z0) * 0.42, z1 = z0 + 4.4, mid = z0 + 2.1, y = b.y(mid) - 0.4, zb = s.z1 - 1.1, yb = s.y(zb + 0.5) + 0.06;
  return [{
    geo: make(f, 'last', () => [
      lathe([[0, z0], [0.1, z0 + 0.1], [0.22, z0 + 0.4], [0.31, z0 + 0.9], [0.33, z0 + 1.4], [0.33, z0 + 1.62], [0.33, z0 + 1.84], [0.33, z0 + 3.0], [0.27, z0 + 3.6], [0.14, z0 + 4.15], [0.05, z1]], 22, (i) => (i === 5 ? K.white : i > 8 ? K.dark : DEEP_RED), 0, y, { capB: K.dark }),
      foilPiece([{ le: V(0, y + 0.25, mid - 0.9), chord: 1.9, th: 0.09 }, { le: V(0, b.y(mid) + 0.12, mid - 1.1), chord: 2.2, th: 0.09 }], 0, 1, 5, K.paint),
      ...both(foilPiece([{ le: V(0.18, y, z1 - 0.95), chord: 0.65, th: 0.05 }, { le: V(0.62, y - 0.04, z1 - 0.55), chord: 0.4, th: 0.05 }], 0, 1, 3, DEEP_RED, V(0, 1, 0))),
      capsule(0, yb, zb, zb + 1.15, 0.17, DEEP_RED, [[0.4, 0.56, K.white]]),
      ...[0.3, 0.85].map((d) => box(0, yb - 0.12, zb + d, 0.24, 0.16, 0.1, K.dark)),
    ]),
  }];
}

/** 軽量タンク: 穴をあけて軽くした、小さな覆い */
function light(f: Airframe): Addon[] {
  const s = f.mounts.spine, w = s.half * 0.8, z0 = s.z0 + BACK, len = 1.25, h = 0.045;
  const at = (u: number, v: number, lift: number) => { const x = (u * 2 - 1) * w, z = z0 + v * len; return V(x, s.y(z) - 0.045 * (x / s.half) ** 2 + lift, z); };
  return [{
    geo: make(f, 'light', () => [
      slab(at, h, edged(K.white, K.accent, 6, 4), 6, 4, 0.08, 0.1),
      ...[0.28, 0.72].flatMap((u) => [0.17, 0.39, 0.61, 0.83].map((v) => rod(at(u, v, h - 0.02), at(u, v, h + 0.004), 0.085, 14, K.black))),
      ...[0.05, 0.95].flatMap((u) => [0.06, 0.94].map((v) => bolt(at(u, v, h * 0.7), V(0, 1, 0), 0.03))),
    ]),
  }];
}

export function tankAddons(id: string, f: Airframe): Addon[] {
  const look = partById(id).look ?? {};
  if (look.attack) return attack(f);
  if (look.reso) return resonance(f);
  if (look.coolant) return coolant(f);
  if (look.last) return last(f);
  if (look.light) return light(f);
  return [];
}
