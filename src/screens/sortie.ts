import type { App } from '../app/app';
import type { Screen } from '../app/screen';
import { BOSSES, CHOICES, opponentById } from '../data/opponents';
import { partById } from '../data/parts';
import { duelKey, MISSIONS, save, type Mission } from '../data/save';
import { stageById, STAGES, type StageDef } from '../data/stages';
import { SUPPLIES } from '../data/supplies';
import { EVERY } from '../sim/gauntlet';
import { fmt, fmtTime, h, panelScreen, segmented } from '../ui/dom';
import { stageMap } from '../ui/map';
import { OverviewBackdrop } from './backdrop';

const LEVEL = ['練習', '初級', '中級', '上級'];

export class SortieScreen implements Screen {
  readonly view = 'world' as const;
  readonly inset = true;
  readonly el: HTMLElement;
  private stage: StageDef = stageById(save.data.lastStage);
  private readonly bg: OverviewBackdrop;
  private readonly list = h('div', { class: 'stages' });
  private readonly detail = h('div');
  private loading = false;
  private readonly maps = new Map<string, HTMLCanvasElement>();

  constructor(private readonly app: App) {
    this.bg = new OverviewBackdrop(app);
    app.audio.engine(null);
    const mission = segmented<Mission>(MISSIONS, save.data.lastMission, (m) => {
      save.data.lastMission = m;
      save.commit();
      app.audio.move();
      this.bg.showCourse(m === 'course');
      this.paint();
    }, '任務');
    mission.classList.add('mission');
    const p = panelScreen(app, 'sortie', {
      body: [mission, h('h2', { text: '空域' }), this.list, this.detail],
      footer: [h('button', { class: 'btn go', text: '出撃', attrs: { 'data-autofocus': '' }, onclick: () => {
        app.audio.confirm();
        void app.go('sortie/launch');
      } })],
    });
    this.el = p.el;
    this.paint();
  }

  prepare() {
    this.bg.prepare(this.stage);
    this.bg.showCourse(save.data.lastMission === 'course');
  }
  update(dt: number) { this.bg.update(dt); }

  private pick(s: StageDef) {
    if (s === this.stage || this.loading) return;
    this.stage = s;
    save.data.lastStage = s.id;
    save.commit();
    this.app.audio.move();
    this.paint();
    this.list.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
    // 地形の生成で一瞬止まるので、暗くしてから切り替える
    this.loading = true;
    const curtain = document.getElementById('curtain')!;
    curtain.classList.add('on');
    setTimeout(() => {
      this.prepare();
      this.app.renderer.toneMappingExposure = s.exposure;
      curtain.classList.remove('on');
      this.loading = false;
    }, 270);
  }

  private paint() {
    const { lastMission } = save.data, course = lastMission === 'course';
    this.list.replaceChildren(...STAGES.map((s) =>
      h('button', { onclick: () => this.pick(s), attrs: { 'aria-pressed': String(s === this.stage) } },
        h('span', { class: 'num', text: s.time }), h('b', { text: s.name }), course ? h('em', { text: LEVEL[s.level] }) : null)));
    this.detail.className = course ? 'stage-detail' : '';
    this.detail.replaceChildren(...{ duel: () => this.duelDetail(), gauntlet: () => this.runDetail(), fleet: () => this.fleetDetail(), course: () => this.courseDetail() }[lastMission]());
  }

  private readonly fact = (k: string, v: string) => [h('dt', { text: k }), h('dd', { class: 'num', text: v })];

