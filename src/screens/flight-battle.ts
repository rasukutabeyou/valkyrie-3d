import { Vector3 } from 'three';
import type { App } from '../app/app';
import type { Action } from '../app/input';
import { PLANES, SCALE } from '../data/fleet';
import type { Battle, BattleEvent } from '../sim/battle';
import type { DuelEvent } from '../sim/duel';
import type { SeatId } from '../sim/seat';
import type { CrashCause, FlightSession } from '../sim/session';
import { crashText } from '../ui/format';
import type { Hud } from '../ui/hud';
import { MARK } from '../ui/paint';
import { planeBoard } from '../ui/plane-board';

/** 墜ちた所を見せてから、次の機体を選ばせるまで(秒) */
const FALL = 1.5;
/** 決着を見せる長さ(秒)。fly: 守りきって、そのまま飛んでいる  sink: 船が沈むのを見せる。cut は、沈む船へカメラを移すまで */
const END = { fly: 5.5, sink: 8.6, cut: 1.1 };
const HOME = new Vector3(0, 0, 0);

/** 飛行画面のうち、母艦戦の進行から使うところ */
export interface Deck {
  readonly app: App;
  readonly hud: Hud;
  readonly touch: boolean;
  say(text: string, secs?: number): void;
  /** 使い方を教えている最中でも、割り込んで知らせる */
  tell(text: string, secs: number): void;
  /** 初めてのときだけ、使い方を伝える。もう伝えたものなら false。now なら、ほかの説明の途中でも替える */
  teach(id: string, text: string, secs: number, now?: boolean): boolean;
  /** 撃墜の瞬間、時間をゆっくりにする(秒) */
  slow(secs: number): void;
  /** 飛行画面の上に板を重ねる */
  overlay(el: HTMLElement): void;
  /** 計器と操作ボタンを、乗っている機体に合わせる */
  refit(): void;
  finish(): void;
}

/** 母艦戦の進行を、飛行画面に載せる。乗り換え、決着の場面、知らせを受け持つ */
export class BattleFlow {
  /** カメラが見ているもの。jet: 自機  crash: 墜ちた所  home: 母艦  target: 敵艦 */
  private view: 'jet' | 'crash' | 'home' | 'target' = 'jet';
  /** いまの見せ方になってからと、決着してからの秒数 */
  private t = 0;
  private endT = 0;
  private board: ReturnType<typeof planeBoard> | null = null;
  /** 修理中の機体に添える一言 */
  private readonly notes = ['', '', ''];
  /** 攻撃機の接近を、最後に知らせた時刻 */
  private waved = -99;

  constructor(private readonly deck: Deck, private readonly s: FlightSession, private readonly b: Battle) {}

  /** 次の機体を選んでいる */
  get choosing() {
    return !!this.board;
  }
  /** 自機ではなく、外から見せている */
  get outside() {
    return this.view !== 'jet';
  }
  /** 自機を操縦している */
  get flying() {
    return !this.outside && this.s.phase === 'flight';
  }

  private see(v: BattleFlow['view']) {
    this.view = v;
    this.t = 0;
  }

  /** 出撃して、操縦が渡った */
  begin() {
    const { b, deck } = this;
    if (b.op === 'guard') deck.say(`3分間、母艦を守りきる。${deck.touch ? '' : '母艦へ向かう'}攻撃機(橙の印)から先に落とす`, 6);
    else deck.say('敵艦の砲台をすべて壊すと、艦橋の装甲が開く', 6);
  }

  /** 自機が墜ちた */
  crashed(what: CrashCause) {
    if (this.b.outcome) {
      if (!this.outside) this.see('crash');
      return;
    }
    this.see('crash');
    this.notes[this.b.at] = what === 'shot' ? '撃墜された' : '墜落した';
    this.deck.say(crashText(what, this.s.stage, '船'), 2.5);
  }

  /** 砲手の席に着いた、または操縦に戻った */
  seat(id: SeatId | null) {
    const { deck, s, b } = this, { app } = deck;
    app.world.changeSeat(s);
    if (id === 'turret') app.audio.engine(null);
    if (b.outcome || s.phase !== 'flight') return;
    app.audio.seat(!!id);
    if (id === 'turret') deck.teach('turret', '照準を合わせて撃ち落とす。機体は、自動で飛んでいる', 4.5, true);
    else if (id === 'orbit') deck.teach('orbit', '機体は、自動で敵艦のまわりを回る。砲台を狙って撃つ', 4.5, true);
    else deck.say('操縦に戻った', 1.3);
  }

