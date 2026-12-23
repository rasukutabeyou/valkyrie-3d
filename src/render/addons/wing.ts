import type { BufferGeometry, Vector3 } from 'three';
import { partById } from '../../data/parts';
import type { Airframe, Hinge, JetState } from '../airframe';
import { V, ball, both, foilPiece, halfThick, lathe, loft, mirror, outward, type Foil } from '../geo';
import { K, glow, tint } from '../jet-materials';
import { UP, aileronAngle, bolt, carry, clamp, edged, flapAngle, make, onWing, range, slab, turn, wingAt, type Addon } from './kit';

/** 塗装がはげた鋼板の縁と、ボルトの頭。明るすぎると、小さな画面でちらつく */
const WORN = tint(0x7e868c);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const SIDES = [1, -1] as const;
/** 主翼の外側(可変翼で動く側)に付けるときの入れ物の名前 */
const outer = (side: number) => (side > 0 ? 'wingR' : 'wingL') as 'wingR' | 'wingL';
const sided = (f: Airframe, key: string, side: number, build: () => BufferGeometry[], crease?: number) =>
  make(f, `${key}/${side}`, () => (side > 0 ? build() : build().map(mirror)), crease);

/** 主翼の後縁に部品を付け始める x。エンジンの脇の部品とぶつからない所 */
const clearX = ({ mounts: { wing: w, side } }: Airframe) => Math.max(w.root.x, side.x(clamp(w.root.z + w.rootChord, side.z0, side.z1))) + 0.65;

/** 可変翼: 付け根の厚い覆いと、回る軸の丸いふた。外側の翼は、丸い付け根が覆いの中を滑る */
function swing(f: Airframe): Addon[] {
  const m = f.mounts, p = f.hinges.sweep.pivot, s = wingAt(m, p.x), front = p.z - s.le.z;
  const at = (x: number, z: number, side: number, lift: number) => { const w = wingAt(m, x); return onWing(m, x, (z - w.le.z) / w.chord, side, lift); };
  /** 覆い。内側の翼に固定する。後ろほど浮かせ、下でフラップが動けるようにする */
  const glove = (side: number) => {
    const back = side > 0 ? 1.0 : 0.72;
    return slab((u, v, lift) => {
      const x = p.x - 1.15 + u * 1.17, w = wingAt(m, x), fr = 0.03 + v * (back - 0.03);
      return at(x, w.le.z + fr * w.chord, side, lift + (side > 0 ? 0.09 * Math.max(0, fr - 0.6) / 0.4 : 0));
    }, 0.045, edged(K.paint, K.dark, 4, 7), 4, 7, 0.05);
  };
  const cap = (side: number) => {
    const y = at(p.x, p.z, side, 0).y, dir = side > 0 ? 1 : -1, k = s.chord * 0.2, disc = (r: number, h: number) => Array.from({ length: 30 }, (_, j) => { const a = (j / 30) * Math.PI * 2; return V(p.x + Math.cos(a) * r * k, y + dir * h, p.z + Math.sin(a) * r * k); });
    return [
      outward(loft([disc(1, -0.06), disc(1, 0.06), disc(0.92, 0.085), disc(0.67, 0.09), disc(0.6, 0.12), disc(0.18, 0.13)], { kind: (i) => [K.dark, K.steel, K.steel, K.accent, K.steel][i], capB: K.accent })),
      ...range(0, 7, 7).map((j) => { const a = (j / 8) * Math.PI * 2; return bolt(V(p.x + Math.cos(a) * 0.8 * k, y + dir * 0.085, p.z + Math.sin(a) * 0.8 * k), V(0, dir, 0), 0.035); }),
    ];
  };
  /** 外側の翼の丸い付け根。畳むと前縁に開くすき間を埋める */
  const root = () => {
    const thick = (d: number) => s.chord * halfThick(clamp((front - d) / s.chord, 0, 1), s.th) * 0.94;
    const ring = (a: number) => {
      const ds = range(0, 1, 10).map((t) => front * 0.985 * Math.sin((t * Math.PI) / 2));
      const pt = (d: number, k: number) => V(p.x - Math.sin(a) * d, s.le.y + k * thick(d), p.z - Math.cos(a) * d);
      return [...ds.map((d) => pt(d, 1)), ...ds.reverse().map((d) => pt(d, -1))];
    };
    return [outward(loft(range(-0.02, 0.95, 12).map(ring), { kind: K.paint, capA: true, capB: true }))];
  };
  return [
    { geo: make(f, 'swing', () => [glove(1), glove(-1), ...cap(1), ...cap(-1)].flatMap(both), 30) },
    ...SIDES.map((side): Addon => ({ geo: sided(f, 'swing/root', side, root, 60), on: outer(side) })),
  ];
}

