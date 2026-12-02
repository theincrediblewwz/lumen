import { animateVisibleCanvases } from '../canvas/visibleCanvasMotion';
import { FOLDER_FRONT } from './folderShape';

const FOLDER_WIDTH = 108;
const FLAME_HEIGHT = 55;
const LIP_Y = 81;
export const AURORA_MARGIN = 38;
export const AURORA_WIDTH = FOLDER_WIDTH + AURORA_MARGIN * 2;
export const AURORA_ROOT_DEPTH = Math.ceil(FOLDER_FRONT.radius);
export const AURORA_HEIGHT = LIP_Y + AURORA_ROOT_DEPTH;
export const AURORA_SCALE = 2;

const SPECTRUM = [
  [60, 232, 170], [57, 206, 234], [90, 151, 252],
  [160, 117, 247], [230, 135, 219], [253, 171, 165],
];
const FLAME_RHYTHMS = [
  { period: 2.45, phase: .10, seed: 7, sustain: true },
  { period: 2.45, phase: .43, seed: 23, sustain: true },
  { period: 2.45, phase: .77, seed: 41, sustain: true },
  { period: 2.12, phase: .55, seed: 63, sustain: false },
  { period: 2.53, phase: .25, seed: 86, sustain: false },
  { period: 2.85, phase: .87, seed: 107, sustain: false },
];
const BEND_HEIGHTS = [0, 5, 10, 15, 20, 26, 33, 41, FLAME_HEIGHT];
const FEATHER_WEIGHTS = [.018, .054, .117, .194, .234, .194, .117, .054, .018];
const MAX_TIP_ROTATION = .78;
const FLAME_PHASES = [0, 1.43];

