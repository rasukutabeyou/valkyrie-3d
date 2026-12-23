import type { App } from '../app/app';
import type { Action } from '../app/input';
import type { Screen } from '../app/screen';
import { partById } from '../data/parts';
import { save } from '../data/save';
import type { Duel, DuelEvent } from '../sim/duel';
import { DODGE } from '../sim/fighter';
import { clamp } from '../sim/noise';
import type { FlightResult, FlightSession, SessionEvent } from '../sim/session';
import { aimRows } from '../ui/aim-settings';
import { fmt, h } from '../ui/dom';
import { Hud } from '../ui/hud';
import { touchControls } from '../ui/touch';
import { newSession } from './launch';

export class FlightScreen implements Screen {
  readonly view = 'world' as const;
  readonly el: HTMLElement;
  private readonly hud: Hud;
  private readonly msg = h('div', { class: 'flight-msg', attrs: { role: 'status' } });
  private readonly pause: HTMLElement;
  private readonly touch = matchMedia('(pointer: coarse)').matches;
  private readonly pad: ReturnType<typeof touchControls> | null;
  private s!: FlightSession;
  private paused = false;
  private ended = 0;
  private t = 0;
  private warnT = 0;
  private msgT = 0;
  /** 撃墜の瞬間だけ時間をゆっくりにする(残り秒) */
  private slow = 0;
  /** 撃墜してから自動で帰投するまで */
  private homeT = 0;
  private threatT = 0;
  private openings = 0;
  private readonly onMouse: (e: PointerEvent) => void;
  private readonly onMenu = (e: Event) => e.preventDefault();
  /** マウスの固定が外れた時刻。Esc で外れた直後に、同じ Esc で再開してしまうのを防ぐ */
  private lostAt = -Infinity;
  private readonly onHide = () => { if (document.hidden) this.setPause(true); };

  constructor(private readonly app: App) {
    const btn = (text: string, fn: () => void, cls = 'btn quiet') => h('button', { class: cls, text, onclick: fn });
    this.pause = h('div', { class: 'pause', attrs: { hidden: '' } },
      h('section', {}, h('div', {},
        h('h1', { text: '一時停止' }),
        btn('飛行を続ける', () => this.setPause(false), 'btn go'),
        btn('発艦からやり直す', () => { app.audio.confirm(); void app.go('sortie/launch'); }),
        btn('帰投して精算する', () => this.finish()),
        btn('精算せず戦闘準備へ戻る', () => { app.audio.back(); app.session = null; void app.go('sortie'); })),
      // 感度は、飛びながら試して決めるものなので、ここでも変えられるようにする
      h('div', {}, h('h2', { text: '感度と照準' }), ...aimRows(app, save.data.lastMission === 'duel'))));
    const { loadout } = save.data, arms = { gun: partById(loadout.gun).name, missile: partById(loadout.missile).name, ult: partById(loadout.ult).name };
    this.hud = new Hud(arms);
    this.pad = this.touch ? touchControls(app.input, save.data.lastMission === 'duel' ? arms : null) : null;
    this.el = h('div', { class: `screen flight${this.touch ? ' touching' : ''}` }, this.hud.el, this.msg, this.pad?.el, this.pause);
    // マウスで撃つ。メニューの上では反応させない。
    // 1つ押したまま2つ目を押すと、pointerdown ではなく pointermove で届く(button が -1 以外になる)
    // マウスを固定している間は、出来事がこの画面ではなく固定した要素に届くので、文書全体で受ける
    this.onMouse = (e) => {
      if (e.pointerType !== 'mouse' || e.button < 0 || this.paused || this.pause.contains(e.target as Node)) return;
      e.preventDefault();
      // 固定が外れていたら、クリックで戻す。固定できないブラウザでも撃てるよう、クリックそのものも通す
      if (e.type === 'pointerdown' && !this.ended) app.grabMouse();
      app.input.mouseButtons(e.buttons);
    };
  }

