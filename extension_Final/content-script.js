// Integration point: reads settings, applies/removes all modules, and wires
// a combined Simplify + Read Aloud (Play/Pause/Stop) toolbar on selection,
// plus a persistent top-of-page toolbar with "Simplify Page" and
// "Read Aloud" (reads the whole page from the top, sequentially).

const DR_DEFAULTS = {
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

const MAX_PAGE_SIMPLIFY_PARAGRAPHS = 25;
const PAGE_SIMPLIFY_CONCURRENCY = 3;
const MIN_READABLE_PARAGRAPH_LENGTH = 15;

let topToolbarEl = null;
let simplifyPageBtn = null;
let summarizePageBtn = null;
let glossaryPageBtn = null;
let readAloudPageBtn = null;
let stopPageBtn = null;
let showOriginalBtn = null;
const originalParagraphContent = new WeakMap();

let toolbar = null; // { el, simplifyBtn, ttsBtn, stopBtn, range }
let ttsState = "idle"; // "idle" | "playing" | "paused" — selection toolbar's read-aloud
let pageReadState = "idle"; // "idle" | "playing" | "paused" — top "Read Aloud" button
let pageReadCancelled = false;

// Tracks whichever paragraph/selection is currently wrapped in per-word
// highlight spans, so any playback source (selection toolbar OR the
// page-wide reader) can safely stop and clean up the other's leftovers
// before starting a new one.
let currentPlayback = null; // { container }

function applyAll(settings) {
  if (!settings.drEnabled) {
    removeAll();
    return;
  }
  window.DRFormat.apply(document.body, settings);
  if (settings.drBionicEnabled) {
    window.DRBionic.apply(document.body, settings);
  } else {
    window.DRBionic.remove(document.body);
  }
  if (settings.drRulerEnabled) {
    window.DRRuler.init(settings);
  } else {
    window.DRRuler.destroy();
  }
  ensureTopToolbar(settings);
  ensureProgressBar();
  setupDynamicContentObserver();
}

function removeAll() {
  window.DRFormat.remove(document.body);
  window.DRBionic.remove(document.body);
  window.DRRuler.destroy();
  removeTopToolbar();
  removeToolbar(true);
  pageReadCancelled = true;
  stopCurrentPlayback();
  removeProgressBar();
  teardownDynamicContentObserver();
  if (sidePanelEl) {
    sidePanelEl.remove();
    sidePanelEl = null;
  }
}

// ---- Dynamic content protection ----
// Elements added AFTER the initial page load (hover-preview popups, lazy
// content, SPA route changes) never went through DRFormat's one-time card
// / layout-container scan, so the live theme CSS could still strip a
// popup's background (e.g. Wikipedia's link-hover preview card lost its
// white background and became unreadable). This watches for new nodes and
// runs the same protection scan on just the new subtree, debounced so it
// stays cheap on sites that mutate the DOM constantly.
let dynamicContentObserver = null;
let pendingMutationNodes = [];
let mutationDebounceTimer = null;

function setupDynamicContentObserver() {
  if (dynamicContentObserver) return;
  dynamicContentObserver = new MutationObserver((mutations) => {
    for (const m of mutations) {
      m.addedNodes.forEach((node) => {
        if (node.nodeType === Node.ELEMENT_NODE) pendingMutationNodes.push(node);
      });
    }
    if (pendingMutationNodes.length === 0) return;
    clearTimeout(mutationDebounceTimer);
    mutationDebounceTimer = setTimeout(flushPendingMutationNodes, 250);
  });
  dynamicContentObserver.observe(document.body, { childList: true, subtree: true });
}

function teardownDynamicContentObserver() {
  if (dynamicContentObserver) {
    dynamicContentObserver.disconnect();
    dynamicContentObserver = null;
  }
  pendingMutationNodes = [];
  clearTimeout(mutationDebounceTimer);
}

async function flushPendingMutationNodes() {
  const nodes = pendingMutationNodes;
  pendingMutationNodes = [];
  if (nodes.length === 0) return;

  const settings = await getSettings();
  if (!settings.drEnabled || !settings.drBgTheme || settings.drBgTheme === "default") return;

  nodes.forEach((node) => {
    if (!node.isConnected) return; // may have already been removed
    if (node.closest && node.closest("[data-dr-skip]")) return;
    window.DRFormat.protectSubtree(node);
  });
}

function getSettings() {
  return new Promise((resolve) => {
    chrome.storage.sync.get(DR_DEFAULTS, (stored) => resolve({ ...DR_DEFAULTS, ...stored }));
  });
}

async function init() {
  const settings = await getSettings();
  applyAll(settings);

  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== "sync") return;
    const updated = await getSettings();
    applyAll(updated);
  });

  document.addEventListener("mouseup", async (e) => {
    if (toolbar && toolbar.el.contains(e.target)) return; // clicks inside the toolbar itself

    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.toString().trim()) {
      return;
    }
    const currentSettings = await getSettings();
    if (!currentSettings.drEnabled) return;

    const range = selection.getRangeAt(0);
    showToolbar(range, currentSettings);
  });

  document.addEventListener("mousedown", (e) => {
    if (!toolbar) return;
    if (toolbar.el.contains(e.target)) return;
    if (ttsState !== "idle") return; // keep the toolbar up while audio is playing/paused
    removeToolbar();
  });
}

