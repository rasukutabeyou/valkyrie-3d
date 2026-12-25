import type { ScreenDef } from './screen';
import { AboutScreen } from '../screens/about';
import { ControlsScreen } from '../screens/controls';
import { CustomScreen } from '../screens/custom';
import { DataScreen } from '../screens/data';
import { ExtrasScreen } from '../screens/extras';
import { FlightScreen } from '../screens/flight';
import { HangarMenuScreen } from '../screens/hangar';
import { LaunchScreen } from '../screens/launch';
import { RecordsScreen } from '../screens/records';
import { ResultScreen } from '../screens/result';
import { SettingsScreen } from '../screens/settings';
import { SortieScreen } from '../screens/sortie';
import { SupplyScreen } from '../screens/supply';
import { TitleScreen } from '../screens/title';

/**
 * 画面の階層。パスがそのまま親子関係になる('hangar/custom' の親は 'hangar')。
 * 画面を足すときは screens/ にファイルを作り、ここに1行書く。親のメニューには自動で並ぶ。
 */
export const ROUTES: Record<string, ScreenDef> = {
  '': { title: 'タイトル', create: (a) => new TitleScreen(a) },

  hangar: { title: '格納庫', desc: '機体を眺め、整える', create: (a) => new HangarMenuScreen(a) },
  'hangar/custom': { title: 'カスタム', desc: 'パーツを見比べて、付け替える', create: (a) => new CustomScreen(a) },
  'hangar/supply': { title: '備品調達', desc: 'パーツと消耗品を買う', create: (a) => new SupplyScreen(a) },

  sortie: { title: '戦闘', desc: '任務と相手を選んで出撃する', create: (a) => new SortieScreen(a) },
  'sortie/launch': { title: '発艦', menu: false, create: (a) => new LaunchScreen(a) },
  'sortie/flight': { title: '飛行', menu: false, create: (a) => new FlightScreen(a) },
  'sortie/result': { title: '結果', menu: false, create: (a) => new ResultScreen(a) },

  settings: { title: 'ゲーム設定', desc: '操縦、画質、音量、セーブ', create: (a) => new SettingsScreen(a) },
  'settings/data': { title: 'セーブ', desc: '書き出しと読み込み', create: (a) => new DataScreen(a) },

  extras: { title: 'その他', desc: '操作ガイド、飛行記録', create: (a) => new ExtrasScreen(a) },
  'extras/controls': { title: '操作ガイド', desc: '操作の一覧と、空中戦のコツ', create: (a) => new ControlsScreen(a) },
  'extras/records': { title: '飛行記録', desc: 'ステージごとの自己ベスト', create: (a) => new RecordsScreen(a) },
  'extras/about': { title: 'このゲームについて', desc: 'バージョンと使用ライブラリ', create: (a) => new AboutScreen(a) },
};

export const parentOf = (path: string): string | null => (path === '' ? null : path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

export const childrenOf = (path: string) =>
  Object.entries(ROUTES).filter(([p, d]) => p !== '' && parentOf(p) === path && d.menu !== false).map(([p, d]) => ({ path: p, ...d }));

/** パンくず用: 先頭のタイトルから自分まで */
export const trail = (path: string): string[] => {
  const out = [path];
  for (let p = parentOf(path); p !== null; p = parentOf(p)) out.unshift(p);
  return out;
};
