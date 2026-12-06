# AGENTS.md — X Word Mute Plus

このファイルは **このプロジェクト固有** の作業指示です。グローバルの
`~/.config/opencode/AGENTS.md`（日本語で回答・`fd`/`rg` 優先・`uv` 使用など）も合わせて従ってください。

## 概要

Microsoft Edge 用の Manifest V3 拡張機能（`x.com` / `twitter.com`）。

- 登録ワードを含む X のポストを非表示にする
- **引用ポスト（引用元）内のワード**も検出し、その外側のポストも非表示にする（X 標準ワードミュートの補完）
- **ミュート対象ポストを引用したポスト**も非表示にする（`status` ID を追跡）
- 非表示のしかたを「細いバー（`bar`・高さ64px固定）」と「詰める（`collapse`）」から選べる
- `bar` では細いバーに薄いプレースホルダを重ねる

現在のバージョン: **1.2.0**（`manifest.json`）

## 技術スタック・制約

- Manifest V3 / 素の JavaScript（ビルド工程なし、npm 依存なし）
- 使用 API: `chrome.storage.sync`、`chrome.runtime`、コンテンツスクリプト、`MutationObserver`
- 権限: `storage` のみ + `x.com` / `twitter.com` のホスト権限。外部通信・データ送信はしない
- UI 文言・コメントは日本語。識別子は英語のまま
- 新しいライブラリを追加しない（必要なら理由を確認）。拡張 API の仕様確認は `ctx7` を使う

## ファイル構成

| ファイル | 役割 |
|---|---|
| `manifest.json` | MV3 定義、バージョン、権限、コンテンツスクリプト登録 |
| `content.js` | 本体。ポスト走査・ミュート判定・非表示の差分適用・設定監視 |
| `content.css` | `.xwmp-hidden` とモード別 CSS、プレースホルダ |
| `options.html/js/css` | 設定ページ（ワード管理・`hideMode` 切替・診断表示） |
| `popup.html/js/css` | ポップアップ（クイック追加・登録数） |
| `background.js` | インストール時に設定ページを開くだけ |
| `test/fixture.html` | X の DOM を模した固定 fixture |
| `test/smoke.mjs` | ミュート判定の回帰テスト |
| `test/scroll.mjs` | 高さ・スクロールバー安定性、プレースホルダのテスト |
| `test/mode-switch.mjs` | 設定画面のラジオ → 保存 → 開いている X タブ反映のテスト |
| `test/screenshots.mjs` | スクリーンショット生成（`test/screenshots/`） |
| `README.md` | 利用者向け説明・インストール・トラブルシュート |

## 動作の要点

### ミュート判定（`content.js`）

- 対象: `article[data-testid="tweet"]`。セルは `div[data-testid="cellInnerDiv"]`
- 本文と**ネストされた引用ポスト**の `[data-testid="tweetText"]` をまとめて検査する
- 文字列比較: **NFKC 正規化 + 小文字化 + 空白畳み込み**
  - ASCII 英数字のみのワード → 単語境界一致（`art` は `start` に一致しない）
  - 日本語など → 部分一致
- テキスト取得は独自の `nodeText()`。**`innerText` は使わない**
  （`display:none` / `visibility:hidden` で空になるため）。`<img alt>`（絵文字）も含める
- ミュートしたポストの `ownId`（`/status/<id>`）を `mutedStatusIds` に記録し、
  その ID を引用しているポスト（`quotedIds`）も非表示にする
- `ownId` は `<time>` の親リンクから取得。失敗時は引用セクション外の最初の status リンクへフォールバック

### 非表示モード（`hideMode`）

`<html>` に `xwmp-mode-bar` / `xwmp-mode-collapse` のどちらかを付与する。

- `bar`（既定）: `.xwmp-hidden` を **高さ 64px 固定**（`--xwmp-bar-height`）の細いバーにする。
  - 大きな画像付きポストでも縦幅を取りすぎない。0px にはしない
  - 中身は `visibility:hidden`（`.xwmp-hidden *` も指定）で隠す
  - `.xwmp-hidden::after` で薄いプレースホルダ（`position:absolute`、`pointer-events:none`）。
    `visibility:visible !important` で親の hidden を打ち消す。バーの高さには寄与しない
- `collapse`: `display:none`。隙間は残らないが総高さは縮む
- 旧設定 `invisible` は `bar` として扱う（`sanitizeMode` と options 読み込みで正規化）
- `applyMode()` は `scan()` のたびに呼び、X に `<html>` の class を消されても復元する

### スクロールバー対策（重要・壊さないこと）

