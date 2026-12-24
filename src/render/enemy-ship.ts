import { Group, LOD, Mesh, Object3D, Vector3, Vector4 } from 'three';
import { ENEMY_SHIP } from '../data/fleet';
import { clamp, smoothstep } from '../sim/noise';
import { TILE_L, TILE_W } from './enemy-ship-deck';
import { OCCLUDER_LAYER } from './clouds';
import { layDetails } from './enemy-ship-details';
import { glowMesh } from './enemy-ship-glow';
import { deckGeometry, layHull, skyLight } from './enemy-ship-hull';
import { Bones, Yard } from './enemy-ship-kit';
import { deckMaterial, paintMaterial } from './enemy-ship-paint';
import { seaMesh } from './enemy-ship-sea';
import { layGun, laySam, layTower, type Mount, type Tower } from './enemy-ship-parts';

/** 細かい部品を描く距離(m) */
const DETAIL = 1300;

/** 敵の母艦の絵。原点が船体の中心、艦首が -Z、右舷が +X、海面が y=0。置き場所と向きは使う側が決める */
export class EnemyShip {
  readonly object = new Group();
  private readonly bones = new Bones();
  private readonly mounts: (Mount | null)[] = [];
  private readonly tower: Tower;
  /** 部位ごとの x: 傷み 0..1(1 で残骸) */
  private readonly state = Array.from({ length: ENEMY_SHIP.parts.length + 1 }, () => new Vector4(0, 1, 0, 0));
  private readonly u = { uBone: this.bones.uniform, uPart: { value: this.state }, uOpen: { value: 0 }, uNight: { value: 0 }, uBeat: { value: 0 }, uTall: { value: 64 } };
  private open = 0;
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
    const paint = paintMaterial(this.u), body = new Mesh(y.build(skyLight), paint);
    const d = new Yard(), far = new LOD();
    layDetails(d);
    far.addLevel(new Mesh(d.build(skyLight), paint)).addLevel(new Object3D(), DETAIL, 0.06);
    
    const deck = new Mesh(deckGeometry(TILE_W, TILE_L), deckMaterial(this.u));
    // 雲は、この印のある物に隠れる
    for (const m of [body, deck]) m.layers.enable(OCCLUDER_LAYER);
    this.object.add(body, deck, far, glowMesh(y.lamps, this.u), seaMesh(this.u));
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

  setNight(k: number) {
    this.u.uNight.value = clamp(k, 0, 1);
  }

  update(dt: number) {
    this.time += dt;
    this.u.uBeat.value = Math.sin(this.time * 3);
    this.u.uOpen.value = smoothstep(0.1, 0.9, this.open);
    for (const { bone, axis, main } of this.tower.petals) {
      const t = smoothstep(0, 1, clamp(this.open * 1.5 - (main ? 0.5 : 0), 0, 1));
      this.bones.nodes[bone].quaternion.setFromAxisAngle(axis, t * (main ? 1.78 : 1.66));
    }
    this.bones.nodes[this.tower.radar].rotation.y += dt * 0.9;
    this.bones.update();
  }
}
