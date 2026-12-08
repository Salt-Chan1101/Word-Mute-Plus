/**
 * Word Mute Plus - X (x.com / twitter.com) content script
 *
 * X のタイムライン上で、登録されたミュートワードを検出し、
 *   1. そのワードを含むポスト
 *   2. 引用ポスト内にそのワードを含むポスト (引用元のワードも検出する)
 *   3. ミュート対象のポストを引用したポスト
 * を非表示にする。
 *
 * --- 非表示のしかた (高さとスクロールバー) ---
 * 非表示は hideMode (shared.js) で切り替える:
 *   - "bar" (既定): 高さ 64px 固定の細いバー。中身は visibility:hidden で隠し、
 *                   薄いプレースホルダを重ねる。元ポストが大きくても縦幅を取らない。
 *                   旧設定 "invisible" も "bar" として扱う (後方互換)。
 *   - "collapse":   display:none。詰めて隙間を残さない。
 *
 * スクロールバーの連続移動を抑えるため:
 *   (a) MutationObserver のコールバックで *同期的に* スキャンし、
 *       requestAnimationFrame / setTimeout を挟まず "描画前に" 非表示化する。
 *   (b) 毎回の "全解除 → 再付与" をやめ、現在の状態との *差分だけ* class を増減する。
 *   (c) テキスト取得は textContent 相当の独自走査を使い、CSS の表示状態に依存しない。
 *
 * テキスト比較・設定管理の共通処理は shared.js (window.XWMP) にある。
 */
(() => {
  "use strict";

  const {
    HIDDEN_CLASS,
    nodeText,
    isWordMuted,
    applyMode,
    loadSettings,
    watchSettings,
    observeDom,
    logLoaded,
  } = window.XWMP;

  const TWEET_SELECTOR = 'article[data-testid="tweet"]';
  const TWEET_TEXT_SELECTOR = '[data-testid="tweetText"]';
  const CELL_SELECTOR = '[data-testid="cellInnerDiv"]';
  const QUOTED_SECTION_SELECTOR = '[role="link"]';
  const STATUS_LINK_SELECTOR = 'a[href*="/status/"]';
  const STATUS_RE = /\/status\/(\d+)/;

  /** @type {Set<string>} ミュート対象と判定されたポストの status ID */
  const mutedStatusIds = new Set();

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
  // ミュート判定・非表示対象
  // ------------------------------------------------------------------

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
  // 初期化
  // ------------------------------------------------------------------

  function init() {
    applyMode();

    observeDom(safeScan);

    watchSettings(({ wordsChanged }) => {
      if (wordsChanged) mutedStatusIds.clear(); // ワード変更時は判定をやり直す
      safeScan();
    });

    loadSettings().then(() => {
      logLoaded("x.com");
      safeScan();
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
