import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { BOSSES, CHOICES, squad } from '../src/data/opponents';
import { computeBuild, modsOf, PARTS, SLOTS, type Loadout, type PartSlot } from '../src/data/parts';
import { STAGES } from '../src/data/stages';
import { neutralInput, type ControlInput } from '../src/sim/aircraft';
import { LEVELS, OPS } from '../src/data/fleet';
import { TURRET_GUN } from '../src/data/guns';
import { Battle } from '../src/sim/battle';
import { rng } from '../src/sim/noise';
import { FlightSession } from '../src/sim/session';

const pick = <T>(r: () => number, a: T[]) => a[Math.floor(r() * a.length)];
export const randomLoadout = (r: () => number): Loadout => {
  const l = {} as Record<PartSlot, string>;
  for (const s of SLOTS) l[s.id] = pick(r, PARTS.filter((p) => p.slot === s.id)).id;
  l.mod = pick(r, modsOf(l.ult)).id;
  return l;
};

/** 空中戦の状態が、ありえない値になっていないかを調べる。おかしければ、何がおかしいかを返す */
function wrong(s: FlightSession): string | null {
  const d = s.duel!, u = d.ult;
  const fin = (...v: Vector3[]) => v.every((x) => Number.isFinite(x.x + x.y + x.z));
  for (const x of [null, ...d.foes]) {
    const f = x ? x.fighter : d.player, c = f.craft, who = x ? x.def.name : 'player';
    if (!fin(c.pos, c.vel, c.fwd, c.up, f.viewPos, f.accel)) return `${who}: 位置か速度が数でない`;
    if (Math.abs(c.fwd.length() - 1) > 1e-3 || Math.abs(c.quat.length() - 1) > 1e-3) return `${who}: 向きが崩れた`;
    if (!(f.hp >= 0 && f.hp <= f.maxHp)) return `${who}: 耐久 ${f.hp}`;
    if (!(f.heat >= 0 && f.heat <= 1 && f.lock >= 0 && f.lock <= 1 && c.ab >= 0 && c.ab <= 1)) return `${who}: 熱 ${f.heat} 捕捉 ${f.lock} AB ${c.ab}`;
    if (!(f.missiles >= 0 && f.missiles <= f.maxMissiles && f.flares >= 0)) return `${who}: ミサイル ${f.missiles}/${f.maxMissiles} フレア ${f.flares}`;
    // 砲台は動かず、対艦ミサイルは撃ち出しがゆっくり。乗り換えた直後の自機は、甲板で止まっている
    if (!(c.speed > (x?.gear || (!x && s.battle && s.phase !== 'flight') ? -1 : 50) && c.speed <= 900)) return `${who}: 速さ ${c.speed}`;
    if (!(f.jam >= 0 && f.jam <= 0.36 && c.turnMul > 0 && c.thrustMul > 0)) return `${who}: 鈍り ${f.jam} 旋回 ${c.turnMul}`;
    if (c.pos.y > 3700) return `${who}: 高度 ${c.pos.y}`;
  }
  if (!(u.gauge >= 0 && u.gauge <= 1)) return `ゲージ ${u.gauge}`;
  if (u.phase === null && (u.beam || u.wave || u.flying || d.player.hidden || d.player.immune || d.foes.some((x) => x.fighter.pace !== 1) || u.bits.some((b) => b.alive))) return 'ULT の効果が残っている';
  const me = d.player, g = s.gunner;
  if (d.seat !== s.seat || me.nose !== (s.seat ? g!.mount : s.craft)) return `席と照準が食い違う ${d.seat} ${s.seat}`;
  if (s.seat && !(fin(s.aimPos, g!.mount.fwd) && g!.read >= 0 && g!.read <= 1 && s.phase === 'flight')) return `席の状態 ${s.phase} ${g!.read}`;
  if (s.seat === 'turret' ? u.phase === 'charge' || u.flying || !d.away || me.gun !== TURRET_GUN || !me.stowed : (d.read > 0 && !s.seat) || me.stowed) return '迎撃砲座で、機体が狙われているか、機銃が食い違う';
  if (!(s.climate.level >= 0 && s.climate.level <= 1 && s.climate.turn > 0.6 && s.climate.turn <= 1)) return `環境 ${s.climate.level} ${s.climate.turn}`;
  if (u.phase === null && (me.gun !== (s.seat === 'turret' ? TURRET_GUN : s.build.gun) || me.missile !== s.build.missile || me.sight !== me.gun || me.sheltered || d.foes.some((x) => x.fighter.weak !== 1))) return 'ULT で替えた武器か、呪いが残っている';
  if (u.phase === null && [me.power, me.rapid, me.agile, me.thrust, me.keen, me.frail].some((k) => k !== 1)) return 'ULT の倍率が残っている';
  if (u.phase === 'charge' && u.t > u.spec.charge + 0.05) return 'ULT の溜めが終わらない';
  if (u.phase === 'active' && u.t > 20) return 'ULT が終わらない';
  for (const b of u.bits) if (!fin(b.pos, b.vel, b.dir, b.view)) return '子機の位置が数でない';
  for (const m of d.missiles) if (!fin(m.pos, m.dir, m.spin) || m.age > 7) return `ミサイル ${m.age}`;
  for (const b of d.bullets) if (!fin(b.pos, b.vel)) return '弾の位置が数でない';
  if (d.missiles.length > 90 || d.bullets.length > 400 || d.flares.length > 60) return `数が多すぎる ミサイル${d.missiles.length} 弾${d.bullets.length} フレア${d.flares.length}`;
  return null;
}

