# X Word Mute Plus

Microsoft Edge (Chromium 拡張機能, Manifest V3) 用の拡張機能です。

X (旧 Twitter, `x.com` / `twitter.com`) のタイムラインで、登録した**ミュートワード**を検出し、次のポストを**非表示**にします。

- ミュートワードを含むポスト本文のポスト
- **引用ポスト (引用元) の中にミュートワードが含まれるポスト** — X 標準のワードミュートが反応しないケースを補完します
- **ミュート対象のポストを引用したポスト**

## インストール (Edge で未パッケージ拡張機能として読み込む)

1. このフォルダを任意の場所に置きます。
2. Edge のアドレスバーに `edge://extensions` を入力して開きます。
3. 左下の **「開発者モード」** をオンにします。
4. **「展開して読み込み」** をクリックし、このフォルダ (`manifest.json` があるフォルダ) を選択します。
5. インストール直後に設定ページが開くので、ミュートワードを登録します。
   - 拡張機能アイコン → ポップアップからのクイック追加も可能です。
   - `edge://extensions` → X Word Mute Plus → **「詳細」→「拡張機能のオプション」** からも開けます。
6. X を開いているタブがあれば**リロード**してください。以後、登録・削除は自動で反映されます。

## 使い方

- 設定ページ (オプション) でミュートワードを追加・削除します。設定は `chrome.storage.sync` に保存されます。
- X のページでは、登録ワードを含むポストが自動的に非表示になります (DOM の変化を監視し、無限スクロール・SPA 遷移にも追従)。

## 一致のしかた

- 大文字 / 小文字を区別しません。
- Unicode の NFKC 正規化を行います (全角 / 半角、カナ違いを吸収)。
- 日本語などの非 ASCII ワードは**部分一致**です。
- 英数字のみのワードは**単語境界**で一致します (例: `art` は `start` に一致しません)。
- 空白はまとめて 1 つとして扱います。
- 本文 (`tweetText`) と**ネストされた引用ポスト**の両方を検査します。
- X が絵文字を `<img alt>` で描画する場合、alt テキストも対象にします。

## 仕組み

- `manifest.json` — Manifest V3。`storage` 権限、`x.com` / `twitter.com` へのコンテンツスクリプト注入。
- `content.js` — タイムラインを走査し、`article[data-testid="tweet"]` ごとに本文と引用元を検査、
  ミュート判定したポスト (`div[data-testid="cellInnerDiv"]` があればそちら) に `xwmp-hidden` クラスを付与。
  `MutationObserver` + 定期再スキャンで X の動的 DOM 更新に追従し、`chrome.storage.onChanged` で設定変更を反映。
  ミュート対象ポストの `status` ID を記録し、その ID を引用しているポストも非表示にします。
  非表示の実装は `hideMode` (`invisible` = `visibility:hidden` / `collapse` = `display:none`) で切り替えます。
- `content.css` — `invisible` は `visibility:hidden` + 薄いプレースホルダ、`collapse` は `display:none`。
- `options.html` / `options.js` / `options.css` — 設定ページ (ワード管理・非表示モード切替)。
- `popup.html` / `popup.js` / `popup.css` — ポップアップ。
- `background.js` — インストール時に設定ページを開くだけのサービスワーカー。

## 注意

- X の DOM 構造 (`data-testid="tweet"`, `data-testid="tweetText"`, `data-testid="cellInnerDiv"` など) に依存しています。
  X 側の変更で動作しなくなる可能性があります。主要セレクタにはフォールバックを入れています。
- 非表示にするだけで、X のサーバー側のタイムライン生成や標準のワードミュート設定は変更しません。

## 非表示のしかた / スクロールバーの動き

X のポストを隠すと総スクロール高が変わり、スクロールバーが動くことがあります。設定ページの
**「非表示のしかた」**で実装を切り替えられます (`chrome.storage.sync` の `hideMode`)。

