import type { StageDef } from '../data/stages';
import type { CrashCause } from '../sim/session';

/** 数の書き方。画面(DOM)を使わない所からも呼べるように、dom.ts と分けてある */
export const fmt = (n: number) => n.toLocaleString('ja-JP');
export const fmtTime = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;

/** 自機が墜ちたわけ。ship は、ぶつかった船の呼び名 */
export const crashText = (what: CrashCause, stage: StageDef, ship = '空母') => ({ sea: `${stage.surface === 'lava' ? '溶岩' : '海面'}に接触`, land: '地形に接触', ship: `${ship}に接触`, shot: '機体を撃墜された' })[what];
