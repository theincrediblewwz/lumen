import type { CSSProperties } from 'react';
import { FONT_FAMILIES, type BoardAppearance } from './presentation';

export const NODE_BACKGROUND_EFFECTS = {
  rim: '边缘流光',
  water: '静水折光',
  sand: '星砂微光',
} as const;
export type NodeBackgroundEffect = keyof typeof NODE_BACKGROUND_EFFECTS;

export const TASK_STYLES = {
  mint: '薄荷光环',
  sky: '晴蓝侧光',
  amber: '暖橙微光',
} as const;
export type TaskStyle = keyof typeof TASK_STYLES;
export const DEFAULT_TASK_STYLE: TaskStyle = 'sky';

export function isTaskStyle(value: unknown): value is TaskStyle {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(TASK_STYLES, value);
}

export type NodeAppearance = {
  fontFamily?: BoardAppearance['fontFamily'];
  fontSize?: number;
  backgroundColor?: string;
  listStyle?: number;
  taskStyle?: TaskStyle;
  backgroundEffect?: NodeBackgroundEffect;
};

export const NODE_FONT_SIZE = { min: 12, max: 48 };

export function readNodeAppearance(value: unknown): NodeAppearance | undefined {
  if (!value || typeof value !== 'object') return;
  const { fontFamily, fontSize, backgroundColor, backgroundEffect, listStyle, taskStyle } = value as Record<string, unknown>;
  const appearance: NodeAppearance = {};
  if (isTaskStyle(taskStyle)) appearance.taskStyle = taskStyle;
  if (typeof listStyle === 'number' && Number.isInteger(listStyle) && listStyle >= 0 && listStyle < 4) {
    appearance.listStyle = listStyle;
  }
  if (typeof fontFamily === 'string' && Object.prototype.hasOwnProperty.call(FONT_FAMILIES, fontFamily)) {
    appearance.fontFamily = fontFamily as NodeAppearance['fontFamily'];
  }
  if (typeof fontSize === 'number' && Number.isFinite(fontSize)) {
    appearance.fontSize = Math.round(Math.max(NODE_FONT_SIZE.min, Math.min(NODE_FONT_SIZE.max, fontSize)));
  }
  if (typeof backgroundColor === 'string' && /^#[\da-f]{6}$/i.test(backgroundColor)) {
    appearance.backgroundColor = backgroundColor.toLowerCase();
  }
  if (typeof backgroundEffect === 'string' && Object.prototype.hasOwnProperty.call(NODE_BACKGROUND_EFFECTS, backgroundEffect)) {
    appearance.backgroundEffect = backgroundEffect as NodeBackgroundEffect;
  }
  return Object.keys(appearance).length ? appearance : undefined;
}

function readableInk(background: string) {
  const linear = (start: number) => {
    const value = parseInt(background.slice(start, start + 2), 16) / 255;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  };
  const luminance = .2126 * linear(1) + .7152 * linear(3) + .0722 * linear(5);
  return luminance >= .179 ? '#000' : '#fff';
}

export function nodeAppearanceStyle(appearance?: NodeAppearance): CSSProperties {
  const background = appearance?.backgroundColor;
  return {
    '--node-font-family': appearance?.fontFamily && FONT_FAMILIES[appearance.fontFamily],
    '--node-font-size': appearance?.fontSize === undefined ? undefined : appearance.fontSize + 'px',
    '--node-background': background,
    '--node-ink': background && readableInk(background),
  } as CSSProperties;
}
