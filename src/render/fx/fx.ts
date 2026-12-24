import type { Color, Object3D, PerspectiveCamera, Vector3 } from 'three';
import type { UltSpec } from '../../sim/arms';
import type { Duel, DuelEvent } from '../../sim/duel';
import type { Foe } from '../../sim/foe';
import type { FlightSession } from '../../sim/session';
import type { Terrain } from '../../sim/terrain';
import type { Fighter, Side } from '../../sim/fighter';
import type { UltState } from '../../sim/ult';
import type { JetModel } from '../jet';
import type { ArmsFx } from './arms-fx';
import type { Kit } from './ink';

/**
 * 演出から見える、出撃中のもの。位置は、機体の object(補間した位置)を使う。
 * ボスの ULT では、jet と me がボス、foe と opp が自機になる
 */
export interface Stage {
  kit: Kit;
  arms: ArmsFx;
  s: FlightSession;
  d: Duel;
  side: Side;
  /** 使う側と、相手 */
  readonly me: Fighter;
  readonly opp: Fighter;
  readonly u: UltState;
  spec: UltSpec;
  color: Color;
  readonly jet: JetModel;
  /** 相手。自機の ULT では、いま狙っている敵 */
  readonly foe: { readonly object: Object3D };
  /** 敵それぞれの絵 */
  readonly foes: readonly FoeView[];
  terrain: Terrain;
  /** 機首の少し先(機体から見た座標)。光が集まるところ */
  nose: Vector3;
  camera: PerspectiveCamera;
  /** 操縦席から見ている */
  cockpit: boolean;
  /** 描いている時刻が、計算の時刻より遅れている秒数 */
  lag: number;
  /** 画面全体の演出(World.screen) */
  screen: { veil: Color; amount: number; mono: number };
  /** 使う機体から見た座標(機首 -Z)を、世界の座標にする */
  at(x: number, y: number, z: number, out: Vector3): Vector3;
}

/** 敵1つと、その絵。対艦ミサイルや砲台のように、機体の形をしていないものは jet が null */
export interface FoeView {
  foe: Foe | null;
  readonly object: Object3D;
  readonly jet: JetModel | null;
}

/** ULT 1種類の演出 */
export interface Fx {
  /** シーンに置きっぱなしにするもの。使っていない間は visible = false にしておく */
  readonly group?: Object3D;
  /** 出撃のたびに呼ばれる。機体の形を写し取るなど。compile は、材質を先に組み立てる */
  prepare?(g: Stage, compile: (o: Object3D) => void): void;
  /** 敵の機体が替わった */
  swap?(g: Stage): void;
  on?(e: DuelEvent, g: Stage): void;
  /** 毎フレーム。余韻があるので、効果が終わったあとも呼ばれる */
  update(g: Stage, dt: number): void;
  clear(): void;
  dispose?(): void;
}

/** 0..1 に収めた、なめらかな立ち上がり */
export const ease = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};
/** v を want へ、1秒あたり rate の速さで近づける */
export const toward = (v: number, want: number, rate: number, dt: number) => (v < want ? Math.min(want, v + rate * dt) : Math.max(want, v - rate * dt));
