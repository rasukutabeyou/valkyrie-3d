import { DEFAULT_LOADOUT, PARTS, SLOTS, partById, type Loadout } from './parts';
import { SUPPLIES, type SupplyId } from './supplies';

export type Quality = 'low' | 'mid' | 'high';

export interface Settings {
  assist: boolean;
  invertPitch: boolean;
  sensitivity: number;
  /** A/D だけで旋回するときの最大の傾き(度) */
  bank: number;
  /** 照準の補助の強さ(sim/aim.ts の AIM_LEVELS の level) */
  aimAssist: number;
  /** 敵を狙っているときの操作の強さ 0..1 */
  aimSens: number;
  /** PC で、マウスを動かした向きへ機首を向けるか。その感度 */
  mouse: boolean;
  mouseSens: number;
  quality: Quality;
  fov: number;
  /** 画面が機体と一緒に傾く割合 0..1 */
  tilt: number;
  /** 速度の演出(ぼかし、流れる水滴、画角)の強さ 0..1 */
  speedFx: number;
  master: number;
  engine: number;
  effects: number;
}

export interface StageRecord {
  bestTime: number | null;
  sorties: number;
  topSpeed: number;
}

export interface DuelRecord {
  wins: number;
  losses: number;
  bestTime: number | null;
}

export type Mission = 'course' | 'duel';

export interface SaveData {
  version: 2;
  credits: number;
  owned: string[];
  loadout: Loadout;
  supplies: Record<SupplyId, number>;
  settings: Settings;
  records: Record<string, StageRecord>;
  lastStage: string;
  duels: Record<string, DuelRecord>;
  lastMission: Mission;
  lastOpponent: string;
}

const KEY = 'valkyrie-3d-v2';

const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

export const defaultSave = (): SaveData => ({
  version: 2,
  credits: 1500,
  owned: PARTS.filter((p) => p.price === 0).map((p) => p.id),
  loadout: { ...DEFAULT_LOADOUT },
  supplies: { smoke: 2, booster: 1 },
  settings: { assist: true, invertPitch: false, sensitivity: 1, bank: 35, aimAssist: 1, aimSens: 0.4, mouse: true, mouseSens: 1, quality: coarse ? 'low' : 'high', fov: 62, tilt: 0.3, speedFx: 0.8, master: 0.7, engine: 0.7, effects: 0.8 },
  records: {},
  lastStage: 'archipelago',
  duels: {},
  lastMission: 'duel',
  lastOpponent: 'lark',
});

/** 壊れた・古いセーブでも起動できるよう、知っている項目だけを拾う */
export function parseSave(raw: string | null): SaveData {
  const d = defaultSave();
  if (!raw) return d;
  try {
    const s = JSON.parse(raw) as Partial<SaveData>;
    if (typeof s.credits === 'number' && Number.isFinite(s.credits)) d.credits = Math.max(0, Math.floor(s.credits));
    if (Array.isArray(s.owned)) d.owned = [...new Set([...d.owned, ...s.owned.filter((id) => PARTS.some((p) => p.id === id))])];
    for (const { id } of SLOTS) {
      const part = s.loadout?.[id];
      if (part && d.owned.includes(part) && partById(part).slot === id) d.loadout[id] = part;
    }
    for (const { id, max } of SUPPLIES) {
      const n = s.supplies?.[id];
      if (typeof n === 'number' && Number.isFinite(n)) d.supplies[id] = Math.min(max, Math.max(0, Math.floor(n)));
    }
    if (s.settings) {
      for (const k of Object.keys(d.settings) as (keyof Settings)[]) {
        if (typeof s.settings[k] === typeof d.settings[k]) (d.settings as unknown as Record<string, unknown>)[k] = s.settings[k];
      }
    }
    if (s.records && typeof s.records === 'object') {
      d.records = s.records;
      // 版2でコースと機体性能が変わったので、以前のタイムとは比べられない
      if (s.version !== 2) for (const r of Object.values(d.records)) r.bestTime = null;
    }
    if (typeof s.lastStage === 'string') d.lastStage = s.lastStage;
    if (s.duels && typeof s.duels === 'object') d.duels = s.duels;
    if (s.lastMission === 'course' || s.lastMission === 'duel') d.lastMission = s.lastMission;
    if (typeof s.lastOpponent === 'string') d.lastOpponent = s.lastOpponent;
  } catch {
    /* 読めないセーブは初期値で始める */
  }
  return d;
}

class SaveStore {
  data: SaveData;
  constructor() {
    let raw: string | null = null;
    try { raw = localStorage.getItem(KEY); } catch { /* プライベートモードなど */ }
    this.data = parseSave(raw);
  }
  commit() {
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* 保存できなくても遊べる */ }
  }
  reset() {
    const settings = this.data.settings;
    this.data = { ...defaultSave(), settings };
    this.commit();
  }
  buyPart(id: string): boolean {
    const p = partById(id);
    if (this.data.owned.includes(id) || this.data.credits < p.price) return false;
    this.data.credits -= p.price;
    this.data.owned.push(id);
    this.commit();
    return true;
  }
  buySupply(id: SupplyId): boolean {
    const s = SUPPLIES.find((x) => x.id === id)!;
    if (this.data.supplies[id] >= s.max || this.data.credits < s.price) return false;
    this.data.credits -= s.price;
    this.data.supplies[id] += 1;
    this.commit();
    return true;
  }
}

export const save = new SaveStore();
