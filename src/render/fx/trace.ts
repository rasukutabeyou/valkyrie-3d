import type { Vector3 } from 'three';
import type { Strips } from './ink';

/** 通ったあとに残る光の筋。push で道のりを覚え、draw で古いほど細く薄く描く */
export class Trace {
  private readonly pts: Float32Array;
  private head = 0;
  private n = 0;
  constructor(private readonly max = 28, readonly life = 1) {
    this.pts = new Float32Array(max * 4);
  }
  clear() {
    this.n = 0;
  }
  push(p: Vector3, now: number) {
    if (this.n && now - this.pts[this.head * 4 + 3] < this.life / (this.max - 2)) return;
    this.head = (this.head + 1) % this.max;
    this.n = Math.min(this.max, this.n + 1);
    this.pts.set([p.x, p.y, p.z, now], this.head * 4);
  }
  /** w: 太さの半分(m)  k: 濃さ  tip: 今の先端。通り終えたあとは null */
  draw(out: Strips, now: number, w: number, c: { r: number; g: number; b: number }, k: number, tip: Vector3 | null) {
    let any = false;
    for (let j = this.n - 1; j >= 0; j--) {
      const o = ((this.head - j + this.max) % this.max) * 4, t = 1 - (now - this.pts[o + 3]) / this.life;
      if (t <= 0) continue;
      out.point(this.pts[o], this.pts[o + 1], this.pts[o + 2], w * (0.25 + 0.75 * Math.min(1, t)), 0, c, k * Math.min(1, t) ** 1.6);
      any = true;
    }
    if (!any) this.n = 0;
    if (tip && any) out.point(tip.x, tip.y, tip.z, w, 0, c, k);
    out.cut();
  }
}
