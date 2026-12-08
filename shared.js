/**
 * Word Mute Plus - shared utilities
 *
 * X (x.com / twitter.com) と YouTube (www.youtube.com) のコンテンツスクリプトで
 * 共通に使う処理をまとめる。manifest の content_scripts でサイト別スクリプトより
 * 先に読み込まれ、window.XWMP として公開する。
 *
 *   - テキスト抽出 (innerText は使わない)・NFKC 正規化・単語一致判定
 *   - chrome.storage.sync の設定読み込みと変更監視
 *   - <html> への hideMode クラス付与
 *   - DOM 変更の監視とスキャンのスケジューリング
 */
(() => {
  "use strict";

  // 二重注入された場合は既存の API をそのまま使う
  if (window.XWMP) return;

  const MUTED_WORDS_KEY = "mutedWords";
  const HIDE_MODE_KEY = "hideMode";
  const HIDDEN_CLASS = "xwmp-hidden";
  const MODE_COLLAPSE_CLASS = "xwmp-mode-collapse";
  const MODE_BAR_CLASS = "xwmp-mode-bar";

  const DEFAULT_HIDE_MODE = "bar"; // "bar" | "collapse" (旧 "invisible" は "bar" 扱い)
  const ASCII_WORD_RE = /^[a-z0-9_]+$/i;

  /** @type {string[]} 登録されたミュートワード */
  let mutedWords = [];
  /** @type {"bar"|"collapse"} 非表示の実装 */
  let hideMode = DEFAULT_HIDE_MODE;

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

  /** 現在の設定でテキストがミュート対象か */
  function isWordMuted(text) {
    if (mutedWords.length === 0) return false;
    return mutedWords.some((w) => containsWord(text, w));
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

  function has(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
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
  }

  /**
   * 設定変更を監視する。変更を反映したうえで onChange を呼ぶ。
   * 呼び出し側は onChange 内で再スキャンすること。
   * @param {(e: { wordsChanged: boolean, modeChanged: boolean }) => void} [onChange]
   */
  function watchSettings(onChange) {
    if (!chrome.storage || !chrome.storage.onChanged) return;
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "sync") return;

      let wordsChanged = false;
      let modeChanged = false;

      if (has(changes, MUTED_WORDS_KEY)) {
        mutedWords = sanitizeWords(changes[MUTED_WORDS_KEY].newValue);
        wordsChanged = true;
      }
      if (has(changes, HIDE_MODE_KEY)) {
        hideMode = sanitizeMode(changes[HIDE_MODE_KEY].newValue);
        modeChanged = true;
      }
      if (!wordsChanged && !modeChanged) return;

      applyMode();
      if (typeof onChange === "function") onChange({ wordsChanged, modeChanged });
    });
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
  // DOM 監視
  // ------------------------------------------------------------------

  /**
   * DOM の変化を監視して scan を同期実行する。
   * MutationObserver は paint より前に発火するため、遅延させずに隠すことで
   * 「一瞬表示されてから消える」二段動作を抑える。
   *
   * @param {() => void} scan
   * @param {{
   *   events?: string[],
   *   documentEvents?: string[],
   *   interval?: number,
   * }} [options]
   */
  function observeDom(scan, options = {}) {
    const events = options.events || ["popstate", "hashchange"];
    const documentEvents = options.documentEvents || [];
    const interval = options.interval == null ? 2000 : options.interval;

    const observer = new MutationObserver(() => scan());
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    // SPA 遷移・遅延描画への追従 (保険)
    for (const name of events) window.addEventListener(name, scan);
    for (const name of documentEvents) document.addEventListener(name, scan);
    document.addEventListener("visibilitychange", scan);
    setInterval(scan, interval);

    return {
      observer,
      stop() {
        observer.disconnect();
      },
    };
  }

  /** 動作確認用ログ (DevTools コンソールで版とモードを確認できる) */
  function logLoaded(site) {
    try {
      const version = chrome.runtime.getManifest ? chrome.runtime.getManifest().version : "?";
      console.info(
        "%c[XWMP]",
        "color:#1d9bf0;font-weight:bold",
        `v${version} loaded (${site}) / hideMode = ${hideMode} / mutedWords = ${mutedWords.length}`
      );
    } catch (_) {
      /* noop */
    }
  }

  Object.defineProperty(window, "XWMP", {
    value: Object.freeze({
      MUTED_WORDS_KEY,
      HIDE_MODE_KEY,
      HIDDEN_CLASS,
      MODE_COLLAPSE_CLASS,
      MODE_BAR_CLASS,
      DEFAULT_HIDE_MODE,

      nodeText,
      normalizeText,
      containsWord,
      isWordMuted,

      get mutedWords() {
        return mutedWords.slice();
      },
      get hideMode() {
        return hideMode;
      },

      applyMode,
      loadSettings,
      watchSettings,
      observeDom,
      logLoaded,
    }),
    writable: false,
    configurable: false,
  });
})();
