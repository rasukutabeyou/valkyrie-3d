import type { GunSpec } from '../sim/arms';
import { clamp, lerp, rng, smoothstep } from '../sim/noise';

/** 1回に撃ち出す弾の重さ 0..1。低さ、長さ、大きさを決める */
export const weight = (g: GunSpec) => clamp(Math.log2((g.damage * g.pellets) / 1.6) / 3.6, 0, 1);

/**
 * 機銃1発ぶんの音の波形。形は性能から決めるので、銃を足しても音が付く。
 * 重い弾ほど低く長く、とても速い弾は最初に乾いた破裂音が付く。そのほかの特徴も、効き目ごとに足す
 */
export function gunshot(g: GunSpec, rate: number, seed: number): Float32Array {
  const m = weight(g), crack = smoothstep(3000, 6500, g.speed), fade = lerp(0.02, 0.1, m);
  const n = Math.round(rate * fade * 5), out = new Float32Array(n), rand = rng(seed);
  const wave = (f: number, t: number) => Math.sin(Math.PI * 2 * f * t);
  let low = 0, lower = 0, turn = 0, peak = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate, gone = 1 - Math.exp(-t / (fade * 0.7)), white = rand() * 2 - 1;
    // 雑音を、だんだんこもらせる
    const cut = lerp(lerp(2800, 1900, m), lerp(800, 260, m), gone), a = 1 - Math.exp((-Math.PI * 2 * cut) / rate);
    low += (white - low) * a;
    lower += (low - lower) * a;
    // 腹に響く低い音
    turn += (lerp(220, 105, m) * (1 - 0.6 * gone)) / rate;
    let v = lower * 1.9 + Math.sin(turn * Math.PI * 2) * lerp(0.3, 0.75, m);
    if (g.jam) v = v * (wave(165, t) > 0 ? 1 : 0.35) + wave(lerp(680, 420, gone), t) * 0.16;
    if (g.bend > 1.5) v += wave(lerp(820, 380, gone), t) * 0.26;
    v *= Math.exp(-t / fade);
    v += low * crack * 2.4 * Math.exp(-t / 0.006);
    if (g.temper) v += (wave(1130, t) * 0.16 + wave(1690, t) * 0.08) * Math.exp(-t / 0.028);
    // 光弾は、高いところから落ちてくる電子音
    if (g.pierce) v = v * 0.5 + (wave(lerp(1500, 620, gone), t) + 0.4 * wave(lerp(3000, 1240, gone), t)) * 0.5 * Math.exp(-t / 0.045);
    // 防空砲は「ポポン」と2度はじける
    if (g.flak && t > 0.024) v += lower * 1.2 * Math.exp(-(t - 0.024) / 0.014);
    out[i] = v * Math.min(1, (n - i) / (rate * 0.006));
    peak = Math.max(peak, Math.abs(out[i]));
  }
  return out.map((v) => v / peak);
}
