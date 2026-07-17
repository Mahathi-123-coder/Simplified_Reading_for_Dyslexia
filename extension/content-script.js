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
  drTtsVoice: "default"
};

const MAX_PAGE_SIMPLIFY_PARAGRAPHS = 25;
const PAGE_SIMPLIFY_CONCURRENCY = 3;
const MIN_READABLE_PARAGRAPH_LENGTH = 15;

let topToolbarEl = null;
let simplifyPageBtn = null;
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
}

function removeAll() {
  window.DRFormat.remove(document.body);
  window.DRBionic.remove(document.body);
  window.DRRuler.destroy();
  removeTopToolbar();
  removeToolbar(true);
  pageReadCancelled = true;
  stopCurrentPlayback();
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
  el.appendChild(ttsBtn);
  el.appendChild(stopBtn);
  document.body.appendChild(el);
  positionToolbar(el, range);

  toolbar = { el, simplifyBtn, ttsBtn, stopBtn, range };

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

  // DRTts reports a word INDEX (not a character offset) — the neural voice
  // backend returns real per-word timing, matched 1:1 against
  // plainText.split(' '), which is the same order as `words` here.
  window.DRTts.speak(plainText, settings, (wordIndex) => {
    const target = words[wordIndex];
    if (activeWord) activeWord.classList.remove("dr-tts-word-active");
    if (target) {
      target.classList.add("dr-tts-word-active");
      activeWord = target;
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
    }
  }, 200);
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

function getReadablePageParagraphs() {
  return Array.from(document.querySelectorAll("p"))
    .filter((p) => p.textContent.trim().length > MIN_READABLE_PARAGRAPH_LENGTH);
}

function speakParagraphAloud(p, settings) {
  return new Promise((resolve) => {
    p.scrollIntoView({ behavior: "smooth", block: "center" });

    const range = document.createRange();
    range.selectNodeContents(p);
    const { container, words } = wrapWordsForHighlight(range);
    currentPlayback = { container };

    const plainText = words.map((w) => w.textContent).join(" ");
    let activeWord = null;

    window.DRTts.speak(plainText, settings, (wordIndex) => {
      const target = words[wordIndex];
      if (activeWord) activeWord.classList.remove("dr-tts-word-active");
      if (target) {
        target.classList.add("dr-tts-word-active");
        activeWord = target;
      }
    });

    const poll = setInterval(() => {
      if (pageReadCancelled) {
        clearInterval(poll);
        resolve();
        return;
      }
      if (!window.DRTts.isSpeaking()) {
        clearInterval(poll);
        if (currentPlayback && currentPlayback.container === container) {
          unwrapHighlightContainer(container);
          currentPlayback = null;
        }
        resolve();
      }
    }, 200);
  });
}

async function startPageReadAloud() {
  const settings = await getSettings();
  const paragraphs = getReadablePageParagraphs();

  if (paragraphs.length === 0) {
    readAloudPageBtn.textContent = "No text found";
    setTimeout(() => { readAloudPageBtn.textContent = "🔊 Read Aloud"; }, 2000);
    return;
  }

  pageReadCancelled = false;
  setPageReadState("playing");

  for (const p of paragraphs) {
    if (pageReadCancelled) break;
    await speakParagraphAloud(p, settings);
    if (pageReadCancelled) break;
  }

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
  } catch (err) {
    // Leave this paragraph as-is on failure; continue with the rest.
    console.warn("Simplify Page: failed on one paragraph:", err.message);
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
  simplifyPageBtn.textContent = `Simplifying 0/${paragraphs.length}...`;

  await runWithConcurrency(paragraphs, PAGE_SIMPLIFY_CONCURRENCY, async (p) => {
    await simplifyOneParagraph(p, settings);
    done += 1;
    simplifyPageBtn.textContent = `Simplifying ${done}/${paragraphs.length}...`;
  });

  simplifyPageBtn.disabled = false;
  simplifyPageBtn.textContent = "✨ Simplify Page";
  ensureShowOriginalButton();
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
