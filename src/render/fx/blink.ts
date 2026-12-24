import { Color, Group, Quaternion, Vector3 } from 'three';
import type { DuelEvent } from '../../sim/duel';
import { atmo } from '../atmosphere';
import { ease, toward, type Fx, type Stage } from './fx';
import { BALL } from './ink';
import { bakeShape, Shades } from './shades';

/**
 * 画面に重ねる光の濃さの上限と、消えるまでの秒数。急に明るくなって目が疲れないようにする。
 * cut は、溜めずに跳ぶとき(二段目)の濃さ。1コマで明るさが変わるので、薄くする
 */
const VEIL = { max: 0.45, cut: 0.2, fade: 0.45 };
const CURVE = 26;

/** 燕返し: 跳ぶ前の場所に光の残像が残り、燕の飛んだあとのような弧が、跳んだ先までつながる */
export class BlinkFx implements Fx {
  readonly group = new Group();
  private shades: Shades | null = null;
  private readonly from = { pos: new Vector3(), quat: new Quaternion() };
  private readonly to = new Vector3();
  private readonly bend = new Vector3();
  /** 跳んでからの秒数 */
  private t = 9;
  private veil = 0;
  private readonly pale = new Color();
  private readonly p = new Vector3();

  prepare(g: Stage) {
    this.dispose();
    this.shades = new Shades(bakeShape(g.jet.object));
    this.group.add(this.shades.mesh);
    // 空の色に、ULT の色を混ぜたもや。白で包むと、夕焼けの暗い空ではまぶしい
    this.pale.copy(atmo.uHorizon.value).lerp(g.color, 0.35).multiplyScalar(0.8);
  }
  clear() {
    this.t = 9;
    this.veil = 0;
    this.shades?.clear();
  }
  dispose() {
    this.shades?.mesh.removeFromParent();
    this.shades?.dispose();
    this.shades = null;
  }

  on(e: DuelEvent, g: Stage) {
    if (e.type !== 'blink') return;
    // この時点では、機体の絵はまだ跳ぶ前の場所にある
    this.from.pos.copy(g.jet.object.position);
    this.from.quat.copy(g.jet.object.quaternion);
    this.to.copy(e.to);
    this.t = 0;
    this.veil = Math.max(this.veil, VEIL.cut);
    const far = e.from.distanceTo(e.to);
    this.bend.subVectors(e.to, e.from).cross(this.p.set(0, 1, 0)).normalize().multiplyScalar((Math.random() < 0.5 ? -1 : 1) * Math.min(160, far * 0.22));
    this.bend.y += Math.min(90, far * 0.12);
    g.kit.flashes.add(e.from, null, 5, 26, g.color, 0.6, 0.8);
    g.kit.sparks.burst(e.from, null, 26, 60, g.color, { life: 1.1, width: 1.8 });
    g.kit.sparks.burst(e.to, g.me.craft.vel, 18, 55, g.color, { life: 0.5, width: 1.4 });
  }

  update(g: Stage, dt: number) {
    const { u, kit, color, screen, spec, jet, camera } = g, S = this.shades!;
    // 溜めの間に少しずつ白み、跳んだ瞬間がいちばん濃く、ゆっくり晴れる
    if (u.phase === 'charge' && g.side === 'enemy') {
      // ボス: 跳んでくる場所(自機の後ろ)と、消える機体を光らせる
      const t = u.t / spec.charge;
      kit.glows.add(jet.object.position, 26 * Math.max(1, jet.object.position.distanceTo(camera.position) / 400) * (0.4 + 0.6 * t), color, 0.7 * t, BALL);
    }
    if (u.phase === 'charge') this.veil = VEIL.max * ease(u.t / spec.charge);
    else this.veil = toward(this.veil, 0, VEIL.max / VEIL.fade, dt);
    screen.veil.copy(this.pale);
    screen.amount = this.veil;

    this.t += dt;
    S.begin(color);
    if (this.t < 1.3) {
      const k = 1 - this.t / 1.3, far = this.from.pos.distanceTo(camera.position);
      // 遠くからでも、いた場所が分かる大きさにする
      S.add(this.from.pos, this.from.quat, Math.min(3, Math.max(1, far / 260)) * (1 + 0.15 * this.t), k);
      if (this.t < 0.32) {
        // 跳んだ先: 残像が機体へ追いつく
        for (let i = 1; i <= 2; i++) S.add(g.at(0, 0, i * 5 * (1 - this.t / 0.32) ** 2, this.p), jet.object.quaternion, 1, (0.5 - 0.16 * i) * (1 - this.t / 0.32));
      }
      if (this.t < 0.75) for (let i = 0; i < CURVE; i++) {
        // 根元から順に消えていく弧
        const s = i / (CURVE - 1), a = 1 - s, w = 4 * s * a;
        this.p.set(0, 0, 0).addScaledVector(this.from.pos, a).addScaledVector(this.to, s).addScaledVector(this.bend, w);
        kit.lines.point(this.p.x, this.p.y, this.p.z, 0.9 + 1.4 * Math.sin(s * Math.PI), s, color, 0.8 * Math.max(0, Math.min(1, (s + 0.55 - this.t * 2) * 2.2)));
        if (i === CURVE - 1) kit.lines.cut();
      }
      if (this.t < 0.3 && !g.cockpit) kit.glows.add(jet.object.position, 11, color, 0.5 * (1 - this.t / 0.3), BALL);
    }
    S.end();
  }
}
