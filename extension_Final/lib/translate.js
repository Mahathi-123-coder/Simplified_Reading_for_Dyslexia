// window.DRTranslate.callBackend(text, targetLang) -> Promise<string>

(function () {
  // Mirrors backend/translate_client.py's SUPPORTED_LANGUAGES.
  const SUPPORTED_LANGUAGES = {
    es: "Spanish",
    fr: "French",
    de: "German",
    hi: "Hindi",
    ta: "Tamil",
    "zh-CN": "Chinese (Simplified)",
    ar: "Arabic",
    pt: "Portuguese",
    ja: "Japanese",
    ru: "Russian"
  };

  function callBackend(text, targetLang) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(
        { type: "DR_TRANSLATE_REQUEST", text, targetLang },
        (response) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          if (response && response.success) {
            resolve(response.translated);
          } else {
            reject(new Error(response?.error || "Unknown error"));
          }
        }
      );
    });
  }

  window.DRTranslate = { callBackend, SUPPORTED_LANGUAGES };
})();
