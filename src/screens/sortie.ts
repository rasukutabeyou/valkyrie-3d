import type { App } from '../app/app';
import type { Screen } from '../app/screen';
import { CLIMATES } from '../data/climate';
import { LEVELS, opById, OPS, PLANES } from '../data/fleet';
import { BOSSES, CHOICES, opponentById } from '../data/opponents';
import { partById } from '../data/parts';
import { duelKey, fleetKey, MISSIONS, save, type Mission } from '../data/save';
import { AFLOAT, stageById, STAGES, type StageDef } from '../data/stages';
import { SUPPLIES } from '../data/supplies';
import { EVERY } from '../sim/gauntlet';
import { arrowFocus, fmt, fmtTime, h, panelScreen, segmented } from '../ui/dom';
import { bestText, gearNote } from '../ui/fleet';
import { stageMap } from '../ui/map';
import { armsList, planeArt } from '../ui/planes';
import { stageArt } from '../ui/stage-art';
import { OverviewBackdrop } from './backdrop';
import { customAt } from './custom';

const LEVEL = ['練習', '初級', '中級', '上級'];

export class SortieScreen implements Screen {
  readonly view = 'world' as const;
  readonly inset = true;
  readonly el: HTMLElement;
  private stage: StageDef = stageById(save.data.lastStage);
  private readonly bg: OverviewBackdrop;
  private readonly list = h('div', { class: 'areas', attrs: { role: 'group', 'aria-label': '空域' } });
  private readonly climate = h('div', { class: 'climate' });
  private readonly detail = h('div');
  private readonly notice = h('p', { class: 'notice' }, h('b', { text: '上級者向け' }), '敵が多く、3機を乗り換えながら戦います。装備を整えてから挑んでください。');
  private readonly body;
  private readonly start = h('button', { class: 'btn go', attrs: { 'data-autofocus': '' }, onclick: () => {
    this.app.audio.confirm();
    void this.app.go('sortie/launch');
  } });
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
    const p = panelScreen(app, 'sortie', { body: [mission, this.notice, h('h2', { text: '空域' }), this.list, this.climate, this.detail], footer: [this.start] });
    this.el = p.el;
    this.body = p.body;
    p.panel.classList.add('sortie');
    arrowFocus(p.panel);
    this.paint();
  }

  enter() {
    // 装備を替えて戻ったら、機体の札を見ていた所から続ける
    if (customAt.from) this.body.scrollTop = customAt.from.scroll;
    customAt.from = null;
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
      // 初めて見る空域は、材質の組み立てで1コマ目が止まる。それが終わってから、明るくする
      requestAnimationFrame(() => requestAnimationFrame(() => {
        curtain.classList.remove('on');
        this.loading = false;
      }));
    }, 270);
  }

  private paint() {
    const { lastMission } = save.data, course = lastMission === 'course', fleet = lastMission === 'fleet';
    this.list.replaceChildren(...STAGES.map((s) => {
      // 名前は「暁の / 群島」のように、2行にそろえる
      const cut = s.name.indexOf('の') + 1;
      return h('button', { onclick: () => this.pick(s), attrs: { 'aria-pressed': String(s === this.stage) } },
        stageArt(s), h('span', { class: 'num', text: s.time }), h('b', {}, s.name.slice(0, cut), h('br'), s.name.slice(cut)), course ? h('em', { text: LEVEL[s.level] }) : null);
    }));
    this.paintClimate();
    this.detail.className = course ? 'stage-detail' : '';
    this.notice.hidden = !fleet;
    this.start.textContent = `${PLANES[save.data.plane]}で出撃`;
    this.detail.replaceChildren(...{ duel: () => this.duelDetail(), gauntlet: () => this.runDetail(), fleet: () => this.fleetDetail(), course: () => this.courseDetail() }[lastMission]());
  }

  /** 選んだ空域の環境。影響のない空域では、控えめに1行だけ */
  private paintClimate() {
    const def = CLIMATES[this.stage.climate], c = (save.data.lastMission === 'course' && def.course) || def;
    this.climate.style.setProperty('--tint', `#${this.stage.tint.toString(16).padStart(6, '0')}`);
    this.climate.classList.toggle('plain', !c.bad);
    this.climate.replaceChildren(h('p', {}, h('b', { text: def.name }), c.desc, save.data.lastMission === 'fleet' && this.stage.surface === 'lava' ? AFLOAT : null),
      ...(c.bad && c.good ? [h('dl', {}, h('div', {}, h('dt', { class: 'lose', text: '注意' }), h('dd', { text: c.bad })), h('div', {}, h('dt', { text: '有利' }), h('dd', { text: c.good })))] : []));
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

  private fleetDetail() {
    const d = save.data, op = opById(d.lastOp), r = d.fleets[fleetKey(op.id, this.stage.id, d.fleetLevel)];
    /** 選び直したら保存して書き直し、押した所に焦点を戻す */
    const redo = (group: string) => {
      save.commit();
      this.app.audio.move();
      this.paint();
      this.detail.querySelector<HTMLElement>(`[aria-label="${group}"] [aria-pressed="true"]`)?.focus({ preventScroll: true });
    };
    const ride = (i: number) => {
      save.choosePlane(i);
      this.app.applyLoadout();
    };
    const cards = d.planes.map((l, i) => h('div', {},
      h('button', { class: 'pick', attrs: { 'aria-pressed': String(i === d.plane) }, onclick: () => {
        ride(i);
        redo('最初に乗る機体');
      } }, h('span', { class: 'name' }, h('b', { text: PLANES[i] }), h('span', { text: partById(l.body).name })), planeArt(l), armsList(l)),
      h('button', { class: 'btn quiet', text: '装備を替える', attrs: { 'aria-label': `${PLANES[i]}の装備を替える` }, onclick: () => {
        ride(i);
        customAt.from = { path: 'sortie', scroll: this.body.scrollTop };
        this.app.audio.confirm();
        void this.app.go('hangar/custom');
      } })));
    const warn = gearNote(d.planes), best = bestText(op.id, r?.best);
    return [
      h('h2', { text: OPS.length > 1 ? '作戦' : op.name }),
      ...(OPS.length > 1 ? [segmented(OPS, op.id, (id) => {
        d.lastOp = id;
        redo('作戦');
      }, '作戦')] : []),
      h('p', { class: 'op-desc', text: op.desc }),
      h('dl', { class: 'terms' }, h('dt', { text: '勝ち' }), h('dd', { text: op.win }), h('dt', { class: 'lose', text: '負け' }), h('dd', { text: op.lose })),
      h('h2', { text: '難しさ' }),
      segmented(LEVELS, d.fleetLevel, (id) => {
        d.fleetLevel = id;
        redo('難しさ');
      }, '難しさ'),
      h('dl', { class: 'facts' },
        ...this.fact('成功', r ? `${r.wins} / ${r.tries}回` : 'まだ挑んでいません'),
        ...this.fact('自己ベスト', best ? `${op.id === 'guard' ? '母艦の耐久 ' : ''}${best}` : 'なし')),
      h('h2', { text: '最初に乗る機体' }),
      h('p', { class: 'op-desc' }, '墜とされても、次の機体を選んで、すぐ母艦から飛び立てます。墜ちた機体は、1分ほどで直ります。', warn ? h('b', { text: warn }) : null),
      h('div', { class: 'plane-cards', attrs: { role: 'group', 'aria-label': '最初に乗る機体' } }, ...cards),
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
