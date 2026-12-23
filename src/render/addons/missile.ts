import type { BufferGeometry, Vector3 } from 'three';
import { computeBuild, partById, type Loadout } from '../../data/parts';
import type { Airframe, Hinge } from '../airframe';
import { V, ball, box, foilPiece, lathe, merge, mirror, pipe, rod } from '../geo';
import { K, glow, tint } from '../jet-materials';
import { missile as standard } from '../jet-parts';
import { hoop, make, range, sweepAngle, turn, vivid, type Addon } from './kit';

/** 翼の下に吊るミサイル。中心 c に置いた形と、いちばん太い所の半径 r、横に並べるときの半分の幅 half */
interface Shape {
  r: number;
  half: number;
  build(c: Vector3): BufferGeometry[];
}

/** 回転体の胴。rows は [半径, 前からの割合, その先の材質] */
const hull = (c: Vector3, len: number, rows: [number, number, number][], seg = 14) =>
  lathe(rows.map(([r, t]) => [r, c.z + (t - 0.5) * len] as [number, number]), seg, (i) => rows[i][2], c.x, c.y, { capB: K.black });
/** 胴のまわりに等間隔で並ぶひれ。z は付け根の前端(中心から)、sweep は先端が後ろへ下がる量 */
const fins = (c: Vector3, r: number, z: number, root: number, tip: number, span: number, sweep: number, kind: number, tipKind = kind, n = 4, turnBy = Math.PI / 4) => range(0, n - 1, n - 1).flatMap((i) => {
  const a = turnBy + (i / n) * Math.PI * 2, d = V(Math.cos(a), Math.sin(a), 0);
  const at = (t: number) => ({ le: V(c.x, c.y, c.z + z + sweep * t).addScaledVector(d, r * 0.85 + (span + r * 0.15) * t), chord: root + (tip - root) * t, th: 0.05 });
  return tipKind === kind ? [foilPiece([at(0), at(1)], 0, 1, 2, kind)] : [foilPiece([at(0), at(0.62)], 0, 1, 2, kind), foilPiece([at(0.62), at(1)], 0, 1, 2, tipKind)];
});

