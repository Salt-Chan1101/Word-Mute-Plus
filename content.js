/**
 * X Word Mute Plus - content script
 *
 * X (x.com / twitter.com) のタイムライン上で、登録されたミュートワードを検出し、
 *   1. そのワードを含むポスト
 *   2. 引用ポスト内にそのワードを含むポスト (引用元のワードも検出する)
 *   3. ミュート対象のポストを引用したポスト
 * を非表示にする。
 *
 * --- 非表示のしかた (高さとスクロールバー) ---
 * 非表示は hideMode で切り替える:
 *   - "bar" (既定): 高さ 64px 固定の細いバー。中身は visibility:hidden で隠し、
 *                   薄いプレースホルダを重ねる。元ポストが大きくても縦幅を取らない。
 *                   旧設定 "invisible" も "bar" として扱う (後方互換)。
 *   - "collapse":   display:none。詰めて隙間を残さない。
 *
 * スクロールバーの連続移動を抑えるため:
 *   (a) MutationObserver のコールバックで *同期的に* スキャンし、
 *       requestAnimationFrame / setTimeout を挟まず "描画前に" 非表示化する
 *       (X が挿入した瞬間に高さが増えて見えてから消える、という二段動作を避ける)。
 *   (b) 毎回の "全解除 → 再付与" をやめ、現在の状態との *差分だけ* class を増減する
 *       (不要な class 変更で高さ/描画をゆらさない)。
 *   (c) テキスト取得は textContent 相当の独自走査を使い、CSS の表示状態に依存しない。
 *
 * テキスト比較:
 *   - NFKC 正規化 + 小文字化 + 空白畳み込み。
 *   - ミュートワードが ASCII 英数字のみなら単語境界一致、日本語などは部分一致。
 *   - X が絵文字を <img alt> で描画する場合は alt も対象。
 *   - 本文 + ネストされた引用ポストの両方を検査する。
 *   - ミュート対象ポストの status ID を記録し、その ID を引用しているポストも非表示にする。
 *
 * X は SPA で DOM を随時書き換えるため、MutationObserver + 定期再スキャンで追従する。
 */
