import { REVISION } from 'three';
import font from '../../node_modules/@fontsource/barlow-condensed/LICENSE?raw';
import three from '../../node_modules/three/LICENSE?raw';
import { version } from '../../package.json';
import type { App } from '../app/app';
import { h, panelScreen } from '../ui/dom';
import { FlybyBacked } from './base';

export class AboutScreen extends FlybyBacked {
  readonly el: HTMLElement;
  constructor(app: App) {
    super(app, 'extras');
    this.el = panelScreen(app, 'extras/about', {
      body: [
        h('ul', { class: 'spec' },
          h('li', {}, h('span', { text: 'バージョン' }), h('b', { text: version })),
          h('li', {}, h('span', { text: '3D表示' }), h('b', { text: `Three.js r${REVISION}(MIT)` })),
          h('li', {}, h('span', { text: '英数字の書体' }), h('b', { text: 'Barlow Condensed(OFL)' }))),
        h('p', { class: 'lead', text: '機体、空母、島、雲、音は、すべてこのゲームのコードで作っています。' }),
        ...[['Three.js', three], ['Barlow Condensed', font]].map(([name, text]) => h('details', { class: 'license' }, h('summary', { text: `${name} のライセンス` }), h('pre', { text }))),
      ],
    }).el;
  }
}
