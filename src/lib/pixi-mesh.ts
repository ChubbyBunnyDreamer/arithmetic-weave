import { Buffer, BufferUsage, Geometry, GlProgram, GpuProgram, Mesh, Shader, UniformGroup } from 'pixi.js';
import { rectangleMeshData, type MeshData } from './mesh-geometry';

export const meshVertex = `
in vec2 aPosition;
in vec4 aColor;
in float aOrder;
in float aJoint;
in vec2 aJointDirection;

out vec4 vColor;
out float vOrder;

uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform vec4 uWorldColorAlpha;
uniform mat3 uTransformMatrix;
uniform vec4 uColor;
uniform float uPoseBreath;
uniform float uPosePhase;
uniform float uRippleStrength;
uniform float uRippleAge;
uniform vec2 uRippleOrigin;

void main() {
  // Compute the undeformed world position first. A diagonal traveling wave in
  // this space moves through the artwork instead of pulsing every joint at
  // once. Click ripples are centered in the same space.
  vec2 worldPosition = (uWorldTransformMatrix * uTransformMatrix * vec3(aPosition, 1.0)).xy;
  float travelingWave = sin(uPosePhase - dot(worldPosition, vec2(0.006, 0.0024)));
  float rippleDistance = distance(worldPosition, uRippleOrigin);
  float clickWave = sin(rippleDistance * 0.035 - uRippleAge * 8.0);
  float clickEnvelope = exp(-uRippleAge * 1.15) * exp(-rippleDistance * 0.0011);
  float displacement = clamp(
    uPoseBreath * 0.010 * travelingWave
      + uRippleStrength * 0.014 * clickWave * clickEnvelope,
    -0.040, 0.040);
  // Only bendy spans move, and only along their local normals. Straight spans
  // and the composition centre remain stationary.
  vec2 position = aPosition + aJointDirection * displacement * aJoint;
  mat3 modelViewProjectionMatrix = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((modelViewProjectionMatrix * vec3(position, 1.0)).xy, 0.0, 1.0);
  vColor = vec4(aColor.rgb * aColor.a, aColor.a) * uColor * uWorldColorAlpha;
  vOrder = aOrder;
}
`;

export const meshFragment = `
in vec4 vColor;
in float vOrder;

out vec4 finalColor;

// Firefox rejects a linked program when an unused vertex uniform is declared
// again in the fragment stage. Pose transforms are vertex-only.
uniform float uCreationProgress;

void main() {
  float local = clamp((uCreationProgress - vOrder) / 0.25, 0.0, 1.0);
  float reveal = local * local * (3.0 - 2.0 * local);
  finalColor = vec4(vColor.rgb * reveal, vColor.a * reveal);
}
`;

export const meshWgsl = `
struct GlobalUniforms {
  uProjectionMatrix: mat3x3<f32>,
  uWorldTransformMatrix: mat3x3<f32>,
  uWorldColorAlpha: vec4<f32>,
  uResolution: vec2<f32>,
};

struct LocalUniforms {
  uTransformMatrix: mat3x3<f32>,
  uColor: vec4<f32>,
  uRound: f32,
};

struct CreationUniforms {
  uCreationProgress: f32,
  uPoseBreath: f32,
  uPosePhase: f32,
  uRippleStrength: f32,
  uRippleAge: f32,
  uRippleOrigin: vec2<f32>,
  uPadding: f32,
};

@group(0) @binding(0) var<uniform> globalUniforms: GlobalUniforms;
@group(1) @binding(0) var<uniform> localUniforms: LocalUniforms;
@group(2) @binding(0) var<uniform> creationUniforms: CreationUniforms;

struct VertexInput {
  @location(0) aPosition: vec2<f32>,
  @location(1) aColor: vec4<f32>,
  @location(2) aOrder: f32,
  @location(3) aJoint: f32,
  @location(4) aJointDirection: vec2<f32>,
};

struct VertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) color: vec4<f32>,
  @location(1) order: f32,
};

@vertex
fn mainVertex(input: VertexInput) -> VertexOutput {
  let worldPosition = (globalUniforms.uWorldTransformMatrix
    * localUniforms.uTransformMatrix * vec3<f32>(input.aPosition, 1.0)).xy;
  let travelingWave = sin(creationUniforms.uPosePhase
    - dot(worldPosition, vec2<f32>(0.006, 0.0024)));
  let rippleDistance = distance(worldPosition, creationUniforms.uRippleOrigin);
  let clickWave = sin(rippleDistance * 0.035 - creationUniforms.uRippleAge * 8.0);
  let clickEnvelope = exp(-creationUniforms.uRippleAge * 1.15)
    * exp(-rippleDistance * 0.0011);
  let displacement = clamp(
    creationUniforms.uPoseBreath * 0.010 * travelingWave
      + creationUniforms.uRippleStrength * 0.014 * clickWave * clickEnvelope,
    -0.040, 0.040);
  // Joint-local breathing only: no rotation and no cross-axis shear.
  let position = input.aPosition
    + input.aJointDirection * displacement * input.aJoint;
  let transformed = globalUniforms.uProjectionMatrix
    * globalUniforms.uWorldTransformMatrix
    * localUniforms.uTransformMatrix
    * vec3<f32>(position, 1.0);
  var output: VertexOutput;
  output.position = vec4<f32>(transformed.xy, 0.0, 1.0);
  output.color = vec4<f32>(
    input.aColor.rgb * input.aColor.a,
    input.aColor.a
  ) * localUniforms.uColor * globalUniforms.uWorldColorAlpha;
  output.order = input.aOrder;
  return output;
}

@fragment
fn mainFragment(input: VertexOutput) -> @location(0) vec4<f32> {
  let local = clamp((creationUniforms.uCreationProgress - input.order) / 0.25, 0.0, 1.0);
  let reveal = local * local * (3.0 - 2.0 * local);
  return vec4<f32>(input.color.rgb * reveal, input.color.a * reveal);
}
`;

