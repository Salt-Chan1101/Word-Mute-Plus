/**
 * X & YouTube Word Mute Plus - screenshot generator
 *
 * Edge に拡張機能を読み込み、X 風のデモページで
 *   - bar モード (高さ 64px の細いバー) ライト / ダーク
 *   - バーの拡大
 *   - collapse モード (詰めて非表示)
 * を撮影する。
 *
 * 実行: node test/screenshots.mjs
 * 出力: test/screenshots/*.png
 */
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXT_PATH = join(__dirname, "..");
const OUT = join(__dirname, "screenshots");

const { chromium } = await import(
  "file:///C:/Users/fish_/AppData/Roaming/npm/node_modules/@playwright/cli/node_modules/playwright/index.mjs"
);

const avatar = (color, initial) =>
  `<div class="avatar" style="background:${color}">${initial}</div>`;

const post = (id, name, handle, time, text, opts = {}) => `
  <div class="cell" data-testid="cellInnerDiv" id="cell-${id}">
    <article data-testid="tweet" class="tweet" ${opts.articleAttrs || ""}>
      <a class="time" href="/${handle}/status/${opts.statusId || 1000}" role="link"><time>${time}</time></a>
      <div class="row">
        ${avatar(opts.color || "#1d9bf0", name[0])}
        <div class="body">
          <div class="head"><span class="name">${name}</span> <span class="handle">@${handle}</span> <span class="dot">·</span> <span class="time-text">${time}</span></div>
          <div class="text" data-testid="tweetText">${text}</div>
          ${opts.mediaHeight ? `<div class="media" style="height:${opts.mediaHeight}px">画像</div>` : ""}
          <div class="actions"><span>💬 12</span><span>🔁 34</span><span>❤️ 210</span><span>📊</span></div>
        </div>
      </div>
      ${opts.quote || ""}
    </article>
  </div>`;

const quoteBox = (name, handle, text, statusId) => `
  <div class="quote" role="link" id="quoted-${statusId}">
    <div class="quote-head">${avatar("#794bc4", name[0])}<span class="name">${name}</span> <span class="handle">@${handle}</span></div>
    <div class="text" data-testid="tweetText">${text}</div>
    <a class="time" href="/${handle}/status/${statusId}" role="link"><time>2時間</time></a>
  </div>`;

function makeHtml() {
  return `<!DOCTYPE html>
<html lang="ja"><head><meta charset="UTF-8"><title>X &amp; YouTube Word Mute Plus demo</title>
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body { margin:0; font-family:"Segoe UI","Yu Gothic UI",Meiryo,sans-serif; background:#fff; color:#0f1419; }
  @media (prefers-color-scheme: dark) {
    body { background:#000; color:#e7e9ea; }
    .app { border-color:#2f3336 !important; }
    .cell { border-color:#2f3336 !important; }
    .handle,.time-text,.time,.actions { color:#71767b !important; }
    .quote { border-color:#2f3336 !important; }
  }
  .app { max-width:600px; margin:0 auto; border-left:1px solid #eff3f4; border-right:1px solid #eff3f4; min-height:100vh; }
  .topbar { padding:14px 16px; font-size:18px; font-weight:700; border-bottom:1px solid #eff3f4; }
  .cell { border-bottom:1px solid #eff3f4; padding:14px 16px; }
  .tweet { position:relative; }
  .time { position:absolute; right:0; top:0; color:#536471; text-decoration:none; font-size:12px; }
  .row { display:flex; gap:10px; }
  .avatar { width:40px; height:40px; border-radius:50%; color:#fff; font-weight:700; display:flex; align-items:center; justify-content:center; flex:none; }
  .body { flex:1; min-width:0; }
  .head { font-size:14px; }
  .name { font-weight:700; }
  .handle,.time-text { color:#536471; font-size:13px; }
  .dot { color:#536471; }
  .text { margin-top:3px; font-size:15px; line-height:1.45; white-space:pre-wrap; }
  .actions { margin-top:10px; display:flex; gap:52px; color:#536471; font-size:13px; }
  .quote { margin-top:10px; margin-left:50px; border:1px solid #eff3f4; border-radius:14px; padding:10px 12px; }
  .quote-head { display:flex; align-items:center; gap:6px; font-size:13px; margin-bottom:5px; }
  .quote .avatar { width:20px; height:20px; font-size:10px; }
  .quote .time { position:static; display:block; margin-top:6px; }
  .media { margin-top:10px; border-radius:14px; background:#cfd9de; color:#536471; display:flex; align-items:center; justify-content:center; font-size:13px; }
  @media (prefers-color-scheme: dark) { .media { background:#2f3336; color:#71767b; } }
</style></head>
<body>
  <div class="app">
    <div class="topbar">ホーム</div>
    ${post("normal", "山田 太郎", "yamada", "1時間", "今日はいい天気ですね。散歩してきます ☀️", { statusId: 9001, color: "#1d9bf0" })}
    ${post("muted", "ゲーム速報", "game_news", "2時間", "新作ゲームが発表されました！これは期待できる 🎮", { statusId: 1001, color: "#f91880", mediaHeight: 280 })}
    ${post("quote-word", "佐藤 花子", "hanako", "3時間", "これ見て！", {
      statusId: 1002, color: "#00ba7c",
      quote: quoteBox("ゲーム速報", "game_news", "新作ゲームが発表されました！これは期待できる 🎮", 1001),
    })}
    ${post("normal2", "鈴木 一郎", "ichiro", "4時間", "週末はゆっくり休みたい。", { statusId: 1003, color: "#ffd400" })}
  </div>
</body></html>`;
}

async function main() {
  await mkdir(OUT, { recursive: true });

  const userDataDir = join(__dirname, ".tmp-screenshots");
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: "msedge",
    headless: true,
    viewport: { width: 800, height: 1000 },
    deviceScaleFactor: 2,
    args: [`--disable-extensions-except=${EXT_PATH}`, `--load-extension=${EXT_PATH}`],
  });

  try {
    let sw = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker", { timeout: 10000 }));
    const html = makeHtml();

    const page = await context.newPage();
    await page.route("https://x.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: html })
    );

    async function shoot(mode, scheme, prefix) {
      await sw.evaluate(async ({ mode }) => {
        await chrome.storage.sync.set({ mutedWords: ["ゲーム"], hideMode: mode });
      }, { mode });
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto("https://x.com/home", { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(1200);
      await page.screenshot({ path: join(OUT, `${prefix}.png`), fullPage: true });
      console.log("saved", join(OUT, `${prefix}.png`));
    }

    // bar (高さ64pxの細いバー) ライト / ダーク
    await shoot("bar", "light", "bar-light");
    await shoot("bar", "dark", "bar-dark");

    // バー部分の拡大 (bar, ライト)
    await sw.evaluate(async () => {
      await chrome.storage.sync.set({ mutedWords: ["ゲーム"], hideMode: "bar" });
    });
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("https://x.com/home", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1000);
    const box = await page.locator("#cell-muted").boundingBox();
    if (box) {
      const pad = 12;
      await page.screenshot({
        path: join(OUT, "bar-placeholder-closeup.png"),
        clip: {
          x: Math.max(0, box.x - pad),
          y: Math.max(0, box.y - pad),
          width: box.width + pad * 2,
          height: box.height + pad * 2,
        },
      });
      console.log("saved", join(OUT, "bar-placeholder-closeup.png"));
    }

    // collapse (詰めて非表示)
    await shoot("collapse", "light", "collapse-light");
  } finally {
    await context.close();
  }
}

await main();
