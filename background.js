/**
 * X Word Mute Plus - background service worker
 * インストール直後に設定ページを開いて、ミュートワードの登録を促す。
 */
chrome.runtime.onInstalled.addListener(() => {
  if (chrome.runtime.openOptionsPage) {
    chrome.runtime.openOptionsPage();
  }
});
