import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { BOSSES, ROSTER } from '../src/data/opponents';
import { baseBuild, computeBuild, DEFAULT_LOADOUT } from '../src/data/parts';
import { PERKS } from '../src/data/perks';
import { defaultSave, parseSave } from '../src/data/save';
import { STAGES } from '../src/data/stages';
import { neutralInput, type ControlInput } from '../src/sim/aircraft';
import type { DuelEvent } from '../src/sim/duel';
import { EVERY, Gauntlet, type RunEvent } from '../src/sim/gauntlet';
import { FlightSession } from '../src/sim/session';
import { bossFight, gauntlet } from '../tools/gauntlet';
import { SKILLS } from '../tools/human';

const DT = 1 / 60;
const OPTS = { assist: true, sensitivity: 1, aimAssist: 1 };

/** 連戦を始め、敵が現れたところまで進める */
function start(seed = 5) {
  const run = new Gauntlet(seed), s = new FlightSession({ ...STAGES[0], islands: [] }, computeBuild(DEFAULT_LOADOUT), OPTS, { smoke: 0, booster: 0 }, run.first, seed, run), d = s.duel!;
  s.skipLaunch();
  const seen: RunEvent[] = [];
  const go = (secs: number, stop?: () => boolean) => {
    for (let t = 0; t < secs && !stop?.(); t += DT) for (const e of s.update(neutralInput(), DT)) if (e.type === 'run') seen.push(e.e);
  };
  go(DT * 2);
  /** いまの敵を倒し、次の敵(か、強化の選択)まで進める */
  const kill = (by: 'gun' | 'ult' = 'gun') => {
    d.damage(d.enemy, 1e6, new Vector3(), by, []);
    const n = run.n;
    go(8, () => !!run.choices || run.n > n);
  };
  return { run, s, d, seen, go, kill };
}

