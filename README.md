# Simplified Reading Mode for Dyslexia

Chrome extension (Manifest V3) that reformats web text into a dyslexia-friendly
layout, adds bionic reading + a focus ruler, lets you AI-simplify any selected
paragraph or the whole page (Gemini), and reads text aloud with a natural
Microsoft Edge neural voice, synced word-by-word highlighting.

## Setup

### 1. Backend (Gemini + neural TTS proxy)

```bash
cd backend
python -m venv venv
venv\Scripts\activate        # Windows
pip install -r requirements.txt
copy .env.example .env       # then edit .env and set GEMINI_API_KEY
python app.py                # runs on http://localhost:5000
```

Read-aloud uses `edge-tts` (installed via requirements.txt) — a free,
no-API-key wrapper around Microsoft Edge's neural voices, far more natural
than the browser's built-in `speechSynthesis` voices. If the backend is
unreachable, read-aloud automatically falls back to the browser's built-in
voice so the feature never fully breaks.

### 2. Extension

1. Open `chrome://extensions`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked**, select the `extension/` folder
4. Pin the extension, click the icon to toggle it on/off

Make sure the backend (`python app.py`) is running before using **Simplify**
or **Read Aloud** — formatting, bionic reading, and the focus ruler work
without the backend; read-aloud degrades to the (worse) browser voice without it.

## How to demo

1. Open any long article page.
2. Click the toolbar icon → toggle **Enabled** — page reformats instantly
   (font, spacing, bionic bolding, focus ruler follows your cursor), and a
   **"✨ Simplify Page"** button appears pinned at the top of the page.
3. Click **✨ Simplify Page** to auto-simplify the whole article at once (no
   selection needed) — or select any single paragraph and click the
   selection's **Simplify** button for a one-off rewrite.
4. Click **Read Aloud** on a selection → hear it spoken in a natural neural
   voice while each word highlights in sync.
5. Open **Options** (popup → "More settings...") to fine-tune everything,
   including which neural voice to use.

## Project layout

```
extension/          Chrome extension (MV3)
  manifest.json
  background.js      Gemini fetch relay (avoids CORS/CSP issues in content scripts)
  content-script.js  wires all modules together on every page
  content-styles.css
  lib/
    dom-utils.js      safe text-node walker (skips code/inputs/editable)
    formatting.js     font/spacing/theme/width-cap
    bionic.js         bionic-reading word bolding
    ruler.js          focus ruler overlay
    simplify.js       selection -> Simplify button -> backend call
    tts.js            neural-voice backend client + word-index highlight callback
                       (falls back to Web Speech API if backend is unreachable)
  popup/              toolbar popup (quick toggle + sliders)
  options/            full settings page

backend/             Flask + Gemini + edge-tts proxy
  app.py              /simplify, /tts, /health
  gemini_client.py    Gemini prompt + call
  tts_client.py       edge-tts neural voice synthesis + word timing
  requirements.txt
```
