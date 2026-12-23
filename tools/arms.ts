/**
 * 武器と ULT を1つずつ使い、効き目を測る。
 *   npx vite-node tools/arms.ts gun       機関銃: 距離ごとの、1秒あたりの損害
 *   npx vite-node tools/arms.ts missile   ミサイル: 敵の動きごとの、命中率と平均の損害
 *   npx vite-node tools/arms.ts ult       ULT と改造: 損害、当たった割合、効果の長さ
 */
import { Vector3 } from 'three';
import { OPPONENTS } from '../src/data/opponents';
import { computeBuild, DEFAULT_LOADOUT, modsOf, PARTS, type Loadout } from '../src/data/parts';
import { STAGES } from '../src/data/stages';
import { neutralInput, type ControlInput } from '../src/sim/aircraft';
import type { DuelEvent } from '../src/sim/duel';
import { leadPoint } from '../src/sim/fighter';
import { FlightSession } from '../src/sim/session';
import { MOVES } from './chase';

const DT = 1 / 60;
const pad = (s: string, n: number) => s + '　'.repeat(Math.max(0, n - s.length));

/** 敵の dist m 後ろ、横に side m ずれたところから始める。敵は move のとおりに飛ぶ */
export function range(loadout: Partial<Loadout>, dist: number, move: (t: number) => Partial<ControlInput>, o: { seed?: number; side?: number; hp?: number; aspect?: number } = {}) {
  const seed = o.seed ?? 1;
  const s = new FlightSession({ ...STAGES[0], islands: [] }, computeBuild({ ...DEFAULT_LOADOUT, ...loadout }), { assist: true, sensitivity: 1, aimAssist: 1 }, { smoke: 0, booster: 0 }, { ...OPPONENTS[0], hp: o.hp ?? 1e6, missiles: 0, flares: 0 }, seed);
  s.skipLaunch();
  s.craft.place(new Vector3(0, 1500, 0), 0, 0, 300);
  s.update(neutralInput(), DT);
  const d = s.duel!;
  d.enemy.craft.place(new Vector3(o.side ?? 0, 1510, -dist), o.aspect ?? 0, 0, 300);
  d.enemy.sync();
  let t = 0;
  Object.assign(d.pilot, { think: () => ({ ...neutralInput(), ...move(t + seed) }) });
  const events: DuelEvent[] = [];
  return {
    s, d, events,
    /** secs 秒進める。aim なら、機首を照準の先へ向け続ける(性能の上限まで) */
    run(secs: number, inp: Partial<ControlInput> | (() => Partial<ControlInput>), aim = false) {
      for (const end = t + secs - 1e-6; t < end; t += DT) {
        const i = { ...neutralInput(), ...(typeof inp === 'function' ? inp() : inp) };
        if (aim) {
          const to = leadPoint(d.player, d.enemy, new Vector3()).sub(s.craft.pos), c = s.craft, h = c.heading;
          const yaw = Math.atan2(to.x * Math.cos(h) + to.z * Math.sin(h), to.x * Math.sin(h) - to.z * Math.cos(h));
          i.roll = Math.max(-1, Math.min(1, yaw * 4));
          i.pitch = Math.max(-1, Math.min(1, (Math.asin(to.y / to.length()) - c.pitch) * 4));
        }
        for (const e of s.update(i, DT)) if (e.type === 'duel') events.push(e.e);
      }
    },
  };
}

const kind = process.argv[2];
if (kind === 'gun') {
  const D = [150, 300, 500, 800, 1200, 1600];
  console.log(pad('', 10) + D.map((x) => `${x}m`.padStart(8)).join('') + '   (後ろから、軽く左右に動く敵を狙い続けて5秒。1秒あたりの損害)');
  for (const p of PARTS.filter((x) => x.slot === 'gun')) {
    const row = D.map((dist) => {
      let sum = 0;
      for (let seed = 1; seed <= 6; seed++) {
        const r = range({ gun: p.id }, dist, MOVES['軽く左右'], { seed });
        // 距離を保つ
        r.run(0.6, {}, true);
        const hp = r.d.enemy.hp;
        r.run(5, () => {
          const c = r.s.craft, gap = c.pos.distanceTo(r.d.enemy.craft.pos);
          c.speed = r.d.enemy.craft.speed + (gap - dist) * 0.8;
          return { gun: true };
        }, true);
        sum += (hp - r.d.enemy.hp) / 5;
      }
      return (sum / 6).toFixed(1).padStart(8);
    });
    console.log(pad(p.name, 10) + row.join(''));
  }
}
if (kind === 'missile') {
  const moves: [string, (t: number) => Partial<ControlInput>][] = [['直進', () => ({})], ['軽く左右', MOVES['軽く左右']], ['切り返し', MOVES['切り返し']], ['急旋回', () => ({ roll: 1 })]];
  for (const p of PARTS.filter((x) => x.slot === 'missile')) {
    const cells = moves.map(([name, mv]) => {
      let dmg = 0, hits = 0, n = 0;
      for (const dist of [500, 900, 1400]) for (let seed = 1; seed <= 6; seed++) {
        const rear = p.id === 'msl-ember';
        const r = range({ missile: p.id }, rear ? -dist : dist, mv, { seed, side: 40 });
        r.run(2.5, {}, !rear);
        const hp = r.d.enemy.hp;
        r.run(0.05, { missile: true }, !rear);
        r.run(6, {}, !rear);
        const got = hp - r.d.enemy.hp;
        dmg += got;
        hits += got > 0 ? 1 : 0;
        n++;
      }
      return `${name} ${String(Math.round((hits / n) * 100)).padStart(3)}% ${(dmg / n).toFixed(0).padStart(4)}`;
    });
    console.log(pad(p.name, 9), cells.join('   '));
  }
}
if (kind === 'ult') {
  for (const u of PARTS.filter((x) => x.slot === 'ult')) for (const m of modsOf(u.id)) {
    const cells = ([['直進 700m', 700, () => ({}), 0], ['切り返し 700m', 700, MOVES['切り返し'], 0], ['急旋回 500m', 500, () => ({ roll: 1 }), 0], ['正面 2000m', 2000, () => ({}), Math.PI]] as [string, number, (t: number) => Partial<ControlInput>, number][]).map(([name, dist, mv, aspect]) => {
      let dmg = 0, hits = 0, secs = 0;
      const N = 6;
      for (let seed = 1; seed <= N; seed++) {
        const r = range({ ult: u.id, mod: m.id }, dist, mv, { seed, side: 30, aspect });
        r.run(0.3, {}, true);
        r.d.ult.gauge = 1;
        r.run(0.02, { ult: true }, true);
        const t0 = r.events.length;
        let active = 0;
        for (let i = 0; i < 20 * 60 && r.d.ult.phase; i++) {
          r.run(DT, {}, true);
          active += DT;
        }
        r.run(3, {}, true);
        dmg += 1e6 - r.d.enemy.hp;
        secs += active;
        if (r.events.slice(t0 - 1).some((e) => e.type === 'ult' && e.phase === 'end' && e.hit)) hits++;
      }
      return `${name} ${(dmg / N).toFixed(0).padStart(4)} (${hits}/${N}) ${(secs / N).toFixed(1)}秒`;
    });
    console.log(pad(u.name, 5), pad(m.name, 5), cells.join('   '));
  }
}