// ---- Shared playback cleanup (used by both the selection toolbar and the
//      page-wide Read Aloud button, so starting one always stops the other) ----

function stopCurrentPlayback() {
  window.DRTts.stop();
  if (currentPlayback && currentPlayback.container) {
    unwrapHighlightContainer(currentPlayback.container);
  }
  currentPlayback = null;
  window.DRRuler?.stopFollowingTts();
}

// ---- Combined Simplify + Read Aloud toolbar (on text selection) ----

function removeToolbar(force) {
  if (!toolbar) return;
  if (ttsState !== "idle" && !force) return;
  toolbar.el.remove();
  toolbar = null;
}

function positionToolbar(el, range) {
  const rect = range.getBoundingClientRect();
  el.style.top = `${window.scrollY + rect.bottom + 8}px`;
  el.style.left = `${window.scrollX + rect.left}px`;
}

function showToolbar(range, settings) {
  removeToolbar(true);
  ttsState = "idle";

  const el = document.createElement("div");
  el.id = "dr-toolbar";
  el.setAttribute("data-dr-skip", "true");

  const simplifyBtn = document.createElement("button");
  simplifyBtn.className = "dr-toolbar-btn dr-toolbar-simplify";
  simplifyBtn.innerHTML = "✨ Simplify";

  const summarizeBtn = document.createElement("button");
  summarizeBtn.className = "dr-toolbar-btn dr-toolbar-summarize";
  summarizeBtn.innerHTML = "📝 Summarize";

  const translateBtn = document.createElement("button");
  translateBtn.className = "dr-toolbar-btn dr-toolbar-translate";
  translateBtn.innerHTML = "🌐 Translate";

  const ttsBtn = document.createElement("button");
  ttsBtn.className = "dr-toolbar-btn dr-toolbar-tts";
  ttsBtn.innerHTML = "🔊 Read Aloud";
  ttsBtn.style.display = settings.drTtsEnabled ? "" : "none";

  const stopBtn = document.createElement("button");
  stopBtn.className = "dr-toolbar-btn dr-toolbar-stop";
  stopBtn.innerHTML = "⏹";
  stopBtn.title = "Stop reading";
  stopBtn.style.display = "none";

  el.appendChild(simplifyBtn);
  el.appendChild(summarizeBtn);
  el.appendChild(translateBtn);
  el.appendChild(ttsBtn);
  el.appendChild(stopBtn);
  document.body.appendChild(el);
  positionToolbar(el, range);

  toolbar = { el, simplifyBtn, summarizeBtn, translateBtn, ttsBtn, stopBtn, range };

  simplifyBtn.addEventListener("click", async (e) => {
    e.stopPropagation();
    const text = range.toString();
    simplifyBtn.disabled = true;
    simplifyBtn.innerHTML = "Simplifying…";
    try {
      const simplified = await window.DRSimplify.callBackend(text);
      const span = document.createElement("span");
      span.className = "dr-simplified";
      range.deleteContents();
      span.textContent = simplified;
      range.insertNode(span);
      simplifyBtn.innerHTML = "✓ Simplified";
      // Update the toolbar's working range to point at the new content so
      // Read Aloud (if clicked next) reads the simplified text.
      const newRange = document.createRange();
      newRange.selectNodeContents(span);
      toolbar.range = newRange;
    } catch (err) {
      simplifyBtn.innerHTML = "✨ Simplify";
      simplifyBtn.disabled = false;
      showInlineError(range, err.message);
    }
  });

  summarizeBtn.addEventListener("click", async (e) => {
    e.stopPropagation();
    const text = toolbar.range.toString();
    summarizeBtn.disabled = true;
    summarizeBtn.innerHTML = "Summarizing…";
    try {
      const sections = await window.DRSummarize.callBackend(text);
      const currentSettings = await getSettings();
      renderSummaryPanel(sections, "Selection Summary", currentSettings, false);
    } catch (err) {
      showInlineError(range, `Summarize failed: ${err.message}`);
    } finally {
      summarizeBtn.disabled = false;
      summarizeBtn.innerHTML = "📝 Summarize";
    }
  });

  translateBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    showLanguagePicker(el, toolbar.range);
  });

  ttsBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (ttsState === "idle") {
      stopPageReadAloud(); // selection read-aloud takes priority over the page-wide reader
      startSelectionReadAloud(toolbar.range, settings);
    } else if (ttsState === "playing") {
      window.DRTts.pause();
      setTtsState("paused");
    } else if (ttsState === "paused") {
      window.DRTts.resume();
      setTtsState("playing");
    }
  });

  stopBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    stopCurrentPlayback();
    setTtsState("idle");
    removeToolbar(true);
  });
}

