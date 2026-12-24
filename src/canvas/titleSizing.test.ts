import { describe, expect, it } from 'vitest';
import { pastedTextWidth, resizedTitle, fitsTitle } from './titleSizing';
import { resizedBox } from './presentation';

describe('note size in world coordinates', () => {
  it('fits a long paragraph to a readable measure at the effective font size', () => {
    expect(pastedTextWidth('短标题', 16, 240)).toBe(240);
    expect(pastedTextWidth('甲'.repeat(400), 16, 240)).toBeGreaterThan(22 * 16);
    expect(pastedTextWidth('甲'.repeat(4000), 22, 240)).toBe(36 * 22 + 34);
    expect(pastedTextWidth('甲'.repeat(400), 16, 780)).toBe(780);
    expect(pastedTextWidth('每行只有几个字\n'.repeat(60), 16, 240)).toBe(240);
    expect(pastedTextWidth('A'.repeat(400), 16, 240)).toBeLessThan(pastedTextWidth('甲'.repeat(400), 16, 240));
  });

  it('auto-fits only long standalone titles', () => {
    const note = { id:'a', title:'标题'.repeat(40), x:0, y:0, w:240, docs:[], created_at:'', updated_at:'' };
    expect(fitsTitle(note)).toBe(true);
    expect(fitsTitle({ ...note, summary:'正文' })).toBe(false);
    expect(fitsTitle({ ...note, title:'短标题' })).toBe(false);
  });

  it('does not snap oversized cards back to the nominal resize cap on first movement', () => {
    const big = { x:0, y:30, w:320, h:8000 };
    expect(resizedBox(big,'ne',0,2).y).toBe(32);
    expect(resizedBox(big,'nw',0,-2).y).toBe(30);
  });

  it('keeps a consistent grip across diagonal motion, without a stale minimum height', () => {
    const box = { x:60, y:90, w:240, h:6000 };
    const measure = { minHeight:600, unwrappedWidth:2400, heightAt: (width:number) => Math.ceil(1440000 / width) };
    for (const corner of ['ne','nw','sw','se']) {
      for (const delta of [79,80,81]) {
        const north = corner.includes('n'), west = corner.includes('w');
        const dy = north ? delta : -delta;
        const next = resizedTitle(box,corner,west ? -80 : 80,dy,120,measure);
        expect(next.h).toBe(measure.heightAt(next.w));
        expect(next.x).toBe(west ? box.x-80 : box.x);
        expect(north ? next.y : next.y+next.h).toBe(box.y + (north ? 0 : box.h) + dy);
      }
    }
    const flat = resizedTitle(box,'ne',0,1000,120,measure);
    expect(flat.w).toBeGreaterThan(box.w);
    expect(flat.h).toBeLessThan(box.h);
    expect(flat.y).toBe(1090);
  });
});