  prepare?: () => void;

  enter() {
    (document.activeElement as HTMLElement | null)?.blur();
    // このURLを直接開いた場合は、空中から始める
    if (!this.app.session || this.app.session.phase !== 'flight') {
      this.s = newSession(this.app);
      this.s.skipLaunch();
      this.app.world.jet.setGear(0);
      this.app.world.snapChase(this.s);
      this.app.renderer.toneMappingExposure = this.s.stage.exposure;
    } else this.s = this.app.session;
    document.addEventListener('visibilitychange', this.onHide);
    document.addEventListener('pointerdown', this.onMouse);
    document.addEventListener('pointermove', this.onMouse);
    document.addEventListener('contextmenu', this.onMenu);
    if (!this.s.duel) this.say(this.touch ? '左の円で操縦。黄色いゲートを順番にくぐる' : 'A/D で浅く旋回、Space を足すと急旋回、C を足すと減速して小回り', 7);
  }

  leave() {
    document.removeEventListener('visibilitychange', this.onHide);
    document.removeEventListener('pointerdown', this.onMouse);
    document.removeEventListener('pointermove', this.onMouse);
    document.removeEventListener('contextmenu', this.onMenu);
    this.app.releaseMouse();
    this.app.audio.engine(null);
    this.app.audio.gun(false);
    // 「進む」でこの画面に戻ったとき、途中の出撃を別の空域で再開させない
    this.app.session = null;
    save.commit();
  }

  onBack() {
    if (!this.ended && !(this.paused && performance.now() - this.lostAt < 400)) this.setPause(!this.paused);
    return true;
  }

  onCapture(on: boolean) {
    if (!on) {
      // Esc やほかの窓への切り替えで固定が外れたら、操縦できないので止める
      this.lostAt = performance.now();
      this.setPause(true);
    }
  }

  private setPause(on: boolean) {
    if (this.ended || this.paused === on) return;
    this.paused = on;
    this.pause.toggleAttribute('hidden', !on);
    this.app.input.reset();
    if (on) {
      this.app.audio.engine(null);
      this.app.audio.gun(false);
      this.app.releaseMouse();
      this.pause.querySelector('button')!.focus();
    } else {
      (document.activeElement as HTMLElement | null)?.blur();
      this.app.grabMouse();
    }
  }

  private say(text: string, secs = 2.5) {
    this.msg.textContent = text;
    this.msg.classList.add('on');
    this.msgT = secs;
  }

  /** 結果をまとめ、報酬と記録を保存して結果画面へ */
  private finish() {
    // 画面が切り替わるまでにもう一度押されても、二重に精算しない
    if (this.ended === 99) return;
    this.ended = 99;
    const { app, s } = this;
    const r = s.duel ? this.finishDuel(s.duel) : this.finishCourse();
    save.data.credits += Math.max(0, r.total);
    save.commit();
    app.result = r;
    void app.go('sortie/result');
  }

  private finishCourse(): FlightResult {
    const { s } = this, old = save.data.records[s.stage.id] ?? { bestTime: null, sorties: 0, topSpeed: 0 };
    const r = s.finish(old.bestTime);
    save.data.records[s.stage.id] = {
      bestTime: r.newBest ? r.time : old.bestTime,
      sorties: old.sorties + 1,
      topSpeed: Math.max(old.topSpeed, r.topSpeed),
    };
    return r;
  }

  private finishDuel(d: Duel): FlightResult {
    const id = d.def.id, old = save.data.duels[id] ?? { wins: 0, losses: 0, bestTime: null };
    const r = this.s.finish(old.bestTime), o = r.duel!.outcome;
    // 相打ちと途中の帰投は、勝ち負けに数えない。射撃訓練は記録しない
    if (!d.def.target) save.data.duels[id] = { wins: old.wins + (o === 'win' ? 1 : 0), losses: old.losses + (o === 'lose' ? 1 : 0), bestTime: r.newBest ? r.time : old.bestTime };
    return r;
  }

