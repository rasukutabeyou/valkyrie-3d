/**
 * 敵が2機以上のときの強さと展開を、自動対戦で測る。
 *   npx vite-node tools/squad.ts 40 [操作(thumb / keys / mouse)] [good(よい装備)]
 */
import { OPPONENTS, squad } from '../src/data/opponents';
import { bout, GOOD, type Bout } from './bout';
import { SKILLS, type Device } from './human';

const N = Number(process.argv[2] ?? 40), device = (process.argv[3] ?? 'thumb') as Device, load = process.argv[4] === 'good' ? GOOD : {};
for (const o of OPPONENTS) for (const n of [1, 2, 3]) {
  const row = Object.values(SKILLS).map((k) => {
    const bs = Array.from({ length: N }, (_, i) => bout(squad(o, n), k, 5000 + i * 7, device, undefined, load)), mean = (f: (b: Bout) => number) => bs.reduce((a, b) => a + f(b), 0) / N;
    const pct = (w: Bout['outcome']) => `${Math.round((bs.filter((b) => b.outcome === w).length / N) * 100)}%`.padStart(4);
    return `${k.name} 勝${pct('win')} 負${pct('lose')} ${mean((b) => b.kills).toFixed(1)}機 ${mean((b) => b.time).toFixed(0).padStart(3)}秒 被弾${mean((b) => b.struck).toFixed(1)}/${mean((b) => b.incoming).toFixed(1)} 機銃${mean((b) => b.gunDamage).toFixed(0).padStart(3)} 後ろ${(mean((b) => b.theirs) * 100).toFixed(0).padStart(2)}%`;
  });
  console.log(`${o.name}×${n}`.padEnd(9, '　'), row.join('  |  '));
}
