/**
 * X Word Mute Plus - mode switch (options UI -> content script) test
 *
 * オプション画面のラジオ操作が chrome.storage.sync に保存され、
 * 開いている X タブ (モック) のコンテンツスクリプトへ即時反映されることを検証する。
 *
 * 実行: node test/mode-switch.mjs
 */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXT_PATH = join(__dirname, "..");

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
  check("content script logs version", logs.some((l) => l.includes("[XWMP]") && l.includes("v1.1.0")),
    JSON.stringify(logs));

  // オプション画面で「高さを変えない」を選択
  const opt = await context.newPage();
  await opt.goto(`chrome-extension://${extId}/options.html`);
  await opt.waitForTimeout(400);
  const storedBefore = await sw.evaluate(() => chrome.storage.sync.get("hideMode"));
  check("options page shows collapse as selected initially", (await opt.isChecked("#modeCollapse")) === true,
    JSON.stringify(storedBefore));

  await opt.click("#modeInvisible");
  await opt.waitForTimeout(1000);

  const stored = await sw.evaluate(() => chrome.storage.sync.get("hideMode"));
  check("radio writes hideMode=invisible", stored.hideMode === "invisible", JSON.stringify(stored));
  check("options page shows invisible as selected", await opt.isChecked("#modeInvisible"));
  check("options page shows applied mode text",
    (await opt.locator("#modeStatus").innerText()).includes("高さを変えない"));

  const after = await state();
  check("X tab switched to visibility:hidden", after.visibility === "hidden" && after.display !== "none",
    JSON.stringify(after));
  check("X tab keeps post height (not collapsed)", after.height > 0, JSON.stringify(after));
  check("html mode class updated", after.htmlClass.includes("xwmp-mode-invisible") && !after.htmlClass.includes("xwmp-mode-collapse"),
    after.htmlClass);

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
