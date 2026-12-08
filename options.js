/**
 * X & YouTube Word Mute Plus - options page
 * ミュートワードの一覧表示・追加・削除。chrome.storage.sync に保存する。
 */
(() => {
  "use strict";

  const STORAGE_KEY = "mutedWords";
  const HIDE_MODE_KEY = "hideMode";
  const DEFAULT_HIDE_MODE = "bar";

  const form = document.getElementById("addForm");
  const input = document.getElementById("wordInput");
  const list = document.getElementById("wordList");
  const emptyMsg = document.getElementById("emptyMsg");
  const toggleListBtn = document.getElementById("toggleListBtn");
  const listPanel = document.getElementById("wordListPanel");
  const status = document.getElementById("status");
  const modeBar = document.getElementById("modeBar");
  const modeCollapse = document.getElementById("modeCollapse");
  const modeStatus = document.getElementById("modeStatus");

  /** @type {string[]} */
  let words = [];
  let listOpen = false;

  function normalizeForCompare(s) {
    return (s || "").normalize("NFKC").toLowerCase().trim();
  }

  function setStatus(msg) {
    status.textContent = msg;
    if (msg) {
      clearTimeout(setStatus._timer);
      setStatus._timer = setTimeout(() => { status.textContent = ""; }, 2500);
    }
  }

  async function load() {
    const data = await chrome.storage.sync.get({
      [STORAGE_KEY]: [],
      [HIDE_MODE_KEY]: DEFAULT_HIDE_MODE,
    });
    const value = data ? data[STORAGE_KEY] : [];
    words = Array.isArray(value) ? value.filter((w) => typeof w === "string") : [];

    // 旧 "invisible" は "bar" に正規化して保存し直す
    const storedMode = (data && data[HIDE_MODE_KEY]) || DEFAULT_HIDE_MODE;
    const mode = storedMode === "collapse" ? "collapse" : "bar";
    if (storedMode !== mode) {
      await chrome.storage.sync.set({ [HIDE_MODE_KEY]: mode });
    }

    render();
    renderMode(mode);
  }

  function describeMode(mode) {
    return mode === "collapse" ? "詰めて表示（collapse）" : "細いバー（bar・高さ64px）";
  }

  function extensionVersion() {
    try {
      return chrome.runtime.getManifest().version;
    } catch (_) {
      return "?";
    }
  }

  function renderMode(mode) {
    const collapse = mode === "collapse";
    if (modeBar) modeBar.checked = !collapse;
    if (modeCollapse) modeCollapse.checked = collapse;
    if (modeStatus) {
      modeStatus.textContent =
        "適用中: " + describeMode(collapse ? "collapse" : "bar") +
        " / 拡張機能 v" + extensionVersion();
    }
  }

  async function setMode(mode) {
    await chrome.storage.sync.set({ [HIDE_MODE_KEY]: mode });
    renderMode(mode);
    setStatus("非表示のしかたを「" + describeMode(mode) + "」に変更しました");
  }

  async function save() {
    await chrome.storage.sync.set({ [STORAGE_KEY]: words });
  }

  function renderToggle() {
    if (!toggleListBtn || !listPanel) return;
    toggleListBtn.textContent = listOpen
      ? "登録済みのワードを隠す"
      : "登録済みのワードを表示 (" + words.length + ")";
    toggleListBtn.setAttribute("aria-expanded", String(listOpen));
    listPanel.hidden = !listOpen;
  }

  function render() {
    list.innerHTML = "";
    for (let i = 0; i < words.length; i++) {
      const li = document.createElement("li");

      const span = document.createElement("span");
      span.textContent = words[i];

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "secondary";
      btn.textContent = "削除";
      btn.dataset.index = String(i);
      btn.addEventListener("click", () => removeWord(i));

      li.appendChild(span);
      li.appendChild(btn);
      list.appendChild(li);
    }
    emptyMsg.hidden = words.length > 0;
    renderToggle();
  }

  async function addWord(raw) {
    const word = (raw || "").trim();
    if (!word) return;
    const key = normalizeForCompare(word);
    if (words.some((w) => normalizeForCompare(w) === key)) {
      setStatus("すでに登録されています: " + word);
      return;
    }
    words.push(word);
    await save();
    render();
    setStatus("追加しました: " + word);
  }

  async function removeWord(index) {
    const removed = words[index];
    words.splice(index, 1);
    await save();
    render();
    if (removed) setStatus("削除しました: " + removed);
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const value = input.value;
    input.value = "";
    addWord(value);
  });

  // 登録済みワード一覧の表示 / 非表示
  if (toggleListBtn) {
    toggleListBtn.addEventListener("click", () => {
      listOpen = !listOpen;
      renderToggle();
    });
  }

  // モード切替
  if (modeBar) modeBar.addEventListener("change", () => { if (modeBar.checked) setMode("bar"); });
  if (modeCollapse) modeCollapse.addEventListener("change", () => { if (modeCollapse.checked) setMode("collapse"); });

  // 他タブ・ポップアップからの変更にも追従
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "sync") return;
    if (Object.prototype.hasOwnProperty.call(changes, STORAGE_KEY)) {
      const next = changes[STORAGE_KEY].newValue;
      words = Array.isArray(next) ? next.filter((w) => typeof w === "string") : [];
      render();
    }
    if (Object.prototype.hasOwnProperty.call(changes, HIDE_MODE_KEY)) {
      renderMode(changes[HIDE_MODE_KEY].newValue || DEFAULT_HIDE_MODE);
    }
  });

  load();
})();