describe('連戦の進み方', () => {
  it('5機ごとにボスが出て、ほかは毎回違う相手になる。最後のボスのあとは、2種類の ULT を使う強化版', () => {
    const { run, d, kill } = start();
    const names = [d.def.name];
    for (let i = 0; i < 31; i++) {
      d.player.hp = d.player.maxHp;
      kill();
      if (run.choices) {
        run.choose(0, d);
        kill();
      }
      names.push(d.def.name);
      expect(!!d.foeUlt, `${run.n}機目`).toBe(run.n % EVERY.boss === 0);
      expect(run.n).toBe(names.length);
    }
    expect([5, 10, 15, 20, 25].map((n) => names[n - 1])).toEqual(BOSSES.map((b) => b.name));
    expect(names[29]).toBe(`${BOSSES[0].name}改`);
    for (let i = 1; i < names.length; i++) expect(names[i]).not.toBe(names[i - 1]);
    // 出番より前には出てこない
    names.forEach((x, i) => expect(ROSTER.find((o) => o.name === x)?.from ?? 0).toBeLessThanOrEqual(i + 1));
  });
  it('倒すと得点と倍率が上がり、自機が少し直り、弾が戻る', () => {
    const { run, d, kill, seen } = start();
    Object.assign(d.player, { hp: 50, missiles: 0, flares: 0 });
    const gauge = d.ult.gauge;
    kill();
    expect([d.player.hp, d.player.missiles, d.player.flares]).toEqual([60, 2, 1]);
    expect(d.ult.gauge).toBeGreaterThan(gauge + 0.1);
    const e = seen.find((x) => x.type === 'kill');
    expect(e?.type === 'kill' && [e.points, e.tags]).toEqual([run.score, ['速攻', '無傷']]);
    expect(run.mult).toBeCloseTo(1.2);
    expect([d.enemy.alive, d.outcome, d.down, d.dying]).toEqual([true, null, false, -1]);
    expect(d.enemy.craft.pos.distanceTo(d.player.craft.pos)).toBeGreaterThan(2500);
  });
  it('ULT の途中で倒すと、残りの半分がゲージに戻る', () => {
    const { d, kill, go } = start();
    d.ult.gauge = 1;
    const s = d.ult.spec;
    d.ult.step(d, true, DT, []);
    go(s.charge + 0.1);
    const { remain } = d.ult;
    expect(remain).toBeGreaterThan(0.8);
    kill();
    expect(d.ult.phase).toBeNull();
    expect(d.ult.gauge).toBeGreaterThan(0.15 + remain * 0.5 - 0.02);
    // 戻るのは一度だけ。次に ULT を使わずに倒しても、いつもの分しか増えない
    d.ult.gauge = 0;
    kill();
    expect(d.ult.gauge).toBeLessThan(0.3);
  });
  it('傷つくと倍率が下がり、1倍より下にはならない', () => {
    const { run, d, kill } = start();
    kill();
    const was = run.mult;
    d.damage(d.player, 12, new Vector3(), 'gun', []);
    expect(run.shown(d)).toBeCloseTo(was - 0.096);
    d.damage(d.player, 70, new Vector3(), 'gun', []);
    expect(run.shown(d)).toBe(1);
    kill();
    expect(run.mult).toBeCloseTo(1.1);
  });
  it('3機ごとに、違う強化が3つ出る。選ぶまで次の敵は出ない', () => {
    const { run, d, kill, go } = start();
    for (let i = 0; i < EVERY.perk; i++) kill();
    expect(new Set(run.choices!.map((p) => p.id)).size).toBe(3);
    const n = run.n;
    go(10);
    expect([run.n, d.down]).toEqual([n, true]);
    expect(run.choose(9, d)).toBeNull();
    expect(run.choose(1, d)).not.toBeNull();
    expect(run.choose(0, d)).toBeNull();
    go(4);
    expect(run.n).toBe(n + 1);
  });
  it('どの強化も自機に効き、上限まで選べて、次の出撃には残らない', () => {
    const face = (d: ReturnType<typeof start>['d']) => JSON.stringify([d.player.hp, d.player.maxHp, d.player.missiles, d.player.maxMissiles, d.player.flares, d.player.kit, d.player.might, d.player.craft.spec, d.ult.rate]);
    const fresh = face(start().d);
    for (const p of PERKS) {
      const { d } = start();
      d.player.hp = 40;
      const was = face(d);
      for (let i = 0; i < p.max; i++) p.apply(d);
      expect(face(d), p.name).not.toBe(was);
      expect(Number.isFinite(d.player.hp) && d.player.hp <= d.player.maxHp, p.name).toBe(true);
    }
    expect(face(start().d)).toBe(fresh);
    expect(JSON.stringify(computeBuild(DEFAULT_LOADOUT))).toBe(JSON.stringify(baseBuild()));
  });
  it('炸裂弾と大型弾頭は、それぞれの武器だけを強くする', () => {
    const { d } = start(), hit = (by: 'gun' | 'missile' | 'ult') => {
      const was = d.enemy.hp;
      d.damage(d.enemy, 10, new Vector3(), by, []);
      return +(was - d.enemy.hp).toFixed(3);
    };
    PERKS.find((p) => p.id === 'gun')!.apply(d);
    expect([hit('gun'), hit('missile'), hit('ult')]).toEqual([11.5, 10, 10]);
  });
  it('墜とされると終わり、得点に応じた報酬と記録が出る', () => {
    const { run, s, d, kill, go } = start();
    kill();
    d.damage(d.player, 1e6, new Vector3(), 'gun', []);
    go(1);
    expect(s.phase).toBe('crashed');
    const r = s.finish(100), n = run.n;
    expect(r.run).toMatchObject({ kills: 1, score: run.score, best: run.score, newBest: true, last: d.def.name });
    expect(r.total).toBeGreaterThan(300);
    expect([r.duel, r.cause]).toEqual([undefined, 'shot']);
    go(8);
    expect(run.n).toBe(n);
    expect(new FlightSession(STAGES[0], baseBuild(), OPTS, { smoke: 0, booster: 0 }, new Gauntlet(1).first, 1, new Gauntlet(1)).finish(null).total).toBe(0);
  });
  it('ふつうの空中戦は、敵を倒しても次が出ない', () => {
    const s = new FlightSession(STAGES[0], baseBuild(), OPTS, { smoke: 0, booster: 0 }, ROSTER[0], 3);
    s.skipLaunch();
    for (let t = 0; t < 0.1; t += DT) s.update(neutralInput(), DT);
    s.duel!.damage(s.duel!.enemy, 1e6, new Vector3(), 'gun', []);
    for (let t = 0; t < 8; t += DT) s.update(neutralInput(), DT);
    expect([s.duel!.down, s.duel!.outcome]).toEqual([true, 'win']);
  });
});

