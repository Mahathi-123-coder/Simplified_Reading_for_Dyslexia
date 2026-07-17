const DEFAULTS = {
  drEnabled: true,
  drBgTheme: "cream",
  drTextSize: 1.0,
  drLineHeight: 1.8,
  drBionicEnabled: true,
  drTtsRate: 0.9
};

const els = {
  drEnabled: document.getElementById("drEnabled"),
  drTextSize: document.getElementById("drTextSize"),
  drLineHeight: document.getElementById("drLineHeight"),
  drBionicEnabled: document.getElementById("drBionicEnabled"),
  drTtsRate: document.getElementById("drTtsRate")
};

const swatchButtons = Array.from(document.querySelectorAll("#themeSwatches .dr-swatch"));

let debounceTimer = null;
let currentTheme = DEFAULTS.drBgTheme;

function setActiveSwatch(theme) {
  currentTheme = theme;
  swatchButtons.forEach((btn) => {
    btn.dataset.active = String(btn.dataset.theme === theme);
  });
}

function loadSettings() {
  chrome.storage.sync.get(DEFAULTS, (stored) => {
    els.drEnabled.checked = stored.drEnabled;
    els.drTextSize.value = stored.drTextSize;
    els.drLineHeight.value = stored.drLineHeight;
    els.drBionicEnabled.checked = stored.drBionicEnabled;
    els.drTtsRate.value = stored.drTtsRate;
    setActiveSwatch(stored.drBgTheme);
  });
}

function saveSettings() {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    chrome.storage.sync.set({
      drEnabled: els.drEnabled.checked,
      drBgTheme: currentTheme,
      drTextSize: parseFloat(els.drTextSize.value),
      drLineHeight: parseFloat(els.drLineHeight.value),
      drBionicEnabled: els.drBionicEnabled.checked,
      drTtsRate: parseFloat(els.drTtsRate.value)
    });
  }, 150);
}

Object.values(els).forEach((el) => el.addEventListener("input", saveSettings));

swatchButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    setActiveSwatch(btn.dataset.theme);
    saveSettings();
  });
});

document.getElementById("openOptions").addEventListener("click", (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});

loadSettings();
