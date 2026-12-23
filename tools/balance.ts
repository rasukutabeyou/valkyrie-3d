/**
 * 自動対戦で、相手ごとの強さと展開を測る。
 *   npm run balance                 キー・スマホの操縦桿・マウスの3通り、3段階の腕前で各60戦
 *   npm run balance 120 mouse       戦う回数と、操作の方法(keys / thumb / mouse)を絞る
 */
import { OPPONENTS } from '../src/data/opponents';
import { bout, modeText, summary, type Bout } from './bout';
import { SKILLS, type Device } from './human';

const NAMES: Record<Device, string> = { keys: 'キー', thumb: 'スマホ', mouse: 'マウス' };
const N = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 60);
const only = process.argv.filter((a): a is Device => a in NAMES);
for (const o of OPPONENTS) {
  console.log(`${o.name}(${o.rank})`);
  let all: Bout[] = [];
  for (const d of only.length ? only : (Object.keys(NAMES) as Device[])) for (const k of Object.values(SKILLS)) {
    const bs = Array.from({ length: N }, (_, i) => bout(o, k, 1000 + i * 7, d));
    all = all.concat(bs);
    console.log(`  ${NAMES[d].padEnd(3, '　')} ${k.name.padEnd(3, '　')} ${summary(bs).text}`);
  }
  console.log(`  敵の行動%  ${modeText(all)}`);
}
