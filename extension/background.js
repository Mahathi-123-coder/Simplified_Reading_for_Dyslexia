// Relays simplify requests from content scripts to the local Flask backend.
// Content scripts can hit CORS/CSP issues on some pages, so routing through
// the service worker keeps the fetch origin consistent.

const BACKEND_BASE_URL = "http://localhost:5000";

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "DR_SIMPLIFY_REQUEST") {
    fetch(`${BACKEND_BASE_URL}/simplify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: message.text })
    })
      .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
      .then(({ ok, data }) => {
        if (ok && data.simplified) {
          sendResponse({ success: true, simplified: data.simplified });
        } else {
          sendResponse({ success: false, error: data.error || "Simplify failed" });
        }
      })
      .catch((err) => {
        sendResponse({ success: false, error: err.message || "Backend unreachable" });
      });
    return true; // keep the message channel open for the async sendResponse
  }

  if (message?.type === "DR_TTS_REQUEST") {
    fetch(`${BACKEND_BASE_URL}/tts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: message.text, voice: message.voice, rate: message.rate })
    })
      .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
      .then(({ ok, data }) => {
        if (ok && data.audio_base64) {
          sendResponse({ success: true, audioBase64: data.audio_base64, words: data.words });
        } else {
          sendResponse({ success: false, error: data.error || "TTS failed" });
        }
      })
      .catch((err) => {
        sendResponse({ success: false, error: err.message || "Backend unreachable" });
      });
    return true;
  }
});
