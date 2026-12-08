/**
 * X & YouTube Word Mute Plus - smoke test (Playwright + Microsoft Edge)
 *
 * X のドメイン (https://x.com) を page.route でローカル fixture に差し替え、
 * コンテンツスクリプトの注入とミュート動作を検証する。
 *
 * 実行: node test/smoke.mjs
 */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXT_PATH = join(__dirname, "..");

// playwright-cli に同梱されている playwright を利用する
const { chromium } = await import(
  "file:///C:/Users/fish_/AppData/Roaming/npm/node_modules/@playwright/cli/node_modules/playwright/index.mjs"
);

const fixtureHtml = await readFile(join(__dirname, "fixture.html"), "utf8");

const userDataDir = join(__dirname, ".tmp-profile");
const context = await chromium.launchPersistentContext(userDataDir, {
  channel: "msedge",
  headless: true,
  args: [
    `--disable-extensions-except=${EXT_PATH}`,
    `--load-extension=${EXT_PATH}`,
  ],
});

let failures = 0;
function check(name, cond, extra) {
  if (cond) {
    console.log("PASS:", name);
  } else {
    failures++;
    console.error("FAIL:", name, extra ?? "");
  }
}

try {
  // サービスワーカー取得
  let sw = context.serviceWorkers()[0];
  if (!sw) sw = await context.waitForEvent("serviceworker", { timeout: 10000 });
  check("service worker started", !!sw, sw?.url());

  // ミュートワードを設定 (「ゲーム」+ 単語境界テスト用 "art")
  await sw.evaluate(async () => {
    await chrome.storage.sync.set({ mutedWords: ["ゲーム", "art"] });
  });

  const page = await context.newPage();
  await page.route("https://x.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: fixtureHtml })
  );
  await page.goto("https://x.com/home", { waitUntil: "domcontentloaded" });

  // コンテンツスクリプトが動き、スキャンが完了するのを待つ
  await page.waitForFunction(
    () => document.querySelectorAll("article[data-testid='tweet']").length >= 6,
    { timeout: 10000 }
  );
  await page.waitForTimeout(1500);

  const isHidden = (sel) =>
    page.evaluate((s) => {
      const cell = document.querySelector(s);
      if (!cell) return null;
      return (
        cell.classList.contains("xwmp-hidden") ||
        getComputedStyle(cell).display === "none" ||
        (cell.closest("[data-testid='cellInnerDiv']")?.classList.contains("xwmp-hidden") ?? false)
      );
    }, sel);

  check("total articles = 6", (await page.locator("article[data-testid='tweet']").count()) === 6);

  check("normal post visible", (await isHidden("#cell-normal")) === false);
  check("muted-word post hidden", (await isHidden("#cell-muted")) === true);
  check("quoted-word post hidden (word inside quote)", (await isHidden("#cell-quote-word")) === true);
  check("quoted-id post hidden (quotes muted post)", (await isHidden("#cell-quote-id")) === true);
  check("word boundary: 'start' not matched by 'art'", (await isHidden("#cell-boundary")) === false);
  check("case-insensitive: 'ART' matched by 'art'", (await isHidden("#cell-case")) === true);

  const hiddenCount = await page.locator(".xwmp-hidden").count();
  check("hidden cell count = 4", hiddenCount === 4, `hiddenCount=${hiddenCount}`);

  // 動的追加: ミュートワードを含むポストを後から追加 -> 非表示になる (MutationObserver)
  await page.evaluate(() => {
    const cell = document.createElement("div");
    cell.setAttribute("data-testid", "cellInnerDiv");
    cell.id = "cell-dynamic";
    cell.innerHTML = `
      <article data-testid="tweet" id="tweet-dynamic">
        <a href="/zed/status/2000" role="link"><time>now</time></a>
        <div data-testid="tweetText"><span>今夜はゲーム大会</span></div>
      </article>`;
    document.body.appendChild(cell);
  });
  await page.waitForTimeout(1000);
  check("dynamically added muted post hidden", (await isHidden("#cell-dynamic")) === true);

  // ワード削除 -> 再表示される
  await sw.evaluate(async () => {
    await chrome.storage.sync.set({ mutedWords: [] });
  });
  await page.waitForTimeout(1500);
  check("clearing words reveals posts", (await page.locator(".xwmp-hidden").count()) === 0,
    `hidden=${await page.locator(".xwmp-hidden").count()}`);
} finally {
  await context.close();
}

console.log(failures === 0 ? "\nALL TESTS PASSED" : `\n${failures} TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