/** でたらめに操作する。mash なら、撃つ・使うボタンも連打する */
function gamble(r: () => number) {
  let cur: Partial<ControlInput> = {}, until = 0, t = 0;
  const mouse = r() < 0.3;
  return (dt: number): ControlInput => {
    t += dt;
    if (t > until) {
      until = t + 0.1 + r() * 1.4;
      cur = { pitch: r() < 0.5 ? 0 : r() * 2 - 1, roll: r() < 0.4 ? 0 : r() * 2 - 1, boost: r() < 0.4, brake: r() < 0.15, gun: r() < 0.5 };
    }
    const look = mouse ? { x: (r() - 0.5) * 0.08, y: (r() - 0.5) * 0.06 } : null;
    return { ...neutralInput(), ...cur, ...(mouse ? { roll: 0, pitch: 0 } : {}), look, barrel: r() < 0.01 ? (r() < 0.5 ? 1 : -1) : 0, missile: r() < 0.03, flare: r() < 0.01, ult: r() < 0.06, next: r() < 0.02 };
  };
}

describe('でたらめな装備と操作でも壊れない', () => {
  it.each(Array.from({ length: 12 }, (_, i) => i))('その%i', (batch) => {
    for (let i = 0; i < 12; i++) {
      const seed = batch * 100 + i, r = rng(seed * 7919 + 13), l = randomLoadout(r), solo = pick(r, CHOICES), stage = pick(r, STAGES);
      // 半分は、2〜4機を相手にする。ときどき、ボスも混ぜる
      const foe = i % 2 && !solo.target ? [...squad(solo, 1 + Math.floor(r() * 3)), pick(r, i % 4 === 1 ? BOSSES : [solo])] : solo;
      const s = new FlightSession(stage, computeBuild(l), { assist: r() < 0.75, sensitivity: 1, aimAssist: pick(r, [0, 0.5, 1, 1.5]) }, { smoke: 0, booster: 3 }, foe, seed);
      s.skipLaunch();
      const act = gamble(r), hz = pick(r, [30, 60, 144]), d = s.duel!;
      let used = 0, over = 0;
      for (let t = 0; t < 45 && over < 4; t += 1 / hz) {
        // ゲージは早めにためて、ULT を何度も使わせる
        if (!d.ult.phase && r() < 0.02) d.ult.gauge = 1;
        for (const e of s.update(act(1 / hz), 1 / hz)) if (e.type === 'duel' && e.e.type === 'ult' && e.e.phase === 'start') used++;
        const bad = wrong(s);
        if (bad) throw new Error(`${bad}(${t.toFixed(2)}秒、種 ${seed}、${d.foes.map((x) => x.def.name).join('+')}、${JSON.stringify(l)}、ULT ${d.ult.phase} ${d.ult.t.toFixed(2)})`);
        if (d.outcome || s.phase === 'crashed') over += 1 / hz;
      }
      const res = s.finish(null);
      expect(Number.isFinite(res.total)).toBe(true);
      if (d.time > 20) expect(used, `種 ${seed}`).toBeGreaterThan(0);
    }
  });
});

