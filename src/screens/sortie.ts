import type { App } from '../app/app';
import type { Screen } from '../app/screen';
import { CHOICES, opponentById } from '../data/opponents';
import { partById } from '../data/parts';
import { save, type Mission } from '../data/save';
import { stageById, STAGES, type StageDef } from '../data/stages';
import { SUPPLIES } from '../data/supplies';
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
    const mission = segmented<Mission>([{ id: 'duel', name: '空中戦' }, { id: 'course', name: 'コース飛行' }], save.data.lastMission, (m) => {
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
    const duel = save.data.lastMission === 'duel';
    this.list.replaceChildren(...STAGES.map((s) =>
      h('button', { onclick: () => this.pick(s), attrs: { 'aria-pressed': String(s === this.stage) } },
        h('span', { class: 'num', text: s.time }), h('b', { text: s.name }), duel ? null : h('em', { text: LEVEL[s.level] }))));
    this.detail.className = duel ? '' : 'stage-detail';
    this.detail.replaceChildren(...(duel ? this.duelDetail() : this.courseDetail()));
  }

  private readonly fact = (k: string, v: string) => [h('dt', { text: k }), h('dd', { class: 'num', text: v })];

  private duelDetail() {
    const cur = opponentById(save.data.lastOpponent), r = save.data.duels[cur.id];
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
      h('div', { class: 'foe-detail' }, h('p', { text: cur.desc }),
        cur.target ? null : h('dl', { class: 'facts' },
          ...this.fact('撃墜報酬', `${fmt(cur.reward)} Cr`),
          ...this.fact('戦績', r ? `${r.wins}勝 ${r.losses}敗` : 'なし'),
          ...this.fact('最短撃墜', r?.bestTime ? fmtTime(r.bestTime) : 'なし'))),
    ];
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