describe('ボスの ULT', () => {
  /** ボスを自機の正面 dist m 先に置き、すぐに使わせる */
  const face = (i: number, dist: number, act: Partial<ControlInput> | (() => Partial<ControlInput>) = {}, secs = 9) => {
    const s = new FlightSession({ ...STAGES[0], islands: [] }, computeBuild(DEFAULT_LOADOUT), OPTS, { smoke: 0, booster: 0 }, { ...BOSSES[i], hp: 1e6, missiles: 0, gun: { damage: 0 } }, 9), d = s.duel!, u = d.foeUlt!;
    s.skipLaunch();
    s.update(neutralInput(), DT);
    s.craft.place(new Vector3(0, 1500, 0), 0, 0, 300);
    d.enemy.craft.place(new Vector3(30, 1510, -dist), Math.PI, 0, 300);
    d.enemy.sync();
    (u as unknown as { wait: number }).wait = 0;
    const events: { t: number; e: DuelEvent }[] = [];
    let t = 0;
    const run = (secs: number, stop?: () => boolean) => {
      for (const end = t + secs; t < end && !stop?.(); t += DT) for (const e of s.update({ ...neutralInput(), ...(typeof act === 'function' ? act() : act) }, DT)) if (e.type === 'duel') events.push({ t, e: e.e });
    };
    run(secs, () => events.some(({ e }) => e.type === 'foeUlt' && e.phase === 'end'));
    const at = (phase: string) => events.find(({ e }) => e.type === 'foeUlt' && e.phase === phase)?.t ?? NaN;
    return { s, d, u, events, run, at };
  };

  it.each(BOSSES.map((b, i) => [`${b.name}の${b.ults![0].name}`, i] as const))('%s: 予告してから使い、終わると元に戻って、隙ができる', (_, i) => {
    const { d, u, at, run } = face(i, 1700), spec = BOSSES[i].ults![0];
    expect(at('start') - at('charge')).toBeGreaterThan(spec.charge - 0.05);
    expect(at('end') - at('start')).toBeLessThan(spec.time + 0.1);
    const foe = d.enemy;
    expect([u.phase, u.beam, u.flying, foe.hidden, foe.immune, foe.sight === foe.gun]).toEqual([null, null, false, false, false, true]);
    expect(d.pilot.mode === 'rest').toBe(spec.rest > 0);
    run(0.3);
    expect(foe.craft.turnMul).toBe(1);
    expect(foe.craft.pos.toArray().every(Number.isFinite)).toBe(true);
  });
  it('何もしないと痛く、画面の指示どおりに避ければ、ほとんど傷つかない', () => {
    for (const i of [0, 1, 4]) {
      const mean = (act: 'idle' | 'skilled') => {
        const r = [1, 2, 3, 4, 5, 6].map((seed) => bossFight(BOSSES[i], seed * 9, act));
        return r.reduce((a, x) => a + x.hurt, 0) / Math.max(1, r.reduce((a, x) => a + x.uses, 0));
      };
      const idle = mean('idle'), dodged = mean('skilled');
      expect(idle, BOSSES[i].name).toBeGreaterThan(18);
      expect(dodged, BOSSES[i].name).toBeLessThan(idle * 0.45);
    }
  });
  it('一度の ULT で、無傷の自機が墜とされることはない', () => {
    for (let i = 0; i < BOSSES.length; i++) for (const dist of [700, 1100, 1700]) expect(face(i, dist).d.taken, `${BOSSES[i].name} ${dist}m`).toBeLessThan(100);
  });
  it('予告の間にしびれさせると止められ、使わずに終わる', () => {
    for (const i of [1, 4]) {
      const x = face(i, 1700, {}, 0.6);
      expect(x.u.phase).toBe('charge');
      x.d.enemy.shocked = 1;
      x.run(0.1);
      expect(x.events.flatMap(({ e }) => (e.type === 'foeUlt' ? [[e.phase, e.cut]] : []))).toEqual([['charge', false], ['end', true]]);
      expect(x.u.phase).toBeNull();
    }
  });
  it('姿を消している間は捕捉できず、撃ったミサイルは目標を失う', () => {
    const x = face(2, 2300, {}, 0.6), { d } = x;
    d.player.lock = 1;
    const m = d.launch('player', d.player.craft.pos.clone(), d.player.craft.fwd, 400);
    x.run(0.05);
    expect([d.enemy.hidden, m.chase]).toEqual([false, 'jet']);
    x.run(3, () => d.enemy.hidden);
    expect(m.chase).toBeNull();
    x.run(0.5);
    expect(d.player.lock).toBeLessThan(0.1);
    expect(d.assist(neutralInput(), DT)).toBeNull();
    x.run(6, () => !d.enemy.hidden);
    expect(d.enemy.hidden).toBe(false);
  });
  it('燕返しは自機の後ろへ跳び、すぐには撃ってこない', () => {
    const x = face(3, 1500), { d } = x, e = x.events.find(({ e }) => e.type === 'blink')!.e;
    expect(e.type === 'blink' && e.side).toBe('enemy');
    const to = d.enemy.craft.pos.clone().sub(d.player.craft.pos);
    expect(to.length()).toBeLessThan(700);
    expect(to.normalize().dot(d.player.craft.fwd)).toBeLessThan(-0.9);
    let fired = false;
    x.run(1.1, () => (fired ||= d.enemy.firing));
    expect(fired).toBe(false);
  });
  it('使っている最中に倒しても、次の敵に何も残らない', () => {
    const { run, d, kill, go } = start();
    (run as unknown as { n: number }).n = 4;
    kill();
    if (run.choices) run.choose(0, d), go(4);
    expect(run.boss).toBe(true);
    d.player.maxHp = d.player.hp = 1e6;
    go(60, () => !!d.foeUlt!.phase);
    expect(d.foeUlt!.phase).not.toBeNull();
    kill();
    if (run.choices) run.choose(0, d), go(4);
    expect([run.n, d.foeUlt, d.enemy.hidden, d.enemy.immune]).toEqual([6, null, false, false]);
  });
});

