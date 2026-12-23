import type { Vector3 } from 'three';
import { GUNS } from '../../data/guns';
import type { Airframe, Hinge } from '../airframe';
import { V, ball, both, box, lathe, loft, merge, mirror, outward, rod, taperBox } from '../geo';
import { K, glow, tint } from '../jet-materials';
import { graded, hoop, make, onWing, power, powered, range, turn, vivid, type Addon } from './kit';

/**
 * 機関銃ごとの部品。機首の銃は後ろから見えないので、後ろからも見える所(主翼の付け根の肩、背中のいちばん前)に、
 * 種類が分かる部品を必ず1つ置く。帯の色は、弾の色とそろえる
 */
const SIDES = [1, -1] as const;
const ring = (n: number, f: (a: number) => Vector3) => Array.from({ length: n }, (_, i) => f((i / n) * Math.PI * 2));

/** 右肩の砲の軸。z は主翼の付け根の前縁 */
const shoulder = (f: Airframe) => {
  const { root } = f.mounts.wing, x = root.x + 0.22;
  return V(x, onWing(f.mounts, x, 0.18).y + 0.13, root.z);
};
/** 背中のいちばん前 */
const back = (f: Airframe) => { const s = f.mounts.spine, z = s.z0 + 0.3; return V(0, s.y(z), z); };

/** 連射砲: 左右の肩に、束ねた細い砲身。撃つ間は回る */
function rapid(f: Airframe, color: number): Addon[] {
  const c = shoulder(f), z = c.z, tip = z - 1.75;
  const pod = () => both(merge([
    lathe([[0.13, z - 0.42], [0.2, z - 0.32], [0.215, z], [0.215, z + 0.28], [0.215, z + 0.5], [0.215, z + 1.2], [0.15, z + 1.75], [0.08, z + 2.0], [0, z + 2.03]], 20, (i) => (i === 3 ? tint(color) : i > 6 ? K.dark : K.paint), c.x, c.y, { capA: K.black }),
    box(c.x, c.y - 0.2, z + 0.7, 0.2, 0.22, 1.7, K.dark),
  ]));
  const bundle = () => merge([
    ...ring(6, (a) => V(c.x + Math.cos(a) * 0.1, c.y + Math.sin(a) * 0.1, 0)).map((p) => rod(p.clone().setZ(z - 0.3), p.clone().setZ(tip), 0.036, 7, K.steel)),
    rod(V(c.x, c.y, z - 0.35), V(c.x, c.y, tip + 0.15), 0.045, 8, K.dark),
    ...[tip + 0.06, z - 0.85].map((d) => lathe([[0.1, d], [0.15, d], [0.15, d + 0.09], [0.1, d + 0.09]], 18, K.dark, c.x, c.y)),
  ]);
  const axis: Hinge = { pivot: c, axis: V(0, 0, 1) };
  let a = 0, w = 0;
  return [
    { geo: make(f, `rapid/${color}`, pod) },
    ...SIDES.map((side): Addon => ({
      geo: make(f, `rapid/bundle/${side}`, () => (side > 0 ? bundle() : mirror(bundle()))),
      move(o, s, dt) {
        if (side > 0) {
          w += ((s.firing ? 20 : 0) - w) * (1 - Math.exp(-dt * (s.firing ? 12 : 2.5)));
          a = (a + w * dt) % (Math.PI * 2);
        }
        turn(o, axis, side, a);
      },
    })),
  ];
}

/** 重機関砲: 腹に太い砲。背中には、大きな円筒の弾倉 */
function heavy(f: Airframe, color: number): Addon[] {
  const b = f.mounts.belly, z1 = b.z0 + (b.z1 - b.z0) * 0.4, zb = b.z0 + (z1 - b.z0) * 0.42, y = b.y(zb) - 0.27, m = b.z0 - 0.1, c = back(f), drum = c.y + 0.1;
  return [{
    geo: make(f, `heavy/${color}`, () => [
      taperBox(V(0, y + 0.06, zb), 0.5, 0.52, V(0, y + 0.2, z1), 0.34, 0.24, K.paint),
      taperBox(V(0, y, zb - 0.1), 0.42, 0.42, V(0, y, zb + 0.02), 0.5, 0.5, K.dark),
      lathe([[0.17, m + 0.62], [0.19, m + 0.7], [0.19, zb - 0.45], [0.23, zb - 0.4], [0.23, zb]], 20, (i) => (i > 2 ? K.dark : K.steel), 0, y),
      lathe([[0.135, m + 0.4], [0.135, m + 0.7]], 18, K.steel, 0, y),
      // 砲口の制退器
      lathe([[0.1, m + 0.2], [0.11, m], [0.215, m], [0.215, m + 0.12], [0.14, m + 0.16], [0.14, m + 0.24], [0.215, m + 0.28], [0.215, m + 0.42], [0.13, m + 0.48]], 20, (i) => (i < 1 ? K.black : i === 6 ? tint(color) : K.dark), 0, y, { capA: K.black }),
      ...both(rod(V(0.2, y + 0.2, zb + 0.3), V(0.2, y + 0.16, m + 1.0), 0.05, 8, K.chrome)),
      // 弾倉
      ...[[-0.36, -0.2, tint(color)], [-0.2, 0.2, K.steel], [0.2, 0.36, tint(color)]].map(([x0, x1, k]) => rod(V(x0, drum, c.z), V(x1, drum, c.z), 0.3, 22, k)),
      ...both(rod(V(0.35, drum, c.z), V(0.4, drum, c.z), 0.17, 16, K.dark)),
      box(0, drum - 0.2, c.z + 0.28, 0.42, 0.2, 0.36, K.dark),
    ]),
  }];
}

