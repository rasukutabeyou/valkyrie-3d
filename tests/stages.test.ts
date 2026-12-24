import { describe, expect, it } from 'vitest';
import { CLIMATES } from '../src/data/climate';
import { stageById, STAGES } from '../src/data/stages';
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
