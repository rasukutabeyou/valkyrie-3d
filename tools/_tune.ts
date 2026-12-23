import { OPPONENTS } from '../src/data/opponents';
import { GAIN } from '../src/sim/ult';
import { bout, summary } from './bout';
import { SKILLS, type Device } from './human';
const N = 50;
const [idle, start] = [Number(process.argv[2] ?? 45), Number(process.argv[3] ?? 0.35)];
Object.assign(GAIN, { idle: 1 / idle, start });
for (const o of OPPONENTS) for (const k of (process.argv[4] ?? "1").split(',').map(Number)) {
  const row = (['keys', 'thumb', 'mouse'] as Device[]).map((dev) => Object.values(SKILLS).map((s) => {
    const r = summary(Array.from({ length: N }, (_, i) => bout({ ...o, hp: o.hp * k }, s, 1000 + i * 7, dev)));
    const m = r.text.match(/ULT ([\d.]+)回/)![1];
    return `${String(Math.round(r.win * 100)).padStart(3)}%/${r.median.toFixed(0).padStart(2)}s/U${m}${r.none ? `/引${Math.round(r.none * 100)}%` : ''}`;
  }).join(' ')).join('  |  ');
  console.log(`${o.name.padEnd(5, '　')} HP${Math.round(o.hp * k)}  ${row}`);
}