/** 散弾砲: 左右の肩に、横に並んだ四角い砲口 */
function shot(f: Airframe, color: number): Addon[] {
  const c = shoulder(f), z = c.z, w = 0.66, h = 0.25, x = c.x + 0.12, front = z - 1.15;
  const face = (zz: number, kw: number, kh: number) => [V(x - w * kw / 2, c.y - h * kh / 2, zz), V(x + w * kw / 2, c.y - h * kh / 2, zz), V(x + w * kw / 2, c.y + h * kh / 2, zz), V(x - w * kw / 2, c.y + h * kh / 2, zz)];
  return [{
    geo: make(f, `shot/${color}`, () => both(merge([
      loft([face(front, 0.94, 0.86), face(front, 1.06, 1.2), face(front + 0.16, 1.06, 1.2), face(front + 0.2, 0.96, 1), face(z + 0.1, 1, 1), face(z + 0.24, 1, 1), face(z + 1.1, 0.92, 0.95), face(z + 1.55, 0.6, 0.55)], { kind: (i) => (i < 2 ? K.steel : i === 4 ? tint(color) : i > 2 ? K.paint : K.dark), capA: K.dark, capB: K.dark }),
      // 四角い砲口を2段に
      ...range(-1.5, 1.5, 3).flatMap((i) => [-0.052, 0.052].map((dy) => box(x + i * 0.148, c.y + dy, front - 0.01, 0.118, 0.08, 0.05, K.black))),
      ...range(-1, 1, 2).map((i) => box(x + i * 0.2, c.y + h * 0.5, z - 0.4, 0.05, 0.05, 0.9, K.dark)),
      box(x, c.y - 0.2, z + 0.55, 0.34, 0.22, 1.5, K.dark),
    ]))),
  }];
}

/** 長砲身砲: 機首の下から長く突き出た砲身。背中には、遠くを見る照準鏡 */
function long(f: Airframe, color: number): Addon[] {
  const g = f.mounts.gun, y = g.at.y - g.r * 2 - 0.03, z = g.at.z, tip = z - 3.3, c = back(f), s = c.y + 0.25;
  return [{
    geo: make(f, `long/${color}`, () => [
      lathe([[0.03, z - 1.0], [0.13, z - 0.7], [0.17, z - 0.2], [0.19, z + 0.6], [0.12, z + 1.5]], 18, K.paint, 0, y + 0.03, { capB: true }),
      rod(V(0, y, z + 0.6), V(0, y, tip + 0.2), 0.058, 14, K.steel),
      lathe([[0.06, z - 1.75], [0.092, z - 1.7], [0.092, z - 1.5], [0.092, z - 0.8], [0.06, z - 0.75]], 16, (i) => (i === 1 ? tint(color) : K.dark), 0, y),
      lathe([[0.04, tip + 0.1], [0.045, tip], [0.1, tip + 0.02], [0.1, tip + 0.13], [0.065, tip + 0.17], [0.065, tip + 0.23], [0.1, tip + 0.27], [0.1, tip + 0.4], [0.055, tip + 0.45]], 16, (i) => (i < 1 ? K.black : K.dark), 0, y, { capA: K.black }),
      // 照準鏡
      lathe([[0.09, c.z - 0.62], [0.13, c.z - 0.66], [0.14, c.z - 0.34], [0.085, c.z - 0.18], [0.085, c.z + 0.2], [0.12, c.z + 0.3], [0.125, c.z + 0.46], [0.09, c.z + 0.45]], 18, (i) => (i === 5 ? tint(color) : K.dark), 0, s, { capA: K.visor }),
      lathe([[0.1, c.z + 0.42], [0, c.z + 0.43]], 16, glow(vivid(color)), 0, s),
      ...[-0.1, 0.12].map((d) => box(0, s - 0.17, c.z + d, 0.08, 0.26, 0.07, K.steel)),
      rod(V(0, s + 0.05, c.z), V(0, s + 0.15, c.z), 0.045, 10, K.steel),
    ]),
  }];
}

