import { Color, Group, Mesh, MeshStandardMaterial, Vector3, type PerspectiveCamera } from 'three';
import { patchMaterial } from './atmosphere';
import { Kit as Parts } from './carrier-kit';
import { STAR, type Kit } from './fx/ink';

const GREY = 0x555f66, LIGHT = 0x78838a, DARK = 0x24292d, BLACK = 0x121517, AMBER = 0xc9932a;
/** 砲身の置き場所。座標はカメラから見たもの */
const X = 1.62, Y = -2.15, TIP = -9.6;
const FIRE = new Color(1, 0.72, 0.34);

/** 砲身1本。原点が付け根で、-Z へ伸びる */
function barrel() {
  const k = new Parts(), lie = -Math.PI / 2;
  k.cyl(0.2, 0.24, 2.6, DARK, 0, 0, -2.4, lie, 0, 14);
  k.cyl(0.115, 0.135, 5.2, BLACK, 0, 0, -5.6, lie, 0, 12);
  for (let i = 0; i < 4; i++) k.cyl(0.29, 0.29, 0.12, GREY, 0, 0, -1.4 - i * 0.62, lie, 0, 14);
  k.cyl(0.2, 0.16, 0.7, DARK, 0, 0, TIP + 1.6, lie, 0, 12);
  k.cyl(0.12, 0.12, 0.74, BLACK, 0, 0, TIP + 1.58, lie, 0, 10);
  return k;
}

/** 迎撃砲座からの眺めで、手前に見える2連装の砲。照準をふさがないよう、画面の下の端だけに置く */
export class TurretView {
  readonly object = new Group();
  private readonly guns: Mesh[] = [];
  /** 砲身ごとの、撃った反動 0..1 */
  private readonly kick = [0, 0];
  private next = 0;
  private glow = 0;
  private readonly p = new Vector3();
  private readonly d = new Vector3();

  constructor() {
    const paint = patchMaterial(new MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.2 }), { key: 'turret' }, false);
    for (const s of [-1, 1]) {
      const m = barrel().mesh(paint);
      m.position.set(s * X, Y, 0);
      this.guns.push(m);
      this.object.add(m);
    }
    const k = new Parts(), lie = Math.PI / 2;
    // 2本の砲を支える軸と、尾部の箱
    k.cyl(0.4, 0.4, 3.9, DARK, 0, Y - 0.12, -1.75, 0, lie, 18);
    for (const s of [-1, 1]) {
      k.cyl(0.62, 0.62, 0.5, GREY, s * X, Y - 0.05, -1.75, 0, lie, 18);
      k.cyl(0.47, 0.47, 0.12, BLACK, s * 2.02, Y - 0.12, -1.75, 0, lie, 18);
      k.box(0.62, 0.7, 1.5, DARK, s * X, Y - 0.1, -0.95);
      // 弾帯の入った箱と、外側の防盾
      k.box(0.7, 1.05, 1.1, GREY, s * 0.72, Y - 0.72, -1.5, 0, 0.12);
      k.box(0.12, 1.9, 2.3, GREY, s * 2.95, Y - 0.55, -2.5, s * 0.3);
      k.box(0.18, 0.14, 2.36, LIGHT, s * 2.95, Y + 0.42, -2.5, s * 0.3);
    }
    k.box(0.16, 0.3, 0.16, BLACK, 0, Y + 0.36, -1.75);
    k.box(0.5, 0.05, 0.05, AMBER, 0, Y + 0.5, -1.75);
    this.object.add(k.mesh(paint));
    this.object.visible = false;
  }

  /** fired: このコマで撃った。heat: 砲身の熱 0..1 */
  update(cam: PerspectiveCamera, kit: Kit, fired: boolean, dt: number) {
    const o = this.object;
    o.position.copy(cam.position);
    o.quaternion.copy(cam.quaternion);
    if (fired) {
      this.kick[this.next] = 1;
      this.next ^= 1;
      this.glow = 1;
    }
    this.glow = Math.max(0, this.glow - dt / 0.1);
    this.guns.forEach((m, i) => {
      const k = (this.kick[i] = Math.max(0, this.kick[i] - dt / 0.11));
      m.position.z = k * 0.55;
    });
    o.updateMatrixWorld();
    if (this.glow <= 0) return;
    // 発射炎。交互に撃つので、光も交互に出す
    this.d.set(0, 0, -1).applyQuaternion(cam.quaternion);
    this.guns.forEach((m, i) => {
      const k = this.kick[i];
      if (k < 0.05) return;
      this.p.set(0, 0, TIP + 0.9).applyMatrix4(m.matrixWorld);
      kit.glows.add(this.p, 0.75, FIRE, 0.75 * k, STAR, 1.4, 0, Math.PI / 4);
      kit.glows.add(this.p, 0.6, FIRE, 0.7 * k);
      kit.beams.add(this.p.addScaledVector(this.d, 1.1), this.d, 1.4, FIRE, 1.1, k);
    });
  }
}
