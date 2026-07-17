// window.DRSimplify.callBackend(text) -> Promise<string>
// Sends text to the backend (via background.js's fetch relay, to avoid
// CORS/CSP issues in content scripts) and resolves with the simplified
// rewrite. Used by both the selection toolbar and the "Simplify Page" flow
// in content-script.js.

(function () {
  function callBackend(text) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(
        { type: "DR_SIMPLIFY_REQUEST", text },
        (response) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          if (response && response.success) {
            resolve(response.simplified);
          } else {
            reject(new Error(response?.error || "Unknown error"));
          }
        }
      );
    });
  }

  window.DRSimplify = { callBackend };
})();
