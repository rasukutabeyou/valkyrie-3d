import { Color, Vector3 } from 'three';
import { partById } from '../../data/parts';
import { clamp } from '../../sim/noise';
import type { Airframe, Hinge } from '../airframe';
import { V, both, box, lathe, loft, merge, mirror, outward, pipe, rod, superRing } from '../geo';
import { K, glow } from '../jet-materials';
import { hoop, make, power, powered, range, turn, wheel, type Addon } from './kit';

/** 双発では左右、単発では中央の1つだけ */
const perNozzle = (f: Airframe, g: ReturnType<typeof merge>) => (f.mounts.nozzle.at.x > 0.01 ? both(g) : [g]);

/** 瞬発ブースター: 排気口の脇の、斜め上と斜め下に補助噴射器。押した瞬間がいちばん強く、すぐ落ち着く */
function booster(f: Airframe, color: number): Addon[] {
  const { at, r } = f.mounts.nozzle;
  const spots = [0.8, -0.8].map((a) => V(at.x + Math.cos(a) * (r + 0.22), at.y + Math.sin(a) * (r + 0.22), at.z));
  const pod = (c: Vector3) => {
    const z = c.z, mid = V(at.x + (c.x - at.x) * 0.6, at.y + (c.y - at.y) * 0.6, z - 1.35);
    return [
      lathe([[0, z - 2.4], [0.08, z - 2.22], [0.15, z - 1.85], [0.185, z - 1.4], [0.185, z - 1.05], [0.185, z - 0.9], [0.185, z - 0.68], [0.11, z - 0.56]], 18, (i) => (i === 4 ? K.accent : K.paint), c.x, c.y),
      lathe([[0.09, z - 0.6], [0.13, z - 0.42], [0.18, z - 0.2], [0.215, z], [0.185, z - 0.01], [0.11, z - 0.34], [0, z - 0.36]], 20, (i) => (i < 3 ? K.nozzle : K.black), c.x, c.y),
      rod(mid, V(c.x, c.y, z - 1.25), 0.075, 8, K.dark),
    ];
  };
  // 先へ行くほど赤い
  const hues = [0, 0.12, 0.35, 0.6, 1].map((t) => glow(new Color(color).lerp(new Color(0xff5a14), t).getHex()));
  const fire = (c: Vector3) => lathe([[0.15, c.z - 0.2], [0.17, c.z + 0.12], [0.1, c.z + 0.55], [0.125, c.z + 0.72], [0.05, c.z + 1.15], [0, c.z + 1.5]], 14, (i) => hues[i], c.x, c.y);
  let held = 0;
  return [
    { geo: make(f, 'booster', () => spots.flatMap(pod).flatMap(both)) },
    {
      geo: powered(make(f, `booster/fire/${color}`, () => spots.map(fire).flatMap(both), 60)),
      move(o, s, dt) {
        held = s.burner > 0.5 ? held + dt : 0;
        const k = s.burner > 0.5 ? 0.42 + 0.9 * Math.exp(-held * 1.6) : 0;
        o.visible = k > 0;
        power(o, 0.8);
        o.scale.z = k * (1 + 0.05 * Math.sin(held * 40));
        o.position.z = (at.z - 0.2) * (1 - o.scale.z);
      },
    },
  ];
}

/** 静音エンジン: 排気口を囲む角ばった覆い。後ろの縁はぎざぎざ */
function quiet(f: Airframe): Addon[] {
  const { at, r } = f.mounts.nozzle, n = 72, teeth = 12;
  const ring = (z: number, k: number, e: number, saw = 0) => superRing(z, at.x, at.y, r * k, r * k, r * k, e, n).map((p, j) => {
    p.z += saw * Math.abs((((j / n) * teeth) % 1) - 0.5) * 2;
    return p;
  });
  const shroud = () => merge([
    loft([ring(at.z - 2.3, 0.92, 2), ring(at.z - 1.8, 1.1, 2.3), ring(at.z - 1.2, 1.17, 3), ring(at.z - 0.5, 1.17, 3.6), ring(at.z - 0.2, 1.13, 3.6), ring(at.z - 0.04, 1.02, 3.4, 0.46)], { kind: (i) => (i < 4 ? K.dark : K.steel) }),
    loft([ring(at.z - 0.04, 1.02, 3.4, 0.46), ring(at.z - 0.22, 1.05, 3.4), ring(at.z - 0.9, 1.0, 3)], { kind: K.black }),
  ]);
  return [{ geo: make(f, 'quiet', () => perNozzle(f, shroud()), 30) }];
}

