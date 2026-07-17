// window.DRSummarize.callBackend(text) -> Promise<sections>
//   sections: [{ heading: string, points: string[] }]
// window.DRSummarize.exportPdf(sections, title) -> Promise<string> (base64 PDF)
// window.DRSummarize.glossaryFor(text) -> Promise<words>
//   words: [{ word: string, definition: string }]

(function () {
  function sendMessage(payload) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(payload, (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (response && response.success) {
          resolve(response);
        } else {
          reject(new Error(response?.error || "Unknown error"));
        }
      });
    });
  }

  function callBackend(text) {
    return sendMessage({ type: "DR_SUMMARIZE_REQUEST", text }).then((r) => r.sections);
  }

  function exportPdf(sections, title) {
    return sendMessage({ type: "DR_EXPORT_PDF_REQUEST", sections, title }).then((r) => r.pdfBase64);
  }

  function glossaryFor(text) {
    return sendMessage({ type: "DR_GLOSSARY_REQUEST", text }).then((r) => r.words);
  }

  window.DRSummarize = { callBackend, exportPdf, glossaryFor };
})();
