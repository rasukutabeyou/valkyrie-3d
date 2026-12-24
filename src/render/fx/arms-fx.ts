import { Color, Vector3, type Object3D } from 'three';
import type { Bullet, Duel, Missile } from '../../sim/duel';
import type { Fighter } from '../../sim/fighter';
import { clamp, lerp, smoothstep } from '../../sim/noise';
import { MissileMeshes } from '../effects';
import { AIRFRAMES } from '../jet';
import type { FoeView } from './fx';
import { BALL, pale, STAR, type Kit } from './ink';

const colors = new Map<number, Color>();
/** spec の色を、計算に使う Color にする */
export const tint = (hex: number) => {
  let c = colors.get(hex);
  if (!c) colors.set(hex, (c = new Color(hex)));
  return c;
};
const FLAME = new Color(1, 0.42, 0.12);
const HAZE = new Color(0.6, 0.58, 0.58);
/** 焼入れ弾の、冷えた色と焼けた色 */
const COLD = new Color(0.42, 0.05, 0.02), WHITE_HOT = new Color(1, 0.72, 0.36);
const isWhite = (hex: number) => hex === 0xffffff;

/** 焼入れ弾を撃ったときの砲身の熱 0..1。威力の上がり方から逆算する */
const heatOf = (b: Bullet) => clamp((b.damage / b.gun.damage - 1) / (b.gun.temper! - 1), 0, 1);

const LANES = 44, POINTS = 52;
/** ミサイル1発の煙の尾。通ったところを点で覚えておき、帯にして描く */
class Lane {
  owner: Missile | null = null;
  /** x, y, z, 通った時刻, そこまでの道のり */
  readonly pts = new Float32Array(POINTS * 5);
  head = 0;
  n = 0;
  dist = 0;
  life = 1;
  width = 1;
  seed = 0;
  /** いまの噴射口の位置 */
  readonly tip = new Vector3();
  readonly smoke = new Color();
  readonly hot = new Color();

  /** grand: 全弾斉射。煙が主役なので、太く長く残す */
  start(m: Missile, grand: boolean) {
    const { look } = m.spec, mine = m.side === 'player';
    this.owner = m;
    this.n = 0;
    this.dist = Math.random() * 400;
    this.seed = Math.random() * 40;
    this.life = grand ? 3.4 : Math.min(3, 1.1 + look.scale * 1.5);
    this.width = look.width * (0.6 + look.scale * 0.4) * (grand ? 2.7 : 1);
    this.hot.copy(mine && !isWhite(look.color) ? tint(look.color) : FLAME);
    if (mine) this.smoke.setRGB(1, 1, 1).lerp(tint(look.color), 0.5);
    else this.smoke.copy(HAZE);
  }
  push(p: Vector3, now: number) {
    const o = this.head * 5;
    if (this.n) this.dist += Math.hypot(p.x - this.pts[o], p.y - this.pts[o + 1], p.z - this.pts[o + 2]);
    this.head = (this.head + 1) % POINTS;
    this.n = Math.min(POINTS, this.n + 1);
    this.pts.set([p.x, p.y, p.z, now, this.dist], this.head * 5);
  }
  /** いちばん新しい点の時刻 */
  get last() {
    return this.pts[this.head * 5 + 3];
  }
}

/** 弾、発射炎、ミサイルと煙の尾。見た目は、武器の性能(look)から決める */
export class ArmsFx {
  readonly missiles = new MissileMeshes();
  /** 狂い咲きの間、自機の弾と発射炎をこの色にする */
  blaze: Color | null = null;
  private readonly lanes = Array.from({ length: LANES }, () => new Lane());
  private time = 0;
  private shots = 0;
  /** 発射炎の強さ。撃った瞬間に 1 になる */
  private kick = new WeakMap<Fighter, number>();
  private readonly v = new Vector3();
  private readonly p = new Vector3();
  private readonly c = new Color();

  constructor(private readonly kit: Kit) {}

  clear() {
    for (const l of this.lanes) {
      l.owner = null;
      l.n = 0;
    }
    this.blaze = null;
    this.shots = 0;
    this.kick = new WeakMap();
    this.missiles.begin();
    this.missiles.end();
  }

  /** lag: 描いている時刻が、計算の時刻より遅れている秒数。弾とミサイルを、機体の補間した位置にそろえる */
  update(d: Duel, jet: Object3D, foes: readonly FoeView[], eye: Vector3, lag: number, cockpit: boolean, dt: number) {
    this.eye.copy(eye);
    this.time += dt;
    this.bullets(d, lag);
    // 操縦席からは、発射炎が照準をふさぐので小さくする
    // 迎撃砲座の発射炎は、砲の絵(turret.ts)が受け持つ
    if (d.seat === 'turret') this.shots = d.shots;
    else this.flash(d, d.player, jet, cockpit ? 0.3 : 1, dt);
    for (const { foe, jet: j } of foes) if (foe && j) this.flash(d, foe.fighter, j.object, 1, dt);
    this.missiles.begin();
    for (const m of d.missiles) {
      this.missile(m, lag * d.paceOf(m.side), m.spec === d.ult.swarm || d.foes.some((x) => x.ult?.swarm === m.spec));
      if (m.spec.guide === 'nose' && m.side === 'player' && m.chase) this.rein(m, jet, d.player);
    }
    this.missiles.end();
    this.trails(d);
  }