function smooth(from: number, to: number, value: number) {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

function noiseSample(index: number) {
  const value = Math.sin(index * 78.233 + 1.23) * 43758.5453;
  return 2 * (value - Math.floor(value)) - 1;
}

function valueNoise(position: number) {
  const index = Math.floor(position);
  const first = noiseSample(index);
  return first + (noiseSample(index + 1) - first) * smooth(0, 1, position - index);
}

function canvasWind(x: number, y: number, time: number) {
  // The two waves come from a stream function in board coordinates.
  const wide = .42 * Math.sin(x / 183 + y / 242 + time * .38);
  const local = .27 * Math.sin(x / 295 - y / 149 - time * .46 + 1.35);
  // Gusts build and subside over several seconds while the direction keeps flowing across the board.
  const phase = x * .0038 - y * .0029;
  const speed = .86 + .31 * valueNoise(time * .43 + phase + 24.1)
    + .14 * valueNoise(time * .81 + phase + 69.4);
  const horizontal = speed * (wide + local);
  const vertical = speed * (-wide * 242 / 183 + local * 149 / 295);
  return { x: horizontal, y: vertical, strength: smooth(.08, .81, Math.hypot(horizontal, vertical)) };
}

type FlamePoint = { x: number; height: number };
type Vortex = FlamePoint & { rotation: number };

function curlPoint(point: FlamePoint, vortex: Vortex) {
  const dx = point.x - vortex.x;
  const dy = point.height - vortex.height;
  const distance = (dx * dx + dy * dy) / (13.5 * 13.5);
  if (distance >= 1) return;
  // Rotate the sample backwards through a local eddy, with zero displacement at the lip.
  const angle = -vortex.rotation * (1 - smooth(.03, 1, distance)) * smooth(9, 18, point.height);
  const cos = Math.cos(angle), sin = Math.sin(angle);
  point.x = vortex.x + dx * cos - dy * sin;
  point.height = vortex.height + dx * sin + dy * cos;
}

function sampleAlpha(field: Float32Array, x: number, y: number) {
  const column = Math.max(0, Math.min(AURORA_WIDTH - 1, x));
  const row = Math.max(0, Math.min(FLAME_HEIGHT - 1, y));
  const x0 = Math.floor(column), y0 = Math.floor(row);
  const x1 = Math.min(x0 + 1, AURORA_WIDTH - 1), y1 = Math.min(y0 + 1, FLAME_HEIGHT - 1);
  const tx = column - x0, ty = row - y0;
  const upper = (1 - tx) * field[y0 * AURORA_WIDTH + x0] + tx * field[y0 * AURORA_WIDTH + x1];
  const lower = (1 - tx) * field[y1 * AURORA_WIDTH + x0] + tx * field[y1 * AURORA_WIDTH + x1];
  return (1 - ty) * upper + ty * lower;
}

function featherAlpha(data: Uint8ClampedArray, horizontal: Float32Array) {
  const radius = Math.floor(FEATHER_WEIGHTS.length / 2);
  for (let y = 0; y < FLAME_HEIGHT; y++) {
    const row = y * AURORA_WIDTH;
    for (let x = 0; x < AURORA_WIDTH; x++) {
      let alpha = 0;
      for (let tap = 0; tap < FEATHER_WEIGHTS.length; tap++) {
        const column = Math.max(0, Math.min(AURORA_WIDTH - 1, x + tap - radius));
        alpha += FEATHER_WEIGHTS[tap] * data[(row + column) * 4 + 3];
      }
      horizontal[row + x] = alpha;
    }
  }
  for (let y = 0; y < FLAME_HEIGHT; y++) {
    const row = y * AURORA_WIDTH;
    const tipDetail = .24 * smooth(16, 31, FLAME_HEIGHT - y - .5);
    for (let x = 0; x < AURORA_WIDTH; x++) {
      let alpha = 0;
      for (let tap = 0; tap < FEATHER_WEIGHTS.length; tap++) {
        // Repeat the edge row under the lip so the color remains attached after softening.
        const sampleRow = Math.max(0, Math.min(FLAME_HEIGHT - 1, y + tap - radius));
        alpha += FEATHER_WEIGHTS[tap] * horizontal[sampleRow * AURORA_WIDTH + x];
      }
      const offset = (row + x) * 4 + 3;
      data[offset] = alpha + tipDetail * (data[offset] - alpha);
    }
  }
}

function makeCornerMask() {
  const mask = new Float32Array(AURORA_WIDTH * AURORA_ROOT_DEPTH);
  const { x: left, width, radius } = FOLDER_FRONT;
  const right = left + width;
  for (let x = 0; x < AURORA_WIDTH; x++) {
    const position = x + .5 - AURORA_MARGIN;
    const inset = Math.max(left + radius - position, position - (right - radius));
    if (inset <= 0 || inset >= radius) continue;
    const arc = radius - Math.sqrt(radius * radius - inset * inset);
    const rim = 1 - smooth(radius - 1.35, radius, inset);
    for (let y = 0; y < AURORA_ROOT_DEPTH; y++) {
      mask[y * AURORA_WIDTH + x] = rim * smooth(-.32, .5, arc - y - .5);
    }
  }
  return mask;
}

function createPainter() {
  const frame = document.createElement('canvas');
  frame.width = AURORA_WIDTH;
  frame.height = FLAME_HEIGHT + AURORA_ROOT_DEPTH;
  const frameContext = frame.getContext('2d');
  if (!frameContext) return;
  const pixels = frameContext.createImageData(AURORA_WIDTH, frame.height);
  const field = new Float32Array(AURORA_WIDTH * FLAME_HEIGHT);
  const horizontal = new Float32Array(AURORA_WIDTH * FLAME_HEIGHT);
  const cornerMask = makeCornerMask();
  const flames = FLAME_RHYTHMS.map(() => ({
    root: 0, height: 1, radius: 0, brightness: 0, tip: 0, center: 0, spread: 0, light: 0,
  }));
  const leftEddy: Vortex = { x: 0, height: 0, rotation: 0 };
  const rightEddy: Vortex = { x: 0, height: 0, rotation: 0 };
  const sample: FlamePoint = { x: 0, height: 0 };

  return (time: number) => {
    const data = pixels.data;
    const colorDrift = .105 * Math.sin(time * .38) + .035 * Math.sin(time * .61 - .65);
    FLAME_RHYTHMS.forEach(({ period, phase, seed, sustain }, index) => {
      const flame = flames[index];
      // The three longer envelopes overlap, even when the faster flares are all dying down.
      const clock = time / period + phase + .135 * valueNoise(time * .39 + (sustain ? 77 : seed));
      const cycle = Math.floor(clock);
      const age = clock - cycle;
      const event = cycle * FLAME_RHYTHMS.length + index;
      const variation = noiseSample(event + 17);
      const rise = (sustain ? .17 : .24) + .075 * variation;
      const fall = (sustain ? .69 : .51) + .075 * noiseSample(event + 57);
      const life = smooth(.04, rise, age) * (1 - smooth(fall, .9 + .05 * variation, age));
      const flareAt = rise + .075 + .12 * noiseSample(event + 93);
      const flare = smooth(flareAt - .08, flareAt, age) * (1 - smooth(flareAt + .035, flareAt + .19, age))
        * smooth(.12, .85, noiseSample(event + 129));
      // Take a new position while the flame is dark. The golden-ratio sequence spaces successive births along the lip.
      const position = event * .61803398875 + .09 * noiseSample(event + 202) + .17;
      flame.root = 7 + (FOLDER_WIDTH - 14) * (position - Math.floor(position));
      flame.height = 6 + life * ((sustain ? 18 : 15.8) + 6 * variation + 4.7 * valueNoise(time * 1.94 + seed + 12.7) + 16 * flare);
      flame.tip = smooth(16, 34, flame.height);
      flame.height += 3 * flame.tip;
      flame.radius = 8 + life * (4.3 + 2.2 * valueNoise(time * 1.25 + seed + 16.2) + 2 * flare);
      flame.brightness = life * (.87 + .11 * variation + .15 * flare);
    });

    let offset = 0;
    for (let y = 0; y < FLAME_HEIGHT; y++) {
      const height = FLAME_HEIGHT - y - .5;
      const air = .06 * valueNoise(time * 1.17 - height * .078 + 22.3);
      for (const flame of flames) {
        const rise = Math.min(1, height / flame.height);
        const taper = .26 * flame.tip * smooth(.5, .96, rise);
        flame.center = flame.root + height * rise * air;
        flame.spread = 1 + flame.radius * Math.pow(1 - rise, .76) * (1 - taper);
        flame.light = flame.brightness * (1 - smooth(.46 + .07 * flame.tip, 1, rise));
      }
      for (let x = 0; x < AURORA_WIDTH; x++, offset++) {
        const position = x + .5 - AURORA_MARGIN;
        const baseHeight = 8.5 + 2.4 * Math.sin(position * .075 - time * .54)
          + 1.6 * Math.sin(position * .149 + time * .43);
        const width = smooth(0, 12, position) * (1 - smooth(96, 107, position));
        // The low flame is supplied along the whole lip, including between the taller tongues.
        const base = width * (118 * (1 - smooth(0, baseHeight, height)) + 23 * (1 - smooth(0, baseHeight + 7, height)));
        let density = 0;
        for (const flame of flames) {
          const falloff = 1 - smooth(.2, 1, Math.abs(position - flame.center) / flame.spread);
          density += flame.light * falloff;
        }
        const edgeFade = smooth(-1 - .45 * height, 9, position) * (1 - smooth(99, 109 + .55 * height, position));
        field[offset] = base + (255 - base) * edgeFade * density / (.88 + density);
      }
    }

    leftEddy.x = 28 + 6 * valueNoise(time * .36 + 103.4);
    leftEddy.height = 19 + 2.5 * valueNoise(time * .45 + 81.9);
    leftEddy.rotation = MAX_TIP_ROTATION * smooth(.1, .9, valueNoise(time * .89 + 56.2));
    rightEddy.x = 80 + 6 * valueNoise(time * .34 + 146.3);
    rightEddy.height = 19 + 2.5 * valueNoise(time * .46 + 195.7);
    rightEddy.rotation = -MAX_TIP_ROTATION * smooth(.1, .9, valueNoise(time * .82 + 275.8));
    offset = 0;
    for (let y = 0; y < FLAME_HEIGHT; y++) {
      const height = FLAME_HEIGHT - y - .5;
      for (let x = 0; x < AURORA_WIDTH; x++, offset += 4) {
        const position = x + .5 - AURORA_MARGIN;
        sample.x = position;
        sample.height = height;
        if (height > 9) {
          curlPoint(sample, leftEddy);
          curlPoint(sample, rightEddy);
        }
        const hue = .042 + .79 * (.26 * position + .74 * sample.x) / FOLDER_WIDTH
          + colorDrift + .0045 * sample.height + .016 * Math.sin(sample.x * .056 - time * .49);
        const color = Math.max(0, Math.min(1, hue)) * (SPECTRUM.length - 1);
        const index = Math.min(SPECTRUM.length - 2, Math.floor(color));
        const mix = color - index;
        const start = SPECTRUM[index], end = SPECTRUM[index + 1];
        data[offset] = start[0] + (end[0] - start[0]) * mix;
        data[offset + 1] = start[1] + (end[1] - start[1]) * mix;
        data[offset + 2] = start[2] + (end[2] - start[2]) * mix;
        data[offset + 3] = sampleAlpha(field, sample.x + AURORA_MARGIN - .5, FLAME_HEIGHT - .5 - sample.height);
      }
    }
    featherAlpha(data, horizontal);
    // Continue the same bottom row down to the curved stroke on each corner.
    for (let pixel = 0; pixel < cornerMask.length; pixel++) {
      const root = ((FLAME_HEIGHT - 1) * AURORA_WIDTH + pixel % AURORA_WIDTH) * 4;
      const contact = (FLAME_HEIGHT * AURORA_WIDTH + pixel) * 4;
      data[contact] = data[root];
      data[contact + 1] = data[root + 1];
      data[contact + 2] = data[root + 2];
      data[contact + 3] = data[root + 3] * cornerMask[pixel];
    }
    frameContext.putImageData(pixels, 0, 0);
    return frame;
  };
}

function drawWind(context: CanvasRenderingContext2D, frame: HTMLCanvasElement, x: number, y: number, time: number) {
  const { y: verticalWind, strength } = canvasWind(x, y, time);
  const phase = 62.3 + x * .006 - y * .004;
  const gust = smooth(-.4, .87, valueNoise(time * 2.35 + phase + 19.2));
  const stretch = strength * (.065 + .32 * gust) - .045 * verticalWind;
  const bands = BEND_HEIGHTS.map(height => {
    // Higher parts respond to earlier wind, making a bend travel up the flame.
    const delayed = time - height * (.005 + .004 * strength) - .00011 * height * height;
    const wind = canvasWind(x, y, delayed);
    const fastWeight = .67 * wind.strength;
    const slower = valueNoise(delayed * 1.7 + phase);
    const faster = valueNoise(delayed * 4.2 + phase + 42.7);
    const sway = slower * (1 - fastWeight) + faster * fastWeight;
    const bend = .86 * height * wind.x + smooth(0, 13, height) * (1.4 + 10.3 * wind.strength) * sway;
    const raised = height * (1 + stretch * smooth(4, 22, height));
    return { height, x: bend * AURORA_SCALE, y: Math.round((LIP_Y - raised) * AURORA_SCALE) };
  });

  const { width, height } = context.canvas;
  context.clearRect(0, 0, width, height);
  for (let index = 1; index < bands.length; index++) {
    const bottom = bands[index - 1], top = bands[index];
    const size = bottom.y - top.y;
    const shear = (bottom.x - top.x) / size;
    context.setTransform(1, 0, shear, 1, top.x - shear * top.y, 0);
    context.drawImage(frame, 0, FLAME_HEIGHT - top.height, AURORA_WIDTH, top.height - bottom.height,
      0, top.y, width, size);
  }
  context.resetTransform();
  context.drawImage(frame, 0, FLAME_HEIGHT, AURORA_WIDTH, AURORA_ROOT_DEPTH,
    0, LIP_Y * AURORA_SCALE, width, AURORA_ROOT_DEPTH * AURORA_SCALE);
}

function observeAuroras(onEmpty: () => void) {
  const placements = new WeakMap<HTMLCanvasElement, { card: HTMLElement | null; phase: number }>();
  const painters: ReturnType<typeof createPainter>[] = [];
  const observe = animateVisibleCanvases((visible, time) => {
    const frames: (HTMLCanvasElement | undefined)[] = [];
    for (const [target, context] of visible) {
      const placement = placements.get(target);
      if (!placement) continue;
      const { card, phase } = placement;
      painters[phase] ??= createPainter();
      const rendered = frames[phase] ??= painters[phase]?.(time + FLAME_PHASES[phase]);
      if (!rendered) continue;
      drawWind(context, rendered, Number(card?.dataset.auroraX ?? 0), Number(card?.dataset.auroraY ?? 0), time);
    }
  }, onEmpty, { attribute: 'data-folder-favorite-effect', value: 'aurora' });

  return (target: HTMLCanvasElement) => {
    const card = target.closest<HTMLElement>('[data-aurora-x]');
    const id = card?.dataset.relationEndpoint ?? card?.dataset.previewEndpoint ?? '';
    const phase = [...id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % FLAME_PHASES.length;
    placements.set(target, { card, phase });
    return observe(target);
  };
}

let observe: ReturnType<typeof observeAuroras> | undefined;

/** Reuse textures across folders while staggering their flame timing. */
export function showFolderAurora(canvas: HTMLCanvasElement) {
  observe ??= observeAuroras(() => { observe = undefined; });
  return observe(canvas);
}
