import { Group, LOD, Mesh, Object3D, Vector3, Vector4 } from 'three';
import { ENEMY_SHIP, SCALE } from '../data/fleet';
import { clamp, lerp, smoothstep } from '../sim/noise';
import { TILE_L, TILE_W } from './enemy-ship-deck';
import { OCCLUDER_LAYER } from './clouds';
import { layDetails, layTrim } from './enemy-ship-details';
import { glowMesh } from './enemy-ship-glow';
import { deckGeometry, layHull, skyLight } from './enemy-ship-hull';
import { Bones, Yard } from './enemy-ship-kit';
import { deckMaterial, paintMaterial } from './enemy-ship-paint';
import { seaMesh } from './enemy-ship-sea';
import { layGun, laySam, layTower, type Mount, type Tower } from './enemy-ship-parts';

/** 細かい部品と、手すりのような細いものを描く距離(m) */
const DETAIL = 1000 * SCALE.foe, TRIM = 260 * SCALE.foe;

/** 敵の母艦の絵。原点が船体の中心、艦首が -Z、右舷が +X、海面が y=0。置き場所と向きは使う側が決める */
export class EnemyShip {
  readonly object = new Group();
  private readonly bones = new Bones();
  private readonly mounts: (Mount | null)[] = [];
  private readonly tower: Tower;
  /** 折れる前の、炉心の上半分の位置 */
  private readonly stand: Vector3;
  /** 部位ごとの x: 傷み 0..1(1 で残骸) */
  private readonly state = Array.from({ length: ENEMY_SHIP.parts.length + 1 }, () => new Vector4(0, 1, 0, 0));
  private readonly u = { uBone: this.bones.uniform, uPart: { value: this.state }, uOpen: { value: 0 }, uNight: { value: 0 }, uBeat: { value: 0 }, uTall: { value: 64 }, uLava: { value: 0 } };
  private open = 0;
  /** 艦橋が倒れる進み 0..1。無事なら 0 */
  private fall = 0;
  private time = 0;
  private turn = 0;

  constructor() {
    const y = new Yard();
    layHull(y);
    let tower: Tower | null = null;
    ENEMY_SHIP.parts.forEach((p, i) => {
      const at = new Vector3(...p.at);
      this.mounts.push(p.kind === 'gun' ? layGun(y, this.bones, i + 1, at) : p.kind === 'sam' ? laySam(y, this.bones, i + 1, at) : null);
      if (p.kind === 'bridge') tower = layTower(y, this.bones, i + 1, at);
    });
    this.tower = tower!;
    this.stand = this.bones.nodes[this.tower.crown].position.clone();
    const paint = paintMaterial(this.u), body = new Mesh(y.build(skyLight), paint);
    // 細かい部品は、離れたら描かない
    const near = ([[layDetails, DETAIL], [layTrim, TRIM]] as const).map(([lay, reach]) => {
      const k = new Yard();
      lay(k);
      return new LOD().addLevel(new Mesh(k.build(skyLight), paint)).addLevel(new Object3D(), reach, 0.06);
    });
    const deck = new Mesh(deckGeometry(TILE_W, TILE_L), deckMaterial(this.u));
    // 雲は、この印のある物に隠れる
    for (const m of [body, deck]) m.layers.enable(OCCLUDER_LAYER);
    this.object.add(body, deck, ...near, glowMesh(y.lamps, this.u), seaMesh(this.u));
    this.bones.update();
  }

  setPart(i: number, s: { yaw: number; pitch: number; hp: number }) {
    const m = this.mounts[i], st = this.state[i + 1];
    st.x = s.hp <= 0 ? 1 : 0.9 * (1 - clamp(s.hp, 0, 1)) ** 1.4;
    if (!m || s.hp <= 0) return;
    this.bones.nodes[m.yaw].rotation.y = -s.yaw;
    this.bones.nodes[m.pitch].rotation.x = s.pitch;
  }

  muzzle(i: number, out: Vector3) {
    const m = this.mounts[i];
    if (!m) return this.object.localToWorld(out.set(...ENEMY_SHIP.parts[i].at));
    return this.object.localToWorld(this.bones.carry(m.pitch, out.copy(m.muzzles[this.turn++ % m.muzzles.length])));
  }

  setArmor(k: number) {
    this.open = 1 - clamp(k, 0, 1);
  }

  /** k: 灯りの明るさ 0..1  lava: 海の代わりに、溶岩に浮いている */
  setNight(k: number, lava: boolean) {
    this.u.uNight.value = clamp(k, 0, 1);
    this.u.uLava.value = lava ? 1 : 0;
  }

  update(dt: number) {
    const { nodes } = this.bones, { petals, crown, radar } = this.tower, down = this.state[BRIDGE + 1].x === 1;
    this.time += dt;
    this.fall = down ? Math.min(1, this.fall + dt / FALL) : 0;
    this.u.uBeat.value = Math.sin(this.time * 3);
    this.u.uOpen.value = smoothstep(0.1, 0.9, this.open);
    // 折れた上半分が、左舷の後ろへ倒れ込む。重さを感じるよう、はじめはゆっくり
    const f = this.fall, drop = f < 0.82 ? (f / 0.82) ** 2.3 : 1 - 0.05 * Math.sin(((f - 0.82) / 0.18) * Math.PI);
    nodes[crown].quaternion.setFromAxisAngle(TOPPLE, 1.32 * drop);
    nodes[crown].position.copy(this.stand).addScaledVector(SLUMP, drop);
    this.u.uTall.value = lerp(64, 45, drop);
    petals.forEach(({ bone, axis, main }, i) => {
      const t = smoothstep(0, 1, clamp(this.open * 1.5 - (main ? 0.5 : 0), 0, 1)), lean = t * (main ? 1.78 : 1.66);
      // 壊れると、支えを失った板が、ばらばらの角度に垂れ下がる
      nodes[bone].quaternion.setFromAxisAngle(axis, lean + (Math.max(lean, 1.2 + (i % 3) * 0.3) + 0.14 * (i % 4) - lean) * drop);
    });
    if (!down) nodes[radar].rotation.y += dt * 0.9;
    // 傷んだ部位の灯りは、ちらついて途切れる
    this.state.forEach((s, i) => { s.y = s.x > 0.45 ? 0.35 + 0.65 * Math.abs(Math.sin(this.time * 17 + i * 2)) * (Math.sin(this.time * 5.3 + i * 3) > -0.3 ? 1 : 0.2) : 1; });
    this.bones.update();
  }
}

const BRIDGE = ENEMY_SHIP.parts.findIndex((p) => p.kind === 'bridge');
/** 艦橋が倒れきるまでの秒数、倒れる軸、ずり落ちる向き(m) */
const FALL = 1.7, TOPPLE = new Vector3(0.71, 0, 0.71).normalize(), SLUMP = new Vector3(-4.5, -12, 4.5);
