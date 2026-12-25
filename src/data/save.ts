import { LEVELS, OPS, PLANES, type LevelId, type OpId } from './fleet';
import { DEFAULT_LOADOUT, findPart, levelOf, MAX_LEVEL, modsOf, PARTS, SLOTS, partById, upgradeCost, type Levels, type Loadout, type PartDef } from './parts';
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
  /** スマホの操作。ボタンの大きさと濃さの倍率、操縦桿を触れた所に出すか、左右を入れ替えるか */
  padSize: number;
  padAlpha: number;
  stickFloat: boolean;
  lefty: boolean;
  /** 買っていないパーツも全部使える(試し撃ち用) */
  unlockAll: boolean;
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

export interface RunRecord {
  best: number;
  kills: number;
  tries: number;
}

/** 母艦戦の戦績。best は、母艦防衛では守りきったときの母艦の耐久(%)、敵艦強襲では沈めるまでの時間(秒) */
export interface FleetRecord {
  wins: number;
  tries: number;
  best: number | null;
}

export type Mission = 'course' | 'duel' | 'gauntlet' | 'fleet';
export const MISSIONS: { id: Mission; name: string }[] = [{ id: 'duel', name: '空中戦' }, { id: 'gauntlet', name: '連戦' }, { id: 'fleet', name: '母艦戦' }, { id: 'course', name: 'コース飛行' }];

/** 戦績を分けて残すための名前。2機以上は、数ごとに別の記録にする */
export const duelKey = (id: string, n: number) => (n > 1 ? `${id}*${n}` : id);
/** 母艦戦の戦績は、作戦、空域、難しさごとに分ける */
export const fleetKey = (op: OpId, stage: string, level: number) => `${op}:${stage}:${level}`;

export interface SaveData {
  version: 2;
  credits: number;
  owned: string[];
  /** いま選んでいる機体の装備。planes[plane] と同じもの(片方を書き換えれば、もう片方も変わる) */
  loadout: Loadout;
  /** 3機ぶんの装備と、いま選んでいる機体(0〜2)。母艦戦では3機とも使い、ほかの任務では選んでいる1機で飛ぶ */
  planes: Loadout[];
  plane: number;
  /** ULT ごとに、最後に選んだ改造 */
  mods: Record<string, string>;
  /** 機体の形ごとのレベル。1 のものは書かない */
  levels: Levels;
  /** 「全パーツを試す」を入れる前の装備と改造、機体のレベル。切ったときに、ここへ戻す */
  kept: (Pick<SaveData, 'loadout' | 'mods'> & { planes?: Loadout[]; levels?: Levels }) | null;
  supplies: Record<SupplyId, number>;
  settings: Settings;
  records: Record<string, StageRecord>;
  lastStage: string;
  duels: Record<string, DuelRecord>;
  /** 連戦の記録。空域ごと */
  runs: Record<string, RunRecord>;
  lastMission: Mission;
  lastOpponent: string;
  /** 空中戦で、同時に戦う敵の数 */
  foeCount: number;
  /** 母艦戦: 選んだ作戦と難しさ、戦績(fleetKey ごと) */
  lastOp: OpId;
  fleetLevel: LevelId;
  fleets: Record<string, FleetRecord>;
  /** 最後に書き出した時刻(ミリ秒)。まだなら null */
  exported: number | null;
  /** 書き出しを勧め始める時刻。0 なら、すぐに勧める。書き出してから進んでいなければ null */
  remind: number | null;
}

const KEY = 'valkyrie-3d-v2';
/** 書き出しを勧めるまでの間 */
const WEEK = 7 * 86_400_000;

/** loadout と planes[plane] を、同じ1つのものにする */
function share(d: SaveData) {
  d.planes[d.plane] = d.loadout;
  return d;
}

/** 指で触る機器か */
export const TOUCH = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
const QUALITIES: Quality[] = ['low', 'mid', 'high'];

