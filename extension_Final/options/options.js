const DEFAULTS = {
  drEnabled: true,
  drFont: "OpenDyslexic",
  drLetterSpacing: 0.12,
  drWordSpacing: 0.16,
  drLineHeight: 1.8,
  drTextSize: 1.0,
  drBgTheme: "cream",
  drBionicEnabled: true,
  drBionicIntensity: 0.4,
  drRulerEnabled: true,
  drRulerHeight: 40,
  drRulerMode: "cursor",
  drTtsEnabled: true,
  drTtsRate: 0.9,
  drTtsVoice: "default",
  drMotivatorEnabled: true
};

// drBgTheme is handled separately via the swatch buttons, not a plain input.
const INPUT_FIELD_IDS = Object.keys(DEFAULTS).filter((id) => id !== "drBgTheme");
const els = {};
INPUT_FIELD_IDS.forEach((id) => { els[id] = document.getElementById(id); });

const swatchButtons = Array.from(document.querySelectorAll("#themeSwatches .dr-swatch"));
let currentTheme = DEFAULTS.drBgTheme;
let debounceTimer = null;

// Curated neural voices served by the backend's free Microsoft Edge TTS
// engine (edge-tts) — far more natural than the browser's built-in voices,
// which is why this list is hardcoded here rather than read from
// speechSynthesis.getVoices().
const CURATED_VOICES = [
  { name: "en-US-JennyNeural", label: "Jenny (US, female)" },
  { name: "en-US-GuyNeural", label: "Guy (US, male)" },
  { name: "en-US-AriaNeural", label: "Aria (US, female)" },
  { name: "en-GB-SoniaNeural", label: "Sonia (UK, female)" },
  { name: "en-GB-RyanNeural", label: "Ryan (UK, male)" },
  { name: "en-IN-NeerjaNeural", label: "Neerja (India, female)" },
  { name: "en-IN-PrabhatNeural", label: "Prabhat (India, male)" }
];

function populateVoices() {
  const voiceSelect = els.drTtsVoice;
  voiceSelect.innerHTML = '<option value="default">Default (Jenny, US)</option>';
  CURATED_VOICES.forEach((v) => {
    const opt = document.createElement("option");
    opt.value = v.name;
    opt.textContent = v.label;
    voiceSelect.appendChild(opt);
  });
}

function setActiveSwatch(theme) {
  currentTheme = theme;
  swatchButtons.forEach((btn) => {
    btn.dataset.active = String(btn.dataset.theme === theme);
  });
}

function loadSettings() {
  chrome.storage.sync.get(DEFAULTS, (stored) => {
    INPUT_FIELD_IDS.forEach((id) => {
      const el = els[id];
      if (!el) return;
      if (el.type === "checkbox") el.checked = stored[id];
      else el.value = stored[id];
    });
    setActiveSwatch(stored.drBgTheme);
  });
}

function saveSettings() {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    const values = { drBgTheme: currentTheme };
    INPUT_FIELD_IDS.forEach((id) => {
      const el = els[id];
      if (!el) return;
      if (el.type === "checkbox") values[id] = el.checked;
      else if (el.type === "range") values[id] = parseFloat(el.value);
      else values[id] = el.value;
    });
    chrome.storage.sync.set(values);
  }, 150);
}

INPUT_FIELD_IDS.forEach((id) => {
  const el = els[id];
  if (el) el.addEventListener("input", saveSettings);
});

swatchButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    setActiveSwatch(btn.dataset.theme);
    saveSettings();
  });
});

document.getElementById("resetDefaults").addEventListener("click", () => {
  chrome.storage.sync.set(DEFAULTS, loadSettings);
});

populateVoices();
loadSettings();
