import { describe, expect, it } from 'vitest';
import { DEFAULT_LOADOUT, type Loadout } from '../src/data/parts';
import { fleetKey, type FleetRecord } from '../src/data/save';
import { AIRFRAMES } from '../src/render/jet';
import type { FleetResult } from '../src/sim/session';
import { bestText, fleetRows, gearNote, opTitle, repairView, verdictOf } from '../src/ui/fleet';
import { BODIES } from '../src/ui/icons';

const plane = (l: Partial<Loadout> = {}): Loadout => ({ ...DEFAULT_LOADOUT, ...l });
const result = (f: Partial<FleetResult>): FleetResult => ({ op: 'guard', level: 1, won: false, ship: 0.5, parts: null, time: 60, kills: 0, stopped: 0, lost: 0, best: null, newBest: false, ...f });

describe('乗り換えの板', () => {
  it('残りは切り上げ、0 になるまでは出られない', () => {
    expect(repairView([0.01, 12.4, 0]).left).toEqual([1, 13, 0]);
  });
  it('いちばん早く直る機体は、3機とも修理中のときだけ示す', () => {
    expect(repairView([40, 21.5, 21.4]).first).toBe(2);
    expect(repairView([40, 0, 12]).first).toBe(-1);
    expect(repairView([0, 0, 0]).first).toBe(-1);
  });
});

describe('出撃の前の気づき', () => {
  it('標準の装備のままの機体を、名前で伝える', () => {
    expect(gearNote([plane(), plane(), plane()])).toBe('いまは、3機とも標準の装備のままです。');
    expect(gearNote([plane({ gun: 'gun-heavy' }), plane(), plane()])).toBe('2番機と3番機は、標準の装備のままです。');
  });
  it('塗装だけの違いは、同じ装備とみなす', () => {
    const a = plane({ engine: 'eng-high' });
    expect(gearNote([a, { ...a, livery: 'liv-crimson' }, { ...a, livery: 'liv-snow' }])).toContain('3機とも同じ装備');
    expect(gearNote([a, { ...a, mod: 'laser-sweep' }, a])).toBeNull();
  });
});

describe('結果と記録の文', () => {
  it('勝ち、母艦の沈没、途中の帰投を見分ける', () => {
    expect(verdictOf(result({ won: true }))).toEqual(['母艦を守りきった', 'good']);
    expect(verdictOf(result({ won: true, op: 'raid' }))).toEqual(['敵艦を沈めた', 'good']);
    expect(verdictOf(result({ ship: 0 }))).toEqual(['母艦が沈んだ', 'bad']);
    expect(verdictOf(result({ ship: 0.01 }))).toEqual(['作戦を中止', '']);
  });
  it('自己ベストは、母艦防衛では割合、敵艦強襲では時間で書く', () => {
    expect([bestText('guard', 63.2), bestText('raid', 151.4), bestText('raid', null), bestText('guard', undefined)]).toEqual(['64%', '2:31.40', null, null]);
  });
  it('記録には、挑んだことのあるものだけが、作戦、空域、難しさの順に並ぶ', () => {
    const r = (tries: number): FleetRecord => ({ wins: 0, tries, best: null });
    const rows = fleetRows({ [fleetKey('raid', 'archipelago', 1)]: r(1), [fleetKey('guard', 'stacks', 1)]: r(2), [fleetKey('guard', 'archipelago', 3)]: r(1), [fleetKey('guard', 'archipelago', 1)]: r(0), 'guard:nowhere:1': r(5) });
    expect(rows.map((x) => `${x.title} ${x.stage}`)).toEqual(['母艦防衛(決戦) 暁の群島', '母艦防衛(標準) 夕凪の石柱群', '敵艦強襲(標準) 暁の群島']);
    expect(opTitle('raid', 2)).toBe('敵艦強襲(激戦)');
  });
});

describe('真上から見た機体の絵', () => {
  it.each(['std', 'swallow', 'eagle'] as const)('3D モデルの輪郭と合っている: %s', (body) => {
    const g = AIRFRAMES[body].parts(), { edge } = BODIES[body];
    const half = Array.from({ length: edge.length / 2 }, (_, i) => [edge[i * 2], edge[i * 2 + 1]]), ring = [...half, ...half.slice().reverse().map(([x, z]) => [-x, z])];
    /** 輪郭の外へ、どれだけはみ出すか(m)。中なら 0 */
    const out = (x: number, z: number) => {
      let inside = false, near = Infinity;
      ring.forEach(([ax, az], i) => {
        const [bx, bz] = ring[(i + 1) % ring.length], dx = bx - ax, dz = bz - az, t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
        near = Math.min(near, Math.hypot(x - ax - dx * t, z - az - dz * t));
        if (az > z !== bz > z && x < ax + ((z - az) / dz) * dx) inside = !inside;
      });
      return inside ? 0 : near;
    };
    const pts: [number, number][] = [];
    for (const m of [g.hull, ...g.outerWing, ...g.flap, ...g.aileron, ...g.stab, g.nozzleRound]) {
      const a = m.getAttribute('position');
      for (let i = 0; i < a.count; i += 5) pts.push([a.getX(i), a.getZ(i)]);
    }
    const gaps = pts.map(([x, z]) => out(x, z)).sort((a, b) => a - b);
    console.log(`${body} 頂点 ${pts.length}個  はみ出し 悪い方1% ${gaps[Math.floor(gaps.length * 0.99)].toFixed(2)}m  最大 ${gaps[gaps.length - 1].toFixed(2)}m`);
    expect(gaps[Math.floor(gaps.length * 0.99)]).toBeLessThan(0.25);
    // 絵の角には、機体の実物がある
    for (const [x, z] of half) expect(Math.min(...pts.map(([a, b]) => Math.hypot(a - x, b - z))), `${x}, ${z}`).toBeLessThan(0.6);
  });
});