  private duelDetail() {
    const cur = opponentById(save.data.lastOpponent), n = save.data.foeCount, r = save.data.duels[duelKey(cur.id, n)];
    const foes = h('div', { class: 'stages foes' }, ...CHOICES.map((o) => {
      const dot = h('i', { class: 'livery' });
      dot.style.background = `#${(partById(o.loadout.livery!).look!.top as number).toString(16).padStart(6, '0')}`;
      return h('button', { attrs: { 'aria-pressed': String(o === cur) }, onclick: () => {
        save.data.lastOpponent = o.id;
        save.commit();
        this.app.audio.move();
        this.paint();
        this.detail.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
      } }, dot, h('b', { text: o.name }), h('span', { class: 'num', text: o.rank }), h('em', { text: LEVEL[o.level] }));
    }));
    return [
      h('h2', { text: '相手' }), foes,
      ...(cur.target ? [] : [h('h2', { text: '敵の数' }), segmented<number>([1, 2, 3].map((id) => ({ id, name: `${id}機` })), n, (id) => {
        save.data.foeCount = id;
        save.commit();
        this.app.audio.move();
        this.paint();
        this.detail.querySelector<HTMLElement>('.seg [aria-pressed="true"]')?.focus({ preventScroll: true });
      }, '敵の数')]),
      h('div', { class: 'foe-detail' }, h('p', { text: cur.desc }),
        n > 1 && !cur.target ? h('p', { text: `${n}機で連携し、入れ替わりながら攻めてきます。1機ずつは墜としやすくなりますが、1機を追う間に、別の1機が後ろに回り込みます。` }) : null,
        cur.target ? null : h('dl', { class: 'facts' },
          ...this.fact('撃墜報酬', `${fmt(cur.reward * n)} Cr`),
          ...this.fact('戦績', r ? `${r.wins}勝 ${r.losses}敗` : 'なし'),
          ...this.fact('最短撃墜', r?.bestTime ? fmtTime(r.bestTime) : 'なし'))),
    ];
  }

  private runDetail() {
    const r = save.data.runs[this.stage.id], far = Math.max(0, ...Object.values(save.data.runs).map((x) => x.kills));
    return [
      h('div', { class: 'foe-detail' },
        h('p', { text: `敵が1機ずつ現れます。墜とされるまで、何機倒せるかに挑みます。自機の傷は次の戦いに残り、${EVERY.perk}機倒すごとに強化を1つ選べます。` }),
        h('p', { text: '素早く倒す、傷つかずに倒す、ULT でとどめを刺すと、得点の倍率が上がります。' }),
        h('dl', { class: 'facts' },
          ...this.fact('最高得点', r ? fmt(r.best) : 'なし'),
          ...this.fact('最多撃墜', r ? `${r.kills}機` : 'なし'),
          ...this.fact('挑戦', `${r?.tries ?? 0}回`))),
      h('h2', { text: `${EVERY.boss}機ごとに、ULT を使うボス` }),
      // 会ったことのないボスは伏せておく
      h('ol', { class: 'bosses' }, ...BOSSES.map((b, i) => {
        const n = (i + 1) * EVERY.boss, met = far >= n - 1;
        return h('li', { class: met ? '' : 'unknown' }, h('span', { class: 'num', text: `${n}機目` }), h('b', { text: met ? b.name : '？？？' }), h('em', { text: met ? b.ults![0].name : '' }));
      })),
    ];
  }

  private fleetDetail(): HTMLElement[] {
    return [];
  }

  private courseDetail() {
    const s = this.stage, r = save.data.records[s.id];
    if (!this.maps.has(s.id)) this.maps.set(s.id, stageMap(s));
    return [
      this.maps.get(s.id)!,
      h('div', {},
        h('p', { text: s.desc }),
        h('dl', { class: 'facts' },
          ...this.fact('ゲート', `${s.gates.length}`),
          ...this.fact('目標', `${s.par}秒`),
          ...this.fact('完走報酬', `${fmt(s.reward)} Cr`),
          ...this.fact('自己ベスト', r?.bestTime ? fmtTime(r.bestTime) : 'なし'),
          ...this.fact('持ち込み', SUPPLIES.map((x) => `${x.name} ${save.data.supplies[x.id]}`).join('、')))),
    ];
  }
}