export class ArtworkShader extends Shader {
  readonly creation: UniformGroup;

  constructor() {
    const creation = new UniformGroup({
      uCreationProgress: { value: 1, type: 'f32' },
      uPoseBreath: { value: 0, type: 'f32' },
      uPosePhase: { value: 0, type: 'f32' },
      uRippleStrength: { value: 0, type: 'f32' },
      uRippleAge: { value: 0, type: 'f32' },
      uRippleOrigin: { value: [0, 0], type: 'vec2<f32>' },
      uPadding: { value: 0, type: 'f32' },
    });
    super({
      glProgram: GlProgram.from({ vertex: meshVertex, fragment: meshFragment, name: 'arithmetic-weave-mesh' }),
      gpuProgram: GpuProgram.from({
        vertex: { source: meshWgsl, entryPoint: 'mainVertex' },
        fragment: { source: meshWgsl, entryPoint: 'mainFragment' },
      }),
      resources: { creationUniforms: creation },
    });
    this.creation = creation;
  }

  setCreationProgress(progress: number) {
    const uniforms = this.creation.uniforms as { uCreationProgress: number; update: () => void };
    uniforms.uCreationProgress = Math.max(0, Math.min(1, progress));
    this.creation.update();
  }

  setBreath(breath: number, phase: number, ripple?: { x: number; y: number; age: number; strength: number }) {
    const uniforms = this.creation.uniforms as {
      uPoseBreath: number;
      uPosePhase: number;
      uRippleStrength: number;
      uRippleAge: number;
      uRippleOrigin: number[];
      update: () => void;
    };
    // The UI amplitude remains a bounded deformation amount. The traveling-wave
    // and ripple terms are computed in the shader without rebuilding meshes.
    uniforms.uPoseBreath = Math.max(0, Math.min(2, breath));
    uniforms.uPosePhase = phase;
    uniforms.uRippleStrength = ripple?.strength ?? 0;
    uniforms.uRippleAge = ripple?.age ?? 0;
    uniforms.uRippleOrigin[0] = ripple?.x ?? 0;
    uniforms.uRippleOrigin[1] = ripple?.y ?? 0;
    this.creation.update();
  }

  getPose() {
    const uniforms = this.creation.uniforms as { uPoseBreath: number; uPosePhase: number };
    return { rotation: 0, twist: uniforms.uPoseBreath, phase: uniforms.uPosePhase };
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
    setBuffer(geometry, 'aJoint', data.jointWeights);
    setBuffer(geometry, 'aJointDirection', data.jointDirections);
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
  const jointBuffer = new Buffer({ data: data.jointWeights, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST, shrinkToFit: false });
  const jointDirectionBuffer = new Buffer({ data: data.jointDirections, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST, shrinkToFit: false });
  const indexBuffer = new Buffer({ data: data.indices, usage: BufferUsage.INDEX | BufferUsage.COPY_DST, shrinkToFit: false });
  return new Geometry({
    attributes: {
      aPosition: { buffer: positionBuffer, format: 'float32x2' },
      aColor: { buffer: colorBuffer, format: 'float32x4' },
      aOrder: { buffer: orderBuffer, format: 'float32' },
      aJoint: { buffer: jointBuffer, format: 'float32' },
      aJointDirection: { buffer: jointDirectionBuffer, format: 'float32x2' },
    },
    indexBuffer,
    indexCount: data.indices.length,
  });
}
