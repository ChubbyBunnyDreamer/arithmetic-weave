import { memo, type CSSProperties } from 'react';
import type { CreationAnimation } from '../lib/model';
import type { VectorScene } from '../lib/render';
import { layerTransform } from '../lib/svg';

const creationDrawSeconds = 0.18;
const creationFillSeconds = 0.14;
const creationStaggerSeconds = 0.05;
const creationFillDelaySeconds = 0.08;

export default memo(function VectorArtwork({ scene, width, height, background, creation }: {
  scene: VectorScene | null; width: number; height: number; background?: string; creation?: CreationAnimation | null;
}) {
  // The renderer returns the previous scene while a new seed is still being
  // built. Do not reveal it until the scene's seed matches the requested image.
  const layers = creation && scene?.seed !== creation.seed ? [] : scene?.layers;
  let creationIndex = 0;
  return <>
    {background && <rect width={width} height={height} fill={background} />}
    {layers?.map(layer => <g key={layer.id} data-layer={layer.id} transform={layerTransform(layer, width, height)}>
      {layer.paths.map((path, index) => {
        const style = creation ? {
          '--creation-delay': `${creationIndex * creationStaggerSeconds}s`,
          '--creation-draw-duration': `${creationDrawSeconds}s`,
          '--creation-fill-duration': `${creationFillSeconds}s`,
          '--creation-fill-delay': `${creationFillDelaySeconds}s`,
          mixBlendMode: layer.blend === 'source-over' ? 'normal' : layer.blend,
        } as CSSProperties : { mixBlendMode: layer.blend === 'source-over' ? 'normal' : layer.blend } as CSSProperties;
        const delay = creationIndex++;
        return <path
          key={index}
          className={creation ? 'creation-path' : undefined}
          data-creation-index={creation ? delay : undefined}
          data-filled={!path.stroke}
          d={path.d}
          fill={path.stroke ? 'none' : path.color}
          fillOpacity={creation && !path.stroke ? 0 : undefined}
          opacity={layer.opacity}
          pathLength={creation ? 1 : undefined}
          stroke={creation ? path.color : path.stroke ? path.color : undefined}
          strokeDasharray={creation ? 1 : undefined}
          strokeDashoffset={creation ? 1 : undefined}
          strokeOpacity={creation && !path.stroke ? 1 : undefined}
          strokeWidth={creation ? path.stroke ? path.width : 0.0025 : path.stroke ? path.width : undefined}
          strokeLinecap="round"
          strokeLinejoin="round"
          style={style}
        />;
      })}
    </g>)}
  </>;
});