/** 低速過給機: エンジンの脇の、丸い過給機。羽根は、遅いときほど速く回る */
function turbo(f: Airframe): Addon[] {
  const { side, wing } = f.mounts;
  const z = clamp(wing.root.z + wing.rootChord + 0.75, side.z0 + 1.2, side.z1 - 0.8), c = V(side.x(z) + 0.2, side.y + 0.46, z);
  const drum = () => {
    const at = (k: number) => c.z + k;
    // 渦を巻いて太くなる管
    const scroll = outward(loft(range(0, 1, 30).map((t) => {
      const a = -0.6 + t * 5.4, tube = 0.07 + 0.1 * t, R = 0.33 + tube * 0.55;
      return Array.from({ length: 10 }, (_, j) => {
        const b = (j / 10) * Math.PI * 2, d = R + Math.cos(b) * tube;
        return V(c.x + Math.sin(a) * d, c.y - Math.cos(a) * d, c.z - 0.12 + Math.sin(b) * tube);
      });
    }), { kind: K.steel, capA: true, capB: true }));
    return [
      // 前: ラッパ形の吸気口
      lathe([[0.2, at(-0.5)], [0.3, at(-0.78)], [0.37, at(-0.95)], [0.4, at(-0.93)], [0.37, at(-0.75)], [0.34, at(-0.5)], [0.33, at(-0.25)]], 28, (i) => (i < 2 ? K.black : i === 2 ? K.accent : K.paint), c.x, c.y),
      // 後ろ: 焼けた排気の輪
      lathe([[0.33, at(0.02)], [0.34, at(0.3)], [0.36, at(0.46)], [0.33, at(0.54)], [0.29, at(0.53)], [0.28, at(0.2)]], 28, (i) => (i < 1 ? K.paint : i < 4 ? K.copper : K.black), c.x, c.y),
      lathe([[0.3, at(0.2)], [0, at(0.21)]], 20, K.black, c.x, c.y),
      scroll,
      // 機体へつながる太い管と、支え
      rod(V(c.x - 0.1, c.y - 0.2, c.z - 0.12), V(c.x - 0.62, c.y - 0.42, c.z - 0.3), 0.15, 12, K.steel),
      box(c.x - 0.3, c.y - 0.12, c.z + 0.15, 0.5, 0.1, 0.5, K.dark),
    ];
  };
  const fans = () => [wheel(V(c.x, c.y, c.z - 0.62), 0.09, 0.27, 9, K.chrome, K.dark), wheel(V(c.x, c.y, c.z + 0.4), 0.1, 0.285, 11, K.chrome, K.dark)];
  const axis: Hinge = { pivot: c, axis: V(0, 0, 1) };
  let a = 0;
  const spin = (side: number): Addon => ({
    geo: make(f, `turbo/fan/${side}`, () => (side > 0 ? merge(fans()) : mirror(merge(fans()))), 20),
    move(o, s, dt) {
      if (side > 0) a = (a + dt * (4 + 12 * clamp(1 - s.speed / 420, 0, 1))) % (Math.PI * 2);
      turn(o, axis, side, a);
    },
  });
  return [{ geo: make(f, 'turbo', () => both(merge(drum()))) }, spin(1), spin(-1)];
}