/** 撹乱弾: ひれの付いた発信器。背中のものは、撃つと強く光る */
function jam(f: Airframe, color: number): Addon[] {
  const g = f.mounts.gun, c = back(f), y = c.y + 0.32;
  const star = (cx: number, cy: number, z0: number, z1: number, r0: number, r1: number, n: number, kind: number) => ring(n, (a) => V(Math.cos(a + 0.4), Math.sin(a + 0.4), 0)).map((d) => {
    const side = V(-d.y, d.x, 0).multiplyScalar(0.012), at = (r: number, z: number) => V(cx + d.x * r, cy + d.y * r, z), e = [at(r0, z0), at(r1, z0 + (z1 - z0) * 0.35), at(r1, z1 - 0.04), at(r0, z1)];
    return outward(loft([e.map((p) => p.clone().sub(side)), e.map((p) => p.clone().add(side))], { kind, capA: true, capB: true }));
  });
  let shown = 0;
  return [
    { geo: make(f, `jam/${color}`, () => [
      ...star(0, y, c.z - 0.4, c.z + 0.42, 0.08, 0.27, 9, K.steel),
      lathe([[0, c.z - 0.62], [0.05, c.z - 0.55], [0.1, c.z - 0.42], [0.1, c.z + 0.4]], 16, K.dark, 0, y),
      taperBox(V(0, y - 0.22, c.z - 0.2), 0.08, 0.3, V(0, y - 0.22, c.z + 0.3), 0.08, 0.3, K.dark),
      // 銃口の発信器
      ...star(0, g.at.y, g.at.z - 0.42, g.at.z + 0.35, 0.05, 0.21, 6, K.steel),
      lathe([[0, g.at.z - 0.75], [0.035, g.at.z - 0.6], [0.075, g.at.z - 0.4], [0.075, g.at.z + 0.6]], 14, K.dark, 0, g.at.y),
    ]) },
    {
      geo: powered(make(f, `jam/lit/${color}`, () => [
        lathe([[0.1, c.z + 0.38], [0.125, c.z + 0.42], [0.12, c.z + 0.5], [0, c.z + 0.56]], 16, glow(vivid(color)), 0, y),
        ...[-0.28, 0.0, 0.28].map((d) => hoop(V(0, y, c.z + d), 0.135, 0.02, glow(vivid(color)), 20, 6)),
        hoop(V(0, g.at.y, g.at.z - 0.3), 0.1, 0.018, glow(vivid(color)), 18, 6),
      ], 50)),
      move(o, s, dt) {
        shown += ((s.firing ? 1 : 0) - shown) * (1 - Math.exp(-dt * (s.firing ? 9 : 3)));
        power(o, shown * 0.7);
      },
    },
  ];
}

/** 焼入れ弾: 左右の肩の太い砲身が、熱くなるほど赤く光る。後ろの排熱口も、一緒に光る */
function temper(f: Airframe, color: number): Addon[] {
  const c = shoulder(f), z = c.z, tip = z - 2.0;
  const cold = () => both(merge([
    lathe([[0.12, z - 0.5], [0.2, z - 0.42], [0.225, z - 0.1], [0.225, z + 0.1], [0.225, z + 0.26], [0.225, z + 1.0], [0.2, z + 1.35], [0.19, z + 1.38], [0.18, z + 1.2]], 22, (i) => (i === 3 ? tint(color) : i > 6 ? K.black : i > 5 ? K.steel : K.paint), c.x, c.y, { capA: K.black }),
    box(c.x, c.y - 0.2, z + 0.4, 0.22, 0.22, 1.4, K.dark),
    // 砲身を包む、すき間のある覆い
    ...[-0.75, -1.1, -1.45, -1.8].map((d) => lathe([[0.1, z + d], [0.135, z + d], [0.135, z + d + 0.07], [0.1, z + d + 0.07]], 18, K.dark, c.x, c.y)),
    ...ring(4, (a) => V(c.x + Math.cos(a + 0.785) * 0.125, c.y + Math.sin(a + 0.785) * 0.125, 0)).map((p) => rod(p.clone().setZ(z - 0.4), p.clone().setZ(tip + 0.15), 0.016, 5, K.dark)),
  ]));
  const hot = () => both(graded(merge([
    lathe([[0.05, tip + 0.12], [0.055, tip], [0.105, tip], [0.105, tip + 0.18], ...range(tip + 0.2, z - 0.3, 8).map((d): [number, number] => [0.085, d])], 16, (i) => (i < 1 ? K.black : K.hot), c.x, c.y, { capA: K.black }),
    // 排熱口の格子
    ...range(-2, 2, 4).map((i) => box(c.x, c.y + i * 0.066, z + 1.31, 2 * Math.sqrt(0.175 ** 2 - (i * 0.066) ** 2), 0.036, 0.05, K.hot + 0.3)),
  ]), z + 0.6, tip));
  return [
    { geo: make(f, `temper/${color}`, cold) },
    { geo: powered(make(f, 'temper/hot', hot, 45)), move: (o, s) => power(o, s.heat) },
  ];
}

