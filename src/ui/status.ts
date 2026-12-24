import { Vector3 } from 'three';
import type { Duel } from '../sim/duel';

/** ULT の見せ方。計器(PC)と丸いボタン(スマホ)が、同じ基準で描く */
export interface UltView {
  /** wait: たまるのを待つ  far: たまったが、敵に届かない  ready: 押しどき  busy: 溜め中か発動中 */
  state: 'wait' | 'far' | 'ready' | 'busy';
  /** 輪や帯の長さ 0..1。ふだんはたまり具合、溜め中は進み、発動中は残り */
  k: number;
  /** 発動中の残り秒数。数えるものがなければ 0 */
  left: number;
  /** 名前に添える文字 */
  note: string;
}

export function ultView(d: Duel): UltView {
  const u = d.ult;
  if (u.phase === 'charge') return { state: 'busy', k: u.t / u.spec.charge, left: 0, note: '溜め' };
  // 麻痺網は、広がる輪が敵に届いてから、効いている時間を数える
  if (u.wave && !u.hit) return { state: 'busy', k: u.wave.r / u.wave.max, left: 0, note: '発動' };
  // 結界は残りの回数、血の昂りは威力の倍率のほうが、秒数より大事なので、名前の代わりに出す。秒数は輪で分かる
  const mark = u.spec.kind === 'shield' ? `あと${u.uses}回` : u.spec.size > 1 && u.spec.kind === 'leech' ? `威力×${d.player.power.toFixed(1)}` : '';
  if (u.phase && mark) return { state: 'busy', k: u.remain, left: 0, note: mark };
  if (u.phase) return { state: u.ready ? 'ready' : 'busy', k: u.remain, left: Math.ceil(u.left), note: 'もう一度' };
  if (!u.ready || !d.active || d.outcome) return { state: 'wait', k: u.gauge, left: 0, note: 'ULT' };
  // 母艦戦では、次の敵が来るまで、使う相手がいないことがある
  if (!d.enemy.alive) return { state: 'wait', k: 1, left: 0, note: 'ULT' };
  const near = u.reaches(d.enemy.craft.pos.distanceTo(d.player.craft.pos));
  return { state: near ? 'ready' : 'far', k: 1, left: 0, note: near ? 'ULT' : '遠い' };
}

const to = new Vector3();

/** いまミサイルを撃った場合の間合い。撃てない、または撃っても無駄なら null */
export function missileCue(d: Duel): Duel['zone'] | null {
  const me = d.player, c = me.craft;
  if (me.lock < 1 || !me.missiles || !d.enemy.alive || d.enemy.hidden) return null;
  // 手綱は捕捉がいらないぶん、敵が前にいるときだけを撃ちどきとする
  if (me.missile.guide === 'nose' && to.subVectors(d.enemy.craft.pos, c.pos).normalize().dot(c.fwd) < 0.6) return null;
  return d.zone;
}
