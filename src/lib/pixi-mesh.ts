import { Buffer, BufferUsage, Geometry, GlProgram, Mesh, Shader, UniformGroup } from 'pixi.js';
import { rectangleMeshData, type MeshData } from './mesh-geometry';

const meshVertex = `
in vec2 aPosition;
in vec4 aColor;
in float aOrder;

out vec4 vColor;
out float vOrder;

uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform vec4 uWorldColorAlpha;
uniform mat3 uTransformMatrix;
uniform vec4 uColor;
uniform float uPoseRotation;
uniform float uPoseTwist;

void main() {
  vec2 position = aPosition;
  float cosine = cos(uPoseRotation), sine = sin(uPoseRotation);
  position = vec2(cosine * position.x - sine * position.y, sine * position.x + cosine * position.y);
  position = vec2(position.x + uPoseTwist * position.y, position.y - uPoseTwist * position.x);
  mat3 modelViewProjectionMatrix = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((modelViewProjectionMatrix * vec3(position, 1.0)).xy, 0.0, 1.0);
  vColor = vec4(aColor.rgb * aColor.a, aColor.a) * uColor * uWorldColorAlpha;
  vOrder = aOrder;
}
`;

const meshFragment = `
in vec4 vColor;
in float vOrder;

out vec4 finalColor;

uniform float uCreationProgress;
uniform float uPoseRotation;
uniform float uPoseTwist;

void main() {
  float local = clamp((uCreationProgress - vOrder) / 0.25, 0.0, 1.0);
  float reveal = local * local * (3.0 - 2.0 * local);
  finalColor = vec4(vColor.rgb * reveal, vColor.a * reveal);
}
`;

export class ArtworkShader extends Shader {
  readonly creation: UniformGroup;

  constructor() {
    const creation = new UniformGroup({
      uCreationProgress: { value: 1, type: 'f32' },
      uPoseRotation: { value: 0, type: 'f32' },
      uPoseTwist: { value: 0, type: 'f32' },
    });
    super({
      glProgram: GlProgram.from({ vertex: meshVertex, fragment: meshFragment, name: 'arithmetic-weave-mesh' }),
      resources: { creation },
    });
    this.creation = creation;
  }

  setCreationProgress(progress: number) {
    const uniforms = this.creation.uniforms as { uCreationProgress: number; update: () => void };
    uniforms.uCreationProgress = Math.max(0, Math.min(1, progress));
    this.creation.update();
  }

  setPose(rotation: number, twist: number) {
    const uniforms = this.creation.uniforms as { uPoseRotation: number; uPoseTwist: number; update: () => void };
    uniforms.uPoseRotation = rotation;
    uniforms.uPoseTwist = twist;
    this.creation.update();
  }
}

export class ArtworkMesh extends Mesh<Geometry, ArtworkShader> {
  constructor(data: MeshData, shader: ArtworkShader) {
    super({ geometry: meshGeometry(data), shader });
  }

  update(data: MeshData) {
    const geometry = this.geometry as Geometry;
    setBuffer(geometry, 'aPosition', data.positions);
    setBuffer(geometry, 'aColor', data.colors);
    setBuffer(geometry, 'aOrder', data.orders);
    setBuffer(geometry, 'indexBuffer', data.indices);
    geometry.indexCount = data.indices.length;
    geometry.emit('update', geometry);
  }
}

function setBuffer(geometry: Geometry, name: string, data: Float32Array | Uint32Array) {
  const current = name === 'indexBuffer' ? geometry.indexBuffer : geometry.getBuffer(name);
  current.setDataWithSize(data, data.length, true);
  current.shrinkToFit = false;
}

export function meshGeometry(data: MeshData) {
  const positionBuffer = new Buffer({ data: data.positions, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST, shrinkToFit: false });
  const colorBuffer = new Buffer({ data: data.colors, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST, shrinkToFit: false });
  const orderBuffer = new Buffer({ data: data.orders, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST, shrinkToFit: false });
  const indexBuffer = new Buffer({ data: data.indices, usage: BufferUsage.INDEX | BufferUsage.COPY_DST, shrinkToFit: false });
  return new Geometry({
    attributes: {
      aPosition: { buffer: positionBuffer, format: 'float32x2' },
      aColor: { buffer: colorBuffer, format: 'float32x4' },
      aOrder: { buffer: orderBuffer, format: 'float32' },
    },
    indexBuffer,
    indexCount: data.indices.length,
  });
}