  /** 母艦へ戻って乗り換える */
  home() {
    const { deck, s, b } = this, me = s.duel!.player, hp = me.hp / me.maxHp;
    if (!s.goHome()) return deck.app.audio.deny();
    this.notes[b.at] = hp < 0.995 ? `耐久${Math.ceil(hp * 100)}%で帰還` : '点検中';
    deck.app.audio.confirm();
    this.open('乗り換える機体を選ぶ');
  }

  private open(title: string) {
    const { app } = this.deck;
    this.see('home');
    app.audio.quiet();
    app.input.reset();
    this.board = planeBoard({ planes: this.b.planes.map((p) => p.loadout), title, choose: (i) => this.fly(i) });
    this.deck.overlay(this.board.el);
    // マウスで選べるようにする。固定が外れても、choosing の間は一時停止にならない
    app.releaseMouse();
  }
  private close() {
    this.board?.el.remove();
    this.board = null;
  }

  private fly(i: number) {
    const { deck, s } = this, { app } = deck;
    if (!s.sortie(i).length) return app.audio.deny();
    this.close();
    app.audio.catapult();
    app.input.reset();
    app.grabMouse();
    app.world.board(s);
    this.see('jet');
    deck.refit();
    deck.say(`${PLANES[i]} 発艦`, 2);
  }

  pick(i: number) {
    this.board?.pick(i);
  }
  pad(actions: Action[]) {
    this.board?.pad(actions);
  }

  /** 進める。止まっている間(一時停止)は呼ばない */
  update(dt: number) {
    const { b, board, view } = this, won = b.outcome === 'win', stay = won && b.op === 'guard';
    this.t += dt;
    if (b.outcome) {
      this.endT += dt;
      if (this.endT > END.cut && (!stay || view === 'crash') && view !== (stay || !won ? 'home' : 'target')) {
        this.deck.app.audio.quiet();
        this.see(stay || !won ? 'home' : 'target');
      }
      if (this.endT > (stay ? END.fly : END.sink)) this.deck.finish();
    } else if (view === 'crash' && this.t > FALL) this.open('次の機体を選ぶ');
    else if (this.flying && !this.s.seat && this.s.offer) {
      const key = (name: string) => (this.deck.touch ? `「${name}」` : 'G ');
      if (this.s.offer === 'turret') this.deck.teach('offer-turret', `${key('迎撃砲座')}で母艦の砲に着いて、撃ち落とせる`, 4.5, true);
      else this.deck.teach('offer-orbit', `${key('旋回射撃')}で操縦を任せて、砲台を狙い撃てる`, 4.5);
    } else if (this.flying && this.s.canReturn) {
      const me = this.s.duel!.player;
      if (me.hp < me.maxHp * 0.45) this.deck.teach('swap', `${this.deck.touch ? '「交代」' : 'Enter '}で母艦へ戻り、別の機体に乗り換えられる`, 4);
    }
    board?.update(b.planes.map((p, i) => ({ repair: p.repair, note: p.repair > 0 ? this.notes[i] : '' })));
  }

  /** 自機のほかを見せている間のカメラ。影を落とす中心と範囲を返す */
  camera(dt: number): [Vector3, number] {
    const { world } = this.deck.app;
    if (this.view === 'crash') {
      world.watchCrash(this.s, dt);
      return [this.s.craft.pos, 26];
    }
    const at = this.view === 'target' ? this.b.target!.pos : HOME;
    const size = this.view === 'target' ? SCALE.foe : SCALE.own;
    world.watchShip(at, this.t, !!this.board, size);
    return [at, 190 * size];
  }

