import type { Loadout } from '../data/parts';
import type { Airframe } from './airframe';
import { engineAddons } from './addons/engine';
import { gunAddons } from './addons/gun';
import { make, type Addon } from './addons/kit';
import { tankAddons } from './addons/tank';
import { wingAddons } from './addons/wing';
import { mirror } from './geo';
import { missile } from './jet-parts';

export { sweepAngle, type Addon } from './addons/kit';

/**
 * 装備によって機体に付く、外付けの部品の一覧。部品は addons/ に、装備の種類ごとに分けてある。
 * (カナード、翼端の小翼、背部増槽、冷却器、推力偏向ノズルは機体の形に深く関わるため、airframe の側にある)
 */
export function addonsFor(l: Loadout, f: Airframe): Addon[] {
  const out: Addon[] = [...engineAddons(l.engine, f), ...wingAddons(l.wing, f), ...tankAddons(l.tank, f), ...gunAddons(l.gun, f)];
  f.mounts.pylons.forEach((p, i) => {
    const geo = make(f, `msl-std/${i}`, () => missile(p, 3.5, 0.09, 12, 1.15));
    const outer = p.x > f.hinges.sweep.pivot.x;
    const left = i * 2 + 1;
    // 内側から順に減っていく
    out.push({ geo, on: outer ? 'wingR' : undefined, move: (o, s) => { o.visible = s.missiles === null || s.missiles > left - 1; } });
    out.push({ geo: make(f, `msl-std/${i}/L`, () => mirror(missile(p, 3.5, 0.09, 12, 1.15))), on: outer ? 'wingL' : undefined, move: (o, s) => { o.visible = s.missiles === null || s.missiles > left; } });
  });
  return out;
}
