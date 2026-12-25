import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { LevelId, OpId } from '../src/data/fleet';
import { TURRET_GUN } from '../src/data/guns';
import { computeBuild, DEFAULT_LOADOUT, type Loadout } from '../src/data/parts';
import { STAGES } from '../src/data/stages';
import { neutralInput, type ControlInput } from '../src/sim/aircraft';
import { Battle } from '../src/sim/battle';
import { leadPoint } from '../src/sim/fighter';
import type { Torpedo } from '../src/sim/gear';
import { inbound, ORBIT, TURRETS, type SeatId } from '../src/sim/seat';
import { FlightSession, type SessionEvent } from '../src/sim/session';
import { Striker } from '../src/sim/striker';

const DT = 1 / 60;
const V = (x: number, y: number, z: number) => new Vector3(x, y, z);

function start(op: OpId, o: { level?: LevelId; plane?: Partial<Loadout>; seed?: number; aim?: number } = {}) {
  const planes = [0, 1, 2].map(() => ({ ...DEFAULT_LOADOUT, ...o.plane })), b = new Battle(op, o.level ?? 1, planes);
  const s = new FlightSession({ ...STAGES[0], islands: [] }, computeBuild(planes[0]), { assist: true, sensitivity: 1, aimAssist: o.aim ?? 1 }, { smoke: 0, booster: 0 }, null, o.seed ?? 5, null, b);
  s.skipLaunch();
  const d = s.duel!, seen: SessionEvent[] = [];
  const go = (secs: number, input: Partial<ControlInput> | (() => Partial<ControlInput>) = {}, stop?: () => boolean) => {
    for (let t = 0; t < secs - 1e-6 && !stop?.(); t += DT) seen.push(...s.update({ ...neutralInput(), ...(typeof input === 'function' ? input() : input) }, DT));
  };
  const sit = () => seen.push(...s.takeSeat());
  const seats = () => seen.flatMap((e) => (e.type === 'seat' ? [e.id] : []));
  return { s, d, b, seen, go, sit, seats };
}
type War = ReturnType<typeof start>;
/** 対艦ミサイルが放たれ、砲座に着けるようになるまで進める */
const alarm = (w: War) => w.go(60, {}, () => w.s.offer === 'turret');
/** 敵艦のそばへ移し、旋回射撃に着く */
const near = (w: War, dist = 1500, a = 1) => {
  const t = w.b.target!.pos;
  w.go(1.5);
  w.s.craft.place(V(t.x + Math.sin(a) * dist, 500, t.z + Math.cos(a) * dist), a + 2, 0, 300);
  w.b.big = 1e9;
  w.go(DT);
  w.sit();
};
/** 照準の先が、狙う相手からどれだけずれているか */
const off = ({ d }: War) => {
  const { nose } = d.player;
  return leadPoint(d.player, d.enemy, V(0, 0, 0)).sub(nose.pos).angleTo(nose.fwd);
};
/** 照準を相手へ寄せる操作 */
const follow = ({ d }: War) => {
  const { nose } = d.player, to = leadPoint(d.player, d.enemy, V(0, 0, 0)).sub(nose.pos).normalize(), h = nose.heading;
  const yaw = Math.atan2(to.x * Math.cos(h) + to.z * Math.sin(h), to.x * Math.sin(h) - to.z * Math.cos(h));
  return { roll: Math.max(-1, Math.min(1, yaw * 5)), pitch: Math.max(-1, Math.min(1, (Math.asin(to.y) - nose.pitch) * 5)), gun: off({ d } as War) < 0.06 };
};

