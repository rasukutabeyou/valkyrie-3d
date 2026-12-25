import type { App } from '../app/app';
import { TAP, type Action } from '../app/input';
import type { Screen } from '../app/screen';
import { ULT_CUES } from '../audio/ult-sounds';
import { DRILL } from '../data/opponents';
import { partById } from '../data/parts';
import { duelKey, fleetKey, save } from '../data/save';
import { ultSpec } from '../data/ults';
import type { UltKind, UltSpec } from '../sim/arms';
import type { Battle } from '../sim/battle';
import type { Duel, DuelEvent } from '../sim/duel';
import { DODGE } from '../sim/fighter';
import { clamp } from '../sim/noise';
import type { RunEvent } from '../sim/gauntlet';
import type { FlightResult, FlightSession, SessionEvent } from '../sim/session';
import { atmo } from '../render/atmosphere';
import { aimRows } from '../ui/aim-settings';
import { climateEdge } from '../ui/climate';
import { touchRows } from '../ui/touch-settings';
import { fmt, h } from '../ui/dom';
import { crashText } from '../ui/format';
import { Hud } from '../ui/hud';
import { perkBoard } from '../ui/perks';
import { touchControls } from '../ui/touch';
import { BattleFlow } from './flight-battle';
import { foeOf, newSession } from './launch';

/** 初めてたまったときに教える、ULT の使いどころ。[押す前にすること, 押すとどうなるか]。使い方が大きく違う改造は、改造の id でも書く */
const USAGE: Record<UltKind, [string, string]> & Record<string, [string, string]> = {
  laser: ['機首を敵に向けて', '光線を放つ'],
  stealth: ['追われたときに', '姿を消す'],
  bird: ['敵を前に見て', '体当たりする'],
  emp: ['敵に近づいて', '敵がしびれる'],
  bits: ['', '子機が勝手に戦う'],
  blink: ['', '敵の後ろへ跳ぶ'],
  barrage: ['', '捕捉しなくても撃てる'],
  frenzy: ['狙いながら', '過熱せずに撃てる'],
  chrono: ['', 'まわりが遅くなる'],
  shield: ['狙われる前に', '攻撃を決まった回数だけ防ぐ'],
  bless: ['傷ついたら', '鐘の音に合わせて治る'],
  'bless-curse': ['敵に近づいて', '敵が弱り、傷つきやすくなる'],
  leech: ['狙いながら', '与えた損害のぶん治る'],
  'leech-rage': ['狙いながら', '当てるほど強くなる'],
  over: ['狙いながら', '機体の力がすべて上がる'],
  'over-ray': ['狙いながら', '敵を突き抜ける光弾を撃てる'],
  'over-meteor': ['', '捕捉しなくても、ミサイルを次々に撃てる'],
};
/** 結界が防いだものの呼び名 */
const BLOCKED = { gun: '機銃', missile: 'ミサイル', ult: '大技', crash: '体当たり' };
/** 効果がなかったときに伝えるもの。ほかの ULT は、使えば必ず効くか、当たり方が見て分かる */
const MISS: Partial<Record<UltKind, string>> = { laser: 'は外れた', bird: 'は外れた。速さが落ちている', emp: 'は敵に届かなかった', bless: 'は、敵に届かなかった' };
/** 使い方の説明が、順番を待てる長さ(秒) */
const LATE = 8;
/** もう教えた使い方。出撃し直しても繰り返さない */
const told = new Set<string>();