/** 後縁の舵と一緒に動く板。x0..x1 の後縁から、back だけ後ろへ張り出す */
function trailing(f: Airframe, x0: number, x1: number, fr: number, back: number, lift: number, kind: (i: number, j: number) => number) {
  const rows = range(x0, x1, 3).map((x): Vector3[] => {
    const w = wingAt(f.mounts, x), z = (t: number) => lerp(w.le.z + fr * w.chord, w.le.z + w.chord + back, t);
    const h = (t: number) => { const q = clamp((z(t) - w.le.z) / w.chord, 0, 1); return Math.max(w.chord * halfThick(q, w.th) + lift, 0) * (t < 0.99 ? 1 : 0.35); };
    const ts = range(0, 1, 5);
    return [...ts.map((t) => V(x, w.le.y + h(t), z(t))), ...ts.reverse().map((t) => V(x, w.le.y - h(t), z(t)))];
  });
  return outward(loft(rows, { kind, capA: true, capB: true }));
}

/** 大面積翼: 主翼の前と後ろと先を広げる */
function wide(f: Airframe): Addon[] {
  const m = f.mounts, w = m.wing, px = f.hinges.sweep.pivot.x, tip = wingAt(m, w.tip.x), grow = (w.tip.x - w.root.x) * 0.3, fore = w.rootChord * 0.15, aft = w.rootChord * 0.13;
  /** 前縁。もとの翼に、ひと回り大きい前縁をかぶせる */
  const lead = (x0: number, x1: number) => outward(loft(range(x0, x1, 4).map((x) => {
    const s = wingAt(m, x), z0 = s.le.z - fore * (0.75 + 0.25 * ((x - w.root.x) / (w.tip.x - w.root.x))), z1 = s.le.z + s.chord * 0.3, h1 = s.chord * halfThick(0.3, s.th) + 0.018;
    const ts = range(0, 1, 9).map((t) => 1 - Math.cos((t * Math.PI) / 2)), h = (t: number) => h1 * Math.sqrt(1 - (1 - t) ** 2);
    return [...ts.map((t) => V(x, s.le.y + h(t), lerp(z0, z1, t))), ...ts.slice(1).reverse().map((t) => V(x, s.le.y - h(t), lerp(z0, z1, t)))];
  }), { kind: K.paint, capA: true, capB: true }));
  /** 翼端の先。小型ミサイルを包む筒から、外へ延びる */
  const end = () => {
    const x = w.tip.x + 0.1, c = V(x, tip.le.y, tip.le.z + tip.chord * 0.5), len = Math.max(3.3, tip.chord * 1.4);
    const sec = (t: number): Foil => ({ le: V(lerp(x, x + grow, t), tip.le.y + 0.12 * t, lerp(tip.le.z - fore, tip.le.z + tip.chord * 0.12, t)), chord: lerp(tip.chord + fore + aft, tip.chord * 0.78, t), th: 0.055 });
    return [
      lathe([[0, c.z - len * 0.56], [0.1, c.z - len * 0.5], [0.175, c.z - len * 0.4], [0.2, c.z - len * 0.25], [0.2, c.z + len * 0.32], [0.13, c.z + len * 0.45], [0.05, c.z + len * 0.5]], 16, (i) => (i === 1 ? K.accent : K.paint), c.x, c.y, { capB: K.dark }),
      foilPiece([sec(0), sec(0.8)], 0, 1, 10, K.paint, UP), foilPiece([sec(0.8), sec(1)], 0, 1, 10, K.accent, UP),
    ];
  };
  const x0 = clearX(f), edge = (_: number, j: number) => (j === 4 || j === 6 ? K.accent : K.paint);
  const flapped = (key: string, a: number, b: number, h: Hinge, angle: (s: JetState, side: number) => number, on: boolean) => SIDES.map((side): Addon => ({
    geo: sided(f, `wide/${key}`, side, () => [trailing(f, a, b, 0.8, aft, 0.014, edge)]), on: on ? outer(side) : undefined, move: (o, s) => turn(o, h, side, angle(s, side)),
  }));
  return [
    { geo: make(f, 'wide/in', () => both(lead(Math.max(w.root.x + 0.25, m.side.x(clamp(w.root.z, m.side.z0, m.side.z1)) - 0.1), px - 0.01))) },
    ...SIDES.map((side): Addon => ({ geo: sided(f, 'wide/out', side, () => [lead(px + 0.01, w.tip.x + 0.1), ...end()]), on: outer(side) })),
    ...flapped('flap', x0, px - 0.04, f.hinges.flap, flapAngle, false),
    ...flapped('aileron', px + 0.06, w.tip.x - 0.06, f.hinges.aileron, aileronAngle, true),
  ];
}

