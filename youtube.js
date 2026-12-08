/**
 * Word Mute Plus - YouTube (www.youtube.com) content script
 *
 * 動画カード / Shorts カードのタイトルを検査し、登録ワードを含むカードを非表示にする。
 * 対象になるのは「タイトルを持つカード」だけ:
 *   - ホーム・登録チャンネルの動画グリッド (ytd-rich-item-renderer / yt-lockup-view-model)
 *   - 検索結果 (ytd-video-renderer)
 *   - 再生ページの関連動画 (ytd-compact-video-renderer)
 *   - Shorts の棚 (ytm-shorts-lockup-view-model など)
 *
 * 現在再生中の動画 (ytd-watch-metadata) やチャンネル名・説明文は対象外。
 * タイトル要素が見つからないカードは、誤爆を避けるため判定しない。
 *
 * YouTube は SPA で DOM を随時書き換えるため、MutationObserver + 定期再スキャンで追従する。
 * 非表示モード・設定・テキスト判定は shared.js (window.XWMP) を使う。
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

  // 動画カードのコンテナ。新旧 UI が混在するため複数指定する。
  const CARD_SELECTORS = [
    "ytd-rich-item-renderer", // ホーム / チャンネルのグリッド、Shorts 棚の各項目
    "ytd-video-renderer", // 検索結果
    "ytd-grid-video-renderer", // チャンネルページの旧グリッド
    "ytd-compact-video-renderer", // 再生ページの関連動画
    "ytd-playlist-video-renderer", // プレイリスト内の動画
    "ytd-reel-item-renderer", // Shorts 棚の旧 UI
    "ytd-rich-grid-media", // 旧ホームのメディア要素
    "yt-lockup-view-model", // 新 UI のロックアップ
    "ytm-shorts-lockup-view-model", // Shorts のロックアップ
    "ytm-shorts-lockup-view-model-v2",
  ];
  const CARD_SELECTOR_STRING = CARD_SELECTORS.join(",");

  // カード内のタイトル要素。YouTube の UI 変更に備えて複数の候補を持つ。
  const TITLE_SELECTORS = [
    "#video-title",
    "#video-title-link",
    ".yt-lockup-metadata-view-model__title",
    ".yt-lockup-metadata-view-model-wiz__title",
    ".shortsLockupViewModelHostMetadataTitle",
    "yt-shorts-video-title-view-model",
    "#shorts-title",
    "h3 a[href*='/watch']",
  ];

  // 既知のタイトル要素が見つからない場合のフォールバック
  const FALLBACK_LINK_SELECTOR = "a[href*='/watch'], a[href*='/shorts/']";

  // ------------------------------------------------------------------
  // カードの収集
  // ------------------------------------------------------------------

  /**
   * ページ内の動画カードを集める。
   * ytd-rich-item-renderer > yt-lockup-view-model のように入れ子になっている場合は、
   * 外側だけを返す (二重に隠して高さが二重に縮むのを防ぐ)。
   * @returns {Element[]}
   */
  function collectCards() {
    const cards = [];
    const seen = new Set();

    for (const selector of CARD_SELECTORS) {
      for (const el of document.querySelectorAll(selector)) {
        if (seen.has(el)) continue;
        seen.add(el);
        cards.push(el);
      }
    }

    return cards.filter((el) => {
      const parent = el.parentElement;
      return !(parent && parent.closest(CARD_SELECTOR_STRING));
    });
  }

  // ------------------------------------------------------------------
  // タイトル抽出
  // ------------------------------------------------------------------

  /**
   * カードからタイトル文字列を集める。
   * タイトル要素が 1 つも無ければ空文字を返す (説明文・チャンネル名だけの
   * カードを誤って非表示にしないため)。
   * @param {Element} card
   */
  function titleTextOf(card) {
    /** @type {string[]} */
    const parts = [];
    const push = (value) => {
      const v = (value || "").replace(/\s+/g, " ").trim();
      if (v) parts.push(v);
    };

    for (const selector of TITLE_SELECTORS) {
      for (const el of card.querySelectorAll(selector)) {
        push(nodeText(el));
        push(el.getAttribute("title"));
        push(el.getAttribute("aria-label"));
      }
    }

    if (parts.length === 0) {
      // UI 変更時でも動画リンクのテキスト/属性からタイトルを拾う
      for (const el of card.querySelectorAll(FALLBACK_LINK_SELECTOR)) {
        push(nodeText(el));
        push(el.getAttribute("title"));
        push(el.getAttribute("aria-label"));
      }
    }

    return parts.join("\n");
  }

  // ------------------------------------------------------------------
  // スキャン・差分適用
  // ------------------------------------------------------------------

  function scan() {
    const root = document.documentElement;
    if (!root) return;

    // YouTube 側に <html> の class を書き換えられてもモードが外れないよう毎回保証する
    applyMode();

    /** @type {Set<Element>} 今回非表示にしたいカード */
    const desired = new Set();

    for (const card of collectCards()) {
      const text = titleTextOf(card);
      if (text && isWordMuted(text)) desired.add(card);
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

    // yt-navigate-finish は YouTube の SPA 遷移完了イベント
    observeDom(safeScan, { documentEvents: ["yt-navigate-finish"] });

    watchSettings(() => safeScan());

    loadSettings().then(() => {
      logLoaded("youtube.com");
      safeScan();
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
