import { InstancedMesh, Vector3, type Mesh } from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { CLIMATES } from '../src/data/climate';
import { stageById, STAGES } from '../src/data/stages';
import { setAtmosphere } from '../src/render/atmosphere';
import { splash, surf } from '../src/render/fx/splash';
import { Islands } from '../src/render/islands';
import { stageFor } from '../src/sim/battle';
import { columnAt, Terrain } from '../src/sim/terrain';

const terrain = (id: string) => {
  const s = stageById(id);
  return new Terrain(s.islands, s.seed);
};

describe('空域', () => {
  it('5つあり、id も名前も重ならない。環境の説明がある', () => {
    expect(STAGES.map((s) => s.id)).toEqual(['archipelago', 'cloudsea', 'stacks', 'glacier', 'caldera']);
    expect(new Set(STAGES.map((s) => s.name)).size).toBe(5);
    for (const s of STAGES) expect(CLIMATES[s.climate].id).toBe(s.climate);
  });
  it('はじめの3つの空域は、島の高さが変わっていない(記録と模擬戦の結果が変わるため)', () => {
    const sums = STAGES.slice(0, 3).map((s) => {
      const t = new Terrain(s.islands, s.seed);
      return s.islands.flatMap((i) => [[0, 0], [0.4, -0.2], [-0.5, 0.45]].map(([u, v]) => t.land(i.x + u * i.rx, i.z + v * i.rx))).reduce((a, b) => a + b, 0);
    });
    expect(sums.map((x) => +x.toFixed(0))).toEqual([4274, 2288, 10974]);
  });
  it.each(STAGES.map((s) => [s.id, s] as const))('%s: 母艦のまわりと、発艦の通り道に、島がない', (id, s) => {
    const t = new Terrain(s.islands, s.seed);
    for (let r = 0; r <= 1000; r += 25) for (let a = 0; a < 6.28; a += 0.05) expect(t.land(Math.sin(a) * r, Math.cos(a) * r), `${id} 母艦から${r}m`).toBeLessThan(0);
    for (let z = 0; z >= -1700; z -= 20) for (let x = -350; x <= 350; x += 10) expect(t.land(x, z), `${id} (${x}, ${z})`).toBeLessThan(0);
  });
});

describe('極夜の氷海', () => {
  const s = stageById('glacier'), t = terrain('glacier');
  it('正面の氷山の割れ目は、端から端まで通り抜けられ、両側に壁がある', () => {
    const b = s.islands.find((i) => i.cleft)!;
    let mid = b.x;
    for (let z = b.z + 400; z >= b.z - 400; z -= 10) {
      let [l, r] = [mid, mid];
      while (t.land(l, z) <= 0 && l > mid - 300) l -= 2;
      while (t.land(r, z) <= 0 && r < mid + 300) r += 2;
      expect(r - l, `z=${z} の幅`).toBeGreaterThan(150);
      expect(r - l, `z=${z} の幅`).toBeLessThan(230);
      expect(Math.min(t.land(l - 40, z), t.land(r + 40, z)), `z=${z} の壁`).toBeGreaterThan(80);
      mid = (l + r) / 2;
    }
  });
  it('氷山の大きさは、決めた範囲に収まる', () => {
    for (const i of s.islands.filter((x) => x.kind === 'berg')) {
      let top = 0;
      for (let k = 0; k < 900; k++) top = Math.max(top, t.land(i.x + Math.sin(k) * i.rx * (k / 900), i.z + Math.cos(k) * (i.rz ?? i.rx) * (k / 900)));
      expect(top).toBeGreaterThan(90);
      expect(top).toBeLessThan(260);
    }
  });
});

describe('灼熱の溶岩湖', () => {
  const s = stageById('caldera'), t = terrain('caldera'), C = { x: 0, z: -2500 };
  it('外輪山が、切れ目なくまわりを囲む', () => {
    for (let k = 0; k < 720; k++) {
      const a = (k / 720) * Math.PI * 2;
      let top = 0;
      for (let r = 6500; r < 10500; r += 40) top = Math.max(top, t.land(C.x + Math.sin(a) * r, C.z - Math.cos(a) * r));
      expect(top, `方角 ${(k / 2).toFixed(1)}度`).toBeGreaterThan(450);
      expect(top).toBeLessThan(1300);
      expect(t.land(C.x + Math.sin(a) * 6400, C.z - Math.cos(a) * 6400) > 0 && Math.hypot(C.x + Math.sin(a) * 6400 - 3500, C.z - Math.cos(a) * 6400 + 8700) > 2300).toBe(false);
    }
  });
  it('外輪山は、敵艦強襲でも残る', () => {
    const rims = (id: string, op: 'guard' | 'raid') => stageFor(stageById(id), op).islands.filter((i) => i.kind === 'rim').length;
    expect(rims('caldera', 'guard')).toBe(14);
    expect(rims('caldera', 'raid')).toBe(14);
  });
  it('玄武岩は、柱ごとに高さがそろい、隣とは段になる', () => {
    const b = s.islands.find((i) => i.kind === 'basalt' && i.height === 430)!, tops = new Set<number>();
    for (let x = b.x - 120; x <= b.x + 120; x += 26) for (let z = b.z - 120; z <= b.z + 120; z += 26) {
      const [cx, cz] = columnAt(x, z), y = t.land(cx, cz);
      tops.add(Math.round(y));
      for (let a = 0; a < 6; a++) expect(t.land(cx + Math.sin(a) * 12, cz + Math.cos(a) * 12)).toBe(y);
    }
    expect(tops.size).toBeGreaterThan(8);
    expect(Math.max(...tops)).toBeGreaterThan(300);
  });
});

