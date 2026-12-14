import { Buffer, BufferUsage, Geometry, GlProgram, GpuProgram, Mesh, Shader, UniformGroup } from 'pixi.js';
import { rectangleMeshData, type MeshData } from './mesh-geometry';

export const meshNetworkNodeCount = 25;
export type MeshNetworkPose = {
  origins: Float32Array;
  offsets: Float32Array;
  count: number;
  radius: number;
};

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
uniform float uMeshRadius;
uniform int uMeshActiveNodes;
uniform vec4 uMeshOrigins[25];
uniform vec4 uMeshOffsets[25];

vec2 worldToLocalVector(vec2 worldVector) {
  mat3 model = uWorldTransformMatrix * uTransformMatrix;
  vec2 xAxis = model[0].xy;
  vec2 yAxis = model[1].xy;
  float xScale = max(length(xAxis), 0.000001);
  float yScale = max(length(yAxis), 0.000001);
  return vec2(dot(worldVector, xAxis / xScale), dot(worldVector, yAxis / yScale)) / xScale;
}

void main() {
  // Compute the undeformed world position first. A diagonal traveling wave in
  // this space moves through the artwork instead of pulsing every joint at
  // once. Click ripples and mesh-network handles are also centered there.
  vec2 worldPosition = (uWorldTransformMatrix * uTransformMatrix * vec3(aPosition, 1.0)).xy;
  float travelingWave = sin(uPosePhase - dot(worldPosition, vec2(0.006, 0.0024)));
  float rippleDistance = distance(worldPosition, uRippleOrigin);
  float clickWave = sin(rippleDistance * 0.035 - uRippleAge * 8.0);
  float clickEnvelope = exp(-uRippleAge * 1.15) * exp(-rippleDistance * 0.0011);

  // Each dragged network node contributes a persistent, radially fading
  // displacement. The offsets are in world pixels, so this conversion keeps
  // deformation correct through per-layer rotation and GPU camera scaling.
  vec2 networkDisplacement = vec2(0.0);
  for (int node = 0; node < 25; node++) {
    if (node >= uMeshActiveNodes) break;
    vec2 offset = uMeshOffsets[node].xy;
    if (dot(offset, offset) == 0.0) continue;
    float nodeDistance = distance(worldPosition, uMeshOrigins[node].xy);
    float falloff = 1.0 - smoothstep(0.0, max(uMeshRadius, 1.0), nodeDistance);
    networkDisplacement += worldToLocalVector(offset * falloff);
  }
  float networkLength = length(networkDisplacement);
  if (networkLength > 0.24) networkDisplacement *= 0.24 / networkLength;

  vec2 radialLocal = worldToLocalVector(worldPosition - uRippleOrigin);
  float radialLength = length(radialLocal);
  vec2 rippleDirection = radialLength > 0.00001 ? radialLocal / radialLength : aJointDirection;
  vec2 clickDisplacement = rippleDirection
    * uRippleStrength * 0.014 * clickWave * clickEnvelope;
  float breathingDisplacement = clamp(uPoseBreath * 0.010 * travelingWave, -0.040, 0.040);

  vec2 position = aPosition + networkDisplacement + clickDisplacement
    + aJointDirection * breathingDisplacement * aJoint;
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
  uMeshRadius: f32,
  uMeshActiveNodes: i32,
  uPadding: f32,
  uMeshOrigins: array<vec4<f32>, 25>,
  uMeshOffsets: array<vec4<f32>, 25>,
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

fn worldToLocalVector(worldVector: vec2<f32>) -> vec2<f32> {
  let model = globalUniforms.uWorldTransformMatrix * localUniforms.uTransformMatrix;
  let xAxis = model[0].xy;
  let yAxis = model[1].xy;
  let xScale = max(length(xAxis), 0.000001);
  let yScale = max(length(yAxis), 0.000001);
  return vec2<f32>(dot(worldVector, xAxis / xScale), dot(worldVector, yAxis / yScale)) / xScale;
}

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

  var networkDisplacement = vec2<f32>(0.0, 0.0);
  for (var node: i32 = 0; node < creationUniforms.uMeshActiveNodes; node = node + 1) {
    let offset = creationUniforms.uMeshOffsets[node].xy;
    if (dot(offset, offset) == 0.0) { continue; }
    let nodeDistance = distance(worldPosition, creationUniforms.uMeshOrigins[node].xy);
    let falloff = 1.0 - smoothstep(0.0, max(creationUniforms.uMeshRadius, 1.0), nodeDistance);
    networkDisplacement = networkDisplacement + worldToLocalVector(offset * falloff);
  }
  let networkLength = length(networkDisplacement);
  if (networkLength > 0.24) {
    networkDisplacement = networkDisplacement * (0.24 / networkLength);
  }

  let radialLocal = worldToLocalVector(worldPosition - creationUniforms.uRippleOrigin);
  let radialLength = length(radialLocal);
  let rippleDirection = select(input.aJointDirection, radialLocal / radialLength, radialLength > 0.00001);
  let clickDisplacement = rippleDirection
    * creationUniforms.uRippleStrength * 0.014 * clickWave * clickEnvelope;
  let breathingDisplacement = clamp(
    creationUniforms.uPoseBreath * 0.010 * travelingWave,
    -0.040,
    0.040
  );
  let position = input.aPosition + networkDisplacement + clickDisplacement
    + input.aJointDirection * breathingDisplacement * input.aJoint;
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
      uMeshRadius: { value: 180, type: 'f32' },
      uMeshActiveNodes: { value: 0, type: 'i32' },
      uPadding: { value: 0, type: 'f32' },
      uMeshOrigins: { value: new Float32Array(meshNetworkNodeCount * 4), type: 'vec4<f32>', size: meshNetworkNodeCount },
      uMeshOffsets: { value: new Float32Array(meshNetworkNodeCount * 4), type: 'vec4<f32>', size: meshNetworkNodeCount },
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

  setBreath(breath: number, phase: number, ripple?: { x: number; y: number; age: number; strength: number },
             mesh?: MeshNetworkPose) {
    const uniforms = this.creation.uniforms as {
      uPoseBreath: number;
      uPosePhase: number;
      uRippleStrength: number;
      uRippleAge: number;
      uRippleOrigin: number[];
      uMeshRadius: number;
      uMeshActiveNodes: number;
      uMeshOrigins: Float32Array;
      uMeshOffsets: Float32Array;
      update: () => void;
    };
    // The UI amplitude remains a bounded deformation amount. The traveling-wave,
    // ripple, and network terms are computed in the shader without rebuilding meshes.
    uniforms.uPoseBreath = Math.max(0, Math.min(2, breath));
    uniforms.uPosePhase = phase;
    uniforms.uRippleStrength = ripple?.strength ?? 0;
    uniforms.uRippleAge = ripple?.age ?? 0;
    uniforms.uRippleOrigin[0] = ripple?.x ?? 0;
    uniforms.uRippleOrigin[1] = ripple?.y ?? 0;
    if (mesh) {
      uniforms.uMeshRadius = Math.max(40, Math.min(480, mesh.radius));
      uniforms.uMeshActiveNodes = Math.max(0, Math.min(meshNetworkNodeCount, Math.round(mesh.count)));
      uniforms.uMeshOrigins.set(mesh.origins);
      uniforms.uMeshOffsets.set(mesh.offsets);
    }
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