describe('迎撃砲座', () => {
  it('対艦ミサイルが近づいたときだけ着ける。着くと、狙いも照準もそちらへ向く', () => {
    const w = start('guard');
    w.go(3);
    expect(w.s.offer).toBeNull();
    expect(w.s.takeSeat()).toEqual([]);
    alarm(w);
    const [first] = inbound(w.d);
    w.sit();
    expect(w.seats()).toEqual(['turret']);
    expect([w.s.seat, w.d.seat, w.d.player.gun]).toEqual(['turret', 'turret', TURRET_GUN]);
    expect(w.d.focus).toBe(first);
    expect(off(w)).toBeLessThan(0.1);
    expect(TURRETS.some((p) => p.distanceTo(w.s.aimPos) < 1)).toBe(true);
    // いちばん近い砲座に着く
    const at = first.fighter.craft.pos;
    expect(Math.min(...TURRETS.map((p) => p.distanceTo(at)))).toBeCloseTo(w.s.aimPos.distanceTo(at), 0);
  });
  it('撃ち落とすと、ひとりでに操縦へ戻る。機銃と熱は、着く前のものに戻る', () => {
    const w = start('guard'), { gun } = w.d.player;
    alarm(w);
    w.d.player.heat = 0.5;
    w.sit();
    w.go(12, () => follow(w), () => !w.s.seat);
    expect(w.seats()).toEqual(['turret', null]);
    expect(w.b.stopped).toBe(1);
    const me = w.d.player;
    expect([me.gun, me.sight, me.nose, w.d.seat]).toEqual([gun, gun, w.s.craft, null]);
    expect(me.heat).toBeLessThan(0.55);
    expect(w.s.aimPos).toBe(w.s.viewPos);
  });
  it('着いている間、機体は撃たれず、墜ちず、次の攻撃機の後ろへ回る', () => {
    for (const seed of [3, 8, 21]) {
      const w = start('guard', { level: 3, seed });
      // 海面すれすれで着いても、機体は安全な高さへ上がる
      w.s.craft.pos.y = 60;
      w.d.player.hp = 1e6;
      alarm(w);
      const { hp } = w.d.player;
      w.sit();
      w.go(1);
      expect(w.d.away).toBe(true);
      w.go(9, {}, () => !w.s.seat);
      expect(w.d.player.hp).toBe(hp);
      expect(w.seen.some((e) => e.type === 'crash')).toBe(false);
      expect(w.s.craft.pos.y).toBeGreaterThan(100);
    }
  });
  it('ミサイルとフレアと ULT は使えない。手放しても、砲は勝手に動かない', () => {
    const w = start('guard');
    alarm(w);
    w.d.ult.gauge = 1;
    w.sit();
    const me = w.d.player, { missiles, flares } = me, { heading } = me.nose;
    w.go(0.5, { missile: true, flare: true, ult: true });
    expect([me.missiles, me.flares, w.d.ult.phase]).toEqual([missiles, flares, null]);
    expect(Math.abs(me.nose.heading - heading)).toBeLessThan(0.12);
  });
  it('ボタンで、いつでも操縦に戻れる。戻った直後は、傷つかない', () => {
    const w = start('guard');
    alarm(w);
    w.sit();
    w.go(1);
    w.sit();
    expect(w.s.seat).toBeNull();
    expect(w.d.player.grace).toBeGreaterThan(0.5);
    // 操縦に戻ると、攻撃機か、そのミサイルを狙っている
    expect(w.d.focus.pilot instanceof Striker || w.d.focus.def.role === 'torpedo').toBe(true);
  });
  it('ULT を使っている間も着ける。ULT はそのまま続き、終わっても、砲座の機銃は替わらない', () => {
    for (const [ult, mod] of [['ult-frenzy', 'frenzy-std'], ['ult-over', 'over-ray'], ['ult-shield', 'shield-std'], ['ult-chrono', 'chrono-std']]) {
      const w = start('guard', { plane: { ult, mod }, level: 3 }), { gun } = w.d.player;
      alarm(w);
      w.d.ult.gauge = 1;
      w.go(1, { ult: true });
      expect(w.d.ult.phase, ult).toBe('active');
      expect(w.s.offer, ult).toBe('turret');
      w.sit();
      expect([w.s.seat, w.d.ult.phase, w.d.player.gun], ult).toEqual(['turret', 'active', TURRET_GUN]);
      w.d.ult.left = 0.2;
      w.go(0.5);
      expect([w.s.seat, w.d.ult.phase, w.d.player.gun, w.d.player.sight], ult).toEqual(['turret', null, TURRET_GUN, TURRET_GUN]);
      expect(w.d.player.overheated, ult).toBe(false);
      w.sit();
      expect([w.s.seat, w.d.player.gun, w.d.player.sight], ult).toEqual([null, gun, gun]);
    }
  });
  it('続けて来るときは、先頭が間に合わなくても、次の1発のために着ける', () => {
    const w = start('guard');
    w.b.flak.off = 1e9;
    w.go(60, {}, () => inbound(w.d).length > 0);
    const [a] = inbound(w.d);
    w.go(20, {}, () => (a.gear as Torpedo).eta < 0.8);
    const { pos, heading } = a.fighter.craft, back = pos.clone().setY(0).normalize().multiplyScalar(900);
    w.d.join(a.def, pos.clone().add(back).setY(330), heading, 240, []);
    w.go(DT);
    expect(w.s.offer).toBe('turret');
    w.sit();
    expect(w.d.focus).not.toBe(a);
  });
  it('操縦桿を倒したまま着いても、照準はすぐには的から外れない', () => {
    const w = start('guard', { aim: 0 });
    alarm(w);
    w.sit();
    w.go(0.3, { roll: 1, pitch: 1 });
    expect(off(w)).toBeLessThan(0.12);
    w.go(0.5, { roll: 1 });
    expect(off(w)).toBeGreaterThan(0.3);
  });
  it('機体に残してきた機銃は、着いている間に冷える', () => {
    const w = start('guard');
    alarm(w);
    Object.assign(w.d.player, { heat: 1, overheated: true });
    w.sit();
    w.go(3);
    w.sit();
    expect(w.d.player.heat).toBeLessThan(0.1);
    expect(w.d.player.overheated).toBe(false);
  });
  it('戻ると、次に追う攻撃機が正面にいる。すぐ立っても、遠くへは跳ばない', () => {
    let seen = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const w = start('guard', { level: 2, seed });
      alarm(w);
      w.sit();
      w.go(7, {}, () => !w.s.seat);
      if (w.s.seat) w.sit();
      const x = w.d.focus;
      if (!(x.pilot instanceof Striker)) continue;
      seen++;
      const c = w.s.craft, to = x.fighter.craft.pos.clone().sub(c.pos);
      expect(to.length(), `種 ${seed}`).toBeLessThan(1000);
      expect(c.fwd.angleTo(to), `種 ${seed}`).toBeLessThan(0.25);
      expect(x.fighter.craft.fwd.angleTo(to), `種 ${seed}`).toBeLessThan(0.5);
    }
    expect(seen).toBeGreaterThan(8);
    const w = start('guard');
    alarm(w);
    const from = w.s.craft.pos.clone();
    w.sit();
    w.sit();
    expect(w.s.craft.pos.distanceTo(from)).toBeLessThan(560);
  });
  it('敵艦強襲では、敵艦のそばで待ち、戻ると敵艦が正面にある', () => {
    for (const dist of [1200, 3500]) {
      const w = start('raid'), t = w.b.target!.pos;
      w.go(1.5);
      w.d.player.hp = w.d.player.maxHp = 1e6;
      w.s.craft.place(V(t.x + dist, 500, t.z), -Math.PI / 2, 0, 300);
      w.b.big = 0;
      w.go(DT);
      // 着弾が近づくまで待つ間も、同じあたりを飛ばせる
      w.go(40, () => ({ roll: 1 }), () => w.s.offer === 'turret');
      expect(w.s.seat).toBeNull();
      const part = w.d.focus;
      w.sit();
      w.go(6);
      if (w.s.seat) w.sit();
      const c = w.s.craft, to = t.clone().sub(c.pos).setY(0);
      expect(to.length()).toBeLessThan(2100);
      expect(c.fwd.clone().setY(0).angleTo(to)).toBeLessThan(0.2);
      if (part.gear && part.alive && part.def.role !== 'torpedo') expect(w.d.focus).toBe(part);
    }
  });
  it('着弾の直前は着けない', () => {
    const w2 = start('guard');
    w2.b.flak.off = 1e9;
    w2.go(60, {}, () => inbound(w2.d).length > 0);
    w2.go(20, {}, () => (inbound(w2.d)[0]?.gear as Torpedo).eta < 0.8);
    expect(w2.s.offer).toBeNull();
  });
  it('次の的が視界の外にあれば、そちらへ向き直る', () => {
    const w = start('guard');
    alarm(w);
    const [a] = inbound(w.d), at = a.fighter.craft.pos.clone();
    const b = w.d.join(a.def, V(-at.x, 330, -at.z), 0, 240, []);
    b.fighter.craft.place(V(-at.x, 330, -at.z), Math.atan2(at.x, -at.z), 0, 240);
    w.sit();
    w.go(0.2);
    w.d.damage(a.fighter, 1e6, V(0, 0, 0), 'gun', []);
    w.go(0.2);
    expect(w.d.focus).toBe(b);
    expect(off(w)).toBeLessThan(0.15);
  });
  it('決着がつくと、席を立つ', () => {
    const w = start('guard');
    alarm(w);
    w.sit();
    w.b.ship.hp = 0;
    w.go(0.1);
    expect(w.b.outcome).toBe('lose');
    expect(w.s.seat).toBeNull();
    expect(w.s.offer).toBeNull();
  });
});

