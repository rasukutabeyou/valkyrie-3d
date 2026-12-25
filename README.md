# VALKYRIE 3D v2

空母から発艦して飛ぶ、ブラウザで動く3D飛行ゲーム。Three.js + TypeScript + Vite。

## 遊ぶ

公開版: https://rasukutabeyou.github.io/valkyrie-3d/

手元で遊ぶなら、**`VALKYRIE.html` をブラウザで開く**(`npm run build:single` で作る)。これ1枚で動き、別の PC にコピーしてもよい。

直下の `index.html` と `dist/index.html` は開発・公開用の部品で、直接開いても動かない(開くと `VALKYRIE.html` へ移る)。

セーブは、開いた場所(URL やファイル)ごとに、ブラウザの中に残る。別の場所へ移すときは、ゲーム設定の「セーブデータ」で書き出して、移した先で読み込む。

## 開発する

```bash
npm install
npm run dev            # 開発用。表示された URL をブラウザで開く
npm run dev -- --host  # 同じ LAN のスマホや別 PC から開く
npm test               # 飛行モデル、カメラ、空中戦、コース、セーブのテスト
npm run balance        # 自動対戦で、相手ごとの勝率と決着時間を測る(キー、スマホの操縦桿、マウス)
npx vite-node tools/missile.ts guide  # 画面の指示どおりに動いたとき、ミサイルを避けられるかを測る
npx vite-node tools/gun.ts [bout]     # 機銃の命中率を、照準の補助の強さごとに測る(bout は対戦での値)
npx vite-node tools/arms.ts gun       # 武器を1つずつ測る(gun、missile、ult)
npx vite-node tools/gauntlet.ts 20    # 連戦を自動で遊び、何機目まで進めるかを測る(boss を付けると、ボスの ULT の強さ)
npx vite-node tools/squad.ts 40       # 敵が1〜3機のときの勝率を測る(操作と good を付けると、よい装備での値)
npx vite-node tools/fleet.ts guard 24 # 母艦戦の成功率を、難しさと装備ごとに測る(raid で敵艦強襲。後ろに難しさ 1〜3 と、操作か parts を付けられる。parts は装備ごとの向き不向き)
npx vite-node tools/parts.ts wing     # 装備を1つ替えたときの有利・不利を、自動対戦で測る(body、engine、wing、tank、gun、missile、ult)
npm run build:single   # VALKYRIE.html を作り直す
npm run build          # Web サーバーに置く公開用一式を dist/ に出力
```

## 公開する

`main` に push すると、GitHub Actions(`.github/workflows/pages.yml`)が `npm run build` をして、GitHub Pages に公開する。1〜2分かかる。進みぐあいと失敗のわけは、リポジトリの Actions タブに出る。

- はじめに1度だけ、リポジトリの Settings → Pages → Build and deployment の Source を「GitHub Actions」にする。
- 自動では型の検査だけをする。`npm test` は、push の前に手元で通しておく。
- 置き場所は `/valkyrie-3d/` の下になる。ファイルへの道は、すべて相対(`vite.config.ts` の `base: './'`)にしておく。
- 版の番号は `package.json` の `version`。「このゲームについて」と、書き出したセーブに出る。

## 画面の階層

`src/app/routes.ts` の一覧がそのまま親子関係と URL になる(`hangar/custom` の親は `hangar`)。

```
タイトル
├ 格納庫 hangar
│  ├ カスタム hangar/custom
│  └ 備品調達 hangar/supply
├ 戦闘     sortie(空中戦 / 連戦 / 母艦戦 / コース飛行、空域、相手、敵の数、作戦と難しさ、3機の装備)
│  └ 発艦 sortie/launch → 飛行 sortie/flight → 結果 sortie/result
├ ゲーム設定 settings
│  └ セーブ settings/data(書き出し、読み込み、直前のセーブに戻す)
└ その他 extras
   ├ 操作ガイド extras/controls
   ├ 飛行記録 extras/records
   └ このゲームについて extras/about
```

