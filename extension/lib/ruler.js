// window.DRRuler.init(settings) / .destroy() / .updateSettings(settings)
// Fixed-position overlay that dims everything except a horizontal band,
// creating a focus/reading-guide effect. Pure overlay, never touches text DOM.

(function () {
  let aboveEl = null;
  let belowEl = null;
  let rafId = null;
  let autoScrollTimer = null;
  let currentSettings = {};

  function ensureOverlay() {
    if (!aboveEl) {
      aboveEl = document.createElement("div");
      aboveEl.id = "dr-ruler-above";
      document.body.appendChild(aboveEl);
    }
    if (!belowEl) {
      belowEl = document.createElement("div");
      belowEl.id = "dr-ruler-below";
      document.body.appendChild(belowEl);
    }
  }

  function positionBand(centerY) {
    const height = currentSettings.drRulerHeight ?? 40;
    const top = Math.max(0, centerY - height / 2);
    aboveEl.style.height = `${top}px`;
    belowEl.style.top = `${top + height}px`;
    belowEl.style.height = `${Math.max(0, window.innerHeight - (top + height))}px`;
  }

  function onMouseMove(e) {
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

  function init(settings) {
    currentSettings = settings || {};
    ensureOverlay();
    document.removeEventListener("mousemove", onMouseMove);
    stopAutoScroll();

    if (currentSettings.drRulerMode === "auto-scroll") {
      startAutoScroll();
    } else {
      document.addEventListener("mousemove", onMouseMove);
      positionBand(window.innerHeight / 2);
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
  }

  window.DRRuler = { init, destroy, updateSettings };
})();
