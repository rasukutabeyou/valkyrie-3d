/** 数の書き方。画面(DOM)を使わない所からも呼べるように、dom.ts と分けてある */
export const fmt = (n: number) => n.toLocaleString('ja-JP');
export const fmtTime = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;
