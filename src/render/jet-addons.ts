import type { BufferGeometry, Object3D } from 'three';
import type { Loadout } from '../data/parts';
import type { Airframe, JetState } from './airframe';
import { finish, mirror } from './geo';
import { missile } from './jet-parts';

/**
 * 装備によって機体に付く、外付けの部品。
 * 位置は frame.mounts から決めるので、どの機体の形にも同じ部品が付く。
 * (カナード、翼端の小翼、背部増槽、冷却器、推力偏向ノズルは機体の形に深く関わるため、airframe の側にある)
 */
export interface Addon {
  /** 機体座標の形状。材質番号 aKind を持ち、機体と同じ塗装で描かれる */
  geo: BufferGeometry;
  /** 主翼の外側に付いていて、可変翼と一緒に動くもの */
  on?: 'wingR' | 'wingL';
  /** 毎フレーム呼ばれる。o は、この部品だけの入れ物(原点は機体の原点) */
  move?(o: Object3D, s: JetState, dt: number): void;
}

/** 可変翼の角度(rad)。正で後ろへ畳む。遅いときは広げ、速いときは畳む */
export function sweepAngle(speed: number) {
  const k = Math.min(1, Math.max(0, (speed - 220) / 230));
  return -0.1 + 0.52 * k * k * (3 - 2 * k);
}

const cache = new Map<string, BufferGeometry>();
/** 形状は一度だけ作り、同じ装備・同じ機体で使い回す */
const make = (key: string, build: () => BufferGeometry) => {
  let g = cache.get(key);
  if (!g) cache.set(key, (g = build()));
  return g;
};

export function addonsFor(_l: Loadout, f: Airframe): Addon[] {
  const out: Addon[] = [];
  f.mounts.pylons.forEach((p, i) => {
    const geo = make(`${f.id}/msl-std/${i}`, () => finish(missile(p, 3.5, 0.09, 12, 1.15), 38));
    const outer = p.x > f.hinges.sweep.pivot.x;
    const left = i * 2 + 1;
    // 内側から順に減っていく
    out.push({ geo, on: outer ? 'wingR' : undefined, move: (o, s) => { o.visible = s.missiles === null || s.missiles > left - 1; } });
    out.push({ geo: make(`${f.id}/msl-std/${i}/L`, () => mirror(geo)), on: outer ? 'wingL' : undefined, move: (o, s) => { o.visible = s.missiles === null || s.missiles > left; } });
  });
  return out;
}
