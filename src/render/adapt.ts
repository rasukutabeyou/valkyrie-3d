/** 目標より遅いとみなす、1コマの時間(秒)。60fps の画面で、50fps を切ったら */
const SLOW = 1 / 50;
/** 遅い状態がこれだけ続いたら下げる / 変えたあと、落ち着くのを待つ(秒) */
const HOLD = 1.5, SETTLE = 1.5;
/** 間に合った状態がこれだけ続いたら、次の出撃で1段戻してみる(秒)。戻して間に合わなかった段は、そのたびに4倍待つ */
const CALM = 15;

/**
 * 描画が間に合わないときに、解像度を1段ずつ下げる判断。
 * 60Hz の画面では、間に合わないと一気に 30fps へ落ちるので、1段の効き目が見えないことがある。そのときは、いちばん下で確かめる。
 * それでも速くならなければ、原因は解像度ではない(省電力で30fpsに抑えられているなど)ので、元に戻してやめる
 */
export class Adapt {
  private mean = 1 / 60;
  private slow = 0;
  private calm = 0;
  private wait = SETTLE;
  /** 下げ始めたときの、1コマの時間と段。効き目を確かめている間だけ持つ */
  private from: { mean: number; level: number } | null = null;
  private done = false;
  /** 段ごとの、間に合わなかった回数 */
  private readonly heavy: number[];

  /** ratios: 画素の細かさの候補(細かい順)。level: 始める段 */
  constructor(private readonly ratios: number[], public level = 0) {
    this.level = Math.min(Math.max(0, level), ratios.length - 1);
    this.heavy = ratios.map(() => 0);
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
    const last = this.ratios.length - 1;
    if (this.from) {
      const { mean, level } = this.from;
      if (this.mean < mean * 0.93) this.from = null;
      else if (this.level < last) return this.lower(last);
      else {
        this.done = true;
        return this.move(level);
      }
    }
    const late = this.mean > SLOW;
    this.slow = late ? this.slow + dt : 0;
    this.calm = late ? 0 : this.calm + dt;
    if (this.slow < HOLD || this.level >= last) return false;
    this.from = { mean: this.mean, level: this.level };
    return this.lower(this.level + 1);
  }

  /** 出撃のたびに呼ぶ。余裕のある状態が続いていれば、1段細かくしてみる。段が変わったら true */
  retry(): boolean {
    if (this.done || this.level === 0 || this.calm < CALM * 4 ** this.heavy[this.level - 1]) return false;
    return this.move(this.level - 1);
  }

  private lower(level: number) {
    this.heavy[this.level]++;
    return this.move(level);
  }
  private move(level: number) {
    this.level = level;
    this.slow = this.calm = 0;
    this.wait = SETTLE;
    return true;
  }
}
