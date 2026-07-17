// window.DRFormat.apply(rootEl, settings) / .remove(rootEl) / .protectSubtree(node)
// Applies font, spacing, line-height, background theme, and paragraph
// width-capping. Idempotent and fully reversible.

(function () {
  const FORMATTED_CLASS = "dr-formatted";
  // Only cap true text blocks (paragraphs). Deliberately excludes <div> and
  // <article> — those are often layout/wrapper containers on real sites, and
  // capping their width collapses the whole page layout instead of just
  // narrowing a reading column.
  const WIDTH_CAPPED_SELECTOR = "p";

  const THEME_CLASSES = ["dr-theme-cream", "dr-theme-blue", "dr-theme-green", "dr-theme-yellow", "dr-theme-dark"];
  const THEME_TO_CLASS = {
    cream: "dr-theme-cream",
    blue: "dr-theme-blue",
    green: "dr-theme-green",
    yellow: "dr-theme-yellow",
    dark: "dr-theme-dark"
  };

  const PROTECT_SCAN_LIMIT = 1500; // bound the cost of a single scan pass

  // Single walk that protects two different things from the blanket
  // theme/spacing overrides:
  //  - "Cards": elements with a shadow/radius/border (the visual signature
  //    of an intentional design component) get their pre-theme
  //    background/text color captured and reasserted via [data-dr-preserve]
  //    (excluded in the CSS theme rule), so cards/callouts/tooltips survive
  //    the theme untouched instead of going flat/transparent.
  //  - "Layout containers": elements that are themselves flex/grid boxes
  //    get marked [data-dr-skip-spacing] (excluded from the letter-spacing/
  //    line-height rule only, not color). Forcing spacing onto every
  //    element — including the structural containers a site's CSS Grid/
  //    Flexbox layout depends on for sizing — can change their box metrics
  //    enough to break the layout (observed breaking LinkedIn's column
  //    layout). Their actual text-bearing children are untouched and still
  //    get full dyslexia formatting.
  function protectElement(el) {
    if (el.closest("[data-dr-skip]")) return;
    const cs = window.getComputedStyle(el);

    const hasShadow = cs.boxShadow && cs.boxShadow !== "none";
    const radius = parseFloat(cs.borderTopLeftRadius) || 0;
    const hasBorder = cs.borderTopWidth !== "0px" && cs.borderTopStyle !== "none";
    if ((hasShadow || radius > 4 || hasBorder) && !el.hasAttribute("data-dr-preserve")) {
      el.setAttribute("data-dr-preserve", "true");
      el.style.setProperty("background-color", cs.backgroundColor, "important");
      el.style.setProperty("color", cs.color, "important");
    }

    const display = cs.display;
    if ((display === "flex" || display === "grid" || display === "inline-flex" || display === "inline-grid")
        && !el.hasAttribute("data-dr-skip-spacing")) {
      el.setAttribute("data-dr-skip-spacing", "true");
    }
  }

  // Scans a subtree (used both for the initial full-page pass and for
  // dynamically-inserted content, e.g. hover-preview popups that don't
  // exist in the DOM yet when the page first loads).
  function protectSubtree(node) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.closest && node.closest("[data-dr-skip]")) return;
    protectElement(node);
    const descendants = node.querySelectorAll("*");
    for (let i = 0; i < descendants.length && i < PROTECT_SCAN_LIMIT; i++) {
      protectElement(descendants[i]);
    }
  }

  function unprotectSubtree(rootEl) {
    rootEl.querySelectorAll("[data-dr-preserve]").forEach((el) => {
      el.style.removeProperty("background-color");
      el.style.removeProperty("color");
      el.removeAttribute("data-dr-preserve");
    });
    rootEl.querySelectorAll("[data-dr-skip-spacing]").forEach((el) => {
      el.removeAttribute("data-dr-skip-spacing");
    });
    delete rootEl.dataset.drProtected;
  }

  // Must run BEFORE the FORMATTED_CLASS is added below (that's what
  // activates the font-size override rule): captures each paragraph's true
  // original font-size, so the text-size setting scales proportionally to
  // what the page actually designed — a tiny 10px sidebar label stays
  // relatively small, a normal 16px article paragraph scales normally —
  // instead of resetting EVERY <p> (including small labels/captions) to
  // the same fixed baseline. That fixed-baseline behavior was blowing up
  // small UI labels (e.g. a journal site's "Share"/"Cite" sidebar labels)
  // into oversized text that overflowed and got clipped by narrow columns.
  function capturePreOverrideFontSizes(rootEl) {
    if (rootEl.dataset.drFontSizesCaptured) return;
    rootEl.querySelectorAll(WIDTH_CAPPED_SELECTOR).forEach((el) => {
      el.style.setProperty("--dr-original-font-size", window.getComputedStyle(el).fontSize);
    });
    rootEl.dataset.drFontSizesCaptured = "true";
  }

  function apply(rootEl, settings) {
    if (!rootEl) return;

    capturePreOverrideFontSizes(rootEl);
    rootEl.classList.add(FORMATTED_CLASS);
    rootEl.style.setProperty("--dr-letter-spacing", `${settings.drLetterSpacing ?? 0.12}em`);
    rootEl.style.setProperty("--dr-word-spacing", `${settings.drWordSpacing ?? 0.16}em`);
    rootEl.style.setProperty("--dr-line-height", `${settings.drLineHeight ?? 1.8}`);
    rootEl.style.setProperty("--dr-font-size-scale", `${settings.drTextSize ?? 1.0}`);

    const fontMap = {
      OpenDyslexic: "'OpenDyslexic', 'Comic Sans MS', sans-serif",
      Lexend: "'Lexend', sans-serif",
      default: "inherit"
    };
    rootEl.style.setProperty("--dr-font-family", fontMap[settings.drFont] || fontMap.default);

    // Must run BEFORE the theme class is added below — it captures each
    // card's true original computed style, which is only accurate prior to
    // the theme's background/color override taking effect.
    const themeClass = THEME_TO_CLASS[settings.drBgTheme];
    if (themeClass && !rootEl.dataset.drProtected) {
      protectSubtree(rootEl);
      rootEl.dataset.drProtected = "true";
    }

    document.documentElement.classList.remove(...THEME_CLASSES);
    if (themeClass) document.documentElement.classList.add(themeClass);

    if (!rootEl.dataset.drWidthCapped) {
      rootEl.querySelectorAll(WIDTH_CAPPED_SELECTOR).forEach((el) => {
        if (el.textContent.trim().length > 200) {
          el.classList.add("dr-width-capped");
        }
      });
      rootEl.dataset.drWidthCapped = "true";
    }
  }

  function remove(rootEl) {
    if (!rootEl) return;
    rootEl.classList.remove(FORMATTED_CLASS);
    rootEl.style.removeProperty("--dr-letter-spacing");
    rootEl.style.removeProperty("--dr-word-spacing");
    rootEl.style.removeProperty("--dr-line-height");
    rootEl.style.removeProperty("--dr-font-family");
    rootEl.style.removeProperty("--dr-font-size-scale");
    document.documentElement.classList.remove(...THEME_CLASSES);
    rootEl.querySelectorAll(".dr-width-capped").forEach((el) => el.classList.remove("dr-width-capped"));
    delete rootEl.dataset.drWidthCapped;
    rootEl.querySelectorAll(WIDTH_CAPPED_SELECTOR).forEach((el) => {
      el.style.removeProperty("--dr-original-font-size");
    });
    delete rootEl.dataset.drFontSizesCaptured;
    unprotectSubtree(rootEl);
  }

  window.DRFormat = { apply, remove, protectSubtree };
})();