  private bullets(d: Duel, lag: number) {
    for (const b of d.bullets) {
      const L = b.gun.look, late = lag * d.paceOf(b.side), speed = b.vel.length();
      // 尾は、砲口より後ろへは伸ばさない
      const flown = b.flown - b.gun.speed * late, len = Math.min(L.length, flown);
      if (len < 1) continue;
      this.v.copy(b.vel).divideScalar(speed);
      this.p.copy(b.pos).addScaledVector(b.vel, -late);
      let c: Color = tint(L.color), w = L.width, k = 1;
      if (b.gun.temper) {
        const hot = heatOf(b);
        c = this.c.copy(COLD).lerp(c, Math.min(1, hot * 1.7));
        if (hot > 0.55) c.lerp(WHITE_HOT, (hot - 0.55) * 1.8);
        w *= lerp(0.7, 1.7, hot);
        k = lerp(0.6, 1.5, hot);
      }
      if (this.blaze && b.side === 'player') {
        c = this.blaze;
        w *= 1.25;
      }
      this.kit.beams.add(this.p, this.v, len, c, w, k);
      // 真後ろから見ると筋は点に縮むので、先端に光の粒を付けて、飛んでいく先を見せる
      this.kit.glows.add(this.p, 0.55 * w, c, 0.9 * k, BALL, 1.5 + 0.5 * w);
      // 長砲身の弾は速すぎて見えないので、通ったあとを薄く残す
      if (L.length > 60) this.kit.beams.add(this.p, this.v, Math.min(flown, 700), c, w * 0.8, 0.4);
    }
  }

  private flash(d: Duel, f: Fighter, obj: Object3D, big: number, dt: number) {
    const mine = f.side === 'player', L = f.gun.look;
    const kick = Math.max(0, ((mine ? d.shots !== this.shots : f.firing) ? 1 : this.kick.get(f) ?? 0) - dt / 0.09);
    if (mine) this.shots = d.shots;
    this.kick.set(f, kick);
    // 連射中は消えきらないようにして、ちらつきを抑える
    const k = f.firing && f.gun.rate > 3 ? 0.5 + 0.5 * kick : kick;
    if (k < 0.02 || !f.alive || !obj.visible) return;
    const shot = f.gun.pellets > 1 ? 1.5 : 1, size = (0.6 + 0.7 * L.width) * shot * big * (this.blaze && mine ? 1.35 : 1);
    const hot = f.gun.temper ? 0.35 + 0.65 * f.glow : 1, c = this.blaze && mine ? this.blaze : tint(L.color);
    this.p.copy(AIRFRAMES[f.body].mounts.gun.at).applyMatrix4(obj.matrixWorld);
    this.v.copy(f.nose.fwd);
    this.p.addScaledVector(this.v, 1);
    // 照準の先を隠さないよう、光の筋は斜めに出す
    this.kit.glows.add(this.p, 2.1 * size, c, 0.6 * k * hot, STAR, 2, 0, Math.PI / 4);
    this.kit.glows.add(this.p, 2 * size, c, 0.55 * k * hot);
    this.p.addScaledVector(this.v, 4 * size);
    this.kit.beams.add(this.p, this.v, 4 * size, c, 3 * size, k * hot);
  }

  private readonly eye = new Vector3();

  private missile(m: Missile, late: number, grand: boolean) {
    const L = m.spec.look, mine = m.side === 'player', burning = m.age < m.spec.burn, white = isWhite(L.color);
    this.p.copy(m.pos).addScaledVector(m.dir, -m.speed * late);
    this.missiles.add(this.p, m.dir, L.scale, white ? L_WHITE : pale(tint(L.color), 0.45));
    this.p.addScaledVector(m.dir, -2 * L.scale);
    let lane = this.lanes.find((l) => l.owner === m);
    if (!lane) {
      // 空きがなければ、撃ち終わって薄れかけている尾を使い回す
      lane = this.lanes.find((l) => !l.owner && !l.n) ?? this.lanes.filter((l) => !l.owner).sort((a, b) => a.last - b.last)[0];
      lane?.start(m, grand);
      lane?.push(this.p, this.time);
    } else if (this.time - lane.last > lane.life / (POINTS - 3)) lane.push(this.p, this.time);
    lane?.tip.copy(this.p);
    // 自機をかすめた敵のミサイルが、カメラのすぐ前で光って画面を照らさないようにする
    const c = mine && !white ? tint(L.color) : FLAME, k = mine ? 1 : smoothstep(12, 85, this.p.distanceTo(this.eye));
    if (m.speed > 300 && k > 0.02) this.kit.beams.add(this.p, m.dir, burning ? L.length : L.length * 0.4, c, L.width * (burning ? 3.4 : 2), (burning ? 1.2 : 0.7) * k);
    // 防空砲の弾幕が、ミサイルのまわりではじける
    if (m.burnt > 0 && Math.random() < 0.4) this.kit.flashes.add(this.v.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(14).add(this.p), null, 1, 6, FLAME, 0.2, 0.9);
    this.kit.glows.add(this.p, (burning ? 1.5 : 0.9) * L.width * (0.5 + 0.5 * L.scale), c, (burning ? 1 : 0.7) * k, 0, burning ? 2.6 : 1.8);
  }