/** 機動フラップ: 後縁に足した大きな舵。機首を上げると下がり、傾けると左右で逆に動く */
function flaps(f: Airframe): Addon[] {
  const m = f.mounts, px = f.hinges.sweep.pivot.x, tipX = m.wing.tip.x - 0.3, deep = m.wing.rootChord * 0.17;
  const te = (x: number) => { const w = wingAt(m, x); return V(x, w.le.y - 0.02, w.le.z + w.chord + 0.05); };
  const panel = (a: number, b: number) => {
    const row = (x: number) => {
      const p = te(x), h = [0.045, 0.06, 0.05, 0.03, 0.008], z = [0, 0.18, 0.5, 0.72, 1];
      return [...h.map((y, i) => V(x, p.y + y, p.z + z[i] * deep)), ...[...h].reverse().map((y, i) => V(x, p.y - y, p.z + z[4 - i] * deep))];
    };
    return outward(loft(range(a, b, 2).map(row), { kind: (_, j) => (j === 2 || j === 6 ? K.accent : j === 3 || j === 5 ? K.band : K.paint), capA: K.dark, capB: K.dark }));
  };
  /** 蝶番を包む、とがった覆い。前へ長く伸ばすと、舵を下げたときに翼の上へ突き出る */
  const track = (x: number) => {
    const p = te(x);
    return lathe([[0.05, p.z - 0.1], [0.095, p.z + 0.02], [0.09, p.z + deep * 0.3], [0.05, p.z + deep * 0.65], [0, p.z + deep * 0.9]], 12, K.steel, x, p.y - 0.07, { capA: true });
  };
  const part = (key: string, a: number, b: number, host: Hinge, hostAngle: (s: JetState, side: number) => number, gain: number, on: boolean) => {
    const own: Hinge = { pivot: te(a), axis: te(b).sub(te(a)).normalize() }, xs = [lerp(a, b, 0.22), lerp(a, b, 0.78)];
    return SIDES.map((side): Addon => ({
      geo: sided(f, `flaps/${key}`, side, () => [panel(a, b), ...xs.map(track)]), on: on ? outer(side) : undefined,
      move(o, s) {
        turn(o, own, side, clamp(s.pitch * 0.55 - s.roll * side * gain + s.gear * 0.3, -0.5, 0.75));
        carry(o, host, side, hostAngle(s, side));
      },
    }));
  };
  return [...part('in', clearX(f), px - 0.05, f.hinges.flap, flapAngle, 0.25, false), ...part('out', px + 0.08, tipX, f.hinges.aileron, aileronAngle, 0.45, true)];
}

/** 照準安定翼: 腹の両側から斜め下へ張り出す安定翼と、機首の照準センサー */
function steady(f: Airframe): Addon[] {
  const { side, nozzle, gun } = f.mounts, z = clamp(nozzle.at.z - 4.3, side.z0, side.z1 - 1.8), x = side.x(z + 1), dir = V(0.66, -0.75, 0), k = nozzle.r / 0.62;
  const at = (d: number, dz: number, chord: number, th: number): Foil => ({ le: V(x - 0.42, side.y - 0.28, z + dz * k).addScaledVector(dir, d * k), chord: chord * k, th });
  const tip = at(1.75, 0, 1, 0).le;
  const fin = [
    foilPiece([at(0, 0, 2.5, 0.06), at(1.2, 0.75, 1.75, 0.055)], 0, 1, 8, K.paint), foilPiece([at(1.2, 0.75, 1.75, 0.055), at(1.75, 1.1, 1.4, 0.05)], 0, 1, 8, K.accent),
    lathe([[0, z + 1.0 * k], [0.05, z + 1.15 * k], [0.06, z + 1.5 * k], [0.06, z + 2.5 * k], [0.03, z + 2.65 * k]], 10, (i) => (i < 1 ? K.visor : K.dark), tip.x, tip.y, { capB: glow(0x62ff9a) }),
  ];
  const eye = V(0, gun.at.y + gun.r * 0.2, gun.at.z + gun.r * 1.6), r = gun.r * 0.5;
  return [{
    geo: make(f, 'steady', () => [
      ...fin.flatMap(both),
      lathe([[r * 1.15, eye.z - r * 0.4], [r * 1.25, eye.z], [r * 1.1, eye.z + r * 1.6], [r * 0.3, eye.z + r * 4]], 18, K.dark, 0, eye.y - r * 0.35, { capB: true }),
      ball(V(0, eye.y, eye.z - r * 0.25), r, r, r, 20, K.visor), ball(V(0, eye.y + r * 0.18, eye.z - r * 0.9), r * 0.45, r * 0.45, r * 0.42, 14, glow(0x62ff9a)),
    ]),
  }];
}