describe('母艦戦も、でたらめな装備と操作で壊れない', () => {
  it.each(Array.from({ length: 8 }, (_, i) => i))('その%i', (batch) => {
    // 試したい場面が、本当に起きたか
    let swaps = 0, homes = 0, ends = 0, sat = 0;
    for (let i = 0; i < 6; i++) {
      const seed = batch * 100 + i, r = rng(seed * 6007 + 29), planes = [0, 1, 2].map(() => randomLoadout(r)), op = OPS[i % 2].id, level = pick(r, LEVELS).id, b = new Battle(op, level, planes, Math.floor(r() * 3));
      const s = new FlightSession(pick(r, STAGES), computeBuild(planes[b.at]), { assist: r() < 0.75, sensitivity: 1, aimAssist: pick(r, [0, 1]) }, { smoke: 1, booster: 1 }, null, seed, null, b);
      s.skipLaunch();
      const act = gamble(r), hz = pick(r, [30, 60, 144]), d = s.duel!, where = (t: number) => `(${t.toFixed(2)}秒、種 ${seed}、${op}${level}、${b.at + 1}番機 ${JSON.stringify(b.plane.loadout)}、${s.phase}、ULT ${d.ult.phase})`;
      let over = 0, crashes = 0, open = true;
      for (let t = 0; t < 130 && over < 3; t += 1 / hz) {
        if (!d.ult.phase && r() < 0.02) d.ult.gauge = 1;
        // ときどき、砲台が壊れたことにして、艦橋まで進める
        if (b.target && r() < 0.0015) d.damage(pick(r, b.target.parts).fighter, 1e4, s.craft.pos, 'gun', []);
        // 決着のあとに墜ちたものは、失った機体に数えない
        for (const e of s.update(act(1 / hz), 1 / hz)) {
          if (e.type === 'war' && e.e.type === 'over') open = false;
          if (e.type === 'crash' && open) crashes++;
        }
        const bad = wrong(s);
        if (bad) throw new Error(bad + where(t));
        const jets = d.live.filter((x) => !x.gear && !x.leaving).length;
        if (jets > 4 || d.live.filter((x) => !x.gear).length > 9 || d.foes.length > 40) throw new Error(`敵が多すぎる ${jets}/${d.foes.length}${where(t)}`);
        if (!(b.hp >= 0 && b.hp <= 1) || b.planes.some((p) => !(p.repair >= 0 && p.repair <= 60))) throw new Error(`母艦 ${b.hp} 修理 ${b.planes.map((p) => p.repair)}${where(t)}`);
        if (d.outcome !== b.outcome) throw new Error(`決着が食い違う ${d.outcome} ${b.outcome}${where(t)}`);
        // でたらめな間を置いて、次の機体で出る。飛んでいるときも、ときどき母艦へ戻ってみる
        if (s.phase === 'flight' && r() < 0.01 && s.goHome()) homes++;
        // 着ける席には、すぐ着く。ときどき、急に席を立つ
        if (r() < (s.seat ? 0.002 : 0.2) && s.takeSeat().length) sat++;
        if ((s.phase === 'crashed' || s.phase === 'aboard') && r() < 0.05 && s.sortie(Math.floor(r() * 3)).length) swaps++;
        if (b.outcome) over += 1 / hz;
      }
      const res = s.finish(null);
      expect(Number.isFinite(res.total), `種 ${seed}`).toBe(true);
      expect(res.fleet!.lost).toBe(crashes);
      if (b.outcome) ends++;
    }
    expect(swaps + homes + ends).toBeGreaterThan(2);
    expect(sat).toBeGreaterThan(5);
  });
});
