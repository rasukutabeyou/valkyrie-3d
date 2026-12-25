import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { BASE_SPEC, BASE_STATS, baseBuild, computeBuild, DEFAULT_LOADOUT, PARTS, SLOTS } from '../src/data/parts';
import { parseSave } from '../src/data/save';
import { STAGES } from '../src/data/stages';
import { Aircraft, neutralInput } from '../src/sim/aircraft';
import { autopilot } from '../src/sim/autopilot';
import { Course } from '../src/sim/course';
import { FlightSession } from '../src/sim/session';
import { Terrain } from '../src/sim/terrain';

const DT = 1 / 120;
const fly = (a: Aircraft, secs: number, inp = {}) => {
  for (let t = 0; t < secs; t += DT) a.step({ ...neutralInput(), ...inp }, DT);
};
const craft = (assist = true, speed = 320) => {
  const a = new Aircraft({ ...BASE_SPEC });
  a.assist = assist;
  a.place(new Vector3(0, 1000, 0), 0, 0, speed);
  return a;
};

describe('飛行モデル', () => {
  it('手放しで水平直進する', () => {
    const a = craft();
    fly(a, 10);
    expect(Math.abs(a.pos.x)).toBeLessThan(1);
    expect(Math.abs(a.pos.y - 1000)).toBeLessThan(5);
    expect(a.pos.z).toBeLessThan(-1500);
  });
  it('右入力で右へ旋回し、離すと水平に戻る', () => {
    const a = craft();
    fly(a, 1, { roll: 1 });
    expect(a.heading).toBeGreaterThan(1);
    expect(a.bank).toBeGreaterThan(0.8);
    fly(a, 3);
    expect(Math.abs(a.bank)).toBeLessThan(0.05);
  });
  it('上入力で上昇し、アシスト中は裏返らない', () => {
    const a = craft();
    for (let t = 0; t < 8; t += DT) {
      a.step({ ...neutralInput(), pitch: 1 }, DT);
      expect(a.up.y).toBeGreaterThan(0);
    }
    expect(a.pos.y).toBeGreaterThan(1500);
  });
  it('手動なら宙返りできる', () => {
    const a = craft(false, 400);
    let inverted = false;
    for (let t = 0; t < 12; t += DT) {
      a.step({ ...neutralInput(), pitch: 1, boost: true }, DT);
      if (a.up.y < -0.8) inverted = true;
    }
    expect(inverted).toBe(true);
  });
  it('バレルロールは一回転して元の姿勢に戻る', () => {
    const a = craft();
    a.step({ ...neutralInput(), barrel: 1 }, DT);
    fly(a, 0.3);
    expect(a.up.y).toBeLessThan(0);
    fly(a, 2.5);
    expect(a.up.y).toBeGreaterThan(0.99);
    expect(a.pos.x).toBeGreaterThan(15);
  });
  it('降下で加速し、上昇で減速する', () => {
    const d = craft(false), c = craft(false);
    d.place(new Vector3(0, 3000, 0), 0, -0.7, 320);
    c.place(new Vector3(0, 500, 0), 0, 0.7, 320);
    fly(d, 3);
    fly(c, 3);
    expect(d.speed).toBeGreaterThan(335);
    expect(c.speed).toBeLessThan(300);
  });
  it('ABは尽きると止まり、放すと回復する', () => {
    const a = craft();
    fly(a, BASE_SPEC.abSeconds + 0.1, { boost: true });
    expect(a.boosting).toBe(false);
    fly(a, BASE_SPEC.abRecover + 0.1);
    expect(a.ab).toBe(1);
  });
  it('アシスト中は海へ突っ込まない', () => {
    const s = new FlightSession({ ...STAGES[0], islands: [] }, baseBuild(), { assist: true, sensitivity: 1 }, { smoke: 0, booster: 0 });
    s.skipLaunch();
    for (let t = 0; t < 20; t += 1 / 60) s.update({ ...neutralInput(), pitch: -1, boost: true }, 1 / 60);
    expect(s.phase).toBe('flight');
  });
});