  private act(a: Action) {
    const { app, s } = this;
    if (a === 'pause') this.setPause(!this.paused);
    if (this.paused) return;
    if (a === 'view') app.world.view = app.world.view === 'chase' ? 'cockpit' : 'chase';
    if (a === 'return' && (s.course.completed || s.duel?.down)) this.finish();
    if (a === 'smoke' || a === 'booster') {
      const ev = s.useSupply(a);
      if (ev.length) ev.forEach((e) => this.handle(e));
      else app.audio.deny();
    }
  }

  /** 空中戦の出来事を、音と画面に伝える */
  private handleDuel(e: DuelEvent) {
    const { app, s } = this, w = app.world, a = app.audio, d = s.duel!;
    const far = (p: { distanceTo(q: typeof s.viewPos): number }) => p.distanceTo(s.viewPos);
    // 自機が墜ちたあとは、爆発などの見た目だけを続ける
    const over = this.ended > 0;
    w.onDuel(e, s);
    if (over && e.type !== 'boom' && e.type !== 'dying' && e.type !== 'down') return;
    switch (e.type) {
      case 'spawn':
        if (d.def.target) this.say(`標的機は撃ってこない。${this.touch ? '右上のメニュー' : 'Esc'}で止めると、感度を変えられる`, 7);
        else this.say(`${d.def.rank} ${d.def.name} 接近。すれ違ったら後ろへ回り込め`, 5);
        break;
      case 'hit':
        w.spark(e.pos);
        a.hitTick();
        this.hud.hit();
        break;
      case 'hurt':
        a.hurt(e.amount > 20);
        this.hud.hurt(e.from);
        if (e.amount > 20) w.shake = Math.max(w.shake, 0.7);
        break;
      case 'missile':
        if (e.side === 'player') e.small || a.missileAway();
        else this.say('敵がミサイルを発射', 1.6);
        break;
      case 'flare':
        a.flareOut();
        break;
      case 'decoyed':
        if (e.side === 'enemy') this.say('フレアで回避', 1.6);
        // 使い切らせれば当たるようになるので、残りを伝える
        else this.say(`敵のフレアに外された。${d.enemy.flares ? `残り${d.enemy.flares}回` : 'もう残っていない'}`, 2.2);
        break;
      case 'boom':
        w.pop(e.pos, e.hit);
        a.blast(far(e.pos));
        break;
      case 'locked':
        a.lockedOn();
        break;
      case 'opening':
        // 何度も起きるので、文字で知らせるのは初めの2回だけ。あとは敵の枠の「好機」で分かる
        if (this.openings++ < 2) this.say(`${d.def.name}の動きが鈍った。攻めどき`, 1.8);
        break;
      case 'dying':
        w.blast(d.enemy.craft.pos, 0.5, false);
        a.blast(far(d.enemy.craft.pos));
        if (!over) this.slow = 1.3;
        w.focusFoe = false;
        break;
      case 'down':
        w.blast(e.pos, 1.2, e.pos.y < 6);
        a.blast(far(e.pos) * 0.5);
        if (over) {
          this.say(`${d.def.name}も墜ちた。相打ち`, 5);
          break;
        }
        a.complete();
        this.say(`${d.def.name}を撃墜。${this.touch ? '右上のメニューから帰投' : 'Enter で帰投'}`, 60);
        this.homeT = 9;
        break;
    }
  }

