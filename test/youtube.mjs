/**
 * Word Mute Plus - YouTube smoke test (Playwright + Microsoft Edge)
 *
 * https://www.youtube.com を page.route でローカル fixture へ差し替え、
 * 動画カード / Shorts カードのタイトル判定と非表示モードを検証する。
 *
 * 実行: node test/youtube.mjs
 */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXT_PATH = join(__dirname, "..");
const BAR_HEIGHT = 64;

const { chromium } = await import(
  "file:///C:/Users/fish_/AppData/Roaming/npm/node_modules/@playwright/cli/node_modules/playwright/index.mjs"
);

const fixtureHtml = await readFile(join(__dirname, "youtube-fixture.html"), "utf8");

const userDataDir = join(__dirname, ".tmp-youtube");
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
  let sw = context.serviceWorkers()[0];
  if (!sw) sw = await context.waitForEvent("serviceworker", { timeout: 10000 });
  check("service worker started", !!sw, sw?.url());

  // 「ゲーム」+ 単語境界・大文字小文字テスト用 "art"
  await sw.evaluate(async () => {
    await chrome.storage.sync.set({ mutedWords: ["ゲーム", "art"], hideMode: "bar" });
  });

  const page = await context.newPage();
  const logs = [];
  page.on("console", (msg) => logs.push(msg.text()));
  await page.route("https://www.youtube.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: fixtureHtml })
  );
  await page.goto("https://www.youtube.com/", { waitUntil: "domcontentloaded" });

  // コンテンツスクリプトが動き、スキャンが完了するのを待つ
  await page.waitForFunction(
    () =>
      document.querySelectorAll(
        "ytd-rich-item-renderer, ytd-video-renderer, ytd-compact-video-renderer"
      ).length >= 9,
    { timeout: 10000 }
  );
  await page.waitForTimeout(1200);

  const isHidden = (sel) =>
    page.evaluate((s) => {
      const el = document.querySelector(s);
      if (!el) return null;
      return (
        el.classList.contains("xwmp-hidden") ||
        getComputedStyle(el).display === "none"
      );
    }, sel);

  check("content script logs version", logs.some((l) => l.includes("[XWMP]") && l.includes("v1.3.0")),
    JSON.stringify(logs));

  check("normal video visible", (await isHidden("#card-normal")) === false);
  check("muted-word video hidden", (await isHidden("#card-muted")) === true);
  check("quoted-word style title hidden (word inside title)", (await isHidden("#card-case")) === true);
  check("word boundary: 'start' not matched by 'art'", (await isHidden("#card-boundary")) === false);
  check("shorts normal visible", (await isHidden("#short-normal")) === false);
  check("shorts muted hidden", (await isHidden("#short-muted")) === true);
  check("search result hidden", (await isHidden("#search-muted")) === true);
  check("related video (compact) hidden", (await isHidden("#compact-muted")) === true);
  check("new lockup UI hidden", (await isHidden("#card-lockup")) === true);
  check("currently playing video title is NOT hidden", (await isHidden("#watch-metadata")) === false);

  const hiddenCount = await page.locator(".xwmp-hidden").count();
  check("hidden card count = 6", hiddenCount === 6, `hiddenCount=${hiddenCount}`);

  // bar モード: 高さ 64px 固定 + 動画向けプレースホルダ
  const barState = await page.evaluate(() => {
    const el = document.querySelector("#card-muted");
    const after = el ? getComputedStyle(el, "::after") : null;
    return {
      height: el ? el.getBoundingClientRect().height : null,
      display: el ? getComputedStyle(el).display : null,
      visibility: el ? getComputedStyle(el).visibility : null,
      afterContent: after ? after.content : null,
    };
  });
  check("[bar] muted card height is 64px",
    barState.height !== null && Math.abs(barState.height - BAR_HEIGHT) <= 1,
    JSON.stringify(barState));
  check("[bar] content is visibility:hidden",
    barState.visibility === "hidden" && barState.display !== "none",
    JSON.stringify(barState));
  check("[bar] placeholder says ミュートされた動画",
    String(barState.afterContent).includes("ミュートされた動画"),
    JSON.stringify(barState.afterContent));

  // collapse モード: display:none / 高さ 0
  await sw.evaluate(async () => { await chrome.storage.sync.set({ hideMode: "collapse" }); });
  await page.waitForTimeout(800);
  const collapseState = await page.evaluate(() => {
    const el = document.querySelector("#card-muted");
    return {
      display: el ? getComputedStyle(el).display : null,
      height: el ? el.getBoundingClientRect().height : null,
    };
  });
  check("[collapse] display:none and zero height",
    collapseState.display === "none" && collapseState.height === 0,
    JSON.stringify(collapseState));

  // 動的追加: ミュートワードを含むカードを後から追加 -> 非表示 (MutationObserver)
  await page.evaluate(() => {
    const card = document.createElement("ytd-rich-item-renderer");
    card.id = "card-dynamic";
    card.innerHTML = `
      <a id="video-title" href="/watch?v=99" title="今夜はゲーム大会">
        <yt-formatted-string id="video-title">今夜はゲーム大会</yt-formatted-string>
      </a>`;
    document.querySelector("#home-grid").appendChild(card);
  });
  await page.waitForTimeout(800);
  check("dynamically added muted card hidden", (await isHidden("#card-dynamic")) === true);

  // ワード削除 -> 再表示される
  await sw.evaluate(async () => { await chrome.storage.sync.set({ mutedWords: [] }); });
  await page.waitForTimeout(1200);
  const afterClear = await page.locator(".xwmp-hidden").count();
  check("clearing words reveals cards", afterClear === 0, `hidden=${afterClear}`);
} finally {
  await context.close();
}

console.log(failures === 0 ? "\nALL YOUTUBE TESTS PASSED" : `\n${failures} TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
