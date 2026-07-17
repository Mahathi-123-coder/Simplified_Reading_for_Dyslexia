// Relays backend requests from content scripts to the local Flask backend.
// Content scripts can hit CORS/CSP issues on some pages, so routing through
// the service worker keeps the fetch origin consistent.

const BACKEND_BASE_URL = "http://localhost:5000";

// Each entry: message type -> { path, buildBody(message), mapSuccess(data) }
// mapSuccess returns the response payload to send back, or null if the
// backend's response didn't contain what we expected (treated as failure).
const RELAY_ROUTES = {
  DR_SIMPLIFY_REQUEST: {
    path: "/simplify",
    buildBody: (m) => ({ text: m.text }),
    mapSuccess: (data) => (data.simplified ? { simplified: data.simplified } : null)
  },
  DR_TTS_REQUEST: {
    path: "/tts",
    buildBody: (m) => ({ text: m.text, voice: m.voice, rate: m.rate }),
    mapSuccess: (data) => (data.audio_base64 ? { audioBase64: data.audio_base64, words: data.words } : null)
  },
  DR_SUMMARIZE_REQUEST: {
    path: "/summarize",
    buildBody: (m) => ({ text: m.text }),
    mapSuccess: (data) => (data.sections ? { sections: data.sections } : null)
  },
  DR_GLOSSARY_REQUEST: {
    path: "/glossary",
    buildBody: (m) => ({ text: m.text }),
    mapSuccess: (data) => (data.words ? { words: data.words } : null)
  },
  DR_EXPORT_PDF_REQUEST: {
    path: "/export-summary-pdf",
    buildBody: (m) => ({ sections: m.sections, title: m.title }),
    mapSuccess: (data) => (data.pdf_base64 ? { pdfBase64: data.pdf_base64 } : null)
  },
  DR_TRANSLATE_REQUEST: {
    path: "/translate",
    buildBody: (m) => ({ text: m.text, target_lang: m.targetLang }),
    mapSuccess: (data) => (data.translated ? { translated: data.translated } : null)
  }
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const route = RELAY_ROUTES[message?.type];
  if (!route) return false;

  fetch(`${BACKEND_BASE_URL}${route.path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(route.buildBody(message))
  })
    .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
    .then(({ ok, data }) => {
      const mapped = ok ? route.mapSuccess(data) : null;
      if (mapped) {
        sendResponse({ success: true, ...mapped });
      } else {
        sendResponse({ success: false, error: data.error || `${message.type} failed` });
      }
    })
    .catch((err) => {
      sendResponse({ success: false, error: err.message || "Backend unreachable" });
    });

  return true; // keep the message channel open for the async sendResponse
});
