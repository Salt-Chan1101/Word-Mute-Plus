/**
 * X & YouTube Word Mute Plus - bar height / scrollbar test
 *
 * 非表示モードの高さとプレースホルダを検証する。
 *   - bar      : 大きなポストでも高さ 64px 固定の細いバーになる
 *   - collapse : display:none で高さ 0 になる
 *
 * 実行: node test/scroll.mjs
 */
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXT_PATH = join(__dirname, "..");
const BAR_HEIGHT = 64;

const { chromium } = await import(
  "file:///C:/Users/fish_/AppData/Roaming/npm/node_modules/@playwright/cli/node_modules/playwright/index.mjs"
);

// 縦に長い模擬タイムラインを生成する (ミュート対象は大きな画像付きポストを想定)
function makeFixture() {
  const cell = (id, text, statusId, height) => `
    <div data-testid="cellInnerDiv" id="cell-${id}" style="border:1px solid #ccc;padding:20px;">
      <article data-testid="tweet" style="min-height:${height}px;">
        <a href="/u/status/${statusId}" role="link"><time>t</time></a>
        <div data-testid="tweetText"><span>${text}</span></div>
      </article>
    </div>`;
  let cells = cell("head", "先頭の通常ポスト", 1, 200);
  for (let i = 0; i < 10; i++) cells += cell("n" + i, "通常ポスト " + i, 100 + i, 200);
  cells += cell("muted", "これはゲームのポスト", 9999, 600); // 大きなポスト
  cells += cell("tail", "末尾の通常ポスト", 5000, 200);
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
    const sw = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker", { timeout: 10000 }));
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
      page.evaluate(() => {
        const el = document.querySelector("#cell-muted");
        const cs = el ? getComputedStyle(el) : null;
        const after = el ? getComputedStyle(el, "::after") : null;
        return {
          scrollHeight: document.documentElement.scrollHeight,
          hidden: document.querySelectorAll(".xwmp-hidden").length,
          mutedHeight: el ? el.getBoundingClientRect().height : null,
          mutedDisplay: cs ? cs.display : null,
          mutedVisibility: cs ? cs.visibility : null,
          afterContent: after ? after.content : null,
          afterVisibility: after ? after.visibility : null,
          afterPosition: after ? after.position : null,
        };
      });

    const s1 = await snapshot();
    await page.waitForTimeout(500);
    const s2 = await snapshot();
    await page.waitForTimeout(500);
    const s3 = await snapshot();

    check(`[${mode}] muted post hidden`, s1.hidden === 1, JSON.stringify(s1));
    check(`[${mode}] stable across rescans`,
      s1.scrollHeight === s2.scrollHeight && s2.scrollHeight === s3.scrollHeight,
      JSON.stringify([s1.scrollHeight, s2.scrollHeight, s3.scrollHeight]));

    // ミュート解除後の総高さと比較 (大きなポストがバーに縮んでいること)
    const heightWithMute = s3.scrollHeight;
    await sw.evaluate(async () => { await chrome.storage.sync.set({ mutedWords: [] }); });
    await page.waitForTimeout(1000);
    const heightWithoutMute = (await snapshot()).scrollHeight;

    return { ...s1, heightWithMute, heightWithoutMute };
  } finally {
    await context.close();
  }
}

const bar = await runMode("bar");
console.log("bar:", JSON.stringify(bar));
check("[bar] fixed bar height 64px",
  bar.mutedHeight !== null && Math.abs(bar.mutedHeight - BAR_HEIGHT) <= 1,
  `mutedHeight=${bar.mutedHeight}`);
check("[bar] subtle placeholder shown",
  bar.afterVisibility === "visible" && bar.afterPosition === "absolute" &&
  String(bar.afterContent).includes("ミュート"),
  JSON.stringify({ afterContent: bar.afterContent, afterVisibility: bar.afterVisibility }));
check("[bar] tall post is clamped (not full height)",
  bar.heightWithMute < bar.heightWithoutMute && (bar.heightWithoutMute - bar.heightWithMute) > 400,
  `${bar.heightWithMute} vs ${bar.heightWithoutMute}`);
check("[bar] not display:none", bar.mutedDisplay !== "none", bar.mutedDisplay);

const col = await runMode("collapse");
console.log("collapse:", JSON.stringify(col));
check("[collapse] display:none and zero height",
  col.mutedDisplay === "none" && col.mutedHeight === 0,
  JSON.stringify({ display: col.mutedDisplay, height: col.mutedHeight }));
check("[collapse] scrollHeight shrinks when hiding",
  col.heightWithMute < col.heightWithoutMute,
  `${col.heightWithMute} vs ${col.heightWithoutMute}`);

console.log(failures === 0 ? "\nALL SCROLL TESTS PASSED" : `\n${failures} TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
