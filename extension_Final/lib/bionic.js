// window.DRBionic.apply(rootEl, settings) / .remove(rootEl)
// Bolds the leading portion of each word to speed up word recognition.

(function () {
  function processTextNode(node, intensity) {
    const text = node.nodeValue;
    if (!text || !text.trim()) return;

    const frag = document.createDocumentFragment();
    const parts = text.split(/(\s+)/); // keep whitespace as separate tokens

    parts.forEach((part) => {
      if (!part || /^\s+$/.test(part)) {
        if (part) frag.appendChild(document.createTextNode(part));
        return;
      }
      if (part.length < 3) {
        frag.appendChild(document.createTextNode(part));
        return;
      }
      const boldLen = Math.max(1, Math.ceil(part.length * intensity));
      const b = document.createElement("b");
      b.setAttribute("data-dr-bionic", "true");
      b.textContent = part.slice(0, boldLen);
      frag.appendChild(b);
      frag.appendChild(document.createTextNode(part.slice(boldLen)));
    });

    node.parentNode.replaceChild(frag, node);
  }

  function apply(rootEl, settings) {
    if (!rootEl || rootEl.dataset.drBionicDone) return;
    const intensity = settings.drBionicIntensity ?? 0.4;
    const targets = [];
    window.DRDomUtils.walkTextNodes(rootEl, (node) => targets.push(node));
    targets.forEach((node) => processTextNode(node, intensity));
    rootEl.dataset.drBionicDone = "true";
  }

  function remove(rootEl) {
    if (!rootEl) return;
    rootEl.querySelectorAll("b[data-dr-bionic]").forEach((b) => {
      const text = document.createTextNode(b.textContent);
      b.parentNode.replaceChild(text, b);
    });
    rootEl.normalize();
    delete rootEl.dataset.drBionicDone;
  }

  window.DRBionic = { apply, remove };
})();
