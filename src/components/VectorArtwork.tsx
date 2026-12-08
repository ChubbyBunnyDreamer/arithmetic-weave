import { memo } from 'react';
import type { VectorScene } from '../lib/render';
import { layerTransform } from '../lib/svg';

export default memo(function VectorArtwork({ scene, width, height, background }: { scene: VectorScene | null; width: number; height: number; background?: string }) {
  return <>
    {background && <rect width={width} height={height} fill={background} />}
    {scene?.layers.map(layer => <g key={layer.id} data-layer={layer.id} transform={layerTransform(layer, width, height)}>
      {layer.paths.map((path, index) => <path key={index} d={path.d} fill={path.stroke ? 'none' : path.color} stroke={path.stroke ? path.color : undefined} strokeWidth={path.stroke ? path.width : undefined} strokeLinecap="round" strokeLinejoin="round" opacity={layer.opacity} style={{ mixBlendMode: layer.blend === 'source-over' ? 'normal' : layer.blend }} />)}
    </g>)}
  </>;
});
