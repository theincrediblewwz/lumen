const FRAME_INTERVAL = 1000 / 60 - 1;

/** Run one clock for visible canvases, with a still frame when motion is disabled. */
export function animateVisibleCanvases(
  paint: (visible: ReadonlyMap<HTMLCanvasElement, CanvasRenderingContext2D>, time: number) => void,
  onEmpty: () => void,
  preference?: { attribute: string; value: string },
) {
  const targets = new Set<HTMLCanvasElement>();
  const visible = new Map<HTMLCanvasElement, CanvasRenderingContext2D>();
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const settings = document.documentElement;
  let pendingFrame = 0, lastFrame = 0, time = .6;

  function nextFrame(now: number) {
    if (!lastFrame || now - lastFrame >= FRAME_INTERVAL) {
      time += lastFrame ? Math.min(.06, (now - lastFrame) / 1000) : 0;
      lastFrame = now;
      paint(visible, time);
    }
    pendingFrame = requestAnimationFrame(nextFrame);
  }

  function refresh() {
    const enabled = !preference || settings.getAttribute(preference.attribute) === preference.value;
    const show = !document.hidden && visible.size > 0 && enabled;
    if (show && !motion.matches && !settings.classList.contains('motion-off')) {
      if (!pendingFrame) pendingFrame = requestAnimationFrame(nextFrame);
      return;
    }
    cancelAnimationFrame(pendingFrame);
    pendingFrame = 0;
    lastFrame = 0;
    if (show) paint(visible, time);
  }

  const intersection = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const canvas = entry.target as HTMLCanvasElement;
      if (entry.isIntersecting && targets.has(canvas)) {
        const context = canvas.getContext('2d');
        if (context) visible.set(canvas, context);
      } else visible.delete(canvas);
    }
    refresh();
  });
  const settingsObserver = new MutationObserver(refresh);
  settingsObserver.observe(settings, { attributes: true, attributeFilter: preference ? ['class', preference.attribute] : ['class'] });
  motion.addEventListener('change', refresh);
  document.addEventListener('visibilitychange', refresh);

  return (target: HTMLCanvasElement) => {
    targets.add(target);
    intersection.observe(target);
    return () => {
      intersection.unobserve(target);
      visible.delete(target);
      targets.delete(target);
      refresh();
      if (!targets.size) {
        intersection.disconnect();
        settingsObserver.disconnect();
        motion.removeEventListener('change', refresh);
        document.removeEventListener('visibilitychange', refresh);
        onEmpty();
      }
    };
  };
}
