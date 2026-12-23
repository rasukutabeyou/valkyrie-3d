import type { Loadout } from '../data/parts';
import type { Airframe } from './airframe';
import { engineAddons } from './addons/engine';
import { gunAddons } from './addons/gun';
import type { Addon } from './addons/kit';
import { missileAddons } from './addons/missile';
import { tankAddons } from './addons/tank';
import { wingAddons } from './addons/wing';

export { sweepAngle, type Addon } from './addons/kit';

/**
 * 装備によって機体に付く、外付けの部品の一覧。部品は addons/ に、装備の種類ごとに分けてある。
 * (カナード、翼端の小翼、背部増槽、冷却器、推力偏向ノズルは機体の形に深く関わるため、airframe の側にある)
 */
export const addonsFor = (l: Loadout, f: Airframe): Addon[] => [
  ...engineAddons(l.engine, f), ...wingAddons(l.wing, f), ...tankAddons(l.tank, f), ...gunAddons(l.gun, f), ...missileAddons(l, f),
];