1. **描画前の同期スキャン**: `MutationObserver` コールバックから `safeScan()` を直接呼ぶ。
   `requestAnimationFrame` / `setTimeout` で遅延させない（挿入→描画→非表示の二段動作を避ける）
2. **差分適用**: 毎回「全解除→再付与」しない。`desired` と現在の `.xwmp-hidden` を比較し、
   差分だけ `classList.add/remove` する
3. **テキスト取得を CSS 状態に依存させない**（`nodeText` を使う）
4. `html { overflow-anchor: auto; }` を維持
5. 再入防止 `scanning` フラグを維持

## 設定（`chrome.storage.sync`）

| キー | 型 | 既定 | 内容 |
|---|---|---|---|
| `mutedWords` | `string[]` | `[]` | ミュートワード |
| `hideMode` | `"bar" \| "collapse"` | `"bar"` | 非表示の実装（旧 `"invisible"` は `"bar"` に正規化） |

- `chrome.storage.onChanged` で即時反映。ワード変更時は `mutedStatusIds` をクリア
- 設定ページのラジオは自動保存（「保存」ボタンなし）

## テスト

ビルド不要。Playwright は **playwright-cli 同梱の playwright** を使い、システムの Edge（`channel: "msedge"`）で実行する。
`https://x.com/**` を `page.route` で fixture に差し替えるため、X へのログインは不要。

```bash
node test/smoke.mjs        # ミュート判定の回帰
node test/scroll.mjs       # 高さ・スクロールバー・プレースホルダ
node test/mode-switch.mjs  # 設定画面 → 保存 → 開いているタブへの反映
node test/screenshots.mjs  # スクリーンショット生成
```

Playwright の解決に使っているパス:

```
file:///C:/Users/fish_/AppData/Roaming/npm/node_modules/@playwright/cli/node_modules/playwright/index.mjs
```

見つからない場合は `npm root -g` 配下の `@playwright/cli/node_modules/playwright/index.mjs` を探す。
テストは一時プロファイル `test/.tmp-*` を作るので、実行後に削除する（`.gitignore` 済み）。

### テストの注意

- `test/mode-switch.mjs` はログの **`v1.2.0` をハードコードで検証**している。
  バージョンを上げたらテストと `README.md` のバージョン表記も更新する
- `test/scroll.mjs` は `bar` が **64px 固定**になること、`collapse` が高さ 0 になることを検証する
- fixture は X の DOM を模したもの。実 X のセレクタ変更を検知するものではない

## 変更時のチェックリスト

1. `content.js` / `content.css` を変えたら 3 つのテストを実行
2. 実機で確認する場合は、**`edge://extensions` で拡張機能を再読み込み → X タブも再読み込み**
   （アンパック拡張はファイル変更だけでは既存タブに反映されない）
3. バージョンを上げた場合は `manifest.json` / `test/mode-switch.mjs` / `README.md` を揃える
4. UI 文言は日本語のまま。プレースホルダは控えめ・高さ64px固定を維持
5. セレクタを追加・変更するときはフォールバックも検討する

## 既知の落とし穴

- **古いコンテンツスクリプト問題**: 設定画面だけ新しく、X タブが旧版だと選んだモードが反映されない。
  診断は設定ページの「適用中: … / 拡張機能 v…」と、
  X の DevTools コンソールの `[XWMP] v… loaded / hideMode = …`
- `innerText` は非表示要素で空になる。テキスト取得に使わない
- `visibility:hidden` は子要素が `visibility:visible` で復活し得るため `.xwmp-hidden *` も指定している
- X は DOM ノードを再利用する（仮想スクロール）。クラスは差分で付け直し、テキストは毎回読み直す
- `mutedStatusIds` はセッション中に蓄積する。ワード変更時にクリアする
- 引用ポストの ID は DOM に status リンクがある場合のみ取得できる。本文検査が主、ID 追跡は補助
- 同じ拡張機能を二重に読み込むと、古い方の CSS が優先されることがある

## バージョン管理（git）

- このプロジェクトは git 管理下（既定ブランチ `main`）。ビルド成果物はない
- 意味のある単位でコミットしてよい。コミット前に 3 つのテストを実行する
- `test/.tmp-*`、`.playwright-cli/`、`node_modules/` は `.gitignore` 済み
- `test/screenshots/` はデモ・確認用としてコミット対象に含める
- コミットメッセージは変更理由が分かる日本語または英語で簡潔に

## やらないこと

- npm 依存やビルド工程の追加（不要な複雑化）
- 外部サーバーへのデータ送信
- `display:none` 固定への回帰（`hideMode` を尊重する）
- 毎スキャンでの全解除→再付与（スクロールバーが動く）
