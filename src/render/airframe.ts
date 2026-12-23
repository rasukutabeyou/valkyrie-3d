import type { BufferGeometry, Vector3 } from 'three';
import type { BodyId } from '../data/parts';

/**
 * 機体の形(body)を差し替えるための取り決め。
 * 形状はすべて機体座標(機首 -Z、右 +X、上 +Y、単位 m)で作り、動く部品は回転軸(Hinge)だけを別に持つ。
 */
export interface Hinge {
  pivot: Vector3;
  axis: Vector3;
}

/** 左右で動く部品は [右, 左] の順。左は mirror() で作る。中央に1枚だけのもの(単尾翼の方向舵など)は1つだけ入れる */
export interface JetParts {
  hull: BufferGeometry;
  /** 主翼の外側。可変翼では、hinges.sweep を軸に前後へ動く */
  outerWing: BufferGeometry[];
  rail: BufferGeometry[];
  flap: BufferGeometry[];
  aileron: BufferGeometry[];
  stab: BufferGeometry[];
  rudder: BufferGeometry[];
  brake: BufferGeometry;
  // 換装品のうち、機体の形に合わせて作るもの
  canard: BufferGeometry[];
  winglet: BufferGeometry[];
  conformal: BufferGeometry;
  scoop: BufferGeometry;
  /** 丸いノズル(morph で開く)と、推力偏向ノズルの固定部・動く板 */
  nozzleRound: BufferGeometry;
  nozzleBase: BufferGeometry;
  nozzleFlaps: BufferGeometry[];
  // 操縦席
  crew: BufferGeometry;
  hudGlass: BufferGeometry;
  glass: BufferGeometry;
  // 脚
  noseGear: BufferGeometry;
  noseDoors: BufferGeometry[];
  mainGear: BufferGeometry[];
  mainDoors: BufferGeometry[];
  bays: BufferGeometry;
  // 印(文字や部隊章)。outerDecals は主翼の外側と一緒に動く
  decals: BufferGeometry;
  outerDecals: BufferGeometry[];
}

export type HingeName = 'flap' | 'aileron' | 'stab' | 'rudder' | 'canard' | 'brake' | 'nozzle' | 'noseGear' | 'mainGear' | 'noseDoor' | 'mainDoor' | 'sweep';

/** 外付けの部品(jet-addons.ts)を付ける場所。左右にあるものは右側の値で、左は鏡写し */
export interface Mounts {
  /** 主翼。root と tip は前縁の位置、chord は前後の長さ、th は厚みの割合(厚み = chord × th) */
  wing: { root: Vector3; rootChord: number; tip: Vector3; tipChord: number; th: number };
  /** 背中と腹の中心線。y(z) が表面の高さ、half は平らに使える幅の半分 */
  spine: { z0: number; z1: number; half: number; y(z: number): number };
  belly: { z0: number; z1: number; half: number; y(z: number): number };
  /** エンジンの外側の側面。x(z) が表面の位置、y は中心の高さ */
  side: { z0: number; z1: number; y: number; x(z: number): number };
  /** 排気口の後端の中心と、外側の半径 */
  nozzle: { at: Vector3; r: number };
  /** 機首の銃口と、そこでの機首の半径 */
  gun: { at: Vector3; r: number };
  /** ミサイルを吊る位置(ミサイルの中心)。内側から順 */
  pylons: Vector3[];
}

export interface Airframe {
  id: BodyId;
  parts(): JetParts;
  hinges: Record<HingeName, Hinge>;
  /** 炎を出す場所と、その半径 */
  nozzles: { at: Vector3; r: number }[];
  /** 翼端(飛行機雲)と、操縦席視点の目の位置 */
  anchors: { wingtipL: Vector3; wingtipR: Vector3; eye: Vector3 };
  mounts: Mounts;
  /** カメラを、標準機より何 m 引くか */
  camera: number;
  /** 車輪が床に着く所。nose は前輪の z、main は右の主輪の x と z */
  wheels: { nose: number; main: [number, number] };
}

/** 見た目を動かすための、いまの状態。World と格納庫が毎フレーム渡す */
export interface JetState {
  /** 舵 -1..1(pitch +1 で機首上げ、roll +1 で右)と、減速板 0..1 */
  pitch: number;
  roll: number;
  brake: number;
  /** 0 = 消炎、1 = 全開 */
  burner: number;
  /** 1 = 脚下げ、0 = 格納 */
  gear: number;
  /** 速さ(m/s)。格納庫では 0 */
  speed: number;
  /** 機銃を撃っているかと、砲身の熱 0..1 */
  firing: boolean;
  heat: number;
  /** 残っているミサイル(減ったぶんは、翼の下から消える)。null なら全部付いている */
  missiles: number | null;
}
