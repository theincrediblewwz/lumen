import { useEffect, useRef } from 'react';
import type { NodeBackgroundEffect } from '../canvas/nodeAppearance';
import { showNodeWater, WATER_TEXTURE_HEIGHT, WATER_TEXTURE_WIDTH } from '../canvas/nodeWaterReflectance';
import './nodeBackground.css';

function WaterLight() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => canvas.current ? showNodeWater(canvas.current) : undefined, []);
  return <canvas ref={canvas} width={WATER_TEXTURE_WIDTH} height={WATER_TEXTURE_HEIGHT} />;
}

export function NodeBackground({ effect }: { effect: NodeBackgroundEffect }) {
  return <div className="node-background-effect" data-effect={effect} aria-hidden="true">
    {effect === 'water' && <WaterLight />}
  </div>;
}
