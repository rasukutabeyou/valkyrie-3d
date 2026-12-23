import { smoothstep } from '../sim/noise';

/** スマホの操縦桿を倒した量に対する、操作の強さ。中央付近を鈍くして、細かく動かせるようにする */
export const soft = (v: number) => v * (0.45 + 0.55 * Math.abs(v));

/** 押し始めてから、その操作の上限に達するまでの秒数。短く叩いたときの微調整に使う */
const RAMP = 0.5;

/**
 * キーの 0/1 に強弱を付ける。
 * - キーだけなら cap まで。押し続けてもそれ以上は深くならない
 * - 強めるキー(Space や C)を同時に押すと、すぐ全力になる。離せば cap まで戻る
 * - 短く叩いたときは、cap よりさらに浅い
 */
export class KeyAxis {
  value = 0;
  private held = 0;
  private dir = 0;

  constructor(private readonly gentle: number) {}

  update(dir: number, dt: number, cap: number, full = false) {
    if (dir !== this.dir) {
      this.held = 0;
      this.dir = dir;
    }
    if (dir === 0) {
      this.value *= Math.exp(-dt * 30);
      if (Math.abs(this.value) < 0.01) this.value = 0;
      return this.value;
    }
    this.held = full ? RAMP : this.held + dt;
    const from = Math.min(this.gentle, cap);
    const want = dir * (full ? 1 : from + (cap - from) * smoothstep(0.3, 1, this.held / RAMP));
    this.value += (want - this.value) * (1 - Math.exp(-dt * 26));
    return this.value;
  }

  reset() {
    this.value = this.held = this.dir = 0;
  }
}
