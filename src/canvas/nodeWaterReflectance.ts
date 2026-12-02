import { animateVisibleCanvases } from './visibleCanvasMotion';

const WIDTH = 384, HEIGHT = 158, SCALE = 1.5;
export const WATER_TEXTURE_WIDTH = WIDTH * SCALE;
export const WATER_TEXTURE_HEIGHT = HEIGHT * SCALE;

function observeWater(onEmpty: () => void) {
  const surface = document.createElement('canvas');
  surface.width = WATER_TEXTURE_WIDTH;
  surface.height = WATER_TEXTURE_HEIGHT;
  const painter = surface.getContext('2d');
  if (!painter) return;
  painter.scale(SCALE, SCALE);
  painter.lineCap = 'round';
  const light = painter.createLinearGradient(WIDTH * .36, 0, WIDTH, 0);
  light.addColorStop(0, '#a8e7fc00');
  light.addColorStop(.43, '#cbffff52');
  light.addColorStop(.76, '#f0fffeb6');
  light.addColorStop(1, '#9be9f12b');
  painter.strokeStyle = light;

  return animateVisibleCanvases((visible, elapsed) => {
    // Render the moving light once, then share that texture with every visible node.
    const time = .25 + elapsed / 1.5;
    painter.clearRect(0, 0, WIDTH, HEIGHT);
    for (let row = 0; row < 6; row++) {
      const baseline = HEIGHT + 18 - row * 9;
      painter.beginPath();
      for (let x = 110; x <= WIDTH + 2; x += 4) {
        const uplift = Math.max(0, x - 118) ** 1.19 * (.085 + row * .012);
        const ripples = (4.9 + row * .24) * Math.sin(x * .047 - time + row * .47)
          + 1.3 * Math.sin(x * .109 + time * .8 - row * .72);
        painter.lineTo(x, baseline - uplift + ripples);
      }
      painter.globalAlpha = .18 + row * .075;
      painter.lineWidth = 2.7;
      painter.stroke();
      painter.globalAlpha = .45 + row * .06;
      painter.lineWidth = .76;
      painter.stroke();
    }
    for (const context of visible.values()) {
      context.clearRect(0, 0, WATER_TEXTURE_WIDTH, WATER_TEXTURE_HEIGHT);
      context.drawImage(surface, 0, 0);
    }
  }, onEmpty);
}

let observe: ReturnType<typeof observeWater>;

export function showNodeWater(canvas: HTMLCanvasElement) {
  observe ??= observeWater(() => { observe = undefined; });
  return observe?.(canvas);
}
