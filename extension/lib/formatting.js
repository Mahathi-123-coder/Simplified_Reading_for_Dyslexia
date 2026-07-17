// window.DRFormat.apply(rootEl, settings) / .remove(rootEl)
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

  function apply(rootEl, settings) {
    if (!rootEl) return;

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

    document.documentElement.classList.remove(...THEME_CLASSES);
    const themeClass = THEME_TO_CLASS[settings.drBgTheme];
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
  }

  window.DRFormat = { apply, remove };
})();