export const defaultSave = (): SaveData => share({
  version: 2,
  credits: 1500,
  owned: PARTS.filter((p) => p.price === 0).map((p) => p.id),
  loadout: { ...DEFAULT_LOADOUT },
  planes: PLANES.map(() => ({ ...DEFAULT_LOADOUT })),
  plane: 0,
  mods: {},
  levels: {},
  kept: null,
  supplies: { smoke: 2, booster: 1 },
  settings: { assist: true, invertPitch: false, sensitivity: 1, bank: 35, aimAssist: 1, aimSens: 0.4, mouse: true, mouseSens: 1, quality: TOUCH ? 'low' : 'high', fov: 62, tilt: 0.3, speedFx: 0.8, master: 0.7, engine: 0.7, effects: 0.8, padSize: 1, padAlpha: 0.8, stickFloat: true, lefty: false, unlockAll: false },
  records: {},
  lastStage: 'archipelago',
  duels: {},
  runs: {},
  lastMission: 'duel',
  lastOpponent: 'lark',
  foeCount: 1,
  lastOp: 'guard',
  fleetLevel: 1,
  fleets: {},
  exported: null,
  remind: null,
});

const BODIES = PARTS.filter((p) => p.slot === 'body');
/** 機体のレベル。持っている(または全部使える)機体の、2〜5だけを拾う */
const readLevels = (from: unknown, ok: (id: string) => boolean): Levels => {
  const out: Levels = {};
  for (const { id } of BODIES) {
    const n = (from as Levels | undefined)?.[id];
    if (typeof n === 'number' && Number.isInteger(n) && n > 1 && ok(id)) out[id] = Math.min(MAX_LEVEL, n);
  }
  return out;
};

/** 戦績の表。数が入っているところだけを拾い、足りないところは shape の値で埋める */
function readTable<T extends object>(from: unknown, shape: T) {
  const out: Record<string, T> = {};
  if (from && typeof from === 'object') for (const [id, r] of Object.entries(from)) {
    if (r && typeof r === 'object') out[id] = { ...shape, ...Object.fromEntries(Object.keys(shape).map((k) => [k, r[k]]).filter(([, v]) => typeof v === 'number')) };
  }
  return out;
}

/** 別の装備に差し替えた、古い id と新しい id。買った人の持ち物と選んだものを、そのまま引き継ぐ */
const RENAMED: [string, string][] = [['stealth-mend', 'stealth-swift']];