  private handle(e: SessionEvent) {
    const { app, s } = this, w = app.world;
    switch (e.type) {
      case 'gate':
        w.popGate(e.index);
        app.audio.gate(e.center);
        this.say(e.center ? `中央通過 +${fmt(e.reward)} Cr` : `ゲート通過 +${fmt(e.reward)} Cr`, 1.4);
        break;
      case 'complete':
        app.audio.complete();
        this.say(`コース完走 ${e.time.toFixed(2)}秒${e.par ? '、目標達成' : ''}　${this.touch ? '右上のメニューから帰投' : 'Enter で帰投'}、このまま飛び続けてもよし`, 60);
        break;
      case 'mach':
        w.sonicBoom();
        app.audio.boom();
        if (!s.duel) this.say('音速突破', 1.2);
        break;
      case 'supply':
        app.audio.buy();
        this.say(e.id === 'smoke' ? '発煙開始' : 'アフターバーナー全回復', 1.6);
        break;
      case 'duel':
        this.handleDuel(e.e);
        break;
      case 'crash':
        app.audio.gun(false);
        app.audio.engine(null);
        app.audio.crash();
        w.explode(s.craft.pos, e.what === 'sea');
        this.say({ sea: '海面に接触', land: '地形に接触', ship: '空母に接触', shot: '機体を撃墜された' }[e.what], 5);
        this.ended = 0.001;
        this.el.classList.add('over');
        break;
    }
  }

  update(dt: number) {
    const { app, s } = this, w = app.world;
    for (const a of app.input.take()) this.act(a);
    if (this.paused) dt = 0;
    this.t += dt;
    this.hud.tick(dt);
    if (this.homeT > 0 && (this.homeT -= dt) <= 0 && !this.ended) {
      this.finish();
      return;
    }
    if (this.slow > 0) {
      this.slow -= dt;
      dt *= 0.38;
    }

    const input = app.input.poll(dt);
    if (!this.paused) {
      if (input.barrel && !s.craft.rolling) app.audio.whoosh();
      w.lookBack = app.input.lookBack;
      w.focusFoe = app.input.focus && !!s.duel && s.duel.dying < 0;
      for (const e of s.update(input, dt)) this.handle(e);
      w.syncSession(s, dt);
      if (s.duel) {
        w.syncDuel(s.duel, dt);
        this.pad?.sync?.(s.duel);
        this.duelSound(dt);
      }
      if (!this.ended) {
        w.updateChase(s, dt);
        const c = s.craft;
        app.audio.engine({ throttle: c.throttle, boost: c.boosting, speed: c.speed, g: c.g });
      }
    }
    if (this.ended > 0 && this.ended < 50) {
      this.ended += dt;
      w.watchCrash(s, dt);
      if (this.ended > 2.6) this.finish();
    }
    w.update(dt, s.craft.pos, 26);
    app.pipeline.blur = this.ended ? 0 : w.rush;
    app.pipeline.swing = this.ended || this.paused ? 0 : w.swing;
    app.pipeline.screen = this.ended ? null : w.screen;

    if (this.msgT > 0 && (this.msgT -= dt) <= 0) this.msg.classList.remove('on');
    const c = s.craft;
    const ahead = Math.max(0, w.terrain!.heightAt(c.pos.x + c.vel.x * 1.6, c.pos.z + c.vel.z * 1.6));
    const warn = !this.ended && c.pos.y + Math.min(0, c.vel.y) * 1.6 < ahead + 8;
    if (warn && !this.paused && (this.warnT -= dt) <= 0) {
      app.audio.warn();
      this.warnT = 0.5;
    }
    if (this.ended) this.hud.clear();
    else this.hud.draw(s, w.camera, { best: save.data.records[s.stage.id]?.bestTime ?? null, warn, touch: this.touch, time: this.t, grab: app.mouseSteer && !app.input.captured && !this.paused });
  }

  private duelSound(dt: number) {
    const d = this.s.duel!, a = this.app.audio;
    a.gun(d.player.firing && !this.ended);
    if (this.ended || d.down) return;
    if (d.player.missiles > 0) a.seeker(d.player.lock, dt);
    const m = d.incoming('player');
    this.threatT -= dt;
    if (m && this.threatT <= 0) {
      // 届くまでの時間が短いほど間隔が詰まり、避けどきに入ると音が高くなる
      a.missileWarn(m.time < DODGE.from);
      this.threatT = clamp(m.time * 0.16, 0.09, 0.42);
    }
  }
}