describe('連戦を通しで遊ぶ', () => {
  it.each(['beginner', 'average', 'skilled'] as const)('%s: 壊れた値が出ず、いつかは終わる', (k) => {
    for (let seed = 1; seed <= 4; seed++) {
      const r = gauntlet(SKILLS[k], seed * 31, 'thumb', {}, 700);
      expect(Number.isFinite(r.score) && r.mult >= 1 && r.mult <= 5).toBe(true);
      expect(r.bouts.length).toBeGreaterThanOrEqual(r.kills);
    }
  });
  it('腕がよいほど先へ進める。慣れない人でも、何機かは倒せる', () => {
    const mid = (k: keyof typeof SKILLS) => Array.from({ length: 9 }, (_, i) => gauntlet(SKILLS[k], 900 + i * 17, 'mouse').kills).sort((a, b) => a - b)[4];
    const [a, b] = [mid('beginner'), mid('skilled')];
    expect(a).toBeGreaterThanOrEqual(3);
    expect(b).toBeGreaterThan(a);
    expect(b).toBeLessThan(45);
  });
});

describe('連戦の記録', () => {
  it('前の版のセーブも読め、任務と記録が保存される', () => {
    expect(parseSave(JSON.stringify({ version: 2, lastMission: 'duel' }))).toMatchObject({ runs: {}, lastMission: 'duel' });
    const d = defaultSave();
    Object.assign(d, { lastMission: 'gauntlet', runs: { archipelago: { best: 100, kills: 2, tries: 1 } } });
    expect(parseSave(JSON.stringify(d))).toMatchObject({ lastMission: 'gauntlet', runs: { archipelago: { best: 100, kills: 2, tries: 1 } } });
    expect(parseSave(JSON.stringify({ lastMission: 'x' })).lastMission).toBe('duel');
  });
});
