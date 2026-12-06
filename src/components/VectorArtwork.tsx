import type { Project } from '../lib/model';
import type { VectorScene } from '../lib/render';
import { layerTransform } from '../lib/svg';

export default function VectorArtwork({ scene, project, width, height, background = true }: { scene: VectorScene | null; project: Project; width: number; height: number; background?: boolean }) {
  return <>
    {background && <rect width={width} height={height} fill={project.background} />}
    {scene?.layers.map(layer => <g key={layer.id} data-layer={layer.id} transform={layerTransform(layer, width, height)}>
      {layer.paths.map((path, index) => <path key={index} d={path.d} fill={path.stroke ? 'none' : path.color} stroke={path.stroke ? path.color : undefined} strokeWidth={path.stroke ? path.width : undefined} strokeLinecap="round" strokeLinejoin="round" opacity={layer.opacity} style={{ mixBlendMode: layer.blend === 'source-over' ? 'normal' : layer.blend }} />)}
    </g>)}
  </>;
}
