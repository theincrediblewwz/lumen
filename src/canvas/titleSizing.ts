import type { BoardNode } from '../api';
import { contentDocs } from './composition';
import type { Box } from './geometry';

/** Long text without a separate preview has no use for an independent height. */
export function fitsTitle(node: BoardNode): boolean {
  return !node.sticker && !node.checklist && !node.summary?.trim() && !contentDocs(node).length
    && (node.title.length > 20 || /[\r\n]/.test(node.title));
}

/** World pixels, independent of the camera. Estimate Latin text in half-width units. */
export function pastedTextWidth(text: string, fontSize: number, current: number): number {
  let units = 0, longest = 0;
  const lines = [0];
  for (const char of text) {
    if (char === '\r') continue;
    if (char === '\n') {
      lines.push(0);
    } else {
      const advance = char.charCodeAt(0) <= 0xff ? 0.55 : 1;
      units += advance;
      lines[lines.length - 1] += advance;
      longest = Math.max(longest, lines[lines.length - 1]);
    }
    if (longest >= 36 && (units >= 900 || lines.length > 24)) break;
  }
  // Estimate the row count at each readable measure, including deliberate blank
  // lines. Do not stretch short lines just to make the bounding box square.
  if (units <= 20) return current;
  const limit = Math.min(36, Math.ceil(longest));
  let columns = Math.min(22, limit);
  for (; columns < limit; columns++) {
    const rows = lines.reduce((sum, line) => sum + Math.max(1, Math.ceil(line / columns)), 0);
    if (rows * 1.6 <= columns) break;
  }
  return Math.max(current, Math.ceil(columns * fontSize) + 34);
}

export interface TitleMeasure {
  minHeight: number;
  unwrappedWidth: number;
  heightAt: (width: number) => number;
}

const MAX_WIDTH = 2400;

export function measureTitle(card: HTMLElement): TitleMeasure | undefined {
  const content = card.querySelector<HTMLElement>('.node-card-content');
  if (!content) return;
  const style = getComputedStyle(card);
  const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
    + parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
  const inset = card.offsetWidth - content.offsetWidth;
  const original = content.style.width;
  content.style.width = 'max-content';
  const unwrappedWidth = Math.min(MAX_WIDTH, content.offsetWidth + inset);
  content.style.width = original;
  const heightAt = (width: number) => {
    const previous = card.style.width;
    card.style.width = width + 'px';
    const height = Math.max(64, Math.ceil(content.offsetHeight + padding));
    card.style.width = previous;
    return height;
  };
  // Explicit line breaks, equations, etc. cannot be compressed by rewrapping.
  return { minHeight: heightAt(Math.max(unwrappedWidth, card.offsetWidth)), unwrappedWidth, heightAt };
}

/** Compute every frame from the same grab rectangle, never the previous frame. */
export function resizedTitle(box: Box, corner: string, dx: number, dy: number, minWidth: number,
  measure: TitleMeasure): Box {
  const west = corner.includes('w'), north = corner.includes('n');
  const horizontal = west ? -dx : dx;
  const capacity = Math.max(0, box.h - measure.minHeight);
  const squeeze = Math.min(capacity, north ? dy : -dy);
  // The wrapping part of the title varies approximately as 1/width. Fit that
  // curve to the measured endpoints instead of assuming every line can wrap.
  const fitWidth = Math.max(box.w, measure.unwrappedWidth);
  const fraction = capacity > 0 ? squeeze / capacity : 0;
  const assistedWidth = box.w / (1 - fraction * (1 - box.w / fitWidth));
  // Let an opposing horizontal drag override vertical reflow gradually.
  const assist = assistedWidth - box.w;
  const growth = horizontal * assist < 0
    ? horizontal + assist * Math.max(0, 1 - Math.abs(horizontal) / Math.max(12, Math.abs(squeeze)))
    : Math.abs(horizontal) > Math.abs(assist) ? horizontal : assist;
  const w = Math.max(minWidth, Math.min(Math.max(MAX_WIDTH, box.w), box.w + growth));
  const h = measure.heightAt(w);
  return {
    x: west ? box.x + box.w - w : box.x,
    y: north ? box.y + squeeze : box.y + box.h - squeeze - h,
    w, h,
  };
}
