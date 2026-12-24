import type { App } from '../app/app';
import type { Screen } from '../app/screen';
import { partById } from '../data/parts';
import { save } from '../data/save';
import { opponentById } from '../data/opponents';
import { stageById } from '../data/stages';
import type { FleetResult } from '../sim/session';
import { fmt, fmtTime, h, panelScreen } from '../ui/dom';
import { bestText, opTitle, verdictOf } from '../ui/fleet';
import { OverviewBackdrop } from './backdrop';

const fact = (k: string, v: string) => [h('dt', { text: k }), h('dd', { class: 'num', text: v })];

/** 母艦戦の結果。大きく出すのは、自己ベストで比べる値(母艦防衛は母艦の耐久、敵艦強襲は時間) */
function fleetHead(f: FleetResult, stage: string) {
  const [text, tone] = verdictOf(f), guard = f.op === 'guard', ship = `${Math.ceil(f.ship * 100)}%`, best = bestText(f.op, f.best);
  const mark = f.newBest ? '自己ベスト更新' : best ? `自己ベスト ${best}` : '';
  return [
    h('p', { class: `verdict ${tone}` }, h('b', { text }), h('span', { text: opTitle(f.op, f.level) })),
    f.won ? h('p', { class: 'time' }, h('span', { class: 'num', text: guard ? ship : fmtTime(f.time) }), h('em', {}, ...(guard ? ['母艦に残った耐久', h('br')] : []), mark)) : null,
    h('dl', { class: 'facts' },
      ...fact('空域', stage),
      ...(f.ship > 0 && !(f.won && guard) ? fact('母艦に残った耐久', ship) : []),
      ...(f.parts ? fact('敵艦の壊した部位', `${f.parts.done} / ${f.parts.all}`) : []),
      ...fact('撃墜', `${f.kills}機`),
      ...fact('撃ち落とした対艦ミサイル', `${f.stopped}発`),
      ...fact('失った機体', `${f.lost}機`),
      ...(f.won && !guard ? [] : fact('かかった時間', fmtTime(f.time))),
      ...(f.won || !best ? [] : fact('自己ベスト', best))),
  ];
}

export class ResultScreen implements Screen {
  readonly view = 'world' as const;
  readonly inset = true;
  readonly el: HTMLElement;
  private readonly bg: OverviewBackdrop;

