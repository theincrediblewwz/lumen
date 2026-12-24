import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

/** Keep native editing/selection; let CSS cap height before internal scrolling. */
export function useGrowingTextarea(ref: RefObject<HTMLTextAreaElement>, text: string, active: boolean,
  scrollContainer?: RefObject<HTMLElement>) {
  const measuredWidth = useRef(0);
  const measure=()=>{
    const input=ref.current;if(!input||!active||!input.getClientRects().length)return;
    const oldScroll=input.scrollTop;
    // On older WebViews, measuring a one-row textarea can temporarily collapse
    // its scroll container. Restore that offset synchronously, before paint.
    const container = scrollContainer?.current;
    const offset = container?.scrollTop ?? 0;
    input.style.height='auto';
    const style=getComputedStyle(input);
    const border=(parseFloat(style.borderTopWidth)||0)+(parseFloat(style.borderBottomWidth)||0);
    input.style.height=`${input.scrollHeight+border}px`;
    input.style.overflowY=input.scrollHeight>input.clientHeight+1?'auto':'hidden';
    input.scrollTop=oldScroll;
    if (container && container.scrollTop !== offset) container.scrollTop = offset;
    measuredWidth.current = input.clientWidth;
  };
  useLayoutEffect(measure,[text,active]);
  useEffect(()=>{
    const input=ref.current;if(!input||!active)return;
    let frame = 0;
    const resize=()=>measure();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => {
      // Sizing here would invalidate the parent card during the same observer pass.
      if (input.clientWidth !== measuredWidth.current && !frame) {
        frame = requestAnimationFrame(() => { frame = 0; measure(); });
      }
    });
    observer?.observe(input);window.addEventListener('resize',resize);measure();
    return()=>{cancelAnimationFrame(frame);observer?.disconnect();window.removeEventListener('resize',resize);};
  },[active]);
}
