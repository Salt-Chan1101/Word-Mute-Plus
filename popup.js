/**
 * X & YouTube Word Mute Plus - popup
 * ワードのクイック追加と、登録数表示、オプションページを開く。
 */
(() => {
  "use strict";

  const STORAGE_KEY = "mutedWords";

  const form = document.getElementById("addForm");
  const input = document.getElementById("wordInput");
  const countEl = document.getElementById("count");
  const status = document.getElementById("status");
  const openOptions = document.getElementById("openOptions");

  /** @type {string[]} */
  let words = [];

  function normalizeForCompare(s) {
    return (s || "").normalize("NFKC").toLowerCase().trim();
  }

  async function load() {
    const data = await chrome.storage.sync.get({ [STORAGE_KEY]: [] });
    const value = data ? data[STORAGE_KEY] : [];
    words = Array.isArray(value) ? value.filter((w) => typeof w === "string") : [];
    countEl.textContent = String(words.length);
  }

  async function addWord(raw) {
    const word = (raw || "").trim();
    if (!word) return;
    const key = normalizeForCompare(word);
    if (words.some((w) => normalizeForCompare(w) === key)) {
      status.textContent = "すでに登録されています";
      return;
    }
    words.push(word);
    await chrome.storage.sync.set({ [STORAGE_KEY]: words });
    countEl.textContent = String(words.length);
    status.textContent = "追加しました";
    setTimeout(() => { status.textContent = ""; }, 2000);
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const value = input.value;
    input.value = "";
    addWord(value);
  });

  openOptions.addEventListener("click", () => {
    if (chrome.runtime.openOptionsPage) chrome.runtime.openOptionsPage();
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "sync") return;
    if (!Object.prototype.hasOwnProperty.call(changes, STORAGE_KEY)) return;
    const next = changes[STORAGE_KEY].newValue;
    words = Array.isArray(next) ? next.filter((w) => typeof w === "string") : [];
    countEl.textContent = String(words.length);
  });

  load();
})();