/** 防空砲: 背中の小さな旋回砲塔。ふだんはゆっくり見回し、撃つ間は速く振る */
function flak(f: Airframe, color: number): Addon[] {
  const c = back(f), y = c.y + 0.04;
  const axis: Hinge = { pivot: c, axis: V(0, 1, 0) };
  const barrel = (x: number) => [rod(V(x, y + 0.2, c.z - 0.12), V(x, y + 0.33, c.z - 0.85), 0.04, 10, K.steel), rod(V(x, y + 0.31, c.z - 0.74), V(x, y + 0.335, c.z - 0.88), 0.058, 10, K.dark)];
  const disc = (r: number, dy: number) => ring(26, (a) => V(Math.cos(a) * r, y + dy, c.z + Math.sin(a) * r));
  let a = 0, w = 0.5;
  return [
    { geo: make(f, `flak/base/${color}`, () => outward(loft([disc(0.37, -0.14), disc(0.37, 0.03), disc(0.35, 0.06), disc(0.3, 0.065)], { kind: (i) => (i === 0 ? K.dark : i === 1 ? tint(color) : K.steel), capB: K.dark }))) },
    {
      geo: make(f, 'flak/turret', () => [
        outward(loft([disc(0.3, 0.05), disc(0.3, 0.16), disc(0.25, 0.27), disc(0.15, 0.34), disc(0.03, 0.36)], { kind: (i) => (i ? K.paint : K.accent), capA: true, capB: true })),
        ...[-0.11, 0.11].flatMap(barrel), box(0, y + 0.2, c.z - 0.24, 0.36, 0.17, 0.16, K.dark), box(0, y + 0.3, c.z + 0.17, 0.2, 0.14, 0.2, K.dark),
      ]),
      move(o, s, dt) {
        w += ((s.firing ? 2.6 : 0.5) - w) * (1 - Math.exp(-dt * 4));
        a = (a + w * dt) % (Math.PI * 2);
        turn(o, axis, 1, Math.sin(a) * 0.9);
      },
    },
  ];
}

/** 吸着弾: 機首を囲む3つのセンサーの目。背中にも、後ろを向いた3つの灯 */
function sticky(f: Airframe, color: number): Addon[] {
  const g = f.mounts.gun, cy = g.at.y - g.r, c = back(f);
  const eye = (a: number) => {
    const d = g.r + 0.07, p = V(Math.sin(a) * d, cy + Math.cos(a) * d, g.at.z), r = g.r * 0.4;
    return [
      lathe([[r * 0.8, p.z - r * 1.5], [r, p.z - r * 1.55], [r * 1.08, p.z - r * 0.6], [r, p.z + r * 2], [r * 0.4, p.z + r * 5]], 18, (i) => (i < 1 ? K.chrome : K.dark), p.x, p.y, { capA: K.black, capB: true }),
      ball(V(p.x, p.y, p.z - r * 1.35), r * 0.74, r * 0.74, r * 0.5, 14, glow(vivid(color))),
    ];
  };
  const h = c.y + 0.17;
  return [{
    geo: make(f, `sticky/${color}`, () => [
      ...[0, 2.05, -2.05].flatMap(eye),
      loft([[0.1, -0.5], [0.3, -0.1], [0.34, 0.28]].map(([k, z]) => ring(20, (a) => V(Math.sin(a) * k, h - 0.06 - Math.cos(a) * k * 0.72, c.z + z))), { kind: K.paint, capA: true, capB: K.dark }),
      ...[[0, 0.1], [0.15, -0.09], [-0.15, -0.09]].map(([x, y]) => ball(V(x, h - 0.04 + y, c.z + 0.28), 0.075, 0.075, 0.05, 14, glow(vivid(color)))),
    ]),
  }];
}

const BUILD: Record<string, (f: Airframe, color: number) => Addon[]> = {
  'gun-rapid': rapid, 'gun-heavy': heavy, 'gun-shot': shot, 'gun-long': long, 'gun-jam': jam, 'gun-temper': temper, 'gun-flak': flak, 'gun-sticky': sticky,
};
export const gunAddons = (id: string, f: Airframe): Addon[] => BUILD[id]?.(f, GUNS[id].look.color) ?? [];