describe('出撃画面の札', () => {
  it('名前は「の」で2行に分かれ、環境の説明は2行に収まる', () => {
    for (const { name } of STAGES) {
      const cut = name.indexOf('の') + 1;
      expect([cut > 0, cut <= 3, name.length - cut <= 3], name).toEqual([true, true, true]);
    }
    for (const c of Object.values(CLIMATES)) {
      expect(c.desc.length, c.name).toBeLessThanOrEqual(42);
      // 影響のある環境には、注意と有利の両方がある
      expect(!!c.bad, c.name).toBe(c.id !== 'calm');
      expect(!!c.good, c.name).toBe(c.id !== 'calm');
    }
  });
  it('差し色の上で、白い文字が読める', () => {
    for (const { id, tint } of STAGES) {
      const [r, g, b] = [16, 8, 0].map((k) => ((tint >> k) & 255) / 255).map((v) => (v < 0.04 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      expect(1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05), id).toBeGreaterThan(4.5);
    }
  });
});

describe('島の絵', () => {
  const build = (id: string, detail: number) => {
    const s = stageById(id), t = new Terrain(s.islands, s.seed), islands = new Islands();
    setAtmosphere(s);
    islands.setStage(s, t, detail);
    return { t, meshes: islands.group.children as Mesh[] };
  };
  const triangles = (list: Mesh[]) => list.reduce((a, m) => a + ((m.geometry.index?.count ?? m.geometry.attributes.position.count) / 3) * (m instanceof InstancedMesh ? m.count : 1), 0);
  it.each([0.6, 1])('描く三角形は、石柱群の1.2倍を超えない(細かさ %s)', (detail) => {
    const most = triangles(build('stacks', detail).meshes) * 1.2;
    for (const id of ['glacier', 'caldera']) expect(triangles(build(id, detail).meshes), id).toBeLessThan(most);
  });
  it.each(['glacier', 'caldera'])('%s: 絵の面と、ぶつかる高さがそろっている', (id) => {
    const { t, meshes } = build(id, 0.6), a = new Vector3(), b = new Vector3(), c = new Vector3();
    let high = 0, off = 0, n = 0;
    for (const { geometry: g } of meshes) {
      const p = g.attributes.position, at = (i: number, v: Vector3) => v.fromBufferAttribute(p, g.index ? g.index.getX(i) : i);
      for (let i = 0; i < (g.index?.count ?? p.count); i += 21) {
        const k = i - (i % 3), up = at(k + 1, b).sub(at(k, a)).cross(at(k + 2, c).sub(a)).normalize().y, mid = at(k, a).add(at(k + 1, b)).add(at(k + 2, c)).divideScalar(3), y = t.land(mid.x, mid.z);
        // まっすぐ立った柱の側面は、足もとと上の面の、どちらの高さとも比べられない
        if (y < 5 || mid.y < 5 || Math.abs(up) < 0.05) continue;
        n++;
        // 絵のほうが低いと、何もない所でぶつかって見える
        if (y - mid.y > 25) off++;
        high = Math.max(high, y);
      }
    }
    expect(n).toBeGreaterThan(1500);
    expect(high).toBeGreaterThan(200);
    expect(off / n).toBeLessThan(0.04);
  });
});

describe('しぶき', () => {
  afterEach(() => { surf.lava = false; });
  const puff = () => splash({ pos: new Vector3(), size: 6, grow: 10, life: 1, alpha: 0.6 });
  it('海では白く、溶岩では火の粉と赤茶の煙になる', () => {
    expect(puff().color.getHex()).toBe(0xffffff);
    expect(puff().glow ?? 0).toBe(0);
    surf.lava = true;
    const list = Array.from({ length: 20 }, puff), fire = list.filter((p) => p.glow), smoke = list.filter((p) => !p.glow);
    expect(fire).toHaveLength(12);
    expect(smoke).toHaveLength(8);
    for (const p of fire) expect(p.color.r).toBeGreaterThan(p.color.b * 4);
    // 煙は赤茶。海のしぶきの白ではない
    for (const p of smoke) expect(p.color.r).toBeGreaterThan(p.color.b * 1.5);
  });
});
