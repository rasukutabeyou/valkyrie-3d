import { copyFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

/** 遊べる1枚版。プロジェクト直下に置き、ダブルクリックで始められるようにする */
const PLAY = 'VALKYRIE.html';

/** index.html の案内先を、出力先に合わせて書き換える */
const guide = (to: string): Plugin => ({
  name: 'play-guide',
  transformIndexHtml: { order: 'pre', handler: (html) => html.replace(`'./${PLAY}'`, `'${to}'`) },
});

const publish: Plugin = {
  name: 'play-file',
  closeBundle: () => copyFileSync('dist-single/index.html', PLAY),
};

// npm run build: 公開用一式を dist/ に出力
// npm run build:single: HTML 1枚を dist-single/index.html と VALKYRIE.html に出力
export default defineConfig(({ command, mode }) => {
  const single = mode === 'single';
  return {
    base: './',
    plugins: single ? [guide(''), viteSingleFile(), publish] : command === 'build' ? [guide(`../${PLAY}`)] : [],
    build: {
      target: 'es2022',
      outDir: single ? 'dist-single' : 'dist',
      chunkSizeWarningLimit: 1500,
    },
  };
});
