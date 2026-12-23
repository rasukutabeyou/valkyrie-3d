import { REVISION } from 'three';
import type { App } from '../app/app';
import { h, panelScreen } from '../ui/dom';
import { ExtrasBase } from './extras';

export class AboutScreen extends ExtrasBase {
  readonly el: HTMLElement;
  constructor(app: App) {
    super(app);
    this.el = panelScreen(app, 'extras/about', {
      body: [
        h('ul', { class: 'spec' },
          h('li', {}, h('span', { text: 'バージョン' }), h('b', { text: '0.1.0' })),
          h('li', {}, h('span', { text: '3D表示' }), h('b', { text: `Three.js r${REVISION}(MIT)` })),
          h('li', {}, h('span', { text: '英数字の書体' }), h('b', { text: 'Barlow Condensed(OFL)' }))),
        h('p', { class: 'lead', text: '機体、空母、島、雲、音は、すべてこのゲームのコードで作っています。' }),
      ],
    }).el;
  }
}
