import type { App } from './app';

/** 画面1枚。App が mount → update… → leave の順に呼ぶ */
export interface Screen {
  /** 背景に使う3Dシーン */
  readonly view: 'world' | 'hangar';
  /** この画面のUI。App が #ui に付け外しする */
  readonly el: HTMLElement;
  /** 左の板で隠れるぶん、3Dの中心を右へずらすか */
  readonly inset?: boolean;
  /** 前の画面と背景が同じなら暗転しない。ステージの読み込みなど、暗転中にやりたい準備はここ */
  prepare?(): void;
  enter?(): void;
  update(dt: number): void;
  leave?(): void;
  /** Esc / 戻るボタン。true を返すと、親画面へ戻る既定の動作をしない */
  onBack?(): boolean;
  onKey?(code: string): void;
  /** マウスの固定が始まった(true)、または外れた(false) */
  onCapture?(on: boolean): void;
}

export interface ScreenDef {
  /** 画面名。パンくずとメニューに出る */
  title: string;
  desc?: string;
  /** false なら親のメニューに出さない(発艦や結果など、流れの中で開く画面) */
  menu?: boolean;
  create(app: App): Screen;
}
