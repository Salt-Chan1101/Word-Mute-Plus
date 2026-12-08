/**
 * X & YouTube Word Mute Plus - mode switch (options UI -> content script) test
 *
 * オプション画面のラジオ操作が chrome.storage.sync に保存され、
 * 開いている X タブ (モック) のコンテンツスクリプトへ即時反映されることを検証する。
 * 旧設定 "invisible" が "bar" として扱われる後方互換も確認する。
 *
 * 実行: node test/mode-switch.mjs
 */
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXT_PATH = join(__dirname, "..");
const BAR_HEIGHT = 64;

const { chromium } = await import(
  "file:///C:/Users/fish_/AppData/Roaming/npm/node_modules/@playwright/cli/node_modules/playwright/index.mjs"
);

const cell = (id, text, sid) =>
  `<div data-testid="cellInnerDiv" id="cell-${id}" style="padding:20px;border:1px solid #ccc"><article data-testid="tweet" style="min-height:200px;"><a href="/u/status/${sid}" role="link"><time>t</time></a><div data-testid="tweetText"><span>${text}</span></div></article></div>`;
const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body style="margin:0">${cell("n0", "通常ポスト", 100)}${cell("muted", "ゲームの話", 9999)}${cell("n1", "通常ポスト2", 101)}</body></html>`;

let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log("PASS:", name);
  else { failures++; console.error("FAIL:", name, extra ?? ""); }
}

const context = await chromium.launchPersistentContext(join(__dirname, ".tmp-mode-switch"), {
  channel: "msedge",
  headless: true,
  args: [`--disable-extensions-except=${EXT_PATH}`, `--load-extension=${EXT_PATH}`],
});

try {
  const sw = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker", { timeout: 10000 }));
  const extId = new URL(sw.url()).host;

  await sw.evaluate(async () => {
    await chrome.storage.sync.set({ mutedWords: ["ゲーム"], hideMode: "collapse" });
  });

  const page = await context.newPage();
  const logs = [];
  page.on("console", (msg) => logs.push(msg.text()));
  await page.route("https://x.com/**", (r) =>
    r.fulfill({ status: 200, contentType: "text/html", body: html })
  );
  await page.goto("https://x.com/home", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1200);

  const state = () =>
    page.evaluate(() => {
      const el = document.querySelector("#cell-muted");
      return {
        htmlClass: document.documentElement.className,
        hidden: !!el && el.classList.contains("xwmp-hidden"),
        display: el ? getComputedStyle(el).display : null,
        visibility: el ? getComputedStyle(el).visibility : null,
        height: el ? el.getBoundingClientRect().height : null,
      };
    });

  const initial = await state();
  check("initial hideMode=collapse is applied", initial.display === "none" && initial.height === 0,
    JSON.stringify(initial));
  check("content script logs version", logs.some((l) => l.includes("[XWMP]") && l.includes("v1.3.0")),
    JSON.stringify(logs));

  // オプション画面で「細いバー」を選択
  const opt = await context.newPage();
  await opt.goto(`chrome-extension://${extId}/options.html`);
  await opt.waitForTimeout(400);
  const storedBefore = await sw.evaluate(() => chrome.storage.sync.get("hideMode"));
  check("options page shows collapse as selected initially", (await opt.isChecked("#modeCollapse")) === true,
    JSON.stringify(storedBefore));

  await opt.click("#modeBar");
  await opt.waitForTimeout(1000);

  const stored = await sw.evaluate(() => chrome.storage.sync.get("hideMode"));
  check("radio writes hideMode=bar", stored.hideMode === "bar", JSON.stringify(stored));
  check("options page shows bar as selected", await opt.isChecked("#modeBar"));
  check("options page shows applied mode text",
    (await opt.locator("#modeStatus").innerText()).includes("細いバー"));

  const after = await state();
  check("X tab uses bar mode", after.visibility === "hidden" && after.display !== "none",
    JSON.stringify(after));
  check("X tab bar height is 64px", after.height !== null && Math.abs(after.height - BAR_HEIGHT) <= 1,
    JSON.stringify(after));
  check("html mode class updated", after.htmlClass.includes("xwmp-mode-bar") && !after.htmlClass.includes("xwmp-mode-collapse"),
    after.htmlClass);

  // 旧設定 "invisible" の後方互換: コンテンツ側は bar として扱う
  await sw.evaluate(async () => { await chrome.storage.sync.set({ hideMode: "invisible" }); });
  await page.waitForTimeout(600);
  const legacy = await state();
  check("legacy invisible is treated as bar",
    legacy.htmlClass.includes("xwmp-mode-bar") && Math.abs(legacy.height - BAR_HEIGHT) <= 1,
    JSON.stringify(legacy));

  // 詰めて表示へ戻す
  await opt.click("#modeCollapse");
  await opt.waitForTimeout(800);
  const back = await state();
  check("switch back to collapse", back.display === "none" && back.height === 0, JSON.stringify(back));
} finally {
  await context.close();
}

console.log(failures === 0 ? "\nALL MODE SWITCH TESTS PASSED" : `\n${failures} TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