/** 装甲翼: 主翼の上下と操縦席の横に、ボルトで留めた厚い板。縁は塗装がはげて光る */
function armor(f: Airframe): Addon[] {
  const m = f.mounts, px = f.hinges.sweep.pivot.x, w = m.wing;
  const plate = (x0: number, x1: number, f0: number, f1: number, side: number) => {
    const spot = (u: number, v: number, lift: number) => onWing(m, lerp(x0, x1, u), lerp(f0, f1, v), side, lift), up = V(0, side, 0);
    const holes = [0.09, 0.37, 0.63, 0.91].flatMap((u) => [0.09, 0.91].map((v) => [u, v])).concat([[0.09, 0.5], [0.91, 0.5]]);
    return [slab(spot, 0.07, edged(K.steel, WORN, 2, 4), 2, 4, 0.045), ...(side > 0 ? holes.map(([u, v]) => bolt(spot(u, v, 0.07), up, 0.05, 0.035, WORN)) : [])];
  };
  /** 前縁を包む鋼板 */
  const guard = (x0: number, x1: number) => outward(loft([x0, x0 + 0.03, x1 - 0.03, x1].map((x, i) => {
    const s = wingAt(m, x), k = i % 3 ? 0.045 : 0.02, fr = [0.13, 0.08, 0.03, 0.008];
    return [...fr.map((q) => onWing(m, x, q, 1, k)), V(x, s.le.y, s.le.z - k * 1.3), ...fr.reverse().map((q) => onWing(m, x, q, -1, k))];
  }), { kind: K.steel, capA: true, capB: true }));
  const x0 = Math.max(w.root.x + 0.55, m.side.x(clamp(w.root.z + w.rootChord * 0.4, m.side.z0, m.side.z1)) + 0.35), cut = lerp(x0, px, 0.48);
  const inner = () => [...plate(x0, cut - 0.03, 0.17, 0.66, 1), ...plate(cut + 0.03, px - 0.1, 0.17, 0.66, 1), ...plate(x0, px - 0.55, 0.2, 0.6, -1), guard(x0, px - 0.08)];
  const half = lerp(px + 0.12, w.tip.x - 0.2, 0.55);
  const out = () => [...plate(px + 0.12, half - 0.03, 0.17, 0.7, 1), ...plate(half + 0.03, w.tip.x - 0.2, 0.17, 0.7, 1), guard(px + 0.08, w.tip.x - 0.15)];
  // 操縦席の横。胴体の幅は、腹の平らな幅から見積もり、内側へ深く埋めておく
  const eye = f.anchors.eye, bw = m.belly.half * 2;
  const door = () => {
    const y0 = eye.y - 0.98, y1 = eye.y - 0.4, spot = (u: number, v: number, lift: number) => V(bw * (1.02 - 0.2 * v * v) + lift, lerp(y0, y1, v), lerp(eye.z - 1.0 + 0.25 * v, eye.z + 1.5 - 0.2 * v, u));
    return [slab(spot, 0.09, edged(K.steel, WORN, 3, 3), 3, 3, 0.05, 0.3), ...[0.08, 0.36, 0.64, 0.92].flatMap((u) => [0.14, 0.86].map((v) => bolt(spot(u, v, 0.09), V(1, 0, 0), 0.045, 0.03, WORN)))];
  };
  return [
    { geo: make(f, 'armor', () => [...inner(), ...door()].flatMap(both), 25) },
    ...SIDES.map((side): Addon => ({ geo: sided(f, 'armor/out', side, out, 25), on: outer(side) })),
  ];
}

export function wingAddons(id: string, f: Airframe): Addon[] {
  const look = partById(id).look ?? {};
  if (look.swing) return swing(f);
  if (look.wide) return wide(f);
  if (look.flap) return flaps(f);
  if (look.steady) return steady(f);
  if (look.armor) return armor(f);
  return [];
}
