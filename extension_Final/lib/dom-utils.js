// window.DRDomUtils.walkTextNodes(rootEl, callback)
// Safely walks text nodes under rootEl, skipping elements that should never
// be touched by formatting/bionic transforms.

(function () {
  const SKIP_TAGS = new Set([
    "SCRIPT", "STYLE", "CODE", "PRE", "TEXTAREA", "INPUT", "NOSCRIPT", "SVG"
  ]);

  function shouldSkipElement(el) {
    if (!el) return false;
    if (SKIP_TAGS.has(el.tagName)) return true;
    if (el.isContentEditable) return true;
    if (el.hasAttribute && el.hasAttribute("data-dr-skip")) return true;
    return false;
  }

  function walkTextNodes(rootEl, callback) {
    const walker = document.createTreeWalker(
      rootEl,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          if (!node.nodeValue || !node.nodeValue.trim()) {
            return NodeFilter.FILTER_REJECT;
          }
          let parent = node.parentElement;
          while (parent && parent !== rootEl.parentElement) {
            if (shouldSkipElement(parent)) return NodeFilter.FILTER_REJECT;
            parent = parent.parentElement;
          }
          return NodeFilter.FILTER_ACCEPT;
        }
      }
    );
    const nodes = [];
    let n;
    while ((n = walker.nextNode())) nodes.push(n);
    nodes.forEach(callback);
  }

  window.DRDomUtils = { walkTextNodes, shouldSkipElement };
})();
