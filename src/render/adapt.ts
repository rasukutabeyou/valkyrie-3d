/** 目標より遅いとみなす、1コマの時間(秒)。60fps の画面で、50fps を切ったら */
const SLOW = 1 / 50;
/** 遅い状態がこれだけ続いたら下げる / 変えたあと、落ち着くのを待つ(秒) */
const HOLD = 1.5, SETTLE = 1.5;

/**
 * 描画が間に合わないときに、解像度を1段ずつ下げる判断。
 * 下げても速くならなければ、原因は解像度ではない(省電力で30fpsに抑えられているなど)ので、元に戻してやめる
 */
export class Adapt {
  private mean = 1 / 60;
  private slow = 0;
  private wait = SETTLE;
  /** 下げる前の1コマの時間。下げた効き目を確かめている間だけ持つ */
  private before = 0;
  private done = false;

  /** ratios: 画素の細かさの候補(細かい順)。level: 始める段 */
  constructor(private readonly ratios: number[], public level = 0) {
    this.level = Math.min(Math.max(0, level), ratios.length - 1);
  }

  get ratio() {
    return this.ratios[this.level];
  }

  /** 1コマごとに呼ぶ。段が変わったら true */
  tick(dt: number): boolean {
    // 止まっていた間や、ほかの処理で一瞬つまったコマは数えない
    if (dt <= 0 || dt > 0.1 || this.done) return false;
    this.mean += (dt - this.mean) * Math.min(1, dt * 2.5);
    if ((this.wait -= dt) > 0) return false;
    if (this.before) {
      const gained = this.mean < this.before * 0.93;
      this.before = 0;
      if (!gained) {
        this.level--;
        this.done = true;
        return true;
      }
    }
    this.slow = this.mean > SLOW ? this.slow + dt : 0;
    if (this.slow < HOLD || this.level >= this.ratios.length - 1) return false;
    this.before = this.mean;
    this.slow = 0;
    this.wait = SETTLE;
    this.level++;
    return true;
  }
}
