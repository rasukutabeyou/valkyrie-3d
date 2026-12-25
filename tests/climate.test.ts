import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { CLIMATES, type ClimateId } from '../src/data/climate';
import { opponentById } from '../src/data/opponents';
import { computeBuild, DEFAULT_LOADOUT } from '../src/data/parts';
import { stageById, STAGES } from '../src/data/stages';
import { neutralInput, type ControlInput } from '../src/sim/aircraft';
import { Climate } from '../src/sim/climate';
import { FlightSession } from '../src/sim/session';

const DT = 1 / 60;
const V = (x: number, y: number, z: number) => new Vector3(x, y, z);

/** 島のない空で、climate の影響だけを受ける。敵は遠くへ置いておく */
function fly(climate: ClimateId, o: { duel?: boolean; y?: number; base?: string } = {}) {
  const s = new FlightSession({ ...stageById(o.base ?? 'archipelago'), islands: [], climate }, computeBuild(DEFAULT_LOADOUT), { assist: true, sensitivity: 1, aimAssist: 0 }, { smoke: 0, booster: 0 }, o.duel === false ? null : opponentById('kestrel'), 4);
  s.skipLaunch();
  s.craft.place(V(0, o.y ?? 800, 0), 0, 0, 300);
  const go = (secs: number, input: Partial<ControlInput> = {}, each?: () => void) => {
    for (let t = 0; t < secs - 1e-6; t += DT) {
      s.update({ ...neutralInput(), ...input }, DT);
      each?.();
    }
  };
  /** 敵を、自機から見て決まった所に留めておく */
  const pin = (at: Vector3, heading = 0) => {
    const e = s.duel!.enemy.craft;
    e.place(s.craft.pos.clone().add(at), heading, 0, 300);
    s.duel!.enemy.sync();
  };
  return { s, d: s.duel!, c: s.craft, go, pin };
}