/** 種類ごとの形。大きさの倍率 k と、飛ぶときの色 color は missiles.ts の値を使う */
const SHAPES: Record<string, (k: number, color: number) => Shape> = {
  // 標準
  'msl-std': () => ({ r: 0.09, half: 0.24, build: (c) => [standard(c, 3.5, 0.09, 12, 1.15)] }),
  // 小蜂: 黄色と黒のしま模様の小型
  'msl-bee': (k, color) => {
    const r = 0.11 * k, len = 3.3 * k, C = tint(vivid(color));
    return { r, half: 0.14, build: (c) => [
      hull(c, len, [[0, 0, K.visor], [r * 0.7, 0.03, K.visor], [r, 0.1, C], [r, 0.3, K.dark], [r, 0.4, C], [r, 0.55, K.dark], [r, 0.65, C], [r, 0.82, K.dark], [r, 0.92, C], [r, 1, C]], 10),
      ...fins(c, r, len * 0.28, 0.36, 0.2, 0.09, 0.16, K.missile),
    ] };
  },
  // 大鉈: 太く長い胴に、鉈のような四角いひれ
  'msl-axe': (k, color) => {
    const r = 0.115 * k, len = 2.6 * k, C = tint(vivid(color));
    return { r, half: 0.46, build: (c) => [
      hull(c, len, [[0, 0, K.dark], [r * 0.45, 0.03, K.dark], [r * 0.8, 0.1, K.dark], [r, 0.2, K.steel], [r, 0.3, C], [r, 0.36, K.steel], [r, 0.86, C], [r, 0.94, K.dark], [r * 0.86, 1, K.dark]], 20),
      ...fins(c, r, -len * 0.16, 1.5, 1.3, 0.09, 0.16, K.steel),
      ...fins(c, r, len * 0.5 - 1.0, 0.95, 0.85, 0.32, 0.1, K.steel, C),
    ] };
  },
  // 燕尾: 短い胴に、大きな翼と、ふたまたに分かれた長い尾
  'msl-swallow': (k, color) => {
    const r = 0.1 * k, len = 2.8 * k, C = tint(vivid(color));
    return { r, half: 0.4, build: (c) => [
      hull(c, len, [[0, 0, K.visor], [r * 0.6, 0.05, K.visor], [r, 0.18, K.missile], [r, 0.62, C], [r, 0.7, K.missile], [r, 0.92, C], [r * 0.9, 1, C]], 12),
      ...fins(c, r, -len * 0.2, 0.95, 0.16, 0.44, 0.72, K.missile, C),
      ...fins(c, r, len * 0.34, 0.34, 0.1, 0.26, 0.78, C),
    ] };
  },
  // 花火: 先の丸い太い筒。6つの子弾の合わせ目が見える
  'msl-flower': (k, color) => {
    const r = 0.135 * k, len = 2.6 * k, C = tint(vivid(color));
    return { r, half: 0.34, build: (c) => [
      hull(c, len, [...range(0, 4, 4).map((i): [number, number, number] => [r * Math.sin((i * Math.PI) / 8), ((1 - Math.cos((i * Math.PI) / 8)) * r) / len, C]), [r, 0.3, K.white], [r, 0.62, C], [r, 0.7, K.missile], [r, 0.93, C], [r * 0.8, 1, K.dark]], 18),
      ...range(0, 5, 5).map((i) => { const a = (i / 6) * Math.PI * 2 + 0.52, x = c.x + Math.cos(a) * r, y = c.y + Math.sin(a) * r; return rod(V(x, y, c.z - len * 0.5 + r), V(x, y, c.z + len * 0.2), 0.016, 5, K.dark); }),
      ...fins(c, r, len * 0.5 - 0.5, 0.46, 0.3, 0.17, 0.16, K.missile, C),
    ] };
  },
  // 見切り弾: 先が、大きなセンサーの目
  'msl-keen': (k, color) => {
    const r = 0.095 * k, len = 3.4 * k, C = tint(vivid(color)), z = (c: Vector3) => c.z - len * 0.5;
    return { r: r * 1.35, half: 0.26, build: (c) => [
      ball(V(c.x, c.y, z(c) + 0.02), r * 1.05, r * 1.05, r * 1.0, 14, glow(vivid(color))),
      hull(c, len, [[r * 0.95, 0, K.dark], [r * 1.35, 0.005, K.chrome], [r * 1.35, 0.03, K.dark], [r * 1.35, 0.09, K.dark], [r, 0.14, K.missile], [r, 0.4, C], [r, 0.47, K.missile], [r, 0.9, C], [r, 1, C]]),
      ...fins(c, r, -len * 0.26, 0.3, 0.1, 0.14, 0.2, K.dark),
      ...fins(c, r, len * 0.5 - 0.5, 0.46, 0.22, 0.24, 0.24, K.missile, C),
    ] };
  },
  // 手綱: 後ろに、操縦用の大きなひれと、つり柱へ戻る線
  'msl-rein': (k, color) => {
    const r = 0.095 * k, len = 3.3 * k, C = tint(vivid(color)), end = len * 0.5;
    return { r, half: 0.4, build: (c) => [
      hull(c, len, [[0, 0, K.dark], [r * 0.6, 0.04, K.dark], [r, 0.14, K.missile], [r, 0.3, C], [r, 0.37, K.missile], [r, 0.84, K.dark], [r * 1.35, 0.86, C], [r * 1.35, 0.97, K.dark], [r, 1, K.dark]]),
      ...fins(c, r, end - 0.72, 0.62, 0.5, 0.36, 0.2, K.missile, C, 4, 0),
      // 左右のひれの先から後ろへたるみ、胴の上へ戻る線
      ...[1, -1].map((s) => pipe([V(c.x + s * 0.36, c.y, c.z + end - 0.1), V(c.x + s * 0.34, c.y - 0.1, c.z + end + 0.35), V(c.x + s * 0.16, c.y - 0.12, c.z + end + 0.72), V(c.x + s * 0.02, c.y + 0.02, c.z + end + 0.5), V(c.x, c.y + 0.05, c.z + end - 0.02)], 0.021, 12, 5, C)),
    ] };
  },
  // 残り火: 後ろ向きに吊る。先が赤く光って見える
  'msl-ember': (k, color) => {
    const r = 0.1 * k, len = 3.2 * k, C = tint(vivid(color));
    return { r, half: 0.24, build: (c) => {
      const front = [
        ball(V(c.x, c.y, c.z - len * 0.5 + r * 0.75), r * 0.95, r * 0.95, r * 1.0, 14, glow(vivid(color))),
        hull(c, len, [[r * 0.98, 0.035, K.chrome], [r * 1.15, 0.045, K.dark], [r * 1.1, 0.12, C], [r, 0.2, K.missile], [r, 0.56, C], [r, 0.64, K.missile], [r, 0.97, K.dark], [r, 1, K.dark]]),
        ...fins(c, r, -len * 0.3, 0.24, 0.1, 0.13, 0.14, K.dark), ...fins(c, r, len * 0.5 - 0.42, 0.4, 0.2, 0.19, 0.2, K.missile),
      ];
      // 向きを前後逆にする。面の裏表が変わらないよう、上下の軸で半回転させる
      return front.map((g) => g.translate(-c.x, -c.y, -c.z).rotateY(Math.PI).translate(c.x, c.y, c.z));
    } };
  },
  // ゆさぶり: 青い帯の細身
  'msl-shake': (k, color) => {
    const r = 0.072 * k, len = 3.9 * k, C = tint(vivid(color));
    return { r, half: 0.24, build: (c) => [
      hull(c, len, [[0, 0, C], [r * 0.45, 0.06, C], [r, 0.18, K.white], [r, 0.26, C], [r, 0.34, K.white], [r, 0.44, C], [r, 0.52, K.white], [r, 0.62, C], [r, 0.7, K.white], [r, 0.88, C], [r, 1, C]], 12),
      ...range(0, 1, 1).map((i) => hoop(V(c.x, c.y, c.z - len * (0.08 - i * 0.18)), r * 1.25, 0.016, C, 14, 5)),
      ...fins(c, r, len * 0.5 - 0.5, 0.48, 0.18, 0.2, 0.3, K.white, C),
    ] };
  },
};

