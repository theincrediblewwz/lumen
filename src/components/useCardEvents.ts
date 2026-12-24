import { useLayoutEffect, useMemo, useRef } from 'react';

// Pan and zoom change the board's handlers each frame. Keep memoized cards
// independent of the camera, but send events to the last committed render.
export function useCardEvents<T extends Record<string, (...args: never[]) => unknown>>(events: T): T {
  const latest = useRef(events);
  useLayoutEffect(() => { latest.current = events; });
  return useMemo(() => Object.fromEntries(Object.keys(events).map(key =>
    [key, (...args: never[]) => latest.current[key](...args)])) as T, []);
}