(() => {
  "use strict";

  const MUTED_WORDS_KEY = "mutedWords";
  const HIDE_MODE_KEY = "hideMode";
  const HIDDEN_CLASS = "xwmp-hidden";
  const MODE_COLLAPSE_CLASS = "xwmp-mode-collapse";
  const MODE_BAR_CLASS = "xwmp-mode-bar";

  const DEFAULT_HIDE_MODE = "bar"; // "bar" | "collapse" (旧 "invisible" は "bar" 扱い)

  const TWEET_SELECTOR = 'article[data-testid="tweet"]';
  const TWEET_TEXT_SELECTOR = '[data-testid="tweetText"]';
  const CELL_SELECTOR = '[data-testid="cellInnerDiv"]';
  const QUOTED_SECTION_SELECTOR = '[role="link"]';
  const STATUS_LINK_SELECTOR = 'a[href*="/status/"]';
  const STATUS_RE = /\/status\/(\d+)/;
  const ASCII_WORD_RE = /^[a-z0-9_]+$/i;

  /** @type {string[]} 登録されたミュートワード */
  let mutedWords = [];
  /** @type {"bar"|"collapse"} 非表示の実装 */
  let hideMode = DEFAULT_HIDE_MODE;
  /** @type {Set<string>} ミュート対象と判定されたポストの status ID */
  const mutedStatusIds = new Set();

  // ------------------------------------------------------------------
  // テキスト抽出・正規化
  // ------------------------------------------------------------------

  /** DOM ノードからレンダリング状態に依存しないテキストを取り出す */
  function nodeText(node) {
    if (node.nodeType === Node.TEXT_NODE) return node.nodeValue || "";
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const el = /** @type {Element} */ (node);
    const tag = el.tagName;
    if (tag === "IMG") return el.getAttribute("alt") || "";
    if (tag === "BR") return "\n";
    let out = "";
    for (const child of el.childNodes) out += nodeText(child);
    return out;
  }

  /** 比較用の正規化: NFKC + 小文字 + 空白畳み込み */
  function normalizeText(s) {
    return (s || "")
      .normalize("NFKC")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
  }

  function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  /** haystack に needle が含まれるか */
  function containsWord(haystack, needle) {
    const n = normalizeText(needle);
    if (!n) return false;
    const h = normalizeText(haystack);
    if (ASCII_WORD_RE.test(n)) {
      const re = new RegExp("(?:^|[^a-z0-9_])" + escapeRegExp(n) + "(?![a-z0-9_])", "i");
      return re.test(h);
    }
    return h.includes(n);
  }

  // ------------------------------------------------------------------
  // ポスト解析
  // ------------------------------------------------------------------

  function statusIdFromUrl(url) {
    if (!url) return null;
    const m = String(url).match(STATUS_RE);
    return m ? m[1] : null;
  }

  function collectArticles() {
    const primary = Array.from(document.querySelectorAll(TWEET_SELECTOR));
    if (primary.length > 0) return primary;
    return Array.from(document.querySelectorAll("article")); // フォールバック
  }

  /** 引用ポストのセクション (X は role="link" のネスト要素で描画する) */
  function quotedSectionsOf(article) {
    return Array.from(article.querySelectorAll(QUOTED_SECTION_SELECTOR)).filter(
      (el) => el !== article && el.querySelector(TWEET_TEXT_SELECTOR)
    );
  }

  function insideAnyQuotedSection(el, sections) {
    return sections.some((s) => s !== el && s.contains(el));
  }

  /**
   * 1ポストを解析する。
   * @returns {{ ownId: string|null, quotedIds: string[], text: string }}
   */
  function inspectArticle(article) {
    const quotedSections = quotedSectionsOf(article);

    const tweetTextEls = Array.from(article.querySelectorAll(TWEET_TEXT_SELECTOR));
    let text;
    if (tweetTextEls.length > 0) {
      text = tweetTextEls.map((el) => nodeText(el)).join("\n"); // 本文 + 引用元
    } else {
      text = nodeText(article); // フォールバック
    }

    const ids = new Set();
    const statusLinks = Array.from(article.querySelectorAll(STATUS_LINK_SELECTOR));
    for (const a of statusLinks) {
      const id = statusIdFromUrl(a.getAttribute("href"));
      if (id) ids.add(id);
    }

    let ownId = null;
    const time = article.querySelector("time");
    const timeLink = time ? time.closest(STATUS_LINK_SELECTOR) : null;
    if (timeLink) ownId = statusIdFromUrl(timeLink.getAttribute("href"));
    if (!ownId) {
      for (const a of statusLinks) {
        if (insideAnyQuotedSection(a, quotedSections)) continue;
        const id = statusIdFromUrl(a.getAttribute("href"));
        if (id) { ownId = id; break; }
      }
    }

    const quotedIds = Array.from(ids).filter((id) => id !== ownId);
    return { ownId, quotedIds, text };
  }

  // ------------------------------------------------------------------
  // ミュート判定
  // ------------------------------------------------------------------

  function isWordMuted(text) {
    if (mutedWords.length === 0) return false;
    return mutedWords.some((w) => containsWord(text, w));
  }

  /** 非表示対象のセル要素 */
  function cellOf(article) {
    return article.closest(CELL_SELECTOR) || article;
  }

  // ------------------------------------------------------------------
  // スキャン・差分適用
  // ------------------------------------------------------------------

  function scan() {
    const root = document.documentElement;
    if (!root) return;

    // X 側に <html> の class を書き換えられてもモードが外れないよう毎回保証する
    applyMode();

    const articles = collectArticles();

    /** @type {Set<Element>} 今回非表示にしたい要素 */
    const desired = new Set();

    /** @type {{ article: Element, ownId: string|null, quotedIds: string[], muted: boolean }[]} */
    const entries = articles.map((article) => {
      const info = inspectArticle(article);
      return { article, ownId: info.ownId, quotedIds: info.quotedIds, muted: isWordMuted(info.text) };
    });

    // パス1: ワード一致したポストの ID を記録
    for (const e of entries) {
      if (e.muted && e.ownId) mutedStatusIds.add(e.ownId);
    }

    // パス2: ミュート対象ポストを引用しているポストを追加
    for (const e of entries) {
      if (!e.muted && e.quotedIds.some((id) => mutedStatusIds.has(id))) e.muted = true;
    }

    for (const e of entries) {
      if (e.muted) desired.add(cellOf(e.article));
    }

    // 差分適用: 今の状態との差だけ class を増減する(全解除→再付与はしない)
    const currentlyHidden = Array.from(document.querySelectorAll("." + HIDDEN_CLASS));
    for (const el of currentlyHidden) {
      if (!desired.has(el)) el.classList.remove(HIDDEN_CLASS);
    }
    for (const el of desired) {
      if (!el.classList.contains(HIDDEN_CLASS)) el.classList.add(HIDDEN_CLASS);
    }
  }

  // ------------------------------------------------------------------
  // スケジューリング
  // ------------------------------------------------------------------

  let scanning = false;

  /** 例外を握りつぶしつつ同期スキャン。再入は防ぐ。 */
  function safeScan() {
    if (scanning) return;
    scanning = true;
    try {
      scan();
    } catch (err) {
      console.warn("[XWMP] scan error", err);
    } finally {
      scanning = false;
    }
  }

  // ------------------------------------------------------------------
  // 表示モード
  // ------------------------------------------------------------------

  function applyMode() {
    const root = document.documentElement;
    if (!root) return;
    const collapse = hideMode === "collapse";
    root.classList.toggle(MODE_COLLAPSE_CLASS, collapse);
    root.classList.toggle(MODE_BAR_CLASS, !collapse);
  }

  // ------------------------------------------------------------------
  // 設定の読み込み・監視
  // ------------------------------------------------------------------

  function sanitizeWords(value) {
    return Array.isArray(value) ? value.filter((w) => typeof w === "string") : [];
  }

  function sanitizeMode(value) {
    // 旧 "invisible" も "bar" に寄せる (後方互換)
    return value === "collapse" ? "collapse" : "bar";
  }

  async function loadSettings() {
    try {
      const data = await chrome.storage.sync.get({
        [MUTED_WORDS_KEY]: [],
        [HIDE_MODE_KEY]: DEFAULT_HIDE_MODE,
      });
      mutedWords = sanitizeWords(data ? data[MUTED_WORDS_KEY] : []);
      hideMode = sanitizeMode(data ? data[HIDE_MODE_KEY] : DEFAULT_HIDE_MODE);
    } catch (err) {
      console.warn("[XWMP] failed to load settings", err);
      mutedWords = [];
      hideMode = DEFAULT_HIDE_MODE;
    }
    applyMode();

    // 動作確認用ログ (DevTools コンソールで実際に読まれている版とモードを確認できる)
    try {
      const version = chrome.runtime.getManifest ? chrome.runtime.getManifest().version : "?";
      console.info(
        "%c[XWMP]",
        "color:#1d9bf0;font-weight:bold",
        `v${version} loaded / hideMode = ${hideMode} / mutedWords = ${mutedWords.length}`
      );
    } catch (_) {
      /* noop */
    }
  }

  function watchStorage() {
    if (!chrome.storage || !chrome.storage.onChanged) return;
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "sync") return;
      let changed = false;

      if (Object.prototype.hasOwnProperty.call(changes, MUTED_WORDS_KEY)) {
        mutedWords = sanitizeWords(changes[MUTED_WORDS_KEY].newValue);
        mutedStatusIds.clear(); // ワード変更時は判定をやり直す
        changed = true;
      }
      if (Object.prototype.hasOwnProperty.call(changes, HIDE_MODE_KEY)) {
        hideMode = sanitizeMode(changes[HIDE_MODE_KEY].newValue);
        applyMode();
        changed = true;
      }
      if (changed) safeScan();
    });
  }

  // ------------------------------------------------------------------
  // 初期化
  // ------------------------------------------------------------------

  function init() {
    applyMode();

    // MutationObserver は DOM 変更の microtask で発火し、ブラウザの paint より前。
    // ここで同期スキャンして "描画前に" 非表示化することで、高さ変化のフリッカーを抑える。
    const observer = new MutationObserver(() => safeScan());
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    // X の SPA 遷移・遅延描画への追従 (保険)
    window.addEventListener("popstate", safeScan);
    window.addEventListener("hashchange", safeScan);
    document.addEventListener("visibilitychange", safeScan);
    setInterval(safeScan, 2000);

    watchStorage();
    loadSettings().then(safeScan);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