  /** 戦況の知らせ */
  on(e: BattleEvent) {
    const { deck, b } = this, { app, hud } = deck, a = app.audio;
    switch (e.type) {
      case 'wave':
        if (e.what === 'strike') {
          // 1つの波で続けて現れるので、知らせは1回にまとめる
          if (b.time - this.waved > 12) {
            a.alert();
            if (b.time > 8) deck.say('攻撃機が接近', 2.5);
          }
          this.waved = b.time;
        } else if (e.what === 'big') {
          a.alert();
          this.waved = b.time;
          deck.say(`大型爆撃機「${e.foe.def.name}」が接近。真後ろは銃座に撃たれる`, 4.5);
        } else if (e.what === 'ace') {
          a.bossIn();
          hud.announce(e.foe.def.name, `${e.foe.def.rank}が、自機を狙って来る`);
        } else deck.teach('hunter', '戦闘機が、自機を狙って来る', 3);
        break;
      case 'torpedo':
        a.torpedoAway();
        deck.say(e.big ? '敵艦が大型ミサイルを撃った' : '対艦ミサイルが放たれた', 2);
        break;
      case 'repaired':
        // 選んでいる間は、札が光って分かる
        if (this.board) a.buy();
        else if (this.flying && !b.outcome) deck.say(`${PLANES[e.plane]}の修理が終わった`, 1.8);
        break;
      case 'low':
        a.alert();
        deck.say(e.at > 0.5 ? '母艦の耐久が、6割を切った' : '母艦が危ない。耐久が3割を切った', 3);
        break;
      case 'last':
        a.gate(false);
        deck.say('あと30秒', 2.5);
        break;
      case 'part':
        a.kill(false);
        deck.say(e.left ? `${e.foe.def.name}を破壊。残り${e.left}` : 'すべての砲台を破壊した', 2.4);
        break;
      case 'armor':
        a.bossIn();
        hud.announce('艦橋の装甲が開いた', '艦橋を壊せば、敵艦は沈む', MARK);
        break;
      case 'over':
        this.over(e.won);
        break;
    }
  }

  private over(won: boolean) {
    const { deck, b } = this, a = deck.app.audio;
    this.close();
    if (won) a.complete();
    else a.crash();
    if (won && b.op === 'guard') {
      if (this.flying) deck.hud.announce('母艦を守りきった', `残った耐久 ${Math.ceil(b.hp * 100)}%`, MARK);
      else deck.tell('母艦を守りきった', 9);
    } else deck.tell(won ? '艦橋を破壊。敵艦が沈んでいく' : '母艦が沈んだ', 12);
  }

  /** 空中戦の出来事のうち、母艦戦では扱いが違うもの。受け持ったら true */
  duel(e: DuelEvent): boolean {
    const { deck, s, b } = this, { app } = deck, w = app.world, a = app.audio, far = (p: Vector3) => p.distanceTo(app.world.camera.position);
    // 決着のあとは、爆発だけを見せる。知らせや警告の音は出さない
    if (b.outcome && !['boom', 'dying', 'down', 'impact'].includes(e.type)) return true;
    switch (e.type) {
      case 'spawn':
        return true;
      case 'dying': {
        const { fighter, def, gear } = e.foe, at = fighter.craft.pos;
        // 砲台と艦橋は、続けて届く down で爆発させる
        if (gear && def.role !== 'torpedo') return true;
        w.blast(at, gear ? 0.4 : 0.5, false);
        a.blast(far(at));
        if (b.outcome || e.by === 'ship') return true;
        if (gear) {
          a.intercept(far(at));
          deck.say(`${def.name}を撃ち落とした`, 1.8);
          return true;
        }
        a.kill(!!def.tail || !!def.ults);
        deck.slow(def.tail || def.ults ? 0.6 : 0.2);
        deck.say(`${def.role ? def.rank : def.name}を撃墜`, 2);
        return true;
      }
      case 'down': {
        const { gear, def } = e.foe, part = gear && def.role !== 'torpedo';
        if (gear && !part) return true;
        w.blast(e.pos, def.role === 'bridge' ? 2.4 : part ? 1 : 1.2, e.pos.y < 6);
        a.blast(far(e.pos) * 0.5);
        if (def.role === 'bridge') deck.slow(0.9);
        return true;
      }
      case 'impact':
        w.blast(e.pos, e.big ? 1.6 : 0.9, true);
        a.shipHit(far(e.pos));
        if (!b.outcome) deck.say('母艦が被弾した', 2);
        if (far(e.pos) < 500 && this.flying) w.shake = Math.max(w.shake, 0.35);
        return true;
      case 'shipHit':
        deck.hud.war.hurt();
        return true;
      case 'block':
        a.clank();
        deck.teach('armor', '艦橋は装甲に守られている。先に、砲台をすべて壊す', 3.5);
        return true;
      case 'flash':
        a.flak(far(e.pos));
        return true;
      case 'hurt':
        // 乗り換えの間に届いた弾は、画面に出さない
        return !this.flying && s.phase !== 'crashed';
    }
    return false;
  }
}
