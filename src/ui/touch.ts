import type { Input } from '../app/input';
import { soft } from '../app/keyaxis';
import { save } from '../data/save';
import type { Duel } from '../sim/duel';
import { DODGE } from '../sim/fighter';
import { clamp } from '../sim/noise';
import type { FlightSession } from '../sim/session';
import { h } from './dom';
import { icon, type IconId } from './icons';
import { BASE, padView, type UltName } from './pads';
import { missileCue, ultView } from './status';
import { Buttons, Stick } from './thumbs';

const LINE = '#e6fff0', MARK = '#ffd21f', HEAT = '#ff9d3c', WARN = '#ff6a4a';
/** 輪を書き直す細かさ */
const round = (v: number) => Math.round(v * 50) / 50;

/** スマホの操作。片方の親指は操縦桿、もう片方は中心のボタンのまわり。空中戦なら、ULT を渡す */
export function touchControls(input: Input, ult: UltName | null) {
  const view = padView(ult), { el, keys, key, geo, ways, seat } = view;
  const tool = (id: IconId, label: string, a: 'view' | 'pause') => {
    const b = h('button', { attrs: { 'aria-label': label } }, icon(id));
    b.addEventListener('pointerdown', () => input.press(a));
    return b;
  };
  // 母艦戦で、母艦の近くにいるときだけ出す
  const swap = h('button', { class: 'swap', text: '交代', attrs: { 'aria-label': '母艦へ戻って乗り換える', hidden: '' } });
  swap.addEventListener('pointerdown', () => input.press('return'));
  // 母艦戦の、砲手の席。着けるときと、着いている間だけ出す
  seat.addEventListener('pointerdown', () => input.press('seat'));
  el.append(h('div', { class: 'top' }, swap, tool('view', '視点を切り替える', 'view'), tool('menu', '一時停止', 'pause')));

  /** いまの空中戦。滑らせてミサイルに乗ったとき、撃てるかを見る */
  let duel: Duel | null = null;
  const tap = (id: string, slid: boolean) => {
    const me = duel?.player;
    if (id === 'missile' && (!slid || (me && me.lock >= 1 && me.missiles > 0 && me.missileCd <= 0))) input.fireMissile();
    else if (id === 'ult') input.fireUlt();
    else if (id === 'flare') input.dropFlare();
    // ロールは、操縦桿を倒している側へ回る
    else if (id === 'roll') input.roll(input.touch.x < 0 ? -1 : 1);
    else if (id === 'rollL' || id === 'rollR') input.roll(id === 'rollL' ? -1 : 1);
    else if (id === 'smoke') input.press('smoke');
    else if (id === 'refill') input.press('booster');
  };
  const buttons = new Buttons(tap), stick = new Stick();

  const press = () => {
    const on = buttons.touched;
    for (const k of keys) {
      k.on(on.has(k.id));
      if (k.hold) input.touch[k.hold] = on.has(k.id);
    }
    const hub = on.has(keys[0].id);
    for (const p of ways) p.classList.toggle('on', hub && on.has(p.dataset.to!));
  };
  const steer = () => {
    const held = stick.id !== null, m = BASE.edge * geo.scale, tilt = Math.hypot(stick.x, stick.y);
    const x = held ? clamp(stick.cx, m, geo.w - m) : geo.home.x, y = held ? clamp(stick.cy, m, geo.h - m) : geo.home.y;
    view.stick.style.transform = `translate(${x}px, ${y}px)`;
    view.knob.style.transform = `translate(${stick.x * stick.reach}px, ${stick.y * stick.reach}px)`;
    view.lean.style.transform = `rotate(${Math.atan2(stick.y, stick.x)}rad)`;
    view.lean.style.opacity = `${tilt}`;
    view.stick.classList.toggle('on', held);
    view.stick.classList.toggle('full', tilt > 0.97);
    input.touch.x = soft(stick.x);
    input.touch.y = -soft(stick.y);
  };
  /** 押しているものを、すべて離す */
  const release = () => {
    buttons.clear();
    stick.clear();
    press();
    steer();
  };
  /** 画面の大きさか設定が変わっていたら、並べ直す */
  const layout = () => {
    if (!view.place()) return;
    buttons.pads = geo.pads;
    stick.reach = BASE.r * geo.scale;
    release();
  };

  /** 操縦桿をつかむ。つかめる所でなければ false */
  const grab = (id: number, x: number, y: number) => {
    const { w, h: H, home, lefty } = geo;
    if (stick.id !== null) return false;
    if (!save.data.settings.stickFloat) {
      if (Math.hypot(x - home.x, y - home.y) > stick.reach * 1.45) return false;
      stick.down(id, x, y, home);
      return true;
    }
    if ((lefty ? w - x : x) > w * 0.45 || y < H * 0.35) return false;
    // 画面の端では、反対側へも倒しきれるだけ中心をずらす
    const m = stick.reach - 8;
    stick.down(id, x, y, { x: clamp(x, m, w - m), y: Math.min(y, H - m) });
    return true;
  };
  // Safari は、画面の端から指を滑らせると前のページへ戻り、長押しでは拡大鏡を出す。触れた瞬間に断っておく
  el.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
  el.addEventListener('pointerdown', (e) => {
    if ((e.target as Element).closest('.top, .seat')) return;
    const { pointerId: id, clientX: x, clientY: y } = e;
    layout();
    if (buttons.down(id, x, y)) press();
    else if (grab(id, x, y)) steer();
    else return;
    el.setPointerCapture(id);
  });
  el.addEventListener('pointermove', (e) => {
    if (e.pointerId === stick.id) {
      stick.move(e.pointerId, e.clientX, e.clientY, save.data.settings.stickFloat);
      steer();
    } else {
      buttons.move(e.pointerId, e.clientX, e.clientY);
      press();
    }
  });
  const end = (e: PointerEvent) => {
    buttons.up(e.pointerId);
    stick.up(e.pointerId);
    press();
    steer();
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);

  let frame = 0, empty = false, shown = '';
  /** 席のボタン。着ける席があればその名前、着いていて行き先がなければ、操縦へ戻る */
  const offer = (s: FlightSession) => {
    const to = s.offer ?? (s.seat ? 'fly' : ''), now = `${to} ${s.seat ?? ''}`;
    if (now === shown) return;
    shown = now;
    seat.toggleAttribute('hidden', !to);
    seat.dataset.to = to;
    seat.firstElementChild!.replaceChildren(icon(to || 'fly'));
    seat.lastElementChild!.textContent = { turret: '迎撃砲座', orbit: '旋回射撃', fly: '操縦へ戻る', '': '' }[to];
    el.dataset.seat = s.seat ?? '';
  };
  /** 残り、熱、押しどきを、ボタンに映す。seen は、敵が画面に見えているか */
  const sync = (s: FlightSession, seen: boolean) => {
    // 向きを変えた直後は、切り欠きの値が遅れて決まることがあるので、ときどき測り直す
    if (innerWidth !== geo.w || innerHeight !== geo.h || ++frame % 60 === 0) layout();
    const c = s.craft;
    duel = s.duel;
    // 使い切ると、15%まで戻るまで効かない(sim/aircraft.ts)
    empty = c.ab <= 0 || (empty && c.ab <= 0.15);
    key.boost.level(round(c.ab));
    key.boost.tint(c.boosting ? HEAT : c.ab < 0.2 ? WARN : LINE);
    key.boost.state(empty ? 'off' : '');
    if (!duel) {
      key.smoke.count(s.supplies.smoke);
      key.smoke.state(s.supplies.smoke ? '' : 'off');
      key.refill.count(s.supplies.booster);
      key.refill.state(s.supplies.booster ? '' : 'off');
      return;
    }
    offer(s);
    swap.toggleAttribute('hidden', !s.canReturn);
    swap.classList.toggle('hot', duel.player.hp < duel.player.maxHp * 0.45);
    const me = duel.player, u = ultView(duel), blocked = me.sight !== me.gun || duel.ult.flying, shot = duel.incoming('player');
    key.gun.level(round(me.glow));
    key.gun.tint(me.overheated ? WARN : me.gun.temper ? (me.glow > 0.6 ? MARK : LINE) : me.heat > 0.75 ? WARN : me.heat > 0.4 ? HEAT : LINE);
    key.gun.state(me.overheated ? 'bad' : blocked ? 'off' : '');
    key.gun.text(me.overheated ? '冷却中' : '機銃');
    key.missile.level(round((me.missiles + duel.reloading) / me.maxMissiles), me.maxMissiles);
    key.missile.count(me.missiles);
    key.missile.state(missileCue(duel) === 'ok' ? 'hot' : me.missiles ? '' : 'off');
    key.flare.level(me.flares / me.kit.flares, me.kit.flares);
    key.flare.count(me.flares);
    key.flare.state(!me.flares ? 'off' : shot && shot.time < DODGE.from ? 'hot' : '');
    key.roll.el.classList.toggle('left', input.touch.x < 0);
    // 旋回射撃では、動きを読まれたときと、ミサイルの避けどきに、ロールを促す
    key.roll.state(s.seat === 'orbit' && s.gunner!.shedIn <= 0 && (s.gunner!.read > 0.6 || (shot && shot.time < DODGE.from)) ? 'hot' : '');
    key.focus.state(seen ? '' : 'call');
    // 短く押すと、狙う敵が替わる(Input が見分ける)
    key.focus.text(duel.foes.length > 1 && duel.live.length > 1 ? '切替' : '注視');
    key.ult.state(u.state === 'ready' ? 'hot' : u.state);
    key.ult.level(round(u.k));
    key.ult.tint(u.state === 'wait' ? LINE : MARK);
    key.ult.digits(u.state === 'busy' && u.left ? `${u.left}` : '');
    key.ult.text(u.note === 'ULT' || (u.state === 'busy' && u.left) ? key.ult.name : u.note);
  };
  /** ボタンと操縦桿が占めるところ。計器の矢印を重ねないために使う */
  const spots = () => [...geo.pads.map(({ x, y, r }) => ({ x, y, r })), { ...geo.home, r: BASE.edge * geo.scale }];
  return { el, sync, layout, release, spots };
}
