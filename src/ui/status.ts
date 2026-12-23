import type { Duel } from '../sim/duel';

/** ULT の見せ方。計器(PC)と丸いボタン(スマホ)が、同じ基準で描く */
export interface UltView {
  /** wait: たまるのを待つ  far: たまったが、敵に届かない  ready: 押しどき  busy: 溜め中か発動中 */
  state: 'wait' | 'far' | 'ready' | 'busy';
  /** 輪や帯の長さ 0..1。ふだんはたまり具合、溜め中は進み、発動中は残り */
  k: number;
  /** 名前に添える文字。発動中は残りの秒数 */
  note: string;
}

export function ultView(d: Duel): UltView {
  const u = d.ult;
  if (u.phase === 'charge') return { state: 'busy', k: u.t / u.spec.charge, note: '溜め' };
  if (u.phase) return u.ready ? { state: 'ready', k: u.remain, note: 'もう一度' } : { state: 'busy', k: u.remain, note: String(Math.ceil(u.left)) };
  if (!u.ready || !d.active || d.outcome) return { state: 'wait', k: u.gauge, note: 'ULT' };
  return u.reaches(d.enemy.craft.pos.distanceTo(d.player.craft.pos)) ? { state: 'ready', k: 1, note: 'ULT' } : { state: 'far', k: 1, note: '遠い' };
}

/** いまミサイルを撃った場合の間合い。撃てない、または撃っても無駄なら null */
export function missileCue(d: Duel): Duel['zone'] | null {
  const me = d.player, c = me.craft;
  if (me.lock < 1 || !me.missiles || !d.enemy.alive) return null;
  // 手綱は捕捉がいらないぶん、敵が前にいるときだけを撃ちどきとする
  if (me.missile.guide === 'nose' && d.enemy.craft.pos.clone().sub(c.pos).normalize().dot(c.fwd) < 0.6) return null;
  return d.zone;
}
