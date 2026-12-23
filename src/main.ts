import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import './ui/style.css';
import './ui/flight.css';
import { App } from './app/app';

const boot = window as unknown as { booted?: boolean; bootFail(text: string): void };
boot.booted = true;

const curtain = document.getElementById('curtain')!;
curtain.classList.add('on');

try {
  const app = new App(document.getElementById('view') as HTMLCanvasElement);
  if (import.meta.env.DEV) (window as unknown as { app: App }).app = app;
  await app.start();
} catch (e) {
  console.error(e);
  boot.bootFail(document.createElement('canvas').getContext('webgl2')
    ? `起動中に問題が起きました(${e instanceof Error ? e.message : e})。ページを再読み込みしてください。`
    : '3D表示を開始できませんでした。ブラウザのハードウェアアクセラレーション(WebGL2)が有効か確認してください。');
}