/** 壊れた・古いセーブでも起動できるよう、知っている項目だけを拾う */
export function parseSave(raw: string | null): SaveData {
  const d = defaultSave();
  if (!raw) return d;
  for (const [old, now] of RENAMED) raw = raw.replaceAll(`"${old}"`, `"${now}"`);
  try {
    const s = JSON.parse(raw) as Partial<SaveData>;
    if (typeof s.credits === 'number' && Number.isFinite(s.credits)) d.credits = Math.max(0, Math.floor(s.credits));
    if (Array.isArray(s.owned)) d.owned = [...new Set([...d.owned, ...s.owned.filter((id) => PARTS.some((p) => p.id === id))])];
    for (const { id, max } of SUPPLIES) {
      const n = s.supplies?.[id];
      if (typeof n === 'number' && Number.isFinite(n)) d.supplies[id] = Math.min(max, Math.max(0, Math.floor(n)));
    }
    if (s.settings) {
      for (const k of Object.keys(d.settings) as (keyof Settings)[]) {
        if (typeof s.settings[k] === typeof d.settings[k]) (d.settings as unknown as Record<string, unknown>)[k] = s.settings[k];
      }
      if (!QUALITIES.includes(d.settings.quality)) d.settings.quality = defaultSave().settings.quality;
    }
    // 装備は、持っているもの(または全部使える設定)だけを引き継ぐ
    const read = (from: Partial<Pick<SaveData, 'loadout' | 'mods'>>, all: boolean) => {
      const loadout = { ...DEFAULT_LOADOUT }, mods: Record<string, string> = {};
      const usable = (id: unknown, slot: string): id is string => typeof id === 'string' && findPart(id)?.slot === slot && (all || d.owned.includes(id));
      for (const { id } of SLOTS) if (usable(from.loadout?.[id], id)) loadout[id] = from.loadout![id];
      for (const [ult, mod] of Object.entries(from.mods ?? {})) if (usable(mod, 'mod') && partById(mod).of === ult) mods[ult] = mod;
      // 同じ ULT に違う改造を付けた機体があるので、機体ごとの記録を先に見る
      const own = from.loadout?.mod;
      loadout.mod = usable(own, 'mod') && partById(own).of === loadout.ult ? own : mods[loadout.ult] ?? modsOf(loadout.ult)[0].id;
      return { loadout, mods };
    };
    /** 3機ぶん。前の版のセーブには無いので、選んでいた装備を3機とも付けておく */
    const three = (from: { planes?: unknown; mods?: Record<string, string> }, main: Loadout, all: boolean) =>
      PLANES.map((_, i) => (Array.isArray(from.planes) && from.planes[i] ? read({ loadout: from.planes[i], mods: from.mods }, all).loadout : { ...main }));
    Object.assign(d, read(s, d.settings.unlockAll));
    if ([0, 1, 2].includes(s.plane!)) d.plane = s.plane!;
    d.planes = three(s, d.loadout, d.settings.unlockAll);
    share(d);
    const own = (id: string) => d.owned.includes(id);
    d.levels = readLevels(s.levels, (id) => d.settings.unlockAll || own(id));
    if (d.settings.unlockAll && s.kept) {
      const was = read(s.kept, false);
      d.kept = { ...was, planes: three(s.kept, was.loadout, false), levels: readLevels(s.kept.levels, own) };
    }
    d.records = readTable(s.records, { bestTime: null, sorties: 0, topSpeed: 0 });
    // 版2でコースと機体性能が変わったので、以前のタイムとは比べられない
    if (s.version !== 2) for (const r of Object.values(d.records)) r.bestTime = null;
    if (typeof s.lastStage === 'string') d.lastStage = s.lastStage;
    d.duels = readTable(s.duels, { wins: 0, losses: 0, bestTime: null });
    d.runs = readTable(s.runs, { best: 0, kills: 0, tries: 0 });
    if (MISSIONS.some((m) => m.id === s.lastMission)) d.lastMission = s.lastMission!;
    if (typeof s.lastOpponent === 'string') d.lastOpponent = s.lastOpponent;
    if ([1, 2, 3].includes(s.foeCount!)) d.foeCount = s.foeCount!;
    if (OPS.some((o) => o.id === s.lastOp)) d.lastOp = s.lastOp!;
    if (LEVELS.some((l) => l.id === s.fleetLevel)) d.fleetLevel = s.fleetLevel!;
    d.fleets = readTable(s.fleets, { wins: 0, tries: 0, best: null });
    for (const k of ['exported', 'remind'] as const) if (typeof s[k] === 'number') d[k] = s[k];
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
  /** 別のセーブに入れ替える */
  swap(next: SaveData) {
    this.data = next;
    this.commit();
  }
  reset() {
    this.swap({ ...defaultSave(), settings: this.data.settings });
  }
  /** 進んだときに呼ぶ。書き出したあと、はじめて進んだ日の7日後から、書き出しを勧める。大きく進んだなら、すぐに勧める */
  private advance(big = false) {
    this.data.remind = big ? 0 : (this.data.remind ?? Date.now() + WEEK);
  }
  /** 書き出しを勧めるときか */
  get due() {
    const { remind } = this.data;
    return remind !== null && Date.now() >= remind;
  }
  /** 書き出した */
  exported() {
    this.data.exported = Date.now();
    this.data.remind = null;
    this.commit();
  }
  /** 書き出しを勧められて、「あとで」を選んだ */
  later() {
    this.data.remind = Date.now() + WEEK;
    this.commit();
  }
  /** 出撃の報酬を受け取る */
  earn(credits: number) {
    if (credits > 0) {
      this.data.credits += credits;
      this.advance();
    }
    this.commit();
  }
  /** 使えるか。買ったものか、全部使える設定なら true */
  owns(id: string) {
    return this.data.settings.unlockAll || this.data.owned.includes(id);
  }
  /** 装備する。ULT を替えると、その ULT で最後に選んだ改造も一緒に付く */
  equip(p: PartDef) {
    if (!this.owns(p.id) || (p.of && !this.owns(p.of))) return false;
    const { loadout, mods } = this.data;
    loadout[p.slot] = p.id;
    if (p.slot === 'mod') {
      loadout.ult = p.of!;
      mods[p.of!] = p.id;
    } else if (p.slot === 'ult') {
      const last = mods[p.id];
      loadout.mod = last && this.owns(last) ? last : modsOf(p.id)[0].id;
    }
    this.commit();
    return true;
  }
  /** 乗る機体を選ぶ。以後、装備の付け替えは、この機体に効く */
  choosePlane(i: number) {
    const d = this.data;
    d.plane = i;
    d.loadout = d.planes[i];
    this.commit();
  }
  /** 「全パーツを試す」の切り替え。切ると、買っていない装備だけが、入れる前のものに戻る。機体のレベルも、入れる前に戻る */
  tryAll(on: boolean) {
    const d = this.data, { mods } = d;
    if (on && !d.settings.unlockAll) d.kept = { loadout: { ...d.loadout }, mods: { ...mods }, planes: d.planes.map((l) => ({ ...l })), levels: { ...d.levels } };
    d.settings.unlockAll = on;
    if (!on) {
      const was: NonNullable<SaveData['kept']> = d.kept ?? { loadout: DEFAULT_LOADOUT, mods: {} };
      d.levels = { ...was.levels };
      for (const [ult, mod] of Object.entries(mods)) if (!this.owns(mod)) {
        if (was.mods[ult]) mods[ult] = was.mods[ult];
        else delete mods[ult];
      }
      d.planes.forEach((l, i) => {
        const old = was.planes?.[i] ?? was.loadout;
        for (const { id } of SLOTS) if (!this.owns(l[id])) l[id] = this.owns(old[id]) ? old[id] : DEFAULT_LOADOUT[id];
        if (this.owns(l.mod) && partById(l.mod).of === l.ult) return;
        l.mod = this.owns(old.mod) && partById(old.mod).of === l.ult ? old.mod : mods[l.ult] ?? modsOf(l.ult)[0].id;
      });
      d.kept = null;
    }
    this.commit();
  }
  buyPart(id: string): boolean {
    const p = partById(id);
    // 改造は、その ULT を買ってから
    if (this.data.owned.includes(id) || this.data.credits < p.price || (p.of && !this.data.owned.includes(p.of))) return false;
    this.data.credits -= p.price;
    this.data.owned.push(id);
    this.advance();
    this.commit();
    return true;
  }
  /** 機体のレベル */
  levelOf(body: string) {
    return levelOf(this.data.levels, body);
  }
  /** いまのレベルから to まで上げる値段。間のレベルのぶんも足す */
  raiseCost(body: string, to: number) {
    let sum = 0;
    for (let n = this.levelOf(body); n < to; n++) sum += upgradeCost(partById(body), n);
    return sum;
  }
  /** 機体のレベルを to まで上げる。「全パーツを試す」の間は、ただで、下げることもできる */
  raise(body: string, to: number): boolean {
    const d = this.data, free = d.settings.unlockAll, cost = free ? 0 : this.raiseCost(body, to);
    if (!Number.isInteger(to) || to < 1 || to > MAX_LEVEL || to === this.levelOf(body)) return false;
    if (!free && (to < this.levelOf(body) || !d.owned.includes(body) || d.credits < cost)) return false;
    d.credits -= cost;
    if (to > 1) d.levels[body] = to;
    else delete d.levels[body];
    if (!free) this.advance(true);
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