/** 熱回収機関: 排気口を囲む銅の放熱ひれと、前へ戻る管。アフターバーナーで赤みが差す */
function recover(f: Airframe): Addon[] {
  const { at, r } = f.mounts.nozzle, turnBy = f.mounts.nozzle.at.x > 0.01 ? 0.12 : 0;
  const polar = (a: number, d: number, z: number) => V(at.x + Math.sin(a) * d, at.y + Math.cos(a) * d, z);
  const one = () => {
    const out = [hoop(V(at.x, at.y, at.z - 1.62), r * 1.07, 0.06, K.copper, 32, 6), hoop(V(at.x, at.y, at.z - 0.42), r * 1.02, 0.065, K.copper, 32, 6)];
    // 上半分に、放射状のひれ
    for (const i of range(-5, 5, 10)) {
      const a = i * 0.29 + turnBy, up = polar(a, 1, 0).sub(V(at.x, at.y, 0)), w = V(up.y, -up.x, 0).multiplyScalar(0.018);
      const edge = [[r * 0.98, -1.72], [r * 1.12 + 0.2, -1.5], [r * 1.12 + 0.24, -0.75], [r * 0.96, -0.36]].map(([d, z]) => polar(a, d, at.z + z));
      out.push(outward(loft([edge.map((p) => p.clone().sub(w)), edge.map((p) => p.clone().add(w))], { kind: K.copper, capA: true, capB: true })));
    }
    // 前へ戻り、機体の中へ入る管
    for (const a of [-0.5, 0.15, 0.8]) out.push(pipe([polar(a, r * 1.04, at.z - 1.55), polar(a, r * 1.2, at.z - 2.0), polar(a, r * 1.22, at.z - 2.5), polar(a, r * 1.05, at.z - 2.95), polar(a, r * 0.7, at.z - 3.3)], 0.062, 12, 6, K.copper));
    return merge(out);
  };
  return [{ geo: powered(make(f, 'recover', () => perNozzle(f, one()), 40)), move: (o, s) => power(o, Math.min(1, s.burner)) }];
}

/** 逆噴射ノズル: 減速板を使うと、上下の板が後ろへ回り込み、排気口をふさぐ */
function reverse(f: Airframe): Addon[] {
  const { at, r } = f.mounts.nozzle, R = r * 1.16, zp = at.z - 0.16, spread = 1.1;
  const shell = (up: number) => {
    const row = (z: number, d: number) => range(-spread, spread, 14).map((a) => V(at.x + Math.sin(a) * d, at.y + up * Math.cos(a) * d, zp + z));
    const skin = outward(loft([
      ...[-1.12, -1.0, -0.62, -0.5, 0.1, 0.27].map((z, i) => row(z, i ? R : R - 0.05)),
      ...[0.27, -0.4, -1.12].map((z) => row(z, R - 0.07)),
    ].map((x) => (up > 0 ? x : x.reverse())), { closed: false, kind: (i) => (i === 2 ? K.accent : i === 4 ? K.steel : i < 5 ? K.paint : K.dark) }));
    // 左右の腕
    const arm = [1, -1].map((s) => outward(loft([0.02, -0.02].map((dx) => [[0.13, 0.1], [-0.13, 0.1], [-0.62, 0.42], [-0.1, 0.42]].map(([z, y]) => V(at.x + s * (R * Math.sin(spread) + 0.02) + dx, at.y + up * y, zp + z))), { kind: K.steel, capA: true, capB: true })));
    return perNozzle(f, merge([skin, ...arm]));
  };
  const hub = () => {
    const pins = [1, -1].map((s) => rod(V(at.x + s * r * 0.8, at.y, zp), V(at.x + s * (R * Math.sin(spread) + 0.05), at.y, zp), 0.1, 14, K.steel));
    const rails = [1, -1].flatMap((up) => [0.28, -0.28].map((x) => rod(V(at.x + x, at.y + up * R * 0.9, at.z - 2.5), V(at.x + x, at.y + up * (R + 0.02), at.z - 1.1), 0.045, 8, K.chrome)));
    return perNozzle(f, merge([...pins, ...rails]));
  };
  const hinge: Hinge = { pivot: V(0, at.y, zp), axis: V(1, 0, 0) };
  return [
    { geo: make(f, 'reverse/hub', hub) },
    ...[1, -1].map((up): Addon => ({ geo: make(f, `reverse/${up}`, () => shell(up), 50), move: (o, s) => turn(o, hinge, 1, up * s.brake * 1.2) })),
  ];
}

export function engineAddons(id: string, f: Airframe): Addon[] {
  const look = partById(id).look ?? {};
  if (look.booster) return booster(f, look.flame as number);
  if (look.quiet) return quiet(f);
  if (look.turbo) return turbo(f);
  if (look.heat) return recover(f);
  if (look.reverse) return reverse(f);
  return [];
}