/** 積める数だけ、内側のつり柱から左右交互に並べる。つり柱が足りなければ、1本に2発、3発と並べて吊る */
export function missileAddons(l: Loadout, f: Airframe): Addon[] {
  const { missile: spec, stats } = computeBuild(l), n = Math.max(1, spec.count + stats.missiles), { pylons } = f.mounts, P = pylons.length;
  const { r, half, build } = SHAPES[l.missile](spec.look.scale, spec.look.color), swing = !!partById(l.wing).look?.swing;
  /** 1本のつり柱に付く数。右から先に増える */
  const load = (j: number, side: number) => Math.floor((((n + (side > 0 ? 1 : 0)) >> 1) - j - 1) / P) + 1;
  const racks = new Set<string>();
  const out: Addon[] = [];
  for (let k = 0; k < n; k++) {
    const side = k % 2 ? -1 : 1, order = k >> 1, j = order % P, layer = Math.floor(order / P), p = pylons[j], total = load(j, side);
    // 胴の上の面を、標準ミサイル(半径 0.09)と同じ高さにそろえる
    const top = p.y + 0.09 - (total > 1 ? 0.07 : 0), c = V(p.x + (total > 1 && layer < 2 ? (layer ? -half : half) : 0), top - r - (layer > 1 ? half * 1.7 : 0), p.z);
    const on = p.x > f.hinges.sweep.pivot.x ? (side > 0 ? 'wingR' : 'wingL') as 'wingR' | 'wingL' : undefined;
    const add = (key: string, geo: () => BufferGeometry[], at: Vector3, seen: (missiles: number | null) => boolean) => {
      const hinge: Hinge = { pivot: at, axis: f.hinges.sweep.axis };
      out.push({
        geo: make(f, `${key}/${side}`, () => (side > 0 ? geo() : [mirror(merge(geo()))])), on,
        move(o, s) {
          o.visible = seen(s.missiles);
          // 可変翼では、翼が回っても前を向いたままにする
          if (on && swing) turn(o, hinge, side, sweepAngle(s.speed));
        },
      });
    };
    add(`${l.missile}/${j}/${layer}/${total}`, () => build(c), V(p.x, p.y, p.z), (left) => left === null || left > k);
    const rack = `${j}/${side}`;
    if (total > 1 && !racks.has(rack)) {
      racks.add(rack);
      add(`rack/${j}/${total}/${half}`, () => [box(p.x, p.y + 0.055, p.z, half * 2 + 0.08, 0.05, 0.9, K.dark), box(p.x, p.y + 0.085, p.z, 0.09, 0.06, 1.3, K.dark), ...(total > 2 ? [box(p.x, p.y - half * 0.8, p.z, 0.05, half * 1.7, 0.5, K.dark)] : [])], V(p.x, p.y, p.z), () => true);
    }
  }
  return out;
}