- **`invisible` (既定, visibility:hidden)**: レイアウト領域(高さ)はそのまま残し、中身だけ不可視にします。
  「**高さを変えずに非表示**」を文字どおり満たし、**総スクロール高が変わらずスクロールバーが動きません**。
  代わりに非表示ポストの場所が領域として残ります。なお X が新しいポストを挿入する分の高さ変化は避けられません。
  空白であることが分かるよう、その領域に**薄いプレースホルダ**(`::after` オーバーレイ、`🔇 ミュートされたポスト`、破線・淡いグレー、`pointer-events:none`)を重ねて表示します。
  `position:absolute` なので**レイアウト高さ・総スクロール高は変えません**。
- **`collapse` (display:none)**: 要素を取り除いて**隙間を残しません**。総高さは縮みますが、
  **描画前に同期で非表示化**するため「挿入→伸びる→縮む」の二段動作を避け、ミュート対象の挿入でスクロールバーが動きにくくしています。

### スクロールバーが動く問題への対策

1. **`visibility:hidden` モード (`invisible`)** で総スクロール高を保つ。
2. **描画前に同期スキャン**: `MutationObserver` の microtask 内で、`requestAnimationFrame` / `setTimeout` を挟まず
   DOM 変更直後・**paint より前に**非表示 class を付ける。「一瞬表示されてから消える」フリッカーと、それに伴う高さ変化を防ぐ。
3. **差分適用**: 毎回「全解除 → 再付与」をやめ、現在の非表示集合との**差分だけ** class を増減する。不要な class 変更で高さ/描画をゆらさない。
4. **テキスト取得を CSS 状態に依存させない**: `textContent` 相当の独自走査 (`innerText` は `display:none` で空になるため使わない)。
   非表示中のポストも正しく再判定できる。
5. **スクロールアンカリング**: `html { overflow-anchor: auto; }` で Chromium のスクロールアンカリングを明示有効化。

## 設定が反映されないとき（重要）

アンパック（展開して読み込み）した拡張機能は、**ファイルを書き換えただけでは、既に開いているタブの
コンテンツスクリプトは更新されません**。古い版が動いていると、設定画面で「高さを変えない」を選んでも
古い `display:none` のままになることがあります。

1. `edge://extensions` を開く
2. **X Word Mute Plus の「再読み込み」ボタン**を押す
   - バージョンが **1.1.0** になっていることを確認
3. **X のタブを再読み込み**（`F5` / `Ctrl+R`）する
4. 設定ページで「高さを変えない（推奨）」を選ぶ

確認方法:

- 設定ページの「非表示のしかた」の下に **「適用中: 高さを変えない（invisible） / 拡張機能 v1.1.0」** と表示されます。
- X のタブで DevTools コンソールを開くと **`[XWMP] v1.1.0 loaded / hideMode = invisible`** と出力されます。
- それでも「詰めて表示」になる場合は、同じ拡張機能が二重に読み込まれていないか
  (`edge://extensions` に X Word Mute Plus が2つないか) を確認してください。

## 動作確認

`test/fixture.html` は X のポスト構造 (`data-testid="tweet"`, `tweetText`, `cellInnerDiv`, 引用ポストのネスト, `/status/<id>` リンク) を模したテスト用ページです。

Playwright + Microsoft Edge によるスモークテストを同梱しています
(`https://x.com` をローカル fixture に差し替えて、拡張機能の注入とミュート動作を検証します):

```bash
node test/smoke.mjs
```

検証項目:
- サービスワーカーの起動
- ミュートワードを含むポストの非表示
- 引用ポスト内のワード検出による非表示
- ミュート対象ポストを引用したポストの非表示 (status ID 追跡)
- 英数字ワードの単語境界 (`start` は `art` に一致しない)
- 大文字 / 小文字の区別なし
- 動的に追加されたポストへの追従 (MutationObserver)
- ワード削除時の再表示

テストは Playwright CLI 同梱の `playwright` を使用し、`msedge` チャネル (システムの Edge) で実行します。

スクロールバー安定性のテスト:

```bash
node test/scroll.mjs
```

設定画面のラジオ操作がストレージ保存 → 開いている X タブへの即時反映まで通るかのテスト:

```bash
node test/mode-switch.mjs
```
