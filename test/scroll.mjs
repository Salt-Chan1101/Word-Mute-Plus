/**
 * X Word Mute Plus - scrollbar stability test
 *
 * 非表示モードがページ総高さ(scrollHeight)とスクロール位置に与える影響を検証する。
 *   - invisible (visibility:hidden): ミュートポスト追加・非表示化で scrollHeight が変わらない
 *   - collapse  (display:none):     総高さは縮む
 *
 * 実行: node test/scroll.mjs
 */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXT_PATH = join(__dirname, "..");

const { chromium } = await import(
  "file:///C:/Users/fish_/AppData/Roaming/npm/node_modules/@playwright/cli/node_modules/playwright/index.mjs"
);

// 縦に長い模擬タイムラインを生成する
function makeFixture() {
  const cell = (id, text, statusId) => `
    <div data-testid="cellInnerDiv" id="cell-${id}" style="border:1px solid #ccc;padding:20px;">
      <article data-testid="tweet" style="min-height:200px;">
        <a href="/u/status/${statusId}" role="link"><time>t</time></a>
        <div data-testid="tweetText"><span>${text}</span></div>
      </article>
    </div>`;
  let cells = cell("head", "先頭の通常ポスト", 1);
  for (let i = 0; i < 10; i++) cells += cell("n" + i, "通常ポスト " + i, 100 + i);
  cells += cell("muted", "これはゲームのポスト", 9999);
  cells += cell("tail", "末尾の通常ポスト", 5000);
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body style="margin:0;">${cells}</body></html>`;
}

let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log("PASS:", name);
  else { failures++; console.error("FAIL:", name, extra ?? ""); }
}

async function runMode(mode) {
  const userDataDir = join(__dirname, ".tmp-scroll-" + mode);
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: "msedge",
    headless: true,
    args: [`--disable-extensions-except=${EXT_PATH}`, `--load-extension=${EXT_PATH}`],
  });
  try {
    let sw = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker", { timeout: 10000 }));
    await sw.evaluate(async (mode) => {
      await chrome.storage.sync.set({ mutedWords: ["ゲーム"], hideMode: mode });
    }, mode);

    const page = await context.newPage();
    const html = makeFixture();
    await page.route("https://x.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: html })
    );
    await page.goto("https://x.com/home", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1200);

    const snapshot = () =>
      page.evaluate(() => ({
        scrollHeight: document.documentElement.scrollHeight,
        clientHeight: document.documentElement.clientHeight,
        scrollTop: document.documentElement.scrollTop || document.body.scrollTop || 0,
        hidden: document.querySelectorAll(".xwmp-hidden").length,
        mutedDisplay: (() => { const el = document.querySelector("#cell-muted"); return el ? getComputedStyle(el).display + "/" + getComputedStyle(el).visibility : null; })(),
      }));

    // ミュートが効いているか + 高さが安定しているか(繰り返し測定して差が出ないこと)
    const s1 = await snapshot();
    await page.waitForTimeout(500);
    const s2 = await snapshot();
    await page.waitForTimeout(500);
    const s3 = await snapshot();

    check(`[${mode}] muted post hidden`, s1.hidden === 1, JSON.stringify(s1));

    // invisible モードでは薄いプレースホルダ(::after)が表示される
    const ph = await page.evaluate(() => {
      const el = document.querySelector(".xwmp-hidden");
      if (!el) return null;
      const a = getComputedStyle(el, "::after");
      return { content: a.content, visibility: a.visibility, position: a.position };
    });
    if (mode === "invisible") {
      check("[invisible] subtle placeholder shown",
        !!ph && ph.visibility === "visible" && ph.position === "absolute" && ph.content.includes("ミュート"),
        JSON.stringify(ph));
    }
    check(`[${mode}] stable across rescans`, s1.scrollHeight === s2.scrollHeight && s2.scrollHeight === s3.scrollHeight,
      JSON.stringify([s1.scrollHeight, s2.scrollHeight, s3.scrollHeight]));

    // ミュート対象と同じ高さの通常ポストを末尾に追加して、muted側の寄与を比較するため
    // 「ミュート無効」状態の高さを取得して比較
    const heightWithMute = s3.scrollHeight;
    await sw.evaluate(async () => { await chrome.storage.sync.set({ mutedWords: [] }); });
    await page.waitForTimeout(1000);
    const heightWithoutMute = (await snapshot()).scrollHeight;

    return { mode, heightWithMute, heightWithoutMute, mutedDisplay: s1.mutedDisplay };
  } finally {
    await context.close();
  }
}

const inv = await runMode("invisible");
console.log("invisible:", JSON.stringify(inv));
check("[invisible] scrollHeight unchanged by hiding", inv.heightWithMute === inv.heightWithoutMute,
  `${inv.heightWithMute} vs ${inv.heightWithoutMute}`);
check("[invisible] uses visibility:hidden", String(inv.mutedDisplay).endsWith("/hidden"), inv.mutedDisplay);

const col = await runMode("collapse");
console.log("collapse:", JSON.stringify(col));
check("[collapse] scrollHeight shrinks when hiding", col.heightWithMute < col.heightWithoutMute,
  `${col.heightWithMute} vs ${col.heightWithoutMute}`);
check("[collapse] uses display:none", String(col.mutedDisplay).startsWith("none"), col.mutedDisplay);

console.log(failures === 0 ? "\nALL SCROLL TESTS PASSED" : `\n${failures} TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