function showLanguagePicker(toolbarEl, range) {
  const existing = toolbarEl.querySelector(".dr-toolbar-lang-select");
  if (existing) { existing.remove(); return; }

  const select = document.createElement("select");
  select.className = "dr-toolbar-lang-select";
  const placeholder = document.createElement("option");
  placeholder.textContent = "Translate to…";
  placeholder.disabled = true;
  placeholder.selected = true;
  select.appendChild(placeholder);
  Object.entries(window.DRTranslate.SUPPORTED_LANGUAGES).forEach(([code, label]) => {
    const opt = document.createElement("option");
    opt.value = code;
    opt.textContent = label;
    select.appendChild(opt);
  });
  toolbarEl.appendChild(select);
  select.focus();

  select.addEventListener("click", (e) => e.stopPropagation());
  select.addEventListener("change", async () => {
    const targetLang = select.value;
    select.disabled = true;
    try {
      const translated = await window.DRTranslate.callBackend(range.toString(), targetLang);
      const span = document.createElement("span");
      span.className = "dr-translated";
      range.deleteContents();
      span.textContent = translated;
      range.insertNode(span);
    } catch (err) {
      showInlineError(range, `Translate failed: ${err.message}`);
    } finally {
      select.remove();
    }
  });
}

function setTtsState(state) {
  ttsState = state;
  if (!toolbar) return;
  if (state === "idle") {
    toolbar.ttsBtn.innerHTML = "🔊 Read Aloud";
    toolbar.stopBtn.style.display = "none";
  } else if (state === "playing") {
    toolbar.ttsBtn.innerHTML = "⏸ Pause";
    toolbar.stopBtn.style.display = "";
  } else if (state === "paused") {
    toolbar.ttsBtn.innerHTML = "▶ Resume";
    toolbar.stopBtn.style.display = "";
  }
}

function showInlineError(range, message) {
  const rect = range.getBoundingClientRect();
  const errEl = document.createElement("div");
  errEl.className = "dr-simplify-error";
  errEl.textContent = `Simplify failed: ${message}`;
  errEl.style.top = `${window.scrollY + rect.bottom + 44}px`;
  errEl.style.left = `${window.scrollX + rect.left}px`;
  document.body.appendChild(errEl);
  setTimeout(() => errEl.remove(), 4000);
}

// ---- Read-aloud word-highlight sync (shared helpers) ----

// Strips bionic <b data-dr-bionic> wrapping inside a detached container so
// words that were split across two DOM nodes (e.g. "<b>t</b>he") are merged
// back into a single contiguous text node before we re-split by word for
// speech. Without this, TTS would pronounce "the" as two separate fragments.
function stripBionicMarkup(container) {
  container.querySelectorAll("b[data-dr-bionic]").forEach((b) => {
    const textNode = document.createTextNode(b.textContent);
    b.parentNode.replaceChild(textNode, b);
  });
  container.normalize();
}

function wrapWordsForHighlight(range) {
  const container = document.createElement("span");
  container.className = "dr-tts-wrap";
  container.appendChild(range.extractContents());
  stripBionicMarkup(container);

  const words = [];
  const textNodes = [];
  window.DRDomUtils.walkTextNodes(container, (node) => textNodes.push(node));

  textNodes.forEach((node) => {
    const frag = document.createDocumentFragment();
    node.nodeValue.split(/(\s+)/).forEach((part) => {
      if (!part) return;
      if (/^\s+$/.test(part)) {
        frag.appendChild(document.createTextNode(part));
      } else {
        const span = document.createElement("span");
        span.className = "dr-tts-word";
        span.textContent = part;
        frag.appendChild(span);
        words.push(span);
      }
    });
    node.parentNode.replaceChild(frag, node);
  });

  range.insertNode(container);
  return { container, words };
}

function unwrapHighlightContainer(container) {
  if (!container.parentNode) return; // already removed
  const parent = container.parentNode;
  while (container.firstChild) parent.insertBefore(container.firstChild, container);
  parent.removeChild(container);
  parent.normalize();
}

// ---- Selection toolbar's Read Aloud ----

function startSelectionReadAloud(range, settings) {
  stopCurrentPlayback();
  const clonedRange = range.cloneRange();
  const { container, words } = wrapWordsForHighlight(clonedRange);
  currentPlayback = { container };
  // words[].textContent are now whole, correctly-pronounced words (bionic
  // markup already stripped), so plainText matches natural speech.
  const plainText = words.map((w) => w.textContent).join(" ");
  let activeWord = null;

  setTtsState("playing");
  if (settings.drRulerEnabled) window.DRRuler.startFollowingTts();

  // DRTts reports a word INDEX (not a character offset) — the neural voice
  // backend returns real per-word timing, matched 1:1 against
  // plainText.split(' '), which is the same order as `words` here.
  window.DRTts.speak(plainText, settings, (wordIndex) => {
    const target = words[wordIndex];
    if (activeWord) activeWord.classList.remove("dr-tts-word-active");
    if (target) {
      target.classList.add("dr-tts-word-active");
      activeWord = target;
      if (settings.drRulerEnabled) {
        const rect = target.getBoundingClientRect();
        window.DRRuler.moveTo(rect.top + rect.height / 2);
      }
    }
  });

  const checkDone = setInterval(() => {
    if (!window.DRTts.isSpeaking()) {
      clearInterval(checkDone);
      if (currentPlayback && currentPlayback.container === container) {
        unwrapHighlightContainer(container);
        currentPlayback = null;
      }
      setTtsState("idle");
      removeToolbar(true);
      window.DRRuler.stopFollowingTts();
    }
  }, 200);
}