export class FlightScreen implements Screen {
  readonly view = 'world' as const;
  readonly el: HTMLElement;
  private readonly hud: Hud;
  private readonly msg = h('div', { class: 'flight-msg', attrs: { role: 'status' } });
  private readonly pause: HTMLElement;
  private readonly touch = matchMedia('(pointer: coarse)').matches;
  private pad: ReturnType<typeof touchControls> | null;
  private s!: FlightSession;
  /** 母艦戦の進行。ほかの任務では null */
  private flow: BattleFlow | null = null;
  /** 画面の縁の氷や熱 */
  private edge: ReturnType<typeof climateEdge> = null;
  private paused = false;
  private ended = 0;
  private t = 0;
  private warnT = 0;
  private msgT = 0;
  /** 使い方を教えている間。ほかの知らせで消さない(残り秒) */
  private lessonT = 0;
  /** 撃墜の瞬間だけ時間をゆっくりにする(残り秒) */
  private slow = 0;
  /** 撃墜してから自動で帰投するまで */
  private homeT = 0;
  private threatT = 0;
  /** 音を鳴らし終えた射撃の数 */
  private shots = 0;
  /** 魂喰いで吸い取った損害のうち、まだ音にしていないぶん */
  private drained = 0;
  private openings = 0;
  /** 連戦の強化を選んでいる間の板と、出すまでの間(秒) */
  private board: ReturnType<typeof perkBoard> | null = null;
  private boardIn = 0;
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
        btn('精算せず「戦闘」の画面へ戻る', () => { app.audio.back(); app.session = null; void app.go('sortie'); })),
      // 感度は、飛びながら試して決めるものなので、ここでも変えられるようにする
      h('div', {}, h('h2', { text: '感度と照準' }), ...aimRows(app, !!foeOf(app)),
        ...(this.touch ? [h('h2', { text: '操作ボタン' }), touchRows(app, () => this.arrange())] : []))));
    const { loadout } = save.data;
    this.hud = new Hud({ gun: partById(loadout.gun).name, missile: partById(loadout.missile).name }, () => this.pad?.spots() ?? []);
    this.pad = this.touch ? touchControls(app.input, foeOf(app) ? ultSpec(loadout.ult, loadout.mod) : null) : null;
    this.el = h('div', { class: `screen flight${this.touch ? ' touching' : ''}` }, this.hud.el, this.msg, this.pad?.el, this.pause);
    // マウスで撃つ。メニューの上では反応させない。
    // 1つ押したまま2つ目を押すと、pointerdown ではなく pointermove で届く(button が -1 以外になる)
    // マウスを固定している間は、出来事がこの画面ではなく固定した要素に届くので、文書全体で受ける
    this.onMouse = (e) => {
      if (e.pointerType !== 'mouse' || e.button < 0 || this.paused || this.board || this.flow?.choosing || this.pause.contains(e.target as Node)) return;
      e.preventDefault();
      // 固定が外れていたら、クリックで戻す。固定できないブラウザでも撃てるよう、クリックそのものも通す
      if (e.type === 'pointerdown' && !this.ended) app.grabMouse();
      app.input.mouseButtons(e.buttons);
    };
  }

  /** 母艦戦: 計器と操作ボタンを、乗り換えた機体に合わせる */
  private refit() {
    const { loadout } = this.s.battle!.plane;
    this.hud.arms = { gun: partById(loadout.gun).name, missile: partById(loadout.missile).name };
    if (!this.pad) return;
    this.pad.release();
    const next = touchControls(this.app.input, ultSpec(loadout.ult, loadout.mod));
    this.pad.el.replaceWith(next.el);
    this.pad = next;
    this.arrange();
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
    this.edge = climateEdge(this.s.climate);
    if (this.edge) this.el.prepend(this.edge.el);
    this.el.classList.toggle('env', this.s.climate.id !== 'calm');
    this.el.classList.toggle('lap', !this.s.duel);
    const { battle } = this.s;
    if (battle) {
      this.flow = new BattleFlow({
        app: this.app, hud: this.hud, touch: this.touch,
        say: (t, secs) => this.say(t, secs),
        tell: (t, secs) => {
          this.lessonT = 0;
          this.say(t, secs);
        },
        teach: (id, t, secs, now) => {
          if (now) this.lessonT = 0;
          return this.teach(id, t, secs);
        },
        slow: (secs) => { this.slow = Math.max(this.slow, secs); },
        overlay: (el) => this.el.insertBefore(el, this.pause),
        refit: () => this.refit(),
        finish: () => this.finish(),
      }, this.s, battle);
      this.el.classList.add('war');
      this.flow.begin();
    }
    this.arrange();
    document.addEventListener('visibilitychange', this.onHide);
    document.addEventListener('pointerdown', this.onMouse);
    document.addEventListener('pointermove', this.onMouse);
    document.addEventListener('contextmenu', this.onMenu);
    if (!this.s.duel) this.say(this.touch ? `${save.data.settings.lefty ? '右' : '左'}側に触れて操縦。黄色いゲートを順番にくぐる` : 'A/D で浅く旋回、Space を足すと急旋回、C を足すと減速して小回り', 7);
  }

  leave() {
    document.removeEventListener('visibilitychange', this.onHide);
    document.removeEventListener('pointerdown', this.onMouse);
    document.removeEventListener('pointermove', this.onMouse);
    document.removeEventListener('contextmenu', this.onMenu);
    this.app.releaseMouse();
    this.app.audio.quiet();
    // 乗り換えた機体のまま、格納庫へ戻さない
    if (this.flow) this.app.applyLoadout();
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
      if (!this.flow?.choosing) this.setPause(true);
    }
  }

  /** 操作ボタンの設定を、いまの画面に反映する */
  private arrange() {
    this.pad?.layout();
    this.el.classList.toggle('lefty', save.data.settings.lefty);
  }

  private setPause(on: boolean) {
    // 強化を選んでいる間は、もう止まっている
    if (this.ended || this.paused === on || this.board) return;
    this.paused = on;
    this.pause.toggleAttribute('hidden', !on);
    this.app.input.reset();
    this.pad?.release();
    if (on) {
      this.app.audio.quiet();
      this.app.releaseMouse();
      this.pause.querySelector('button')!.focus();
    } else {
      (document.activeElement as HTMLElement | null)?.blur();
      if (!this.flow?.choosing) this.app.grabMouse();
    }
  }

  private say(text: string, secs = 2.5) {
    if (this.lessonT > 0) return;
    // 言葉の途中で折り返さないよう、読点と句点で区切る
    this.msg.replaceChildren(...text.match(/[^、。]+[、。]?/g)!.map((t) => h('span', { text: t })));
    this.msg.classList.add('on');
    this.msgT = secs;
    this.hud.floor = this.msg.getBoundingClientRect().bottom;
  }

  /** 使い方を、初めてのときだけ伝える。もう伝えたものか、いま出せないものなら false */
  private teach(id: string, text: string, secs: number) {
    if (told.has(id)) return false;
    if (this.lessonT > 0) {
      // 別の説明を読んでいる間は、順番を待つ。待ちきれなければ、次の機会にまた教える
      const x = this.waiting.find((v) => v.id === id);
      if (x) x.t = LATE;
      else this.waiting.push({ id, text, secs, t: LATE });
      return false;
    }
    told.add(id);
    this.waiting = this.waiting.filter((x) => x.id !== id);
    this.say(text, secs);
    this.lessonT = 3;
    return true;
  }
  /** 順番を待っている説明。t: あと何秒、場面に合っているとみなすか */
  private waiting: { id: string; text: string; secs: number; t: number }[] = [];
  /** 待っている説明を、前の言葉を読み終えたころに出す */
  private nextLesson(dt: number) {
    if (this.ended || this.s.duel?.outcome) this.waiting = [];
    if (!this.waiting.length) return;
    for (const x of this.waiting) x.t -= dt;
    this.waiting = this.waiting.filter((x) => x.t > 0);
    const [x] = this.waiting;
    if (x && this.lessonT <= 0 && this.msgT < 0.5) this.teach(x.id, x.text, x.secs);
  }

  /** 満タンになった ULT の使い方 */
  private howTo({ kind, mod, name }: UltSpec) {
    const [when, then] = USAGE[mod] ?? USAGE[kind];
    return this.touch ? `${name}のボタンが光った。${when}押すと、${then}` : `${name}が使える。${when && `${when} `}X を押すと、${then}`;
  }

  /** 空域の環境を、画面の縁に映し、初めて効いたときに伝える */
  private weather({ climate: c, duel, phase, phaseTime, seat }: FlightSession) {
    this.edge?.update(this.ended || this.flow?.outside || seat === 'turret' ? 0 : c.level);
    if (phase !== 'flight' || this.ended || duel?.outcome) return;
    if (c.id === 'frost' && c.level > 0.45) this.teach('frost', '機体に氷が付いて、曲がりにくくなってきた。加速すると溶ける', 4.5);
    else if (c.id === 'heat' && duel && phaseTime > 7) this.teach('heat', '溶岩の熱で、機体が傷んでいく。高く飛ぶと、ゆるやかになる', 4.5);
    else if (c.id === 'cloud' && duel && c.level > 0.7) this.teach('cloud', '雲の中では、敵も味方も、相手を捕捉できない', 3.5);
    else if (c.id === 'glare' && c.level > 0.7) this.teach('glare', '太陽を背にしている。敵は、捕捉に手間取る', 3.5);
  }

  /** 押しても出なかった理由 */
  private whyNot(d: Duel, what: 'missile' | 'flare' | 'ult') {
    const me = d.player, m = me.missile;
    if (what === 'flare') return 'フレアは使い切った';
    if (!d.enemy.alive && (what === 'missile' ? me.missiles : d.ult.gauge >= 1)) return 'いまは、狙う敵がいない';
    if (what === 'ult') return `${d.ult.spec.name}はまだ使えない。あと${Math.ceil((1 - d.ult.gauge) * 100)}%`;
    if (!me.missiles) return `ミサイルは補充中。あと${Math.ceil(((1 - d.reloading) * m.reload * me.kit.reload) / (d.def.target ? DRILL.fast : 1))}秒`;
    return m.guide === 'rear' ? '後ろの敵を捕捉すると撃てる' : m.guide === 'nose' ? '敵が遠すぎる' : 'まだ捕捉していない';
  }

  /** 結果をまとめ、報酬と記録を保存して結果画面へ */
  private finish() {
    // 画面が切り替わるまでにもう一度押されても、二重に精算しない
    if (this.ended === 99) return;
    this.ended = 99;
    const { app, s } = this;
    const r = s.battle ? this.finishWar(s.battle) : s.run ? this.finishRun() : s.duel ? this.finishDuel(s.duel) : this.finishCourse();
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

  private finishRun(): FlightResult {
    const { s } = this, old = save.data.runs[s.stage.id] ?? { best: 0, kills: 0, tries: 0 }, r = s.finish(old.best), { score, kills } = r.run!;
    save.data.runs[s.stage.id] = { best: Math.max(old.best, score), kills: Math.max(old.kills, kills), tries: old.tries + 1 };
    return r;
  }

  private finishWar(b: Battle): FlightResult {
    const { s } = this, key = fleetKey(b.op, s.stage.id, b.level), old = save.data.fleets[key] ?? { wins: 0, tries: 0, best: null };
    const r = s.finish(old.best), { won, best } = r.fleet!;
    // 途中でやめたときは、勝ち負けに数えない
    if (b.outcome) save.data.fleets[key] = { wins: old.wins + (won ? 1 : 0), tries: old.tries + 1, best };
    return r;
  }

  private finishDuel(d: Duel): FlightResult {
    const id = duelKey(d.def.id, d.foes.length), old = save.data.duels[id] ?? { wins: 0, losses: 0, bestTime: null };
    const r = this.s.finish(old.bestTime), o = r.duel!.outcome;
    // 相打ちと途中の帰投は、勝ち負けに数えない。射撃訓練は記録しない
    if (!d.def.target) save.data.duels[id] = { wins: old.wins + (o === 'win' ? 1 : 0), losses: old.losses + (o === 'lose' ? 1 : 0), bestTime: r.newBest ? r.time : old.bestTime };
    return r;
  }

  private act(a: Action) {
    const { app, s } = this;
    if (a === 'pause') this.setPause(!this.paused);
    if (this.paused) return;
    if (a === 'view' && !s.seat) app.world.view = app.world.view === 'chase' ? 'cockpit' : 'chase';
    if (a === 'seat' && this.flow?.flying) {
      const ev = s.takeSeat();
      if (ev.length) ev.forEach((e) => this.handle(e));
      else app.audio.deny();
    }
    if (a === 'return' && this.flow) {
      if (s.battle!.outcome) this.finish();
      else if (this.flow.flying) this.flow.home();
    } else if (a === 'return' && (s.course.completed || (s.duel?.down && !s.run))) this.finish();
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
    if (this.flow?.duel(e)) return;
    switch (e.type) {
      case 'spawn':
        if (d.def.target) this.say(`標的機は撃ってこない。${this.touch ? '右上の一時停止で' : 'Esc で止めると'}、感度を変えられる`, 7);
        else if (s.run) this.say(`${s.run.n}機目 ${d.def.name}。${d.def.desc.split('。')[0]}`, 4.5);
        else if (d.foes.length > 1) {
          // 現れるのは1機ずつでも、知らせは1回にまとめる
          if (e.foe === d.focus) this.say(`${d.def.name} ${d.foes.length}機 接近。狙う敵は、${this.touch ? '切替のボタン' : `R の短押し${app.mouseSteer ? 'かホイール' : ''}`}で替わる`, 6);
        } else this.say(`${d.def.rank} ${d.def.name} 接近。すれ違ったら後ろへ回り込め`, 5);
        break;
      case 'target':
        this.hud.retarget();
        if (e.manual) a.move();
        break;
      case 'hit':
        w.spark(e.pos);
        a.hitTick(e.by === 'ult');
        // 子機が当てたぶんは、照準に印を出さない
        if (e.by === 'gun' || d.ult.beam) this.hud.hit();
        break;
      case 'hurt':
        a.hurt(e.amount > 20);
        this.hud.hurt(e.from);
        if (e.amount > 20) w.shake = Math.max(w.shake, 0.5);
        break;
      case 'missile':
        if (e.side === 'enemy') {
          if (e.small) a.swarm();
          else this.say('敵がミサイルを発射', 1.6);
        }
        else if (e.small) a.swarm();
        else {
          a.missileAway(d.player.missile);
          if (d.player.missile.guide === 'nose') this.teach('nose', '撃ったミサイルは、機首を向けた先へ飛んでいく', 3.5);
        }
        break;
      case 'split':
        a.split(far(e.pos));
        break;
      case 'intercept':
        a.intercept(far(e.pos));
        this.say('ミサイルを撃ち落とした', 1.6);
        break;
      case 'dodged':
        a.dodged();
        // ほかの知らせが出ている間は、音だけにする
        if (this.msgT <= 0) this.say('ミサイルをかわした', 1.4);
        break;
      case 'deny':
        if (d.outcome) break;
        a.deny();
        this.say(this.whyNot(d, e.what), 1.4);
        break;
      case 'ready':
        a.ultReady();
        this.teach(d.ult.spec.mod in USAGE ? d.ult.spec.mod : d.ult.spec.kind, this.howTo(d.ult.spec), 5);
        break;
      case 'ult':
        a.ult(d.ult.spec, e.phase);
        if (e.phase === 'start' && d.ult.spec.kind === 'blink' && d.ult.spec.count > 1) this.say(`${d.ult.spec.time}秒以内なら、もう一度跳べる`, 2.2);
        if (e.phase === 'end' && !e.hit && !d.outcome && d.player.alive && MISS[e.kind]) this.say(d.ult.spec.name + MISS[e.kind], 2);
        break;
      case 'blink':
        a.blink();
        if (e.side === 'enemy') this.say('後ろへ跳ばれた', 1.6);
        break;
      case 'foeUlt':
        this.bossMove(e, d);
        break;
      case 'shock':
        a.shock();
        break;
      case 'ward': {
        const back = d.ult.spec.power > 0;
        ULT_CUES.ward(a, e.left, back);
        this.say(e.left ? `${BLOCKED[e.by]}を${back ? '返した' : '防いだ'}。あと${e.left}回` : '結界が割れた', 1.8);
        break;
      }
      case 'bell':
        ULT_CUES.bell(a, d.ult.spec.count - d.ult.uses - 1, e.gift);
        if (e.gift) this.say('ミサイルとフレアが戻った', 1.4);
        break;
      case 'curse':
        ULT_CUES.curse(a);
        this.teach('cursed', '敵に呪いがかかった。動きが鈍り、傷つきやすい', 3);
        break;
      case 'drain':
        this.drained += e.amount;
        break;
      case 'ram':
        a.ram();
        if (e.side === 'enemy') w.shake = Math.max(w.shake, 0.5);
        break;
      case 'flare':
        a.flareOut();
        break;
      case 'decoyed':
        if (e.side === 'enemy') this.say('フレアで回避', 1.6);
        // 使い切らせれば当たるようになるので、残りを伝える
        else this.say(`敵のフレアに外された。${e.foe.fighter.flares ? `残り${e.foe.fighter.flares}回` : 'もう残っていない'}`, 2.2);
        break;
      case 'boom':
        w.pop(e.pos, e.hit);
        a.blast(far(e.pos));
        break;
      case 'locked':
        a.lockedOn();
        if (d.player.missile.guide === 'rear') this.teach('rear', `後ろの敵を捕捉した。${this.touch ? 'ミサイルのボタン' : 'K'}で撃ち返せる`, 3);
        break;
      case 'opening':
        // 何度も起きるので、文字で知らせるのは初めの2回だけ。あとは敵の枠の「好機」で分かる
        if (e.foe === d.focus && this.openings++ < 2) this.say(`${d.def.name}の動きが鈍った。攻めどき`, 1.8);
        break;
      case 'dying':
        w.blast(e.foe.fighter.craft.pos, 0.5, false);
        a.blast(far(e.foe.fighter.craft.pos));
        // 何度も起きるときは、短めにする
        if (!over) this.slow = e.left ? 0.35 : s.run && !s.run.boss ? 0.6 : 1.3;
        if (e.left) {
          if (over) break;
          a.kill(false);
          this.lessonT = 0;
          this.say(`1機撃墜。残り${e.left}機`, 2);
        } else w.focusFoe = false;
        break;
      case 'down':
        w.blast(e.pos, 1.2, e.pos.y < 6);
        a.blast(far(e.pos) * 0.5);
        if (s.run || !d.down) break;
        if (over) {
          this.say(`${d.foes.length > 1 ? '最後の敵' : d.def.name}も墜ちた。相打ち`, 5);
          break;
        }
        a.complete();
        this.lessonT = 0;
        this.say(`${d.foes.length > 1 ? '敵をすべて' : `${d.def.name}を`}撃墜。${this.touch ? '右上の一時停止から帰投' : 'Enter で帰投'}`, 60);
        this.homeT = 9;
        break;
    }
  }

  /** ボスの大技の、予告・発動・終わり */
  private bossMove(e: Extract<DuelEvent, { type: 'foeUlt' }>, d: Duel) {
    const a = this.app.audio, u = e.foe.def.ults!.find((x) => x.kind === e.kind)!;
    if (e.phase === 'charge') a.omen(u.charge);
    else if (e.phase === 'start') {
      a.ult(u, 'start');
      if (e.kind === 'stealth') this.say('敵が姿を消した。弾と煙の出どころを追え', 3);
    } else if (d.outcome) return;
    else if (e.cut) this.say(`${u.name}を止めた`, 2);
    else if (e.kind === 'stealth') this.say('敵が姿を現した。攻めどき', 2);
    else if (!e.hit && (e.kind === 'laser' || e.kind === 'bird')) this.say(`${u.name}をかわした。攻めどき`, 2);
  }

  /** 連戦の進行 */
  private handleRun(e: RunEvent) {
    const { app, hud } = this, run = this.s.run!;
    switch (e.type) {
      case 'kill':
        app.audio.kill(e.boss);
        this.lessonT = 0;
        hud.award();
        this.say(`${e.name}を撃墜 +${fmt(e.points)}${e.tags.length ? `。${e.tags.join('、')}` : ''}`, 3);
        break;
      case 'choose':
        // 爆発を見せてから止める
        this.boardIn = 0.9;
        break;
      case 'next':
        if (!e.boss) break;
        app.audio.bossIn();
        hud.announce(run.first.name, `${run.first.rank}。ULT は「${run.first.ults!.map((u) => u.name).join('」「')}」`);
        break;
    }
  }

  /** 強化を選ばせる。選ぶまで、時間を止める */
  private openBoard() {
    const { app, s } = this, run = s.run!;
    if (!run.choices || this.ended) return;
    app.input.reset();
    this.pad?.release();
    app.audio.quiet();
    this.board = perkBoard(run, (i) => {
      const p = run.choose(i, s.duel!);
      if (!p || !this.board) return;
      this.board.el.remove();
      this.board = null;
      app.audio.buy();
      app.input.reset();
      app.grabMouse();
      this.say(`${p.name}。${p.desc}`, 2.2);
    });
    this.el.append(this.board.el);
    // マウスの固定が外れても、一時停止にはしない(board があるので setPause が無視する)
    app.releaseMouse();
  }

  onKey(code: string) {
    const i = ['Digit1', 'Digit2', 'Digit3'].indexOf(code);
    if (i < 0) return;
    if (this.board) this.board.pick(i);
    else if (!this.paused) this.flow?.pick(i);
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
        this.say(`コース完走 ${e.time.toFixed(2)}秒${e.par ? '、目標達成' : ''}　${this.touch ? '右上の一時停止から帰投' : 'Enter で帰投'}、このまま飛び続けてもよし`, 60);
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
      case 'run':
        this.handleRun(e.e);
        break;
      case 'war':
        this.flow!.on(e.e);
        break;
      case 'seat':
        this.flow!.seat(e.id);
        break;
      case 'airborne':
        app.audio.release();
        w.shake = 0.4;
        break;
      case 'crash':
        w.explode(s.craft.pos, e.what === 'sea');
        // 沈む船を見せている間に、無人の自機が墜ちても、音と知らせは出さない
        if (this.flow?.outside) break;
        app.audio.quiet();
        app.audio.crash();
        this.lessonT = 0;
        if (this.flow) {
          // 母艦戦では、機体を失っても戦いは続く
          this.pad?.release();
          this.flow.crashed(e.what);
          break;
        }
        this.say(crashText(e.what, s.stage), 5);
        this.ended = 0.001;
        this.el.classList.add('over');
        this.pad?.release();
        break;
    }
  }

  update(dt: number) {
    const { app, s } = this, w = app.world;
    const { flow } = this, acts = app.input.take();
    if (this.board) this.board.pad(acts);
    else if (flow?.choosing) {
      if (!this.paused) flow.pad(acts);
      if (acts.includes('pause')) this.act('pause');
    } else for (const a of acts) this.act(a);
    if (this.boardIn > 0 && !this.paused && (this.boardIn -= dt) <= 0) this.openBoard();
    const still = this.paused || !!this.board;
    if (still) dt = 0;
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
    if (!still) {
      if (input.barrel && !s.craft.rolling && s.phase === 'flight' && s.seat !== 'turret') app.audio.whoosh();
      w.lookBack = app.input.lookBack && !s.seat;
      // 狙う敵を替えるための短押しでは、カメラを動かさない
      const several = !!s.duel && s.duel.foes.length > 1 && s.duel.live.length > 1;
      w.focusFoe = app.input.focus && (!several || app.input.focusFor >= TAP) && !!s.duel && s.duel.dying < 0 && s.duel.enemy.alive && !s.duel.enemy.hidden && s.phase === 'flight' && !s.seat;
      s.climate.clock = atmo.uTime.value;
      for (const e of s.update(input, dt)) this.handle(e);
      this.weather(s);
      w.syncSession(s, dt);
      if (s.seat) w.updateSeat(s, dt);
      this.pad?.sync(s, this.hud.seen);
      if (s.duel) {
        w.syncDuel(s.duel, dt);
        this.duelSound(dt);
      }
      flow?.update(dt);
      if (this.ended === 99) return;
      this.el.classList.toggle('over', !!this.ended || (!!flow && !flow.flying));
      if (!this.ended && !flow?.outside) {
        if (!s.seat) w.updateChase(s, dt);
        const c = s.craft;
        // 母艦の砲座では、機体の音は聞こえない
        if (s.seat !== 'turret') app.audio.engine({ throttle: s.phase === 'flight' ? c.throttle : 1, boost: c.boosting, speed: c.speed, g: c.g });
      }
    }
    const outside = !!flow?.outside && !this.ended, [focus, reach] = outside ? flow!.camera(dt) : [s.aimPos, s.phase === 'stroke' ? 75 * s.size : s.seat === 'turret' ? 60 : 26] as const;
    if (this.ended > 0 && this.ended < 50) {
      this.ended += dt;
      w.watchCrash(s, dt);
      if (this.ended > 2.6) this.finish();
    }
    w.update(dt, focus, reach);
    const away = !!this.ended || outside;
    app.pipeline.blur = away ? 0 : w.rush;
    app.pipeline.swing = away || still || s.seat ? 0 : w.swing;
    app.pipeline.screen = away ? null : w.screen;

    this.lessonT -= dt;
    if (this.msgT > 0 && (this.msgT -= dt) <= 0) {
      this.msg.classList.remove('on');
      this.hud.floor = 0;
    }
    this.nextLesson(dt);
    const c = s.craft;
    const ahead = Math.max(0, s.terrain.heightAt(c.pos.x + c.vel.x * 1.6, c.pos.z + c.vel.z * 1.6));
    const warn = !this.ended && s.phase === 'flight' && !outside && !s.seat && c.pos.y + Math.min(0, c.vel.y) * 1.6 < ahead + 8;
    if (warn && !still && (this.warnT -= dt) <= 0) {
      app.audio.warn();
      this.warnT = 0.5;
    }
    if (this.ended || (outside && s.battle!.outcome)) this.hud.clear();
    else this.hud.draw(s, w.camera, { best: save.data.records[s.stage.id]?.bestTime ?? null, warn, touch: this.touch, lefty: this.touch && save.data.settings.lefty, time: this.t, grab: app.mouseSteer && !app.input.captured && !still && !flow?.choosing });
  }

  private duelSound(dt: number) {
    const d = this.s.duel!, a = this.app.audio, me = d.player, u = d.ult;
    const fired = Math.round((d.shots - this.shots) / me.gun.pellets);
    this.shots = d.shots;
    a.shots(me.gun, fired, me.gun.rate * me.rapid, me.glow);
    if (fired && this.touch && !d.outcome && !this.s.seat) this.teach('slide', '機銃を押したまま、加速へ指を滑らせると、両方効く', 4);
    const { battle } = this.s, over = this.ended > 0 || (battle ? !!battle.outcome || !this.flow!.flying : d.down);
    a.ultHum(u.spec, over ? null : u.phase, u.t / (u.spec.charge || 1), dt);
    // 魂喰い: 吸い込む音。当てるたびに鳴らすと細切れになるので、まとまった量ごとに鳴らす
    if (this.drained > 9) {
      ULT_CUES.drain(a, clamp(this.drained / 60 + u.surge, 0, 1));
      this.drained = 0;
    }
    if (over) return;
    // 手綱は捕捉がいらないので、捕捉音を鳴らし続けない
    if (me.missiles > 0 && me.missile.guide !== 'nose') a.seeker(me.lock, dt);
    const m = d.incoming('player');
    this.threatT -= dt;
    if (m && this.threatT <= 0) {
      // 届くまでの時間が短いほど間隔が詰まり、避けどきに入ると音が高くなる
      a.missileWarn(m.time < DODGE.from);
      this.threatT = clamp(m.time * 0.16, 0.09, 0.42);
    }
  }
}
