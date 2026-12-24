import { Object3D, Vector3, type InstancedBufferGeometry, type Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { Particles } from '../src/render/effects';
import { Kit } from '../src/render/fx/ink';
import { CARRIER_SPOTS, ENEMY_SPOTS, muzzleBlast, pointDefense, ShipDamage, Torpedoes } from '../src/render/fx/ship-fx';
import { CAT_END, CAT_START, CAT_X } from '../src/sim/session';

const EYE = new Vector3(0, 80, 600);
const drawn = (m: unknown) => ((m as Mesh).geometry as InstancedBufferGeometry).instanceCount;
const stage = () => {
  const particles = new Particles(), kit = new Kit(particles), ship = new Object3D();
  ship.position.set(300, 0, -5200);
  ship.rotation.y = 2.1;
  return { particles, kit, ship };
};
type Stage = ReturnType<typeof stage>;
/** 1コマ進める。描いた粒、光、煙の点の数を返す */
function frame({ particles, kit }: Stage, dt: number, draw: () => void) {
  kit.begin();
  draw();
  kit.end(dt);
  particles.update(dt, EYE);
  return { puffs: drawn(particles.mesh), glows: drawn(kit.glows.mesh), smoke: drawn(kit.smoke.mesh), beams: drawn(kit.beams.mesh) };
}
/** 何秒か進めて、それぞれの最大と平均を測る */
function run(s: Stage, seconds: number, fps: number, draw: (t: number, dt: number) => void) {
  const top = { puffs: 0, glows: 0, smoke: 0, beams: 0 };
  let sum = 0, n = 0;
  for (let t = 0; t < seconds; t += 1 / fps, n++) {
    const r = frame(s, 1 / fps, () => draw(t, 1 / fps));
    for (const k of Object.keys(top) as (keyof typeof top)[]) top[k] = Math.max(top[k], r[k]);
    sum += r.puffs;
  }
  return { ...top, mean: sum / n };
}

describe('船の傷み具合', () => {
  it('無傷なら何も出さず、傷むほど火の手が増える', () => {
    const amount = (hp: number) => {
      const s = stage(), d = new ShipDamage(s.kit, ENEMY_SPOTS);
      return run(s, 14, 60, (_, dt) => d.update(s.ship, hp, 0, EYE, dt)).glows;
    };
    const n = [1, 0.8, 0.5, 0.2, 0].map(amount);
    expect(n[0]).toBe(0);
    for (let i = 1; i < n.length; i++) expect(n[i]).toBeGreaterThan(n[i - 1]);
  });

  it('全部の部位が壊れて燃えながら沈んでも、粒は300個、光は20個を超えない', () => {
    for (const fps of [30, 60, 120]) {
      const s = stage(), d = new ShipDamage(s.kit, ENEMY_SPOTS), at = new Vector3();
      const r = run(s, 26, fps, (t, dt) => {
        for (let i = 0; i < 7; i++) if (Math.abs(t - i * 1.3) < dt / 2) d.burst(s.ship.localToWorld(at.set(i * 8 - 24, 24, i * 40 - 120)), i === 6 ? 2.5 : 1);
        if (Math.floor(t) !== Math.floor(t - dt)) d.hit(s.ship.localToWorld(at.set(-30, 8, 20)), true);
        d.update(s.ship, 0, Math.min(1, Math.max(0, (t - 16) / 7)), EYE, dt);
      });
      expect(r.puffs, `${fps}fps`).toBeLessThanOrEqual(300);
      expect(r.glows, `${fps}fps`).toBeLessThanOrEqual(20);
      expect(r.smoke, `${fps}fps`).toBeLessThan(400);
      expect(r.puffs).toBeGreaterThan(120);
    }
  });

  it('煙の量は、フレームレートで変わらない', () => {
    const mean = (fps: number) => {
      const s = stage(), d = new ShipDamage(s.kit, CARRIER_SPOTS);
      return run(s, 40, fps, (_, dt) => d.update(s.ship, 0.3, 0, EYE, dt)).mean;
    };
    const base = mean(60);
    for (const fps of [30, 120]) expect(Math.abs(mean(fps) / base - 1)).toBeLessThan(0.08);
  });

  it('沈むと海面の下に消え、sink を 0 に戻すと元の姿勢に戻る', () => {
    const s = stage(), d = new ShipDamage(s.kit, ENEMY_SPOTS), p0 = s.ship.position.clone(), q0 = s.ship.quaternion.clone(), v = new Vector3();
    run(s, 7, 60, (t, dt) => d.update(s.ship, 0, t / 7, EYE, dt));
    d.update(s.ship, 0, 1, EYE, 0.016);
    s.ship.updateMatrixWorld();
    for (const c of [[0, 20, -150], [0, 20, 150], [22, 84, 14]]) expect(s.ship.localToWorld(v.set(c[0], c[1], c[2])).y).toBeLessThan(4);
    d.update(s.ship, 1, 0, EYE, 0.016);
    expect(s.ship.position.distanceTo(p0)).toBeLessThan(1e-9);
    expect(s.ship.quaternion.angleTo(q0)).toBeLessThan(1e-6);
  });

  it('使う側が毎フレーム船を置き直しても、沈む動きは積み重ならない', () => {
    const pose = (reset: boolean) => {
      const s = stage(), d = new ShipDamage(s.kit, ENEMY_SPOTS), p0 = s.ship.position.clone(), q0 = s.ship.quaternion.clone();
      for (let i = 0; i <= 60; i++) {
        if (reset) { s.ship.position.copy(p0); s.ship.quaternion.copy(q0); }
        frame(s, 1 / 60, () => d.update(s.ship, 0, i / 100, EYE, 1 / 60));
      }
      return s.ship.position.y;
    };
    expect(pose(true)).toBeCloseTo(pose(false), 6);
  });

  it('clear で、火も、沈みかけた姿勢も元に戻る', () => {
    const s = stage(), d = new ShipDamage(s.kit, ENEMY_SPOTS), p0 = s.ship.position.clone();
    run(s, 3, 60, (t, dt) => { if (t === 0) d.burst(s.ship.position.clone().setY(24), 1); d.update(s.ship, 0.2, t / 6, EYE, dt); });
    d.clear();
    s.particles.clear();
    s.kit.clear();
    expect(s.ship.position.distanceTo(p0)).toBeLessThan(1e-9);
    const r = run(s, 2, 60, (_, dt) => d.update(s.ship, 1, 0, EYE, dt));
    expect(r.puffs + r.glows + r.smoke).toBe(0);
  });

  it('壊れた部位の場所には、火が残って燃え続ける', () => {
    const s = stage(), d = new ShipDamage(s.kit, ENEMY_SPOTS), at = s.ship.localToWorld(new Vector3(29, 24, -92));
    d.burst(at, 1);
    run(s, 8, 60, (_, dt) => d.update(s.ship, 1, 0, EYE, dt));
    const r = frame(s, 1 / 60, () => d.update(s.ship, 1, 0, EYE, 1 / 60));
    expect(r.glows).toBe(1);
    expect(r.puffs).toBeGreaterThan(8);
  });

  it('空母の火と煙は、発艦するカタパルトの上に流れない', () => {
    // 煙は 11 秒で消える。そのあいだの風下の位置
    for (const p of CARRIER_SPOTS) for (let t = 0; t <= 11; t += 0.5) {
      const x = p.x - 7 * t, z = p.z - 2.4 * t, dz = Math.max(CAT_END - z, z - CAT_START, 0);
      expect(Math.hypot(x - CAT_X, dz)).toBeGreaterThan(26);
    }
  });
});

describe('対艦ミサイル', () => {
  it('同じ弾の煙はつながって伸び、消えたあとは尾も消える', () => {
    const s = stage(), t = new Torpedoes(s.kit), id = {}, p = new Vector3(0, 12, 0), dir = new Vector3(0, 0, -1);
    const step = (on: boolean) => frame(s, 1 / 60, () => { t.begin(); if (on) t.add(id, p.addScaledVector(dir, 5), dir, 300, false); t.end(1 / 60, EYE); });
    let last = 0;
    for (let i = 0; i < 120; i++) { const n = step(true).smoke; expect(n).toBeGreaterThanOrEqual(last); last = n; }
    expect(last).toBeGreaterThan(20);
    expect(t.mesh.count).toBe(1);
    for (let i = 0; i < 240; i++) last = step(false).smoke;
    expect(last).toBe(0);
    expect(t.mesh.visible).toBe(false);
  });

  it('弾が多すぎても、数の上限の中で描き続ける', () => {
    const s = stage(), t = new Torpedoes(s.kit), ids = Array.from({ length: 40 }, () => ({})), p = new Vector3(), dir = new Vector3(1, 0, 0);
    const r = run(s, 5, 60, (now, dt) => {
      t.begin();
      ids.forEach((id, i) => t.add(id, p.set(now * 300, 10, i * 30), dir, 300, i % 2 === 0));
      t.end(dt, EYE);
    });
    expect(t.mesh.count).toBe(24);
    expect(r.smoke).toBeLessThan(1000);
    expect([...t.mesh.instanceMatrix.array].every(Number.isFinite)).toBe(true);
  });
});

describe('対空の砲火', () => {
  it('近接防御の曳光弾は、砲座と、動く目標のあいだに並ぶ', () => {
    const s = stage(), from = new Vector3(40, 20, 60), to = new Vector3(1400, 30, -300), vel = new Vector3(-280, 0, 40);
    for (let i = 0; i < 90; i++) {
      const r = frame(s, 1 / 60, () => pointDefense(s.kit, from, to, vel, i / 60));
      expect(r.beams).toBeGreaterThan(5);
      expect(r.beams).toBeLessThanOrEqual(22);
      expect(r.glows).toBeLessThanOrEqual(4);
    }
    const g = (s.kit.beams.mesh.geometry as InstancedBufferGeometry).getAttribute('aP');
    for (let i = 0; i < drawn(s.kit.beams.mesh); i++) {
      const p = new Vector3().fromBufferAttribute(g as never, i);
      expect(p.x).toBeGreaterThan(30);
      expect(p.x).toBeLessThan(1420);
      expect(p.distanceTo(from) + p.distanceTo(to)).toBeLessThan(from.distanceTo(to) * 1.12);
    }
  });

  it('発射炎は、すぐに消える', () => {
    const s = stage();
    frame(s, 1 / 60, () => muzzleBlast(s.kit, new Vector3(0, 30, 0), new Vector3(0, 0, -1), 1.5));
    const r = run(s, 1, 60, () => {});
    expect(r.glows).toBeGreaterThan(0);
    const end = frame(s, 1 / 60, () => {});
    expect(end.glows + end.beams + end.puffs).toBe(0);
  });
});