// ---- Reading progress bar + motivational toasts ----

let progressBarEl = null;
let progressFillEl = null;
let motivatorToastEl = null;
let progressRAF = null;
const shownMilestones = new Set();

const READING_MILESTONES = [
  { at: 25, message: "Great going! 🌟" },
  { at: 50, message: "Halfway there! 💪" },
  { at: 75, message: "Almost there! 🚀" },
  { at: 100, message: "Hurray, the end! 🎉" }
];

function ensureProgressBar() {
  if (progressBarEl) return;
  progressBarEl = document.createElement("div");
  progressBarEl.id = "dr-progress-track";
  progressBarEl.setAttribute("data-dr-skip", "true");

  progressFillEl = document.createElement("div");
  progressFillEl.id = "dr-progress-fill";
  progressBarEl.appendChild(progressFillEl);

  document.body.appendChild(progressBarEl);
  window.addEventListener("scroll", onScrollProgress, { passive: true });
  onScrollProgress();
}

function removeProgressBar() {
  window.removeEventListener("scroll", onScrollProgress);
  if (progressRAF) {
    cancelAnimationFrame(progressRAF);
    progressRAF = null;
  }
  if (progressBarEl) {
    progressBarEl.remove();
    progressBarEl = null;
    progressFillEl = null;
  }
  if (motivatorToastEl) {
    motivatorToastEl.remove();
    motivatorToastEl = null;
  }
  shownMilestones.clear();
}

function onScrollProgress() {
  if (progressRAF) return;
  progressRAF = requestAnimationFrame(() => {
    progressRAF = null;
    const scrollable = document.documentElement.scrollHeight - window.innerHeight;
    const pct = scrollable > 0 ? Math.min(100, Math.max(0, (window.scrollY / scrollable) * 100)) : 100;
    if (progressFillEl) progressFillEl.style.width = `${pct}%`;
    checkReadingMilestone(pct);
  });
}

async function checkReadingMilestone(pct) {
  for (const milestone of READING_MILESTONES) {
    if (pct >= milestone.at && !shownMilestones.has(milestone.at)) {
      shownMilestones.add(milestone.at);
      const settings = await getSettings();
      if (settings.drMotivatorEnabled) {
        showMotivatorToast(milestone.message);
      }
    }
  }
}

function showMotivatorToast(message) {
  if (motivatorToastEl) motivatorToastEl.remove();
  motivatorToastEl = document.createElement("div");
  motivatorToastEl.id = "dr-motivator-toast";
  motivatorToastEl.setAttribute("data-dr-skip", "true");
  motivatorToastEl.textContent = message;
  document.body.appendChild(motivatorToastEl);

  requestAnimationFrame(() => motivatorToastEl?.classList.add("dr-motivator-visible"));

  setTimeout(() => {
    if (!motivatorToastEl) return;
    motivatorToastEl.classList.remove("dr-motivator-visible");
    const el = motivatorToastEl;
    setTimeout(() => el.remove(), 300);
    motivatorToastEl = null;
  }, 3200);
}

// ---- AI Summary + Glossary side panel (shared component) ----

let sidePanelEl = null;
let sidePanelBodyEl = null;
let sidePanelTitleEl = null;
let sidePanelExportBtn = null;
let sidePanelCloseBtn = null;
let sidePanelSections = null; // sections currently loaded, for PDF export
let sidePanelPdfTitle = "";

const MAX_SUMMARY_SOURCE_CHARS = 20000;

// Gathers headings + paragraphs in document order, marking section breaks
// with "## " so the backend can produce a per-section summary. Skips our
// own injected UI via [data-dr-skip].
function extractPageContentForSummary() {
  const nodes = document.querySelectorAll("h1, h2, h3, h4, h5, h6, p");
  const parts = [];
  nodes.forEach((el) => {
    if (el.closest("[data-dr-skip]")) return;
    const text = el.textContent.trim();
    if (!text) return;
    if (/^H[1-6]$/.test(el.tagName)) {
      parts.push(`\n## ${text}`);
    } else if (text.length > 20) {
      parts.push(text);
    }
  });
  return parts.join("\n").trim().slice(0, MAX_SUMMARY_SOURCE_CHARS);
}

