import type { Vec2, Viewport } from '../canvas/CanvasEngine';
import { MIN_BOARD_ZOOM, readHeatLabel, type HeatLabel } from '../canvas/presentation';
import type { DocumentOutline } from './structure';

export type SectionMark = { color?: string; heatLabel?: HeatLabel };
export type SectionMarks = Record<string, SectionMark>;

export type DocumentPresentation = {
  version: 2;
  view: Viewport;
  details: boolean;
  vertical: boolean;
  panOnText: boolean;
  collapsed: string[];
  offsets: Record<string, Vec2>;
  bodyHeights: Record<string, number>;
  marks: SectionMarks;
};

export const documentViewLimits = { minZoom: MIN_BOARD_ZOOM, maxZoom: 2.5, fitPadding: 60 };
const initialView: Viewport = { x: 64, y: 125, zoom: .92 };

export function readDocumentPresentation(raw: string | null, outline: DocumentOutline): DocumentPresentation {
  const defaults: DocumentPresentation = {
    version: 2, view: initialView, details: false, vertical: false, panOnText: false, collapsed: [], offsets: {}, bodyHeights: {}, marks: {},
  };
  let stored: Partial<DocumentPresentation> | null;
  try { stored = JSON.parse(raw ?? 'null'); }
  catch { return defaults; }
  if (!stored) return defaults;

  const state: DocumentPresentation = { ...defaults, details: stored.details === true, vertical: stored.vertical === true, panOnText: stored.panOnText === true };
  const view = stored.view;
  if (view && Number.isFinite(view.x) && Number.isFinite(view.y) &&
      view.zoom >= documentViewLimits.minZoom && view.zoom <= documentViewLimits.maxZoom) state.view = view;

  const collapsed = new Set(Array.isArray(stored.collapsed) ? stored.collapsed : []);
  const previousDefaults = [];
  for (const section of outline.sections) {
    const { id } = section;
    const offset = stored.offsets?.[id];
    if (offset && Number.isFinite(offset.x) && Number.isFinite(offset.y)) state.offsets[id] = offset;
    const height = stored.bodyHeights?.[id];
    if (stored.version === 2 && typeof height === 'number' && Number.isFinite(height) && height > 0) state.bodyHeights[id] = height;
    const mark = stored.marks?.[id];
    const color = typeof mark?.color === 'string' && /^#[\da-f]{6}$/i.test(mark.color) ? mark.color.toLowerCase() : undefined;
    const heatLabel = readHeatLabel(mark?.heatLabel);
    if (color || heatLabel) state.marks[id] = { color, heatLabel };
    if (!section.children.length) continue;
    if (collapsed.has(id)) state.collapsed.push(id);
    if (section.level >= 2) previousDefaults.push(id);
  }
  // Earlier versions saved their automatic deep folds as if they were user choices.
  if (stored.version !== 2 && state.collapsed.length === previousDefaults.length &&
      previousDefaults.every(id => collapsed.has(id))) state.collapsed = [];
  return state;
}
