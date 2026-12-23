/**
 * 機銃の当てやすさを、操作の方法ごとに測る。
 *   npx vite-node tools/gun.ts          的を10秒追いかけたときの命中率(補助の強さごと)
 *   npx vite-node tools/gun.ts bout     対戦での命中率と、とどめの武器
 */
import { OPPONENTS } from '../src/data/opponents';
import { AIM_LEVELS } from '../src/sim/aim';
import { bout } from './bout';
import { chase, MOVES } from './chase';
import { SKILLS, type Device } from './human';

const N = 40;
const DEVICES: [Device, string][] = [['keys', 'キー'], ['thumb', 'スマホの操縦桿'], ['mouse', 'マウス']];
const pct = (x: number) => `${Math.round(x * 100)}%`.padStart(5);
for (const [device, label] of DEVICES) {
  console.log(`== ${label}(左から 初心者 / 普通 / 上手)`);
  if (process.argv[2] === 'bout') {
    for (const o of OPPONENTS) {
      const r = Object.values(SKILLS).map((k) => {
        const bs = Array.from({ length: N }, (_, i) => bout(o, k, 400 + i * 7, device)), wins = bs.filter((b) => b.outcome === 'win');
        return [bs.reduce((a, b) => a + b.accuracy, 0) / N, wins.length / N, wins.filter((b) => b.cause === 'gun').length / (wins.length || 1)];
      });
      console.log(`  ${o.name.padEnd(5, '　')} 命中率${r.map((x) => pct(x[0])).join('')}   勝率${r.map((x) => pct(x[1])).join('')}   機銃でとどめ${r.map((x) => pct(x[2])).join('')}`);
    }
  } else for (const { name, level } of AIM_LEVELS) {
    const cell = (f: (typeof MOVES)[string]) => Object.values(SKILLS).map((k) => {
      let shots = 0, hits = 0;
      for (let i = 0; i < N; i++) {
        const r = chase(f, k, i + 1, level, {}, device);
        shots += r.shots;
        hits += r.hits;
      }
      return pct(hits / Math.max(1, shots));
    }).join('');
    console.log(`  補助 ${name.padEnd(2, '　')} ${Object.entries(MOVES).map(([m, f]) => m + cell(f)).join('   ')}`);
  }
}
