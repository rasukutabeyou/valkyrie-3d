/** 母艦戦の画面に出す文と数字。画面(DOM)を使わないので、テストできる */
import { LEVELS, opById, OPS, PLANES, type OpId } from '../data/fleet';
import { DEFAULT_LOADOUT, SLOTS, type Loadout } from '../data/parts';
import { fleetKey, type FleetRecord } from '../data/save';
import { STAGES } from '../data/stages';
import type { FleetResult } from '../sim/session';
import { fmtTime } from './format';

/** 「母艦防衛(激戦)」 */
export const opTitle = (op: OpId, level: number) => `${opById(op).name}(${LEVELS.find((l) => l.id === level)?.name ?? ''})`;

/** 自己ベスト。母艦防衛では守りきったときの母艦の耐久、敵艦強襲では沈めるまでの時間。まだなければ null */
export const bestText = (op: OpId, best: number | null | undefined) => (typeof best !== 'number' ? null : op === 'guard' ? `${Math.ceil(best)}%` : fmtTime(best));

/** 勝敗の見出しと、その色 */
export function verdictOf(f: FleetResult): [text: string, tone: 'good' | 'bad' | ''] {
  if (f.won) return [f.op === 'guard' ? '母艦を守りきった' : '敵艦を沈めた', 'good'];
  return f.ship > 0 ? ['作戦を中止', ''] : ['母艦が沈んだ', 'bad'];
}

/** 記録の一覧。挑んだことのあるものだけを、作戦、空域、難しさの順に並べる */
export const fleetRows = (fleets: Record<string, FleetRecord>) =>
  OPS.flatMap((op) => STAGES.flatMap((s) => LEVELS.map((l) => ({ title: opTitle(op.id, l.id), stage: s.name, op: op.id, r: fleets[fleetKey(op.id, s.id, l.id)] })))).filter((x) => x.r?.tries > 0);

/** 3機の装備について、出撃の前に気づいてほしいこと。塗装の違いは数えない。なければ null */
export function gearNote(planes: Loadout[]): string | null {
  const kit = (l: Loadout) => [...SLOTS.filter((s) => s.id !== 'livery').map((s) => l[s.id]), l.mod].join();
  const plain = PLANES.filter((_, i) => kit(planes[i]) === kit(DEFAULT_LOADOUT));
  if (plain.length) return `${plain.length < 3 ? `${plain.join('と')}は、` : 'いまは、3機とも'}標準の装備のままです。`;
  return new Set(planes.map(kit)).size === 1 ? 'いまは、3機とも同じ装備です。違う装備にしておくと、戦況に合わせて選べます。' : null;
}

/** 乗り換えの板。直るまでの秒(切り上げ。0 なら出られる)と、3機とも修理中のときに、いちばん早く直る機体(そうでなければ -1) */
export function repairView(repair: number[]) {
  const left = repair.map((t) => Math.max(0, Math.ceil(t)));
  return { left, first: left.every(Boolean) ? repair.indexOf(Math.min(...repair)) : -1 };
}
