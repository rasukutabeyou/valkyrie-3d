import { Color, Vector3, type Object3D, type Scene } from 'three';
import { SCALE } from '../data/fleet';
import type { Battle, Target } from '../sim/battle';
import type { Duel, DuelEvent } from '../sim/duel';
import type { FlightSession } from '../sim/session';
import { EnemyShip } from './enemy-ship';
import type { Kit } from './fx/ink';
import { CARRIER_SPOTS, ENEMY_SPOTS, muzzleBlast, pointDefense, ShipDamage, Torpedoes } from './fx/ship-fx';

/** 味方の母艦の、近接防御の砲座(carrier.ts の張り出しと同じ位置) */
const MOUNTS = [new Vector3(38.2, 20.5, 112), new Vector3(-40, 20.5, 60)].map((p) => p.multiplyScalar(SCALE.own));
const SPARK = new Color(1, 0.8, 0.5);

/** 母艦戦の絵。敵艦、両軍の船の傷み、対艦ミサイル、砲火。戦っていない間は、何も描かない */
export class WarScene {
  private ship: EnemyShip | null = null;
  private readonly own: ShipDamage;
  private readonly foe: ShipDamage;
  private readonly torpedoes: Torpedoes;
  private readonly at = new Vector3();
  private battle: Battle | null = null;
  private night = 0;
  private lava = false;

  constructor(private readonly scene: Scene, private readonly kit: Kit, private readonly carrier: Object3D) {
    this.own = new ShipDamage(kit, CARRIER_SPOTS);
    this.foe = new ShipDamage(kit, ENEMY_SPOTS);
    this.torpedoes = new Torpedoes(kit);
    scene.add(this.torpedoes.mesh);
  }

  /** 出撃のたびに呼ぶ。敵艦は、初めて要るときに作る */
  setup(s: FlightSession | null) {
    this.battle = s?.battle ?? null;
    this.clear();
    const t = this.battle?.target ?? null;
    if (t && !this.ship) {
      this.ship = new EnemyShip();
      this.ship.object.scale.setScalar(SCALE.foe);
      this.scene.add(this.ship.object);
    }
    if (!this.ship) return;
    this.ship.object.visible = !!t;
    this.ship.setNight(this.night, this.lava);
    if (t) this.pose(t, 0);
  }
  setNight(k: number, lava: boolean) {
    this.night = k;
    this.lava = lava;
    this.ship?.setNight(k, lava);
  }
  clear() {
    for (const x of [this.own, this.foe, this.torpedoes]) x.clear();
    // 前の戦いで沈んだ船を、元の姿勢に戻す
    this.own.update(this.carrier, 1, 0, this.at, 0);
    if (this.ship) this.foe.update(this.ship.object, 1, 0, this.at, 0);
  }

  private pose(t: Target, dt: number) {
    const e = this.ship!, o = e.object;
    o.position.copy(t.pos);
    o.rotation.set(0, -t.heading, 0);
    t.parts.forEach((x, i) => {
      const c = x.fighter.craft;
      e.setPart(i, { yaw: c.heading - t.heading, pitch: c.pitch, hp: x.fighter.hp / x.fighter.maxHp });
    });
    e.setArmor(t.armor);
    e.update(dt);
  }

  /** 敵艦の置いてある場所(カメラを向けるのに使う) */
  get target() {
    return this.battle?.target ?? null;
  }

  on(e: DuelEvent) {
    const b = this.battle;
    if (!b) return;
    if (e.type === 'impact') this.own.hit(e.pos, e.big);
    else if (e.type === 'flash') {
      const i = b.target?.parts.indexOf(e.foe) ?? -1;
      muzzleBlast(this.kit, i >= 0 && this.ship ? this.ship.muzzle(i, this.at) : e.pos, e.dir, 1.8);
    } else if (e.type === 'block') this.kit.sparks.burst(e.pos, null, 5, 60, SPARK, { life: 0.35, width: 1.1 });
    else if (e.type === 'down' && e.foe.gear && e.foe.def.role !== 'torpedo') this.foe.burst(e.pos, e.foe.def.role === 'bridge' ? 2.5 : 1);
  }

  /** 毎フレーム。光や煙を描き足すので、Kit の begin と end の間で呼ぶ */
  sync(d: Duel, eye: Vector3, dt: number) {
    const b = this.battle, { kit } = this;
    if (!b) return;
    const sunk = b.outcome ? b.sinking : 0, t = b.target;
    this.own.update(this.carrier, b.hp, b.outcome === 'lose' ? sunk : 0, eye, dt);
    if (t && this.ship) {
      this.pose(t, dt);
      const whole = t.parts.reduce((a, x) => a + x.fighter.maxHp, 0), left = t.parts.reduce((a, x) => a + x.fighter.hp, 0);
      this.foe.update(this.ship.object, left / whole, b.outcome === 'win' ? sunk : 0, eye, dt);
    }
    this.torpedoes.begin();
    for (const x of d.foes) if (x.alive && x.def.torpedo && x.def.role === 'torpedo') {
      const c = x.fighter.craft;
      this.torpedoes.add(x, x.fighter.viewPos, c.fwd, c.speed, x.def.torpedo.big);
    }
    this.torpedoes.end(dt, eye);
    const { foe, t: since } = b.flak;
    if (foe) {
      // 狙う相手に近いほうの砲座から撃つ
      const p = foe.fighter.viewPos, from = MOUNTS.reduce((a, m) => (m.distanceToSquared(p) < a.distanceToSquared(p) ? m : a));
      pointDefense(kit, from, p, foe.fighter.craft.vel, since);
    }
  }
}
