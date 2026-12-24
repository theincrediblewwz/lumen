import { createRef, useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { viewportToTransform, type Viewport } from '../canvas/CanvasEngine';

// In screen pixels. Keep this inside the overscan of every culled layer.
export const PAN_STEP = 64;

export function screenTranslation({ x, y }: Viewport) {
  return `translate3d(${x}px, ${y}px, 0)`;
}

function createLayers() {
  return {
    world: createRef<HTMLDivElement>(),
    heat: createRef<HTMLDivElement>(),
    selection: createRef<HTMLDivElement>(),
    captions: createRef<HTMLDivElement>(),
    edges: createRef<SVGGElement>(),
    raised: createRef<SVGGElement>(),
    arrows: createRef<SVGGElement>(),
  };
}

export type HeatLayers = Pick<ReturnType<typeof createLayers>, 'heat' | 'arrows'>;

// Use absolute camera coordinates, including when a gesture reverses or ends
// between frames. No geometry reads or per-card writes on this path.
function paint(layers: ReturnType<typeof createLayers>, view: Viewport) {
  const { world, heat, selection, captions, edges, raised, arrows } = layers;
  const translate = screenTranslation(view);
  if (world.current) world.current.style.transform = viewportToTransform(view);
  if (heat.current) heat.current.style.transform = translate;
  if (selection.current) selection.current.style.transform = translate;
  if (captions.current) {
    // A selected caption must be able to stack above the cards while its
    // siblings stay below. A transform would create a single stacking context.
    if (captions.current.classList.contains('has-raised')) {
      captions.current.style.left = view.x + 'px';
      captions.current.style.top = view.y + 'px';
    } else captions.current.style.transform = translate;
  }
  const offset = `translate(${view.x},${view.y})`;
  edges.current?.setAttribute('transform', offset);
  raised.current?.setAttribute('transform', offset);
  arrows.current?.setAttribute('transform', offset);
}

/** Pan the mounted scene in one animation frame. Reconcile the visible set
 * only near its edge, on release, or when another change requires a render. */
export function useCanvasPan(view: Viewport, reconcile: (next: Viewport) => void) {
  const layers = useMemo(createLayers, []);
  const committed = useRef(view);
  const pending = useRef<Viewport>();
  const frame = useRef<number>();

  useLayoutEffect(() => {
    committed.current = view;
    // A measurement or preview can commit between pointer samples. Keep
    // its newly mounted layers aligned with the latest pointer position.
    const next = pending.current;
    if (next && next.zoom === view.zoom && (next.x !== view.x || next.y !== view.y)) paint(layers, next);
  });

  const cancelFrame = useCallback(() => {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = undefined;
    pending.current = undefined;
  }, []);
  useLayoutEffect(() => cancelFrame, [cancelFrame]);

  const move = useCallback((next: Viewport, followOverlay = false) => {
    pending.current = next;
    if (frame.current !== undefined) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = undefined;
      const target = pending.current;
      if (!target) return;
      const { x, y, zoom } = committed.current;
      if (zoom === target.zoom) paint(layers, target);
      if (followOverlay || zoom !== target.zoom || Math.max(Math.abs(target.x - x), Math.abs(target.y - y)) >= PAN_STEP) {
        reconcile(target);
      }
    });
  }, [layers, reconcile]);

  const finish = useCallback(() => {
    const target = pending.current;
    if (!target) return;
    cancelFrame();
    if (target.zoom === committed.current.zoom) paint(layers, target);
    reconcile(target);
  }, [cancelFrame, layers, reconcile]);

  return { layers, move, finish };
}
