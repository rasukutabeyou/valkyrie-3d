import { Vector3, type PerspectiveCamera } from 'three';
import type { Battle } from '../sim/battle';
import type { Duel } from '../sim/duel';
import type { Foe } from '../sim/foe';
import { Torpedo } from '../sim/gear';
import { inbound } from '../sim/seat';
import type { FlightSession } from '../sim/session';
import { Striker } from '../sim/striker';
import { rowOf } from './climate';
import { ASIDE, DIM, face, HEAT, INK, MAIN, MARK, WARN, type Paint, type View } from './paint';

const OWN = new Vector3(0, 0, 0);
/** 船の名前を出す高さ(m)。艦橋の上 */
const MAST = 130;
/** この秒数を切ったら、着弾の近い対艦ミサイルとして赤くする */
const SOON = 8;

export const meters = (d: number) => (d >= 1000 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d / 10) * 10} m`);
const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const etaOf = (x: Foe) => (x.gear instanceof Torpedo ? x.gear.eta : 99);

/** 母艦戦の計器。勝つ条件の進み、母艦の耐久、3機の状態、船と対艦ミサイルの目印を描く */
export class BattleHud {
  /** 母艦が撃たれて光っている残り秒数 */
  private hurtT = 0;
  private readonly v = new Vector3();

  constructor(private readonly p: Paint) {}

  tick(dt: number) {
    this.hurtT -= dt;
  }
  hurt() {
    this.hurtT = 0.8;
  }

  /** 左上のまとまり。機体の耐久の帯を描く高さを返す */
  head(s: FlightSession, b: Battle, o: View) {
    const { p } = this, { u, tx, ty } = o, tight = o.small && o.touch, guard = b.op === 'guard', bridge = b.target?.parts.find((x) => x.def.role === 'bridge');
    // --- 勝つまでに残っているもの ---
    const size = (tight ? 27 : 34) * u, y1 = tight ? ty : ty + 31 * u, vx = tight ? tx + 38 * u : tx;
    const what = guard ? '残り' : b.guns ? '砲台' : '艦橋', value = guard ? clock(b.left) : b.guns ? `残り${b.guns}` : '';
    if (tight) p.text(what, tx, ty, 15 * u, 'left', DIM);
    else p.text(guard ? '母艦を守る 残り時間' : `${what}を壊す`, tx, ty, 19 * u, 'left', MAIN);
    p.text(value, vx, y1, guard ? size : size * 0.82, 'left', guard && b.left < 30 ? MARK : MAIN, 700);
    if (!guard && !b.guns && bridge) p.bar(vx, y1 - 4 * u, (tight ? 88 : 118) * u, 9 * u, bridge.fighter.hp / bridge.fighter.maxHp, MARK);

    // --- 母艦の耐久。撃たれた瞬間は赤く光る ---
    const y2 = ty + (tight ? 25 : 60) * u, low = b.hp < 0.35, lit = this.hurtT > 0 && Math.floor(this.hurtT * 10) % 2 === 1, c = low || this.hurtT > 0 ? WARN : MAIN;
    p.text('母艦', tx, y2 + 4 * u, 15 * u, 'left', low ? WARN : DIM);
    p.bar(tx + 36 * u, y2, 118 * u, 8 * u, b.hp, lit ? '#ffffff' : c);
    p.text(`${Math.ceil(b.hp * 100)}%`, tx + 162 * u, y2 + 4 * u, 17 * u, 'left', c);

    // --- 3機の状態 ---
    // 空域の環境の帯が入るときは、そのぶん下げる
    const env = rowOf(s.climate, u), aside = o.wide && o.lefty, box = (tight ? 21 : 25) * u, gap = 4 * u, cx = aside ? tx + ASIDE * u : tight && !o.wide ? tx + 138 * u : tx + (tight ? 36 * u : 0), cy = tight ? (o.wide && !aside ? ty + 67 * u + env : ty) : ty + 113 * u + env;
    b.planes.forEach((x, i) => this.chip(cx + i * (box + gap), cy, box, `${x.repair > 0 ? Math.ceil(x.repair) : i + 1}`, x.repair > 0 ? 'wait' : i === b.at && s.phase !== 'crashed' && s.phase !== 'aboard' ? 'on' : ''));
    // 傷ついているときは、母艦へ戻って乗り換えられることを目立たせる(スマホではボタンが受け持つ)
    if (!o.touch && s.canReturn) {
      const me = s.duel!.player, hurt = me.hp < me.maxHp * 0.45;
      p.text('母艦へ戻って乗り換え   [Enter]', cx + 3 * (box + gap) + 8 * u, cy, 16 * u, 'left', hurt ? MARK : DIM);
    }
    return y2 + (tight ? 18 : 22) * u;
  }

  /** 機体の札1つ。on: 乗っている  wait: 修理中(数字は残り秒) */
  private chip(x: number, y: number, size: number, text: string, state: 'on' | 'wait' | '') {
    const g = this.p.g, c = state === 'wait' ? 'rgba(236,255,244,.5)' : MAIN;
    g.fillStyle = state === 'on' ? MAIN : 'rgba(8,20,28,.5)';
    g.fillRect(x, y - size / 2, size, size);
    g.strokeStyle = c;
    g.lineWidth = 1.4;
    g.strokeRect(x + 0.7, y - size / 2 + 0.7, size - 1.4, size - 1.4);
    g.font = face(state === 'wait' ? 600 : 700, size * (state === 'wait' ? 0.66 : 0.8));
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = state === 'on' ? INK : c;
    g.fillText(text, x + size / 2, y + size * 0.05);
  }

  /** レーダーに、両軍の船を描く。hd は自機の向き */
  radar(b: Battle, plot: (p: Vector3) => { x: number; y: number }, hd: number, u: number) {
    const g = this.p.g;
    for (const [at, heading, c] of [[OWN, 0, MAIN], ...(b.target ? [[b.target.pos, b.target.heading, WARN]] : [])] as [Vector3, number, string][]) {
      const p = plot(at);
      g.save();
      g.translate(p.x, p.y);
      g.rotate(heading - hd);
      g.beginPath();
      g.moveTo(0, -9 * u);
      g.lineTo(3 * u, -4 * u);
      g.lineTo(3 * u, 8 * u);
      g.lineTo(-3 * u, 8 * u);
      g.lineTo(-3 * u, -4 * u);
      g.closePath();
      g.fillStyle = 'rgba(8,20,28,.6)';
      g.fill();
      g.strokeStyle = c;
      g.lineWidth = 1.6;
      g.stroke();
      g.restore();
    }
  }

  /** 遠くの船の名前と距離。近くでは、見れば分かるので出さない。敵艦の部位を狙っているときも、枠の文字と重なるので出さない */
  ships(s: FlightSession, b: Battle, cam: PerspectiveCamera, o: View) {
    const { p } = this, { focus } = s.duel!, aiming = focus.alive && !!focus.gear && !(focus.gear instanceof Torpedo);
    for (const [at, name, near, c] of [[OWN, '母艦', 1100, MAIN], ...(b.target ? [[b.target.pos, '敵艦', 2300, WARN]] : [])] as [Vector3, string, number, string][]) {
      const dist = Math.hypot(at.x - s.viewPos.x, at.z - s.viewPos.z);
      if (dist < near || (aiming && at !== OWN)) continue;
      const q = p.project(this.v.set(at.x, MAST, at.z), cam);
      if (q.behind || q.x < 20 || q.x > p.w - 20 || q.y < 60 || q.y > p.h - 30) continue;
      p.text(`${name} ${meters(dist)}`, q.x, q.y - 16 * o.u, 15 * o.u, 'center', c);
      p.line([q.x, q.y - 6 * o.u, q.x, q.y], c, 1.4);
    }
  }

  /** 狙っていない対艦ミサイルの印。ひし形と、着弾までの秒数 */
  torpedoes(d: Duel, cam: PerspectiveCamera, o: View) {
    const { p } = this, { u } = o, main = p.project(d.enemy.viewPos, cam);
    let arrows = 0;
    for (const x of inbound(d)) {
      if (x === d.focus) continue;
      const q = p.project(x.fighter.viewPos, cam), eta = etaOf(x), left = `${Math.ceil(eta)}秒`;
      if (q.behind || q.x < 20 || q.x > p.w - 20 || q.y < 30 || q.y > p.h - 30) {
        // 矢印が増えすぎないよう、早いものから2つまで
        if (arrows++ < 2) p.arrow(q, left, WARN, u * 0.85, 0.3);
        continue;
      }
      const r = 10 * u;
      p.line([q.x, q.y - r, q.x + r, q.y, q.x + r, q.y, q.x, q.y + r, q.x, q.y + r, q.x - r, q.y, q.x - r, q.y, q.x, q.y - r], WARN, 1.8);
      // 狙っているものの近くでは、文字が重なるので、印だけにする
      if (main.behind || Math.abs(main.x - q.x) > 60 * u || Math.abs(main.y - q.y) > 46 * u) p.text(left, q.x, q.y + r + 11 * u, 15 * u, 'center', WARN, 700);
    }
  }

  /** 対艦ミサイルの警告。出したら true */
  alarm(d: Duel, y: number, o: View, blink: boolean) {
    const [x, ...rest] = inbound(d);
    if (!x || d.outcome) return false;
    const eta = etaOf(x), soon = eta < SOON, small = o.small && !o.wide;
    const text = `${x.def.name}${rest.length ? ` ×${rest.length + 1}` : ''} 着弾まで${Math.ceil(eta)}秒`;
    this.p.tag(text, this.p.w / 2, y, (small ? 19 : 21) * o.u, soon && blink ? MAIN : soon ? WARN : HEAT);
    return true;
  }

  /** 敵がいない間は、次の波までの余裕を知らせる。機体を交代するかどうかの目安になる */
  calm(b: Battle, y: number, o: View) {
    const t = b.lull;
    if (t !== null && !b.outcome) this.p.tag(`次の攻撃機まで${Math.ceil(t)}秒`, this.p.w / 2, y, 19 * o.u, MAIN);
  }

  /** 狙っている敵の枠に添える言葉。機体なら名前と距離、対艦ミサイルなら着弾までの秒数 */
  label(x: Foe, dist: number) {
    return x.gear instanceof Torpedo ? `${x.def.name} ${Math.ceil(x.gear.eta)}秒` : x.def.role === 'strike' ? toneOf(x).name + (dueOf(x) < SHOW ? '' : ` ${meters(dist)}`) : `${x.def.name} ${meters(dist)}`;
  }

  /** 旋回射撃の動きを、対空砲に読まれた度合い。照準のすぐ下に出す */
  reading(s: FlightSession, o: View, blink: boolean) {
    // 縦向きのスマホでは、席のボタンの反対側へ寄せる
    const { p } = this, { u } = o, g = s.gunner!, x = o.nose.x + (o.small && !o.wide ? (o.lefty ? 70 : -70) : 0);
    if (g.read < 0.05) return;
    const W = 120 * u, y1 = o.nose.y + (o.small ? 82 : 104) * u, hot = g.read > 0.6, c = hot ? WARN : g.read > 0.35 ? HEAT : MAIN;
    p.bar(x - W / 2, y1, W, 5 * u, g.read, c);
    if (!hot) p.text('動きを読まれる', x, y1 + 15 * u, 14 * u, 'center', DIM);
    else if (g.shedIn <= 0) p.tag(o.touch ? 'ロールで外す' : 'ロールで外す [Q / E]', x, y1 + 20 * u, 18 * u, blink ? MARK : MAIN);
  }

  /** 着ける席と、操縦へ戻るためのキー(PC だけ。スマホではボタンが受け持つ) */
  key(s: FlightSession, y: number, o: View, blink: boolean) {
    const { offer, seat } = s;
    if (offer === 'turret') this.p.tag('迎撃砲座へ [G]', this.p.w / 2, y, 22 * o.u, blink ? MARK : MAIN);
    else if (offer || seat) this.p.text(offer ? '旋回射撃へ [G]' : '操縦へ戻る [G]', this.p.w / 2, y, 18 * o.u, 'center', MAIN);
  }
}

/** 攻撃機が対艦ミサイルを放つまでの秒数。これより近づいたら、距離の代わりに見せる */
const SHOW = 16;
const dueOf = (x: Foe) => (x.pilot instanceof Striker ? x.pilot.due : Infinity);
/** 狙っていない敵の、印の色と添える名前。攻撃機は、戦闘機より先に止めたいので目立たせる。timed は、名前に秒数が入っているか */
export const toneOf = (x: Foe): { color: string; name: string; timed: boolean } => {
  if (x.def.role !== 'strike') return { color: DIM, name: '', timed: false };
  if (x.leaving) return { color: DIM, name: '撤退中', timed: false };
  const due = dueOf(x), timed = due < SHOW;
  return { color: due < 6 ? WARN : HEAT, name: timed ? `${x.def.rank} 発射まで${Math.ceil(due)}秒` : x.def.rank, timed };
};