describe('旋回射撃', () => {
  it('敵艦の近くで着ける。機体は輪に沿って回り続け、船にも海にも触れない', () => {
    const w = start('raid'), t = w.b.target!.pos;
    w.go(2);
    expect(w.s.offer).toBeNull();
    near(w, ORBIT.from - 200);
    expect(w.s.seat).toBe('orbit');
    w.d.player.hp = w.d.player.maxHp = 1e6;
    const far: number[] = [], high: number[] = [];
    let turned = 0, last = 0;
    w.go(60, () => {
      const p = w.s.craft.pos, a = Math.atan2(p.x - t.x, p.z - t.z);
      far.push(Math.hypot(p.x - t.x, p.z - t.z));
      high.push(p.y);
      turned += Math.abs(a - last) < 1 ? Math.abs(a - last) : 0;
      last = a;
      return {};
    });
    expect(w.s.seat).toBe('orbit');
    expect(Math.min(...far.slice(900))).toBeGreaterThan(500);
    expect(Math.max(...far.slice(900))).toBeLessThan(1400);
    expect(Math.min(...high)).toBeGreaterThan(220);
    expect(turned).toBeGreaterThan(Math.PI * 2);
  });
  it('手を離しても、照準は同じ所を見続ける', () => {
    const w = start('raid', { aim: 0 });
    near(w);
    w.go(3);
    const { nose } = w.d.player, t = w.b.target!.pos, D = nose.pos.distanceTo(t), spot = nose.pos.clone().addScaledVector(nose.fwd, D), from = nose.pos.clone();
    w.go(3);
    expect(nose.pos.distanceTo(from)).toBeGreaterThan(500);
    expect(spot.sub(nose.pos).angleTo(nose.fwd)).toBeLessThan(0.12);
  });
  it('機銃が遠くまで届く。照準を合わせれば、砲台を壊せる', () => {
    const w = start('raid');
    near(w);
    expect(w.d.focus.gear).not.toBeNull();
    w.go(DT);
    expect(w.d.player.reach).toBeCloseTo(w.d.player.gun.range * ORBIT.reach, 5);
    const alive = w.b.guns;
    w.d.player.hp = w.d.player.maxHp = 1e6;
    w.go(25, () => follow(w));
    expect(w.b.guns).toBeLessThan(alive - 1);
  });
  it('同じ輪を回り続けると、動きを読まれて撃たれる。ロールで外せて、続けては使えない', () => {
    const w = start('raid', { level: 3 }), g = w.s.gunner!;
    near(w);
    w.d.player.hp = w.d.player.maxHp = 1e6;
    w.go(12);
    expect(g.read).toBe(1);
    expect(w.d.read).toBe(1);
    w.go(DT, { barrel: 1 });
    expect(g.read).toBeLessThan(0.3);
    const { read } = g;
    w.go(0.5);
    w.go(DT, { barrel: 1 });
    expect(g.read).toBeGreaterThan(read);
  });
  it('読まれているほど、多く撃たれる', () => {
    const hurt = (shed: boolean) => {
      let sum = 0;
      for (let seed = 1; seed <= 6; seed++) {
        const w = start('raid', { level: 3, seed });
        near(w, 1200, seed);
        w.d.player.hp = w.d.player.maxHp = 1e6;
        let t = 0;
        w.go(24, () => {
          w.d.foes = w.d.foes.filter((x) => x.gear);
          w.d.missiles.length = 0;
          t += DT;
          return { barrel: shed && t % 3.2 < DT ? 1 : 0 };
        });
        sum += 1e6 - w.d.player.hp;
      }
      return sum;
    };
    expect(hurt(false)).toBeGreaterThan(hurt(true) * 1.3);
  });
  it('ロールの間合いが合えば、ミサイルをかわせる', () => {
    const w = start('raid');
    near(w);
    w.go(1);
    const c = w.s.craft, from = c.pos.clone().addScaledVector(c.right.clone().setY(0).normalize(), 900);
    const m = w.d.launch(w.b.target!.parts[4].fighter, from, c.pos.clone().sub(from), 600);
    w.go(4, {}, () => (w.d.incoming('player')?.time ?? 9) < 1);
    expect(m.chase).toBe('jet');
    w.go(DT, { barrel: 1 });
    expect(m.chase).toBeNull();
  });
  it('ロールでかわしたミサイルも、かわしたうちに数え、ULT がたまる', () => {
    const w = start('raid');
    near(w);
    w.go(1);
    const c = w.s.craft, from = c.pos.clone().addScaledVector(c.right.clone().setY(0).normalize(), 900);
    w.d.launch(w.b.target!.parts[4].fighter, from, c.pos.clone().sub(from), 600);
    w.go(4, {}, () => (w.d.incoming('player')?.time ?? 9) < 1);
    const { gauge } = w.d.ult;
    w.seen.length = 0;
    w.go(DT, { barrel: 1 });
    expect(w.seen.some((e) => e.type === 'duel' && e.e.type === 'dodged')).toBe(true);
    expect(w.d.ult.gauge).toBeGreaterThan(gauge + 0.05);
  });
  it('席の出入りを繰り返しても、無敵にはならない', () => {
    const w = start('raid');
    near(w);
    w.go(1);
    w.sit();
    expect(w.s.seat).toBeNull();
    expect(w.d.player.grace).toBeLessThan(0.1);
    w.go(1.5);
    w.sit();
    expect(w.s.seat).toBe('orbit');
    w.go(3);
    w.sit();
    expect(w.d.player.grace).toBeGreaterThan(0.5);
  });
  it('旋回射撃から砲座に着いていても、ボタンを押せば操縦に戻る', () => {
    const w = start('raid', { level: 3 });
    near(w);
    w.b.big = 0;
    w.go(30, {}, () => w.s.offer === 'turret');
    w.sit();
    expect(w.s.seat).toBe('turret');
    w.go(0.5);
    w.sit();
    expect(w.s.seat).toBeNull();
  });
  it('迎撃砲座へ移ると、終わったあと旋回射撃に戻る', () => {
    const w = start('raid');
    near(w);
    w.b.big = 0;
    w.go(30, {}, () => w.s.offer === 'turret');
    w.sit();
    expect(w.s.seat).toBe('turret');
    w.d.damage(inbound(w.d)[0].fighter, 1e6, V(0, 0, 0), 'gun', []);
    w.go(2, {}, () => w.s.seat !== 'turret');
    expect(w.s.seat).toBe('orbit');
    expect(w.seats()).toEqual(['orbit', 'turret', 'orbit'] satisfies SeatId[]);
    // その間も、機体は輪を外れない
    const p = w.s.craft.pos, t = w.b.target!.pos;
    expect(Math.hypot(p.x - t.x, p.z - t.z)).toBeLessThan(1700);
    w.sit();
    expect(w.s.seat).toBeNull();
  });
  it('神鳥と燕返しは、席を立って使う。ほかの ULT は、着いたまま使える', () => {
    const use = (ult: string, mod: string) => {
      const w = start('raid', { plane: { ult, mod } });
      near(w);
      w.go(0.5);
      w.d.ult.gauge = 1;
      w.go(DT, { ult: true });
      expect(w.d.ult.phase, ult).not.toBeNull();
      return w.s.seat;
    };
    expect(use('ult-bird', 'bird-std')).toBeNull();
    expect(use('ult-blink', 'blink-std')).toBeNull();
    expect(use('ult-laser', 'laser-std')).toBe('orbit');
    expect(use('ult-frenzy', 'frenzy-std')).toBe('orbit');
  });
  it('撃墜されると席を立ち、次の機体では、ふつうに操縦できる', () => {
    const w = start('raid');
    near(w);
    w.go(1);
    w.d.player.hp = 0;
    w.go(0.1);
    expect([w.s.phase, w.s.seat]).toEqual(['crashed', null]);
    w.s.sortie(1);
    w.go(8, {}, () => w.s.phase === 'flight');
    expect(w.d.player.nose).toBe(w.s.craft);
    expect(w.d.seat).toBeNull();
  });
  it('席に着いている間は、母艦へ戻って乗り換えられない', () => {
    const w = start('guard');
    alarm(w);
    w.s.craft.place(V(300, 600, 0), 0, 0, 260);
    expect(w.s.canReturn).toBe(true);
    w.sit();
    expect(w.s.canReturn).toBe(false);
  });
  it('マウスでも、同じように狙える', () => {
    const w = start('raid', { aim: 0 });
    near(w);
    w.go(0.5);
    const h = w.d.player.nose.heading;
    w.go(0.3, { look: { x: 0.02, y: 0 } });
    w.go(0.4, { look: { x: 0, y: 0 } });
    // 18コマで 0.36 ラジアン。載っている機体が動いたぶんは、差し引かれている
    expect(w.d.player.nose.heading - h).toBeGreaterThan(0.2);
    expect(w.d.player.nose.heading - h).toBeLessThan(0.55);
  });
});