function ensureSidePanel() {
  if (sidePanelEl) return;

  sidePanelEl = document.createElement("div");
  sidePanelEl.id = "dr-side-panel";
  sidePanelEl.setAttribute("data-dr-skip", "true");

  const header = document.createElement("div");
  header.id = "dr-side-panel-header";

  sidePanelTitleEl = document.createElement("span");
  sidePanelTitleEl.id = "dr-side-panel-title";

  const headerActions = document.createElement("div");
  headerActions.id = "dr-side-panel-actions";

  sidePanelExportBtn = document.createElement("button");
  sidePanelExportBtn.id = "dr-side-panel-export";
  sidePanelExportBtn.textContent = "⬇ Export as PDF";
  sidePanelExportBtn.style.display = "none";
  sidePanelExportBtn.addEventListener("click", onExportSummaryPdfClick);

  sidePanelCloseBtn = document.createElement("button");
  sidePanelCloseBtn.id = "dr-side-panel-close";
  sidePanelCloseBtn.innerHTML = "✕";
  sidePanelCloseBtn.title = "Close";
  sidePanelCloseBtn.addEventListener("click", hideSidePanel);

  headerActions.appendChild(sidePanelExportBtn);
  headerActions.appendChild(sidePanelCloseBtn);
  header.appendChild(sidePanelTitleEl);
  header.appendChild(headerActions);

  sidePanelBodyEl = document.createElement("div");
  sidePanelBodyEl.id = "dr-side-panel-body";

  sidePanelEl.appendChild(header);
  sidePanelEl.appendChild(sidePanelBodyEl);
  document.body.appendChild(sidePanelEl);
}

async function showSidePanel(title, buildBody, options = {}) {
  ensureSidePanel();
  sidePanelTitleEl.textContent = title;
  sidePanelBodyEl.innerHTML = "";
  buildBody(sidePanelBodyEl);

  sidePanelExportBtn.style.display = options.showExportPdf ? "" : "none";
  sidePanelSections = options.sections || null;
  sidePanelPdfTitle = options.pdfTitle || title;

  // Render the panel content in the same dyslexia-friendly style as the
  // rest of the page (font, spacing, bionic reading) so it feels consistent.
  const settings = await getSettings();
  if (settings.drEnabled) {
    window.DRFormat.apply(sidePanelBodyEl, settings);
    if (settings.drBionicEnabled) window.DRBionic.apply(sidePanelBodyEl, settings);
  }

  sidePanelEl.classList.add("dr-side-panel-open");
}

function hideSidePanel() {
  if (sidePanelEl) sidePanelEl.classList.remove("dr-side-panel-open");
}

function renderSummaryPanel(sections, title, settings, showExportPdf = true) {
  showSidePanel(
    `📝 ${title}`,
    (bodyEl) => {
      sections.forEach((section) => {
        if (section.heading) {
          const h = document.createElement("h3");
          h.textContent = section.heading;
          bodyEl.appendChild(h);
        }
        const ul = document.createElement("ul");
        (section.points || []).forEach((point) => {
          const li = document.createElement("li");
          li.textContent = point;
          ul.appendChild(li);
        });
        bodyEl.appendChild(ul);
      });
    },
    { showExportPdf, sections, pdfTitle: title }
  );
}

function renderGlossaryPanel(words, title) {
  showSidePanel(`📚 ${title}`, (bodyEl) => {
    if (!words || words.length === 0) {
      const p = document.createElement("p");
      p.textContent = "No especially difficult words found here — nice and clear!";
      bodyEl.appendChild(p);
      return;
    }
    const dl = document.createElement("dl");
    words.forEach((w) => {
      const dt = document.createElement("dt");
      dt.textContent = w.word;
      const dd = document.createElement("dd");
      dd.textContent = w.definition;
      dl.appendChild(dt);
      dl.appendChild(dd);
    });
    bodyEl.appendChild(dl);
  });
}

function sanitizeFilename(name) {
  return (name || "summary").replace(/[^a-z0-9\-_ ]/gi, "").trim().slice(0, 60) || "summary";
}

