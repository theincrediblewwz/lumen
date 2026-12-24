import { useLayoutEffect, useMemo, useRef } from 'react';

// Keep memoized cards, heat regions and connections independent of camera
// movement, but send their events to the last committed render.
export function useCanvasEvents<T extends Record<string, (...args: never[]) => unknown>>(events: T): T {
  const latest = useRef(events);
  useLayoutEffect(() => { latest.current = events; });
  return useMemo(() => Object.fromEntries(Object.keys(events).map(key =>
    [key, (...args: never[]) => latest.current[key](...args)])) as T, []);
}