describe('空域の環境', () => {
  it('どの空域にも環境があり、説明が付いている。影響のあるものには、損と得の両方がある', () => {
    for (const s of STAGES) expect(CLIMATES[s.climate], s.id).toBeDefined();
    expect(new Set(STAGES.map((s) => s.climate)).size).toBe(STAGES.length);
    for (const c of Object.values(CLIMATES)) if (c.id !== 'calm') expect(c.bad && c.good, c.id).toBeTruthy();
  });
  it('穏やかな空域では、何も変わらない', () => {
    const { s, d, go } = fly('calm');
    go(20, {}, () => { d.player.grace = 1; });
    expect([s.climate.turn, s.climate.level, d.player.hp]).toEqual([1, 0, d.player.maxHp]);
  });

  it('凍結: 飛んでいるだけで氷が付き、曲がりにくくなる。加速すると溶ける', () => {
    const turn = (iced: boolean) => {
      const { s, c, go } = fly('frost', { duel: false });
      if (iced) go(25);
      c.place(V(0, 800, 0), 0, 0, 300);
      go(1.5, { roll: 1 });
      return { rate: c.turnRate.yaw, level: s.climate.level };
    };
    const a = turn(false), b = turn(true);
    expect(a.level).toBeLessThan(0.15);
    expect(b.level).toBe(1);
    expect(b.rate).toBeLessThan(a.rate * 0.82);
    expect(b.rate).toBeGreaterThan(a.rate * 0.65);
    const { s, go } = fly('frost', { duel: false });
    go(25);
    go(3, { boost: true });
    expect(s.climate.level).toBeLessThan(0.5);
  });
  it('凍結: 機銃は熱くなりにくい', () => {
    const heat = (id: ClimateId) => {
      const { d, go } = fly(id);
      go(1.2, { gun: true });
      return d.player.heat;
    };
    expect(heat('frost')).toBeLessThan(heat('calm') * 0.85);
  });

  it('灼熱: 低いほど早く傷むが、熱だけで墜ちることはない', () => {
    const lost = (y: number) => {
      const { d, c, go } = fly('heat', { y });
      go(2);
      d.player.hp = d.player.maxHp;
      go(15, {}, () => { c.pos.y = y; d.missiles.length = d.bullets.length = 0; d.enemy.craft.pos.set(0, 2500, 20000); });
      return 1 - d.player.hp / d.player.maxHp;
    };
    const low = lost(150), high = lost(1400);
    expect(high).toBeGreaterThan(0.02);
    expect(low).toBeGreaterThan(high * 2);
    expect(low).toBeLessThan(0.2);
    const { d, c, go } = fly('heat', { y: 150 });
    d.player.hp = d.player.maxHp * 0.3;
    go(60, {}, () => { c.pos.y = 150; d.missiles.length = d.bullets.length = 0; d.enemy.craft.pos.set(0, 2500, 20000); });
    expect(d.player.hp).toBeCloseTo(d.player.maxHp * 0.25, 5);
    // もう下回っていれば、増えも減りもしない
    d.player.hp = 10;
    go(2, {}, () => { d.missiles.length = d.bullets.length = 0; });
    expect(d.player.hp).toBe(10);
  });
  it('灼熱: 加速のタンクと ULT は早くたまる', () => {
    const fill = (id: ClimateId) => {
      const { d, c, go } = fly(id);
      go(1);
      c.ab = 0.2;
      d.ult.gauge = 0;
      go(3, {}, () => { d.enemy.craft.pos.set(0, 2500, 20000); });
      return [c.ab - 0.2, d.ult.gauge];
    };
    const [ab, ult] = fill('calm'), [ab2, ult2] = fill('heat');
    expect(ab2 / ab).toBeCloseTo(1.5, 1);
    expect(ult2 / ult).toBeCloseTo(1.35, 1);
  });
  it('結界の恒温の間は、寒さも熱も受けない', () => {
    for (const id of ['frost', 'heat'] as const) {
      const { s, d, go } = fly(id, { y: 150 });
      go(8, {}, () => { d.missiles.length = d.bullets.length = 0; });
      d.player.sheltered = true;
      d.player.hp = 60;
      go(4, {}, () => { d.missiles.length = d.bullets.length = 0; });
      expect(d.player.hp, id).toBe(60);
      expect(s.climate.level, id).toBeLessThan(0.05);
    }
  });

  it('雲隠れ: 雲の中では、敵も味方も捕捉できず、追ってくるミサイルも見失う', () => {
    const { s, d, c, go, pin } = fly('cloud', { base: 'cloudsea' });
    // 雲の中と、雲のない所を探す
    let inn: Vector3 | null = null, out: Vector3 | null = null;
    for (let x = -4000; x < 4000 && !(inn && out); x += 150) for (let z = -8000; z < 0; z += 150) {
      const p = V(x, 900, z);
      if (s.climate.inside(p)) inn ??= p;
      else if (!s.climate.inside(V(x, 900, z - 900))) out ??= p;
    }
    expect(inn && out).toBeTruthy();
    go(1);
    const lock = (at: Vector3) => {
      d.player.lock = 0;
      for (let i = 0; i < 150; i++) {
        c.place(at, 0, 0, 0.1);
        pin(V(0, 0, -900));
        d.missiles.length = d.bullets.length = 0;
        s.update(neutralInput(), DT);
      }
      return d.player.lock;
    };
    expect(lock(out!)).toBe(1);
    expect(lock(inn!)).toBe(0);
    const chase = (at: Vector3) => {
      const m = d.launch(d.enemy, at.clone().add(V(0, 0, -2500)), V(0, 0, 1), 400);
      for (let i = 0; i < 40; i++) {
        c.place(at, 0, 0, 0.1);
        d.flares.length = 0;
        s.update(neutralInput(), DT);
      }
      return m.chase;
    };
    expect(chase(out!)).toBe('jet');
    expect(chase(inn!)).toBeNull();
  });

  it('逆光: 太陽を背にすると、敵の捕捉が遅れ、狙いも甘くなる。敵が太陽の側にいれば、こちらが遅れる', () => {
    const { s, d, go } = fly('glare', { base: 'stacks' }), { climate: k } = s, { sun } = stageById('stacks');
    go(0.2);
    const a = (sun.azimuth * Math.PI) / 180, toSun = V(Math.sin(a), 0.1, -Math.cos(a)).multiplyScalar(1000), me = d.player, foe = d.enemy;
    const put = (at: Vector3) => {
      foe.craft.pos.copy(me.craft.pos).add(at);
      return { mine: k.lock(me, foe), theirs: k.lock(foe, me), dazzle: k.dazzle(foe, me) };
    };
    const back = put(toSun.clone().negate()), face = put(toSun), side = put(V(toSun.z, 0, -toSun.x));
    expect(back.theirs).toBeLessThan(0.6);
    expect(back.dazzle).toBeGreaterThan(0.8);
    expect(back.mine).toBe(1);
    expect(face.mine).toBeLessThan(0.6);
    expect(face.dazzle).toBe(0);
    expect([side.mine, side.theirs]).toEqual([1, 1]);
  });
  it('雲の判定は、雲の層の外では必ず外になる', () => {
    const st = stageById('cloudsea'), k = new Climate('cloud', st);
    for (let i = 0; i < 300; i++) {
      expect(k.inside(V(i * 137, st.cloud.base - 5, i * -91))).toBe(false);
      expect(k.inside(V(i * 137, st.cloud.top + 5, i * -91))).toBe(false);
    }
  });
});
