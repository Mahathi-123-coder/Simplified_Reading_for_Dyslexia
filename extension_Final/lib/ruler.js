// window.DRRuler.init(settings) / .destroy() / .updateSettings(settings) / .toggleLock()
//
// A focus band with a moderate (not blurred, not black-out) dim on the
// areas above/below it, so it actually pulls the eye to the current line —
// while staying light enough that images/paragraphs outside it stay fully
// visible, just de-emphasized.
//
// Clicking the pin button freezes the band in place and saves the current
// scroll position + band position to chrome.storage.local, keyed by the
// page's URL. Reopening the same page later automatically restores that
// exact spot and re-pins the ruler there — "continue wherever you left off."

(function () {
  let aboveEl = null;
  let belowEl = null;
  let bandEl = null;
  let lockBtn = null;
  let rafId = null;
  let autoScrollTimer = null;
  let currentSettings = {};
  let locked = false;
  let lastCenterY = window.innerHeight / 2;
  // While Read Aloud is driving the ruler, mouse movement/auto-scroll are
  // suppressed so the two don't fight over the band's position.
  let ttsFollowMode = false;

  function bookmarkKey() {
    return `dr_ruler_bookmark_${location.origin}${location.pathname}`;
  }

  function ensureOverlay() {
    if (!aboveEl) {
      aboveEl = document.createElement("div");
      aboveEl.id = "dr-ruler-above";
      aboveEl.setAttribute("data-dr-skip", "true");
      document.body.appendChild(aboveEl);
    }
    if (!belowEl) {
      belowEl = document.createElement("div");
      belowEl.id = "dr-ruler-below";
      belowEl.setAttribute("data-dr-skip", "true");
      document.body.appendChild(belowEl);
    }
    if (!bandEl) {
      bandEl = document.createElement("div");
      bandEl.id = "dr-ruler-band";
      bandEl.setAttribute("data-dr-skip", "true");
      document.body.appendChild(bandEl);
    }
    if (!lockBtn) {
      lockBtn = document.createElement("button");
      lockBtn.id = "dr-ruler-lock";
      lockBtn.setAttribute("data-dr-skip", "true");
      lockBtn.textContent = "📌";
      lockBtn.title = "Pin the ruler here and remember this spot";
      lockBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleLock();
      });
      document.body.appendChild(lockBtn);
    }
  }

  function positionBand(centerY) {
    lastCenterY = centerY;
    const height = currentSettings.drRulerHeight ?? 40;
    const top = Math.max(0, centerY - height / 2);
    aboveEl.style.height = `${top}px`;
    belowEl.style.top = `${top + height}px`;
    belowEl.style.height = `${Math.max(0, window.innerHeight - (top + height))}px`;
    bandEl.style.top = `${top}px`;
    bandEl.style.height = `${height}px`;
    if (lockBtn) lockBtn.style.top = `${top + height / 2 - 15}px`;
  }

  function onMouseMove(e) {
    if (locked || ttsFollowMode) return;
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      positionBand(e.clientY);
      rafId = null;
    });
  }

  function startAutoScroll() {
    let y = 0;
    const height = currentSettings.drRulerHeight ?? 40;
    autoScrollTimer = setInterval(() => {
      if (locked || ttsFollowMode) return;
      y += height;
      if (y > window.innerHeight) y = 0;
      positionBand(y);
    }, 1500);
  }

  function stopAutoScroll() {
    if (autoScrollTimer) {
      clearInterval(autoScrollTimer);
      autoScrollTimer = null;
    }
  }

  function saveBookmark() {
    try {
      chrome.storage.local.set({
        [bookmarkKey()]: { scrollY: window.scrollY, centerY: lastCenterY, ts: Date.now() }
      });
    } catch (e) {
      // Extension context may be invalidated mid-navigation — non-fatal.
    }
  }

  function clearBookmark() {
    try {
      chrome.storage.local.remove(bookmarkKey());
    } catch (e) {
      // ignore
    }
  }

  function toggleLock() {
    locked = !locked;
    lockBtn.textContent = locked ? "🔓" : "📌";
    lockBtn.title = locked ? "Unpin the ruler" : "Pin the ruler here and remember this spot";
    if (locked) saveBookmark();
    else clearBookmark();
  }

  function restoreBookmarkIfAny(onNoBookmark) {
    try {
      chrome.storage.local.get([bookmarkKey()], (result) => {
        const saved = result[bookmarkKey()];
        if (saved && typeof saved.scrollY === "number") {
          window.scrollTo({ top: saved.scrollY, behavior: "auto" });
          locked = true;
          lockBtn.textContent = "🔓";
          lockBtn.title = "Unpin the ruler";
          positionBand(saved.centerY ?? window.innerHeight / 2);
        } else if (typeof onNoBookmark === "function") {
          onNoBookmark();
        }
      });
    } catch (e) {
      if (typeof onNoBookmark === "function") onNoBookmark();
    }
  }

  function init(settings) {
    currentSettings = settings || {};
    ensureOverlay();
    document.removeEventListener("mousemove", onMouseMove);
    stopAutoScroll();
    locked = false;

    restoreBookmarkIfAny(() => {
      if (currentSettings.drRulerMode !== "auto-scroll") positionBand(window.innerHeight / 2);
    });

    if (currentSettings.drRulerMode === "auto-scroll") {
      startAutoScroll();
    } else {
      document.addEventListener("mousemove", onMouseMove);
    }
  }

  function updateSettings(settings) {
    init(settings);
  }

  function destroy() {
    document.removeEventListener("mousemove", onMouseMove);
    stopAutoScroll();
    if (aboveEl) { aboveEl.remove(); aboveEl = null; }
    if (belowEl) { belowEl.remove(); belowEl = null; }
    if (bandEl) { bandEl.remove(); bandEl = null; }
    if (lockBtn) { lockBtn.remove(); lockBtn = null; }
    locked = false;
    ttsFollowMode = false;
  }

  // ---- Read Aloud integration ----
  // Lets content-script.js hand the ruler's position over to whatever
  // paragraph/word is currently being spoken, instead of the mouse.

  function startFollowingTts() {
    ttsFollowMode = true;
  }

  function stopFollowingTts() {
    ttsFollowMode = false;
  }

  // viewportY: a viewport-relative Y coordinate (e.g. from
  // element.getBoundingClientRect()) to move the band to right now.
  function moveTo(viewportY) {
    if (!aboveEl || !belowEl || !bandEl) return; // ruler isn't active
    positionBand(viewportY);
  }

  // Returns the band's current position as a document-absolute Y
  // coordinate (accounts for scroll), or null if the ruler isn't active.
  // Used to pick which paragraph Read Aloud should start from.
  function getAbsolutePosition() {
    if (!aboveEl || !belowEl || !bandEl) return null;
    return window.scrollY + lastCenterY;
  }

  window.DRRuler = {
    init, destroy, updateSettings, toggleLock,
    startFollowingTts, stopFollowingTts, moveTo, getAbsolutePosition
  };
})();
