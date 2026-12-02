import { animateVisibleCanvases } from '../canvas/visibleCanvasMotion';
import { FOLDER_FRONT } from './folderShape';

export const FOLDER_WAVE_SCALE = 2;
const { width, height, radius } = FOLDER_FRONT;
const COLUMNS = 40;
const SPARK_COLORS = ['#d5fff8', '#7cfff3', '#c9c2ff'];
const particles = Array.from({ length: 28 }, (_, index) => ({
  start: (index * .61803398875) % 1,
  speed: .038 + .052 * (.5 + .5 * Math.sin(index * 19.17)),
  phase: index * 2.39996,
  color: SPARK_COLORS[index % SPARK_COLORS.length],
}));

function createWavePainter() {
  const front = new Path2D();
  front.moveTo(radius, 0);
  front.arcTo(width, 0, width, height, radius);
  front.arcTo(width, height, 0, height, radius);
  front.arcTo(0, height, 0, 0, radius);
  front.arcTo(0, 0, width, 0, radius);
  front.closePath();
  const surface = new Float32Array(COLUMNS + 1);

  function waterline(u: number) {
    const column = Math.max(0, Math.min(COLUMNS, u * COLUMNS));
    const index = Math.min(COLUMNS - 1, Math.floor(column));
    return surface[index] + (column - index) * (surface[index + 1] - surface[index]);
  }

  return (context: CanvasRenderingContext2D, ratio: number, time: number) => {
    context.setTransform(FOLDER_WAVE_SCALE, 0, 0, FOLDER_WAVE_SCALE, 0, 0);
    context.clearRect(0, 0, width, height);
    if (!(ratio > 0)) return;

    const depth = height * .8 * Math.min(1, ratio);
    const level = height - depth;
    const amplitude = Math.min(4.6, depth * .4, level * .4);
    const swellPhase = 1.55 * time - .23 * Math.sin(.69 * time);
    let average = 0;
    for (let column = 0; column <= COLUMNS; column++) {
      const u = column / COLUMNS;
      const swell = Math.sin(8.8 * u - swellPhase);
      const chop = Math.sin(15.7 * u - 2.35 * time + .9);
      const ripple = Math.sin(28.9 * u + 3.67 * time - .6);
      surface[column] = .68 * swell + .29 * chop + .13 * ripple + .18 * (2 * swell * swell - 1);
      average += surface[column] * (column === 0 || column === COLUMNS ? .5 : 1);
    }
    // Keep the average waterline fixed as the longer swells and shorter ripples pass through it.
    average /= COLUMNS;
    const wave = new Path2D();
    for (let column = 0; column <= COLUMNS; column++) {
      surface[column] = level - amplitude * (surface[column] - average);
      wave.lineTo(column / COLUMNS * width, surface[column]);
    }
    const water = new Path2D(wave);
    water.lineTo(width, height);
    water.lineTo(0, height);
    water.closePath();

    context.save();
    context.clip(front);
    const fill = context.createLinearGradient(0, level - amplitude, 0, height);
    fill.addColorStop(0, '#21d9c5ee');
    fill.addColorStop(.20, '#22bfc9dd');
    fill.addColorStop(.56, '#177fa9d7');
    fill.addColorStop(1, '#17427bd4');
    context.fillStyle = fill;
    context.fill(water);

    context.save();
    context.clip(water);
    const reflection = context.createLinearGradient(0, 0, width, 0);
    reflection.addColorStop(0, '#9effdf00');
    reflection.addColorStop(.28, '#9effdf14');
    reflection.addColorStop(.63, '#aafff043');
    reflection.addColorStop(1, '#aafff000');
    const reflectionDepth = Math.min(4.3, depth * .16);
    context.beginPath();
    for (let column = 0; column <= COLUMNS; column++) {
      const x = column / COLUMNS * width;
      context.lineTo(x, surface[column] + reflectionDepth + .8 * Math.sin(x * .143 - time * 2.13));
    }
    context.lineWidth = 1.2;
    context.strokeStyle = reflection;
    context.stroke();
    context.restore();

    const shimmer = context.createLinearGradient(0, level - amplitude, 0, level + amplitude);
    shimmer.addColorStop(0, '#e0fff4dd');
    shimmer.addColorStop(.5, '#88fff2a0');
    shimmer.addColorStop(1, '#49c5de54');
    const surfaceAlpha = Math.min(1, depth / 1.45);
    context.globalAlpha = surfaceAlpha;
    context.strokeStyle = '#55ffdf37';
    context.lineWidth = 2.5;
    context.stroke(wave);
    context.strokeStyle = shimmer;
    context.lineWidth = .75;
    context.stroke(wave);

    context.lineCap = 'round';
    for (const particle of particles) {
      const u = (particle.start + time * particle.speed) % 1;
      const y = waterline(u);
      const crest = Math.max(0, Math.min(1, .3 + (level - y) / Math.max(.1, amplitude)));
      const pulse = .5 + .5 * Math.sin(particle.phase + time * 3.45);
      const tail = u - (.004 + .019 * pulse * crest);
      const rise = .3 - 1.05 * crest * pulse;
      const edgeFade = Math.min(1, u * 14, (1 - u) * 14);
      context.globalAlpha = surfaceAlpha * (.09 + .78 * crest) * pulse * edgeFade;
      context.strokeStyle = particle.color;
      context.lineWidth = .37 + .49 * pulse;
      context.beginPath();
      context.moveTo(tail * width, waterline(tail) + rise);
      context.lineTo(u * width, y + rise);
      context.stroke();
    }
    context.restore();
  };
}

function observeWaves(onEmpty: () => void) {
  const draw = createWavePainter();
  const phases = new WeakMap<HTMLCanvasElement, number>();
  const observe = animateVisibleCanvases((visible, time) => {
    for (const [canvas, context] of visible) {
      draw(context, Number(canvas.dataset.favoriteRatio), time + (phases.get(canvas) ?? 0));
    }
  }, onEmpty, { attribute: 'data-folder-favorite-effect', value: 'waves' });
  return (canvas: HTMLCanvasElement) => {
    const tile = canvas.closest<HTMLElement>('[data-aurora-x]');
    const id = tile?.dataset.relationEndpoint ?? tile?.dataset.previewEndpoint ?? '';
    const phase = Array.from(id).reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0, 0);
    phases.set(canvas, (phase % 307) * .017);
    return observe(canvas);
  };
}

let observe: ReturnType<typeof observeWaves> | undefined;

export function showFolderWaves(canvas: HTMLCanvasElement) {
  observe ??= observeWaves(() => { observe = undefined; });
  return observe(canvas);
}