function downloadBase64File(base64, mimeType, filename) {
  const byteChars = atob(base64);
  const byteNumbers = new Array(byteChars.length);
  for (let i = 0; i < byteChars.length; i++) byteNumbers[i] = byteChars.charCodeAt(i);
  const blob = new Blob([new Uint8Array(byteNumbers)], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function onExportSummaryPdfClick() {
  if (!sidePanelSections) return;
  sidePanelExportBtn.disabled = true;
  sidePanelExportBtn.textContent = "Exporting…";
  try {
    const pdfBase64 = await window.DRSummarize.exportPdf(sidePanelSections, sidePanelPdfTitle);
    downloadBase64File(pdfBase64, "application/pdf", `${sanitizeFilename(sidePanelPdfTitle)}.pdf`);
  } catch (err) {
    showTopToolbarError(`PDF export failed: ${err.message}`);
  } finally {
    sidePanelExportBtn.disabled = false;
    sidePanelExportBtn.textContent = "⬇ Export as PDF";
  }
}

async function onSummarizePageClick() {
  const content = extractPageContentForSummary();
  if (!content) {
    showTopToolbarError("No readable content found to summarize.");
    return;
  }
  summarizePageBtn.disabled = true;
  summarizePageBtn.textContent = "Summarizing…";
  try {
    const sections = await window.DRSummarize.callBackend(content);
    const settings = await getSettings();
    renderSummaryPanel(sections, document.title || "Page Summary", settings, true);
  } catch (err) {
    showTopToolbarError(`Summarize failed: ${err.message}`);
  } finally {
    summarizePageBtn.disabled = false;
    summarizePageBtn.textContent = "📝 Summarize";
  }
}

async function onGlossaryPageClick() {
  const content = extractPageContentForSummary();
  if (!content) {
    showTopToolbarError("No readable content found to scan.");
    return;
  }
  glossaryPageBtn.disabled = true;
  glossaryPageBtn.textContent = "Scanning…";
  try {
    const words = await window.DRSummarize.glossaryFor(content);
    renderGlossaryPanel(words, "Glossary");
  } catch (err) {
    showTopToolbarError(`Glossary failed: ${err.message}`);
  } finally {
    glossaryPageBtn.disabled = false;
    glossaryPageBtn.textContent = "📚 Glossary";
  }
}

// ---- Persistent top-of-page toolbar: "Simplify Page" + "Read Aloud" ----

function ensureTopToolbar(settings) {
  if (topToolbarEl) return;

  topToolbarEl = document.createElement("div");
  topToolbarEl.id = "dr-top-toolbar";
  topToolbarEl.setAttribute("data-dr-skip", "true");
  document.body.appendChild(topToolbarEl);

  simplifyPageBtn = document.createElement("button");
  simplifyPageBtn.id = "dr-simplify-page-btn";
  simplifyPageBtn.className = "dr-page-toolbar-btn";
  simplifyPageBtn.textContent = "✨ Simplify Page";
  simplifyPageBtn.addEventListener("click", onSimplifyPageClick);
  topToolbarEl.appendChild(simplifyPageBtn);

  summarizePageBtn = document.createElement("button");
  summarizePageBtn.id = "dr-summarize-page-btn";
  summarizePageBtn.className = "dr-page-toolbar-btn";
  summarizePageBtn.textContent = "📝 Summarize";
  summarizePageBtn.addEventListener("click", onSummarizePageClick);
  topToolbarEl.appendChild(summarizePageBtn);

  glossaryPageBtn = document.createElement("button");
  glossaryPageBtn.id = "dr-glossary-page-btn";
  glossaryPageBtn.className = "dr-page-toolbar-btn";
  glossaryPageBtn.textContent = "📚 Glossary";
  glossaryPageBtn.addEventListener("click", onGlossaryPageClick);
  topToolbarEl.appendChild(glossaryPageBtn);

  readAloudPageBtn = document.createElement("button");
  readAloudPageBtn.id = "dr-readaloud-page-btn";
  readAloudPageBtn.className = "dr-page-toolbar-btn";
  readAloudPageBtn.textContent = "🔊 Read Aloud";
  readAloudPageBtn.style.display = settings.drTtsEnabled ? "" : "none";
  readAloudPageBtn.addEventListener("click", onReadAloudPageClick);
  topToolbarEl.appendChild(readAloudPageBtn);

  stopPageBtn = document.createElement("button");
  stopPageBtn.id = "dr-stop-page-btn";
  stopPageBtn.className = "dr-page-toolbar-btn";
  stopPageBtn.innerHTML = "⏹";
  stopPageBtn.title = "Stop reading";
  stopPageBtn.style.display = "none";
  stopPageBtn.addEventListener("click", () => {
    pageReadCancelled = true;
    stopCurrentPlayback();
    setPageReadState("idle");
  });
  topToolbarEl.appendChild(stopPageBtn);
}

function removeTopToolbar() {
  if (topToolbarEl) {
    topToolbarEl.remove();
    topToolbarEl = null;
  }
  simplifyPageBtn = null;
  summarizePageBtn = null;
  glossaryPageBtn = null;
  readAloudPageBtn = null;
  stopPageBtn = null;
  showOriginalBtn = null;
}

// ---- "Read Aloud" (whole page, from the top, sequential, with highlight) ----

function setPageReadState(state) {
  pageReadState = state;
  if (!readAloudPageBtn) return;
  if (state === "idle") {
    readAloudPageBtn.textContent = "🔊 Read Aloud";
    if (stopPageBtn) stopPageBtn.style.display = "none";
  } else if (state === "playing") {
    readAloudPageBtn.textContent = "⏸ Pause";
    if (stopPageBtn) stopPageBtn.style.display = "";
  } else if (state === "paused") {
    readAloudPageBtn.textContent = "▶ Resume";
    if (stopPageBtn) stopPageBtn.style.display = "";
  }
}

function stopPageReadAloud() {
  if (pageReadState === "idle") return;
  pageReadCancelled = true;
  setPageReadState("idle");
}

async function onReadAloudPageClick() {
  if (pageReadState === "idle") {
    stopCurrentPlayback();
    removeToolbar(true); // selection read-aloud takes a back seat to the page-wide reader
    startPageReadAloud();
  } else if (pageReadState === "playing") {
    window.DRTts.pause();
    setPageReadState("paused");
  } else if (pageReadState === "paused") {
    window.DRTts.resume();
    setPageReadState("playing");
  }
}

// ---- Immersive Read Aloud: detect main article content, skip ads/nav/chrome ----
// (Scoped to Read Aloud only — Simplify Page still targets all <p> tags.)

const MAIN_CONTENT_SELECTORS = [
  "article",
  '[role="main"]',
  "main",
  "#main-content", "#main",
  ".post-content", ".article-content", ".entry-content", ".article-body", ".story-body"
];

const CHROME_KEYWORDS_RE = /\b(ad|ads|advert|advertisement|sponsor|promo|banner|cookie|sidebar|nav|navbar|menu|footer|header|comment|comments|share|social|related|recommend|newsletter|subscribe|popup|modal|masthead|breadcrumb)\b/i;

function isLikelyPageChrome(el) {
  let node = el;
  while (node && node !== document.body) {
    if (["NAV", "ASIDE", "FOOTER", "HEADER"].includes(node.tagName)) return true;
    const idClass = `${node.id || ""} ${typeof node.className === "string" ? node.className : ""}`;
    if (CHROME_KEYWORDS_RE.test(idClass)) return true;
    const role = node.getAttribute && node.getAttribute("role");
    if (role === "navigation" || role === "banner" || role === "contentinfo") return true;
    node = node.parentElement;
  }
  return false;
}

function findMainContentRoot() {
  for (const selector of MAIN_CONTENT_SELECTORS) {
    const candidates = document.querySelectorAll(selector);
    for (const el of candidates) {
      if (el.closest("[data-dr-skip]")) continue;
      if (el.textContent.trim().length > 300) return el;
    }
  }
  return null; // fall back to scanning the whole page, filtered by isLikelyPageChrome
}

function getReadablePageParagraphs() {
  const root = findMainContentRoot() || document.body;
  return Array.from(root.querySelectorAll("p"))
    .filter((p) => p.textContent.trim().length > MIN_READABLE_PARAGRAPH_LENGTH)
    .filter((p) => !isLikelyPageChrome(p));
}

const MAX_PARAGRAPH_WAIT_MS = 60000; // watchdog: never let one paragraph hang the whole article

function speakParagraphAloud(p, settings) {
  return new Promise((resolve) => {
    p.scrollIntoView({ behavior: "smooth", block: "center" });

    const range = document.createRange();
    range.selectNodeContents(p);
    const { container, words } = wrapWordsForHighlight(range);
    currentPlayback = { container };

    const plainText = words.map((w) => w.textContent).join(" ");
    let activeWord = null;
    const startedAt = Date.now();

    window.DRTts.speak(plainText, settings, (wordIndex) => {
      const target = words[wordIndex];
      if (activeWord) activeWord.classList.remove("dr-tts-word-active");
      if (target) {
        target.classList.add("dr-tts-word-active");
        activeWord = target;
        if (settings.drRulerEnabled) {
          const rect = target.getBoundingClientRect();
          window.DRRuler.moveTo(rect.top + rect.height / 2);
        }
      }
    });

    function finish() {
      clearInterval(poll);
      if (currentPlayback && currentPlayback.container === container) {
        unwrapHighlightContainer(container);
        currentPlayback = null;
      }
      resolve();
    }

    const poll = setInterval(() => {
      if (pageReadCancelled) {
        finish();
        return;
      }
      if (!window.DRTts.isSpeaking()) {
        finish();
        return;
      }
      // Defense-in-depth: if something leaves the "speaking" flag stuck
      // true (unexpected error path, dropped message, etc.) this still
      // guarantees the article keeps moving instead of freezing forever.
      if (Date.now() - startedAt > MAX_PARAGRAPH_WAIT_MS) {
        console.warn("Read Aloud: paragraph timed out, skipping to the next one.");
        window.DRTts.stop();
        finish();
      }
    }, 200);
  });
}

// If the ruler is active, start reading from whichever paragraph is at (or
// just past) the ruler's current position instead of always the top of the
// page — "pick up reading where the ruler already is."
function startingParagraphIndexFromRuler(paragraphs) {
  const rulerY = window.DRRuler.getAbsolutePosition();
  if (rulerY === null) return 0;
  const index = paragraphs.findIndex((p) => {
    const rect = p.getBoundingClientRect();
    return window.scrollY + rect.bottom >= rulerY;
  });
  return index > 0 ? index : 0;
}

async function startPageReadAloud() {
  const settings = await getSettings();
  let paragraphs = getReadablePageParagraphs();

  if (paragraphs.length === 0) {
    readAloudPageBtn.textContent = "No text found";
    setTimeout(() => { readAloudPageBtn.textContent = "🔊 Read Aloud"; }, 2000);
    return;
  }

  if (settings.drRulerEnabled) {
    const startIndex = startingParagraphIndexFromRuler(paragraphs);
    if (startIndex > 0) paragraphs = paragraphs.slice(startIndex);
  }

  pageReadCancelled = false;
  setPageReadState("playing");
  if (settings.drRulerEnabled) window.DRRuler.startFollowingTts();

  for (const p of paragraphs) {
    if (pageReadCancelled) break;
    await speakParagraphAloud(p, settings);
    if (pageReadCancelled) break;
  }

  window.DRRuler.stopFollowingTts();
  if (!pageReadCancelled) setPageReadState("idle");
  pageReadCancelled = false;
}

// ---- "Simplify Page" (up to 25 paragraphs, concurrent, with revert) ----

function ensureShowOriginalButton() {
  if (showOriginalBtn || !topToolbarEl) return;
  showOriginalBtn = document.createElement("button");
  showOriginalBtn.id = "dr-show-original-btn";
  showOriginalBtn.className = "dr-page-toolbar-btn";
  showOriginalBtn.textContent = "Show Original";
  showOriginalBtn.addEventListener("click", onShowOriginalClick);
  topToolbarEl.appendChild(showOriginalBtn);
}

function getSimplifiablePageParagraphs() {
  return Array.from(document.querySelectorAll("p"))
    .filter((p) => !p.dataset.drPageSimplified && p.textContent.trim().length > 150)
    .slice(0, MAX_PAGE_SIMPLIFY_PARAGRAPHS);
}

async function simplifyOneParagraph(p, settings) {
  const originalText = p.textContent;
  try {
    const simplified = await window.DRSimplify.callBackend(originalText);
    originalParagraphContent.set(p, p.innerHTML);
    p.innerHTML = "";
    const span = document.createElement("span");
    span.className = "dr-simplified";
    span.textContent = simplified;
    p.appendChild(span);
    p.dataset.drPageSimplified = "true";
    if (settings.drBionicEnabled) {
      window.DRBionic.apply(p, settings);
    }
    return { ok: true };
  } catch (err) {
    // Leave this paragraph as-is on failure; continue with the rest.
    console.warn("Simplify Page: failed on one paragraph:", err.message);
    return { ok: false, error: err.message };
  }
}

async function runWithConcurrency(items, limit, worker) {
  let cursor = 0;
  async function next() {
    if (cursor >= items.length) return;
    const item = items[cursor++];
    await worker(item);
    return next();
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, next));
}

async function onSimplifyPageClick() {
  const settings = await getSettings();
  const paragraphs = getSimplifiablePageParagraphs();

  if (paragraphs.length === 0) {
    simplifyPageBtn.textContent = "No more text to simplify";
    setTimeout(() => { simplifyPageBtn.textContent = "✨ Simplify Page"; }, 2000);
    return;
  }

  simplifyPageBtn.disabled = true;
  let done = 0;
  let failed = 0;
  let lastError = "";
  simplifyPageBtn.textContent = `Simplifying 0/${paragraphs.length}...`;

  await runWithConcurrency(paragraphs, PAGE_SIMPLIFY_CONCURRENCY, async (p) => {
    const result = await simplifyOneParagraph(p, settings);
    if (!result.ok) {
      failed += 1;
      lastError = result.error;
    }
    done += 1;
    simplifyPageBtn.textContent = `Simplifying ${done}/${paragraphs.length}...`;
  });

  simplifyPageBtn.disabled = false;

  if (failed === paragraphs.length) {
    // Every single paragraph failed — this used to complete silently as if
    // it had worked. Surface it clearly instead of hiding the failure.
    simplifyPageBtn.textContent = "✨ Simplify Page";
    showTopToolbarError(`Simplify failed: ${lastError || "backend unreachable"}`);
    return;
  }

  simplifyPageBtn.textContent = failed > 0
    ? `✨ Simplify Page (${failed} failed)`
    : "✨ Simplify Page";
  if (failed > 0) {
    setTimeout(() => { simplifyPageBtn.textContent = "✨ Simplify Page"; }, 3000);
  }
  ensureShowOriginalButton();
}

function showTopToolbarError(message) {
  if (!topToolbarEl) return;
  const errEl = document.createElement("div");
  errEl.className = "dr-simplify-error dr-top-toolbar-error";
  errEl.textContent = message;
  document.body.appendChild(errEl);
  setTimeout(() => errEl.remove(), 5000);
}

function onShowOriginalClick() {
  document.querySelectorAll("p[data-dr-page-simplified]").forEach((p) => {
    const original = originalParagraphContent.get(p);
    if (original !== undefined) {
      p.innerHTML = original;
      originalParagraphContent.delete(p);
    }
    delete p.dataset.drPageSimplified;
  });
  if (showOriginalBtn) {
    showOriginalBtn.remove();
    showOriginalBtn = null;
  }
}

init();