画面を足すには、`src/screens/` にファイルを1つ作り、`routes.ts` に1行書く。親画面のメニューには自動で並ぶ。

## フォルダ

| 場所 | 役割 |
|---|---|
| `src/app` | メインループ、画面遷移、入力 |
| `src/screens` | 各画面 |
| `src/sim` | 飛行、地形、コース、空中戦、ULT、出撃の進行。描画に依存しないのでテストできる |
| `src/render` | 海、空、雲、島、機体、空母、格納庫、エフェクト、追従カメラ(`chase.ts`)、解像度の自動調整(`adapt.ts`) |
| `src/render/airframes` | 機体の形(ツバメ、オオワシ。標準機は `jet-parts.ts`) |
| `src/render/addons` | 装備ごとの外付け部品 |
| `src/render/fx` | ULT と武器の演出。まとめ役は `ult-fx.ts`、半透明の機体は `ghost.ts` |
| `src/ui` | HUD、部品、スタイル |
| `src/data` | ステージ、パーツ、機関銃、ミサイル、ULT、相手、消耗品、セーブ |
| `src/audio` | 効果音の合成 |
| `tools` | 強さを測る道具。`human.ts` が、反応の遅れを持つ模擬の操縦者 |

- ステージを足す: `src/data/stages.ts` に1件追加。ゲートが地形に埋まっていないか、完走できるかは `npm test` が調べる。
  - 島の形(`kind`)は `src/sim/terrain.ts` の `islandHeight` が唯一の元で、当たり判定と絵の両方が使う。絵は `islands.ts`(氷山は `ice.ts`、玄武岩は `basalt.ts`)。
  - `surface: 'lava'` にすると、海の代わりに溶岩の面(`src/render/lava.ts`)になり、しぶきも火の粉に替わる(`fx/splash.ts`)。`sky.aurora` でオーロラ、`sea.ice` で流氷、`motes` で雪や火の粉が出る。
- 空域の環境(凍結、灼熱、雲隠れ、逆光): 名前と説明は `src/data/climate.ts`、効き目は `src/sim/climate.ts`、見せ方は `src/ui/climate.ts`。雲の中かどうかは、描いている雲と同じノイズ(`src/sim/noise-map.ts`)から決める。
- マウス操縦の追従の鋭さを変える: `src/sim/pointer.ts`。マウスの固定(ポインターロック)は `src/app/app.ts`。
- スマホの操作: ボタンの並びと見た目は `src/ui/pads.ts`(絵は `icons.ts`、色は `flight.css`)、指の動きの計算は `src/ui/thumbs.ts`、設定は `src/ui/touch-settings.ts`。
- 照準の補助(追従、減速、吸い付き)の強さを変える: `src/sim/aim.ts` の `AIM_LEVELS`。
- 機体の当たり判定: `src/sim/hull.ts`。機体の形を変えたら合わせて直す(`tests/hull.test.ts` がずれを検出する)。
- 相手を足す・強さを変える: `src/data/opponents.ts`。判断のしかたは `src/sim/pilot.ts`。敵の武器は `ENEMY_GUN`(`guns.ts`)と `ENEMY_MISSILE`(`missiles.ts`)。
- 敵が2機以上のとき: 1機ぶんの状態は `src/sim/foe.ts`。攻める番の回し方(`SQUAD`、`ATTACKERS`)と、狙う敵の選び方(`pick`)は `src/sim/duel.ts`。数に応じた弱め方は `opponents.ts` の `squad`。
- 連戦: 進み方、得点、敵の強くなり方は `src/sim/gauntlet.ts`。出てくる敵は `opponents.ts` の `ROSTER`(`from` が何機目から出るか)と `BOSSES`、強化は `src/data/perks.ts`。
- 母艦戦: 進み方(敵の波、近接防御、修理、勝敗)は `src/sim/battle.ts`、攻撃機の判断は `striker.ts`、対艦ミサイルと敵艦の砲台は `gear.ts`。敵の顔ぶれと難しさは `src/data/fleet-foes.ts` の `GRADES`、作戦と敵艦の部位の位置は `src/data/fleet.ts`。
  - 船の大きさの倍率は `src/data/fleet.ts` の `SCALE`、置き場所と当たり判定は `src/sim/ships.ts`。
  - 砲手の席(迎撃砲座と旋回射撃)は `src/sim/seat.ts`。照準と武器の向きは `Fighter.nose` で、席に着いている間だけ機体から離れる。砲座の絵は `src/render/turret.ts`、カメラは `World.updateSeat`。
  - 飛行画面での流れ(乗り換えの板、決着の場面、知らせ)は `src/screens/flight-battle.ts`、計器は `src/ui/battle-hud.ts`、板は `src/ui/plane-board.ts`。
  - 絵は `src/render/war.ts` がまとめる。敵艦の形は `enemy-ship*.ts`、火、煙、沈没、対艦ミサイルは `fx/ship-fx.ts`。
  - 3機ぶんの装備は `save.data.planes`。`save.data.loadout` は、選んでいる機体(`plane`)の装備と同じもの。
