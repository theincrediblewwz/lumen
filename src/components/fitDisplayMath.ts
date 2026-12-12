// Measure before camera transforms and column pagination. Reset all display sizes together
// so widening a card also restores the original font when the formula fits again.
export function fitDisplayMath(containers: HTMLElement[]) {
  const blocks = containers.flatMap(element =>
    Array.from(element.querySelectorAll<HTMLElement>('.math-block .katex-display > .katex')));
  for (const formula of blocks) formula.style.removeProperty('font-size');
  const sizes = blocks.map(formula => {
    const available = formula.clientWidth;
    let width = 0, tag = 0;
    for (const run of formula.querySelectorAll<HTMLElement>(':scope > .katex-html > *')) {
      if (run.matches('.tag,.katex-tag')) tag = run.offsetWidth + 6;
      else width += run.offsetWidth;
    }
    // Centered overflow can extend past *both* sides. scrollWidth misses the left overhang.
    const natural = Math.max(width + tag * 2, formula.scrollWidth);
    if (!available || natural <= available) return;
    return parseFloat(getComputedStyle(formula).fontSize) * Math.max(1, available - 4) / natural;
  });
  blocks.forEach((formula, index) => {
    if (sizes[index]) formula.style.fontSize = sizes[index] + 'px';
  });
}

// Typesetting, font substitution and the title-to-detail transition can all finish
// after the first measurement. Only the settled element sizes drive another pass.
export function observeFormulaSize(container: HTMLElement, schedule: () => void) {
  const observer = new ResizeObserver(schedule);
  const observed = new WeakSet<Element>();
  function track() {
    for (const glyph of container.querySelectorAll('.math-block .katex-base')) {
      if (observed.has(glyph)) continue;
      observed.add(glyph);
      observer.observe(glyph);
    }
  }
  track();
  const mutations = new MutationObserver(track);
  mutations.observe(container, { subtree: true, childList: true });
  return () => { observer.disconnect(); mutations.disconnect(); };
}