  /** 手綱: 機首からミサイルへ伸びる、細い光の糸。機首で操っていることが分かる */
  private rein(m: Missile, jet: Object3D, me: Fighter) {
    const { lines } = this.kit, c = tint(m.spec.look.color), N = 14, far = m.pos.distanceTo(jet.position);
    this.p.copy(AIRFRAMES[me.body].mounts.gun.at).applyMatrix4(jet.matrixWorld);
    for (let i = 0; i <= N; i++) {
      // 機首の先の線に沿って出て、ゆるくたわんでミサイルへ届く
      const s = i / N;
      this.v.copy(this.p).addScaledVector(me.craft.fwd, far * s).lerp(m.pos, s * s);
      lines.point(this.v.x, this.v.y, this.v.z, 0.1, i, c, 0.16 + 0.34 * s);
    }
    lines.cut();
  }

  /** 煙の尾。日が経つほど広がり、流されて薄れる */
  private trails(d: Duel) {
    const { smoke } = this.kit, now = this.time;
    for (const l of this.lanes) {
      if (!l.n) continue;
      if (l.owner && !d.missiles.includes(l.owner)) l.owner = null;
      if (!l.owner && now - l.last > l.life) {
        l.n = 0;
        continue;
      }
      for (let j = l.n - 1; j >= 0; j--) {
        // 時刻は単精度で覚えているので、置いた直後はわずかに負になることがある
        const o = ((l.head - j + POINTS) % POINTS) * 5, age = Math.max(0, now - l.pts[o + 3]);
        if (age > l.life) continue;
        const v = l.pts[o + 4], k = 1 - age / l.life, hot = Math.exp(-age * 9), drift = age * 0.9;
        smoke.point(
          l.pts[o] + Math.sin(v * 0.021 + l.seed) * drift, l.pts[o + 1] + Math.sin(v * 0.017 + l.seed * 2) * drift + age * 0.5, l.pts[o + 2] + Math.cos(v * 0.019 + l.seed) * drift,
          l.width * (0.55 + 1.35 * age ** 0.75), v, this.c.copy(l.smoke).lerp(l.hot, hot).multiplyScalar(1 + hot * 5), 0.85 * k ** 1.3,
        );
      }
      if (l.owner) smoke.point(l.tip.x, l.tip.y, l.tip.z, l.width * 0.5, l.dist + 8, this.c.copy(l.hot).multiplyScalar(6), 0.85);
      smoke.cut();
    }
  }

  /** この場所で消えたミサイル。爆発や分裂の大きさと色を決めるのに使う */
  private lost(at: Vector3) {
    return this.lanes.find((l) => l.owner && l.owner.pos.distanceToSquared(at) < 0.01)?.owner ?? null;
  }
  /** この場所の爆発の大きさ。標準ミサイルが 1。ミサイルでなければ null */
  boomSize(at: Vector3) {
    return this.lost(at)?.spec.look.scale ?? null;
  }
  /** 花火が分かれた */
  split(at: Vector3) {
    const m = this.lost(at), c = tint(m?.spec.look.color ?? 0xffffff), base = m ? this.v.copy(m.dir).multiplyScalar(m.speed * 0.55) : null, { flashes, sparks } = this.kit;
    flashes.add(at, base, 3, 11, c, 0.35, 0.9);
    flashes.add(at, base, 4, 26, c, 0.5, 0.8, 1);
    sparks.burst(at, base, 26, 95, c, { life: 0.7, width: 1.6 });
  }
  /** 敵のミサイルを撃ち落とした */
  intercept(at: Vector3, c: Color) {
    const m = this.lost(at), base = m ? this.v.copy(m.dir).multiplyScalar(m.speed * 0.4) : null, { flashes, sparks, particles } = this.kit;
    flashes.add(at, base, 2, 9, FLAME, 0.3);
    flashes.add(at, base, 3, 17, c, 0.4, 0.7, 1);
    sparks.burst(at, base, 16, 80, FLAME, { life: 0.6, fall: 30, width: 1.4 });
    for (let i = 0; i < 5; i++) particles.add({ pos: at, vel: this.p.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(26), size: 3, grow: 9, life: 1.4, color: HAZE, alpha: 0.6, drag: 1.5 });
  }
}
const L_WHITE = { r: 1, g: 1, b: 1 };