- ボスの ULT: 性能と避け方の案内は `src/data/foe-ults.ts`、動きは `src/sim/foe-ult.ts`。見た目は自機の ULT と共通(`ult-fx.ts` が、使う側と相手を入れ替えて描く)。
- 機体のレベル: 伸び方は `src/data/parts.ts` の `GROWTH`、上げる値段は `upgradeCost`(元の機体の値段から倍ずつ。無料の標準機は `worth`)。強さは、`tools/bout.ts` などの `level` を変えて測る。旋回は、少し上げるだけで勝率が大きく変わる。
- セーブの項目を足す: `src/data/save.ts` の `SaveData`、`defaultSave`、`parseSave`(知っている項目だけを拾う)。書き出したファイルの形と、入れ替える前のセーブは `src/data/backup.ts`、共有メニューやダウンロード、書き出しを勧める帯は `src/ui/backup.ts`。いつ勧めるかは `SaveStore` の `advance`。
- 装備を足す: `src/data/parts.ts` に1件追加すると、カスタムと備品調達に並ぶ。
  - 機関銃とミサイルは、同じ id で `src/data/guns.ts` / `missiles.ts` に性能も書く。
  - ULT は `src/data/ults.ts` に書く(改造も同じ場所)。動きは `src/sim/ult.ts`。新しい種類なら `UltKind`(`src/sim/arms.ts`)と、見た目(`src/render/ult-fx.ts`)も足す。
  - 機体の形は `src/render/airframes/` に作り、`jet.ts` の `AIRFRAMES` に登録する。取り決めは `src/render/airframe.ts`。
  - 外付けの部品の見た目は `src/render/addons/`(入口は `jet-addons.ts`)。どの機体にも、`mounts` の位置を頼りに付く。
  - 塗装の模様と、機体ごとの塗り分けの範囲(`FIT`)は `src/render/jet-materials.ts`。
- ULT ゲージのたまり方: `src/sim/ult.ts` の `GAIN`。種類ごとの差は `ults.ts` の `fill`。
- 操縦の重さを変える: `src/data/parts.ts` の `BASE_SPEC`(推力、旋回、ロール)と `src/app/keyaxis.ts`(キーの組み合わせによる強弱)。
- カメラの追い方を変える: `src/render/chase.ts` の先頭の定数。`tests/camera.test.ts` が旋回の応答と画面の揺れを測り、酔いやすくなる変更を検出する。
- モデル単体の確認(開発時): `/viewer.html?model=jet`(`carrier`、`hangar`、`enemy-ship` も可。敵艦の見方は `src/dev/ship-view.ts` の先頭)。
