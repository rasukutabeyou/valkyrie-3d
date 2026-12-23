import { Vector3 } from 'three';

export interface Gate {
  pos: Vector3;
  /** 通過する向き */
  dir: Vector3;
  passed: boolean;
}

export type CourseEvent = { type: 'pass'; index: number; center: boolean } | { type: 'complete'; time: number };

/** ゲートを順番にくぐるコース。最初のゲートで計測が始まる。 */
export class Course {
  readonly gates: Gate[];
  next = 0;
  time = 0;
  centers = 0;
  completed = false;
  private seg = new Vector3();
  private hit = new Vector3();

  constructor(points: [number, number, number][], readonly radius: number) {
    const p = points.map((a) => new Vector3(...a));
    this.gates = p.map((pos, i) => {
      const from = i === 0 ? new Vector3(0, pos.y, 0) : p[i - 1];
      const to = i === p.length - 1 ? pos : p[i + 1];
      const a = pos.clone().sub(from).normalize();
      const b = i === p.length - 1 ? a.clone() : to.clone().sub(pos).normalize();
      const dir = a.add(b);
      dir.y *= 0.5;
      return { pos, dir: dir.normalize(), passed: false };
    });
  }

  get target(): Gate | null {
    return this.gates[this.next] ?? null;
  }

  /** prev → cur の移動でゲート面を横切ったかを調べる(高速でもすり抜けない) */
  update(prev: Vector3, cur: Vector3, dt: number): CourseEvent[] {
    const g = this.target;
    if (!g) return [];
    if (this.next > 0) this.time += dt;
    const a = this.seg.subVectors(prev, g.pos).dot(g.dir);
    const b = this.seg.subVectors(cur, g.pos).dot(g.dir);
    if (!(a < 0 && b >= 0)) return [];
    this.hit.lerpVectors(prev, cur, a / (a - b));
    const off = this.hit.distanceTo(g.pos);
    if (off > this.radius) return [];
    g.passed = true;
    const center = off < this.radius * 0.35;
    if (center) this.centers++;
    const out: CourseEvent[] = [{ type: 'pass', index: this.next, center }];
    this.next++;
    if (this.next === this.gates.length) {
      this.completed = true;
      out.push({ type: 'complete', time: this.time });
    }
    return out;
  }
}
