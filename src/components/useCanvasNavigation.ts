import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { motionDisabled } from '../canvas/cameraMotion';

export function useCanvasNavigation(workspace: RefObject<HTMLDivElement>) {
  const active = useRef<Animation>();
  useLayoutEffect(() => () => active.current?.cancel(), []);

  return useCallback(async (commit: () => void) => {
    const host = workspace.current;
    active.current?.cancel();
    if (!host?.firstElementChild || motionDisabled() || document.hidden) {
      commit();
      return;
    }

    // Swap the live canvases in the same paint and keep the incoming canvas readable during the animation.
    const outgoing = host.firstElementChild;
    flushSync(commit);
    const incoming = host.firstElementChild;
    if (!incoming || incoming === outgoing) return;
    const enter = incoming.animate([{ opacity: .92 }, { opacity: 1 }], { duration: 145, easing: 'ease-out' });
    active.current = enter;
    const finish = () => { if (active.current === enter) active.current = undefined; };
    void enter.finished.then(finish, finish);
  }, [workspace]);
}