describe('低く飛ぶときの補助', () => {
  it('海面近くの的へ機首を向け続けても、機首が上下に暴れない', () => {
    for (const [y0, h] of [[260, 30], [340, 24], [400, 42]]) {
      const c = new Aircraft({ ...BASE_STATS }), at = new Vector3(0, h, -1300);
      c.place(new Vector3(0, y0, 0), 0, -Math.atan2(y0 - h, 1300), 300);
      let flips = 0, last = 0, low = Infinity, aimed = 0, p0 = c.pitch;
      for (let k = 0; k < 720 && c.pos.z > -1240; k++) {
        const to = at.clone().sub(c.pos), want = Math.atan2(to.y, Math.hypot(to.x, to.z));
        c.step({ ...neutralInput(), pitch: Math.max(-1, Math.min(1, (want - c.pitch) * 4.75)) }, 1 / 120);
        const w = (c.pitch - p0) * 120;
        p0 = c.pitch;
        if (Math.abs(w) > 0.12 && Math.sign(w) !== last) {
          if (last) flips++;
          last = Math.sign(w);
        }
        low = Math.min(low, c.pos.y);
        if (Math.abs(want - c.pitch) < 0.03) aimed += 1 / 120;
      }
      expect(flips, `高さ${h}mの的`).toBeLessThanOrEqual(1);
      expect(low).toBeGreaterThan(12);
      // 1000m手前から、2.7秒は狙い続けられる
      expect(aimed).toBeGreaterThan(2.7);
    }
  });
  it('どんな速さと角度から押し込んでも、海に落ちない', () => {
    for (const v of [140, 300, 560, 660]) for (const p of [-0.1, -0.4, -0.8, -1.2]) for (const mul of [1, 0.75]) {
      const c = new Aircraft({ ...BASE_STATS });
      c.turnMul = mul;
      // 急な角度ほど高いところから始める。間に合わない置き方は、補助では救えない
      c.place(new Vector3(0, 300 + (v / (BASE_STATS.pitchRate * 0.4 * mul)) * (1 - Math.cos(p)) + v * Math.sin(-p) * 0.4, 0), 0, p, v);
      let low = Infinity;
      for (let k = 0; k < 1080; k++) {
        c.step({ ...neutralInput(), pitch: -1, boost: k % 480 < 240, roll: k % 240 < 120 ? 0.6 : -0.6 }, 1 / 120);
        low = Math.min(low, c.pos.y);
      }
      expect(low, `速さ${v} 角度${p} 鈍り${mul}`).toBeGreaterThan(6);
      expect(low).toBeLessThan(60);
    }
  });
});

describe('出撃の流れ', () => {
  it.each(STAGES.map((s) => [s.id, s] as const))('%s: 発艦して操縦に移れる', (_, stage) => {
    const s = new FlightSession(stage, baseBuild(), { assist: true, sensitivity: 1 }, { smoke: 1, booster: 1 });
    const seen = new Set<string>();
    s.launch();
    for (let t = 0; t < 8; t += 1 / 60) {
      for (const e of s.update(neutralInput(), 1 / 60)) seen.add(e.type);
      expect(s.craft.pos.y).toBeGreaterThan(18);
    }
    expect(seen.has('airborne') && seen.has('control')).toBe(true);
    expect(s.phase).toBe('flight');
  });

  it.each(STAGES.map((s) => [s.id, s] as const))('%s: 初期装備で完走でき、目標タイムに手が届く', (_, stage) => {
    const s = new FlightSession(stage, baseBuild(), { assist: true, sensitivity: 1 }, { smoke: 0, booster: 0 });
    s.skipLaunch();
    let crash = '';
    for (let t = 0; t < 240 && !s.course.completed && !crash; t += 1 / 60) {
      for (const e of s.update(autopilot(s, true), 1 / 60)) if (e.type === 'crash') crash = `${e.what} at gate ${s.course.next}`;
    }
    expect(crash).toBe('');
    expect(s.course.completed).toBe(true);
    console.log(stage.id, s.course.time.toFixed(1), 'par', stage.par);
    expect(s.course.time).toBeLessThan(stage.par);
  });
});

describe('コース', () => {
  it.each(STAGES.map((s) => [s.id, s] as const))('%s: ゲートの輪が地形に埋まっていない', (_, stage) => {
    const t = new Terrain(stage.islands, stage.seed);
    const c = new Course(stage.gates, stage.gateRadius);
    c.gates.forEach((g, i) => {
      const side = new Vector3(-g.dir.z, 0, g.dir.x).normalize();
      for (const k of [-1, -0.5, 0, 0.5, 1]) {
        const x = g.pos.x + side.x * k * stage.gateRadius, z = g.pos.z + side.z * k * stage.gateRadius;
        const bottom = g.pos.y - Math.sqrt(1 - k * k) * stage.gateRadius;
        expect(bottom - t.heightAt(x, z), `gate ${i} k=${k}`).toBeGreaterThan(4);
      }
    });
  });
  it('輪の外や逆向きは通過にならない', () => {
    const c = new Course([[0, 100, -500], [0, 100, -900]], 50);
    expect(c.update(new Vector3(80, 100, -499), new Vector3(80, 100, -502), DT)).toEqual([]);
    expect(c.update(new Vector3(0, 100, -502), new Vector3(0, 100, -499), DT)).toEqual([]);
    expect(c.update(new Vector3(0, 100, -499), new Vector3(0, 100, -502), DT)).toHaveLength(1);
  });
});

describe('データ', () => {
  it('パーツIDは重複せず、各スロットに無料品がある', () => {
    expect(new Set(PARTS.map((p) => p.id)).size).toBe(PARTS.length);
    for (const s of SLOTS) expect(PARTS.some((p) => p.slot === s.id && p.price === 0)).toBe(true);
    expect(computeBuild(DEFAULT_LOADOUT).stats).toEqual(BASE_STATS);
  });
  it('壊れたセーブでも初期値で始まる', () => {
    expect(parseSave('{bad').credits).toBe(1500);
    const s = parseSave(JSON.stringify({ credits: -5, owned: ['nope'], loadout: { engine: 'eng-high' }, supplies: { smoke: 99 } }));
    expect(s.credits).toBe(0);
    expect(s.loadout.engine).toBe('eng-std');
    expect(s.supplies.smoke).toBe(9);
  });
});