  constructor(private readonly app: App) {
    this.bg = new OverviewBackdrop(app);
    const r = app.result;
    if (!r) {
      this.el = panelScreen(app, 'sortie/result', { body: [h('p', { text: 'まだ飛行の結果がありません。' })] }).el;
      return;
    }
    const s = stageById(r.stageId);
    const run = r.run, d = r.duel, foe = d ? opponentById(d.opponentId) : null, won = d?.outcome === 'win';
    const head = r.fleet ? fleetHead(r.fleet, s.name) : run ? [
      h('p', { class: `verdict ${run.kills ? 'good' : 'bad'}` }, h('b', { text: `${run.kills}機を撃墜` }), h('span', { text: s.name })),
      h('p', { class: 'time' }, h('span', { class: 'num', text: fmt(run.score) }), h('em', { text: run.newBest ? '最高得点を更新' : `最高 ${fmt(run.best)}` })),
      h('dl', { class: 'facts' },
        ...fact('倒したボス', `${run.bosses}機`),
        ...fact('最後の倍率', `×${run.mult.toFixed(2)}`),
        ...fact(r.cause === 'shot' ? '墜とされた相手' : '最後の相手', run.last),
        ...(r.cause && r.cause !== 'shot' ? fact('墜落の原因', { sea: '海面に接触', land: '地形に接触', ship: '空母に接触' }[r.cause]) : []),
        ...fact('戦った時間', fmtTime(run.time)),
        ...(run.perks.length ? fact('選んだ強化', run.perks.map((p) => (p.count > 1 ? `${p.name}×${p.count}` : p.name)).join('、')) : [])),
    ] : d
      ? [
        h('p', { class: `verdict ${won ? 'good' : d.outcome === 'lose' ? 'bad' : ''}` },
          h('b', { text: { win: '撃墜', trade: '相打ち', lose: r.cause === 'shot' ? '被撃墜' : '墜落', left: foe!.target ? '訓練を終了' : '戦闘を離脱' }[d.outcome] }), h('span', { text: d.count > 1 ? `${foe!.name} ${d.count}機` : `${foe!.name}(${foe!.rank})` })),
        won ? h('p', { class: 'time' }, h('span', { class: 'num', text: fmtTime(d.time) }), h('em', { text: r.newBest ? '最短記録' : '' })) : null,
        h('dl', { class: 'facts' },
          ...(d.count > 1 && !won ? fact('倒した数', `${d.kills} / ${d.count}`) : []),
          ...(won ? fact('決め手', { gun: '機銃', missile: 'ミサイル', ult: partById(save.data.loadout.ult).name, ground: '敵が墜落', crash: '空中接触' }[d.by]) : []),
          ...(r.cause && r.cause !== 'shot' ? fact(won ? '帰投中の墜落' : '墜落の原因', { sea: '海面に接触', land: '地形に接触', ship: '空母に接触' }[r.cause]) : []),
          ...(won || d.outcome === 'trade' ? [] : fact('敵に残った耐久', `${Math.ceil(d.foeHp * 100)}%`)),
          ...(r.crashed ? [] : fact('自機に残った耐久', `${Math.ceil(d.hp * 100)}%`)),
          ...fact('機銃の命中率', `${Math.round(d.accuracy * 100)}%`),
          ...fact('最高速度', `${Math.round(r.topSpeed * 1.944)} kt`)),
      ]
      : [
        h('p', { class: `verdict ${r.crashed ? 'bad' : r.completed ? 'good' : ''}` },
          h('b', { text: r.completed ? 'コース完走' : r.crashed ? '機体を喪失' : '途中で帰投' }), h('span', { text: s.name })),
        r.completed ? h('p', { class: 'time' }, h('span', { class: 'num', text: fmtTime(r.time) }), h('em', { text: r.newBest ? '自己ベスト更新' : r.time <= s.par ? '目標達成' : `目標まで ${(r.time - s.par).toFixed(1)}秒` })) : null,
        h('dl', { class: 'facts' },
          ...fact('ゲート', `${r.gates} / ${r.gateCount}`),
          ...fact('中央通過', `${r.centers}`),
          ...fact('最高速度', `${Math.round(r.topSpeed * 1.944)} kt`)),
      ];
    this.el = panelScreen(app, 'sortie/result', {
      body: [
        ...head,
        h('h2', { text: '報酬' }),
        h('ul', { class: 'ledger' },
          ...r.lines.map((l) => h('li', {}, h('span', { text: l.label }), h('b', { class: 'num', text: `${l.value < 0 ? '−' : ''}${fmt(Math.abs(l.value))}` }))),
          h('li', { class: 'sum' }, h('span', { text: '合計' }), h('b', { class: 'num', text: `${fmt(r.total)} Cr` }))),
      ],
      footer: [
        // 射撃訓練は装備を試す場なので、すぐ付け替えに戻れるようにする
        h('button', { class: 'btn quiet', text: foe?.target ? '装備を替える' : '格納庫へ', onclick: () => { app.audio.confirm(); void app.go(foe?.target ? 'hangar/custom' : 'hangar'); } }),
        h('button', { class: 'btn go', text: 'もう一度出撃', attrs: { 'data-autofocus': '' }, onclick: () => { app.audio.confirm(); void app.go('sortie/launch'); } }),
      ],
    }).el;
  }
  prepare() { this.bg.prepare(stageById(this.app.result?.stageId ?? save.data.lastStage)); }
  update(dt: number) { this.bg.update(dt); }
}
