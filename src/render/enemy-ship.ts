import { Group, Mesh, MeshStandardMaterial, Vector3, Vector4 } from 'three';
import { ENEMY_SHIP } from '../data/fleet';
import { clamp, damp, smoothstep } from '../sim/noise';
import { patchMaterial, type Patch } from './atmosphere';
import { Bones, C, Yard } from './enemy-ship-kit';
import { deckGeometry, layDetails, layHull, skyLight } from './enemy-ship-hull';
import { layGun, laySam, layTower, type Mount, type Tower } from './enemy-ship-parts';

const TILE_W = 80, TILE_L = 320;

/** 敵の母艦の絵。原点が船体の中心、艦首が -Z、右舷が +X、海面が y=0。置き場所と向きは使う側が決める */
export class EnemyShip {
  readonly object = new Group();
  private readonly bones = new Bones();
  private readonly mounts: (Mount | null)[] = [];
  private readonly tower: Tower;
  /** 部位ごとの x: 傷み 0..1(1 で残骸) */
  private readonly state = Array.from({ length: ENEMY_SHIP.parts.length + 1 }, () => new Vector4());
  private readonly u = { uBone: this.bones.uniform, uPart: { value: this.state }, uOpen: { value: 0 }, uNight: { value: 0 }, uPulse: { value: 0 } };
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
    const paint = this.paint();
    this.object.add(new Mesh(y.build(skyLight), paint));
    const d = new Yard();
    layDetails(d);
    this.object.add(new Mesh(d.build(skyLight), paint));
    const deck = new Mesh(deckGeometry(TILE_W, TILE_L), patchMaterial(new MeshStandardMaterial({ color: 0x23272a, roughness: 0.85 }), { key: 'enemy-deck' }));
    this.object.add(deck);
    this.bones.update();
  }

  private paint() {
    const mat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.35 });
    const patch: Patch = {
      key: 'enemy-ship',
      uniforms: this.u,
      vertexHead: `attribute vec4 aRig; uniform mat4 uBone[${this.bones.nodes.length}]; uniform vec4 uPart[${this.state.length}]; flat varying vec3 vFin;`,
      vertex: /* glsl */ `
        { mat4 B = uBone[int(aRig.x + 0.5)];
          float hurt = uPart[int(aRig.y + 0.5)].x;
          transformed = (B * vec4(transformed, 1.0)).xyz;
          if (aRig.w > 0.5 && (aRig.w > 1.5) != (hurt > 0.999)) transformed = vec3(0.0);
          vNormal = normalize(normalMatrix * (mat3(B) * objectNormal));
          vFin = vec3(aRig.yz, hurt); }`,
      fragmentHead: 'flat varying vec3 vFin; uniform float uOpen, uNight, uPulse;',
      emissive: /* glsl */ `
        if (vFin.y > 2.5) { totalEmissiveRadiance += vColor.rgb * (vFin.y < 3.5 ? uOpen * 3.0 : 2.0); }`,
    };
    return patchMaterial(mat, patch);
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
    this.u.uOpen.value = smoothstep(0.1, 0.9, this.open);
    for (const { bone, axis, main } of this.tower.petals) {
      const t = smoothstep(0, 1, clamp(this.open * 1.5 - (main ? 0.5 : 0), 0, 1));
      this.bones.nodes[bone].quaternion.setFromAxisAngle(axis, t * (main ? 1.78 : 1.66));
    }
    this.bones.nodes[this.tower.radar].rotation.y += dt * 0.9;
    this.bones.update();
  }
}
void damp; void C;
