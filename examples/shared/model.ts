/** Reads a GLB of plain-colour meshes and draws it with the engine's light. */
import type { ViewState } from "../../src/contracts.ts";
import type { Scene } from "../../src/scene.ts";
import shader from "./model.wgsl" with { type: "text" };
import paint from "./paint.wgsl" with { type: "text" };

/** Floats per vertex: position, normal, colour, roughness, metallic. */
export const VERTEX = 11;

/** A named node: indexed triangles of `VERTEX` floats a vertex. A zero normal means flat faces. */
export interface Part {
  name: string;
  /** The node's translation in the model: its vertices are about this point. */
  pivot?: Vec3;
  vertices: number[];
  indices: number[];
}

type Vec3 = readonly [number, number, number];

/** How much brighter than white a lamp is. */
export const GLOW = 6;

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/**
 * The nodes of a GLB without textures, node rotations or scales. Indices and
 * normals may be left out, as glTF allows. What a node has of a material named
 * in `apart` is a part of its own, under the material's name, so that it can be
 * lit with `glow`.
 */
export async function loadGlb(url: string, apart: readonly string[] = []): Promise<Part[]> {
  const file = await (await fetch(url)).arrayBuffer();
  // A 12 byte header, then a JSON chunk and a binary chunk, each behind its length and type.
  const jsonLength = new DataView(file).getUint32(12, true);
  const gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 20, jsonLength)));
  const binary = 28 + jsonLength;

  const read = (index: number): number[][] => {
    const accessor = gltf.accessors[index];
    const view = gltf.bufferViews[accessor.bufferView];
    const size = accessor.type === "VEC3" ? 3 : 1;
    const [bytes, get] = ({
      5121: [1, DataView.prototype.getUint8],
      5123: [2, DataView.prototype.getUint16],
      5125: [4, DataView.prototype.getUint32],
      5126: [4, DataView.prototype.getFloat32],
    } as const)[accessor.componentType as 5121 | 5123 | 5125 | 5126];
    const data = new DataView(file, binary + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0));
    const stride = view.byteStride ?? size * bytes;
    return Array.from({ length: accessor.count }, (_, i) =>
      Array.from({ length: size }, (_, c) => get.call(data, i * stride + c * bytes, true)));
  };

  // Cameras and empty nodes have nothing to draw.
  return gltf.nodes.filter((node: { mesh?: number }) => node.mesh !== undefined).flatMap((node: { name: string; mesh: number; translation?: Vec3 }) => {
    const parts = new Map<string, Part>();
    for (const primitive of gltf.meshes[node.mesh].primitives) {
      // Glass is left out, so that one can see through it.
      if (gltf.materials[primitive.material].alphaMode === "BLEND") continue;
      const { name: materialName } = gltf.materials[primitive.material];
      const name = apart.includes(materialName) ? materialName : node.name;
      let part = parts.get(name);
      if (!part) parts.set(name, (part = { name, pivot: node.translation ?? [0, 0, 0], vertices: [], indices: [] }));
      const material = gltf.materials[primitive.material].pbrMetallicRoughness;
      const colour = material.baseColorFactor?.slice(0, 3) ?? [1, 1, 1];
      const positions = read(primitive.attributes.POSITION);
      const normals = primitive.attributes.NORMAL === undefined ? null : read(primitive.attributes.NORMAL);
      const first = part.vertices.length / VERTEX;
      positions.forEach((p, i) =>
        part.vertices.push(...p, ...(normals?.[i] ?? [0, 0, 0]), ...colour, material.roughnessFactor, material.metallicFactor));
      const indices = primitive.indices === undefined ? positions.map((_, i) => i) : read(primitive.indices).map(([i]) => i);
      for (const i of indices) part.indices.push(first + i);
    }
    return [...parts.values()];
  });
}

interface Mesh {
  readonly name: string;
  readonly vertices: GPUBuffer;
  readonly indices: GPUBuffer;
  readonly count: number;
  /** The node's own transform within the model, and its glow. */
  readonly node: GPUBuffer;
  readonly bindGroup: GPUBindGroup;
}

/** Parts placed in the world, once. Make a model for each thing that is drawn. */
export class Model {
  /** Names of nodes that are not drawn. */
  readonly hidden = new Set<string>();
  private readonly matrix = new Float32Array(16);
  /** True for what the camera travels with, so that motion blur leaves it sharp. */
  ridesCamera = false;

  constructor(
    private readonly device: GPUDevice,
    private readonly scene: Scene,
    private readonly pipeline: GPURenderPipeline,
    private readonly depthPipeline: GPURenderPipeline,
    private readonly riders: Set<Model>,
    private readonly uniform: GPUBuffer,
    private readonly meshes: readonly Mesh[],
  ) {}

  /**
   * Moves a node within the model, as a propeller turns: a column-major 4×4
   * affine matrix in model space, which takes the place of the node's
   * translation. It stays until set again.
   */
  move(name: string, matrix: Float32Array<ArrayBuffer>): void {
    for (const mesh of this.meshes) if (mesh.name === name) this.device.queue.writeBuffer(mesh.node, 0, matrix);
  }

  /** Lights a node up in a linear colour, as a lamp, or puts it out. It lights nothing around it. */
  glow(name: string, colour: readonly number[] | null): void {
    const light = new Float32Array(colour?.map((c) => GLOW * c) ?? [0, 0, 0]);
    for (const mesh of this.meshes) if (mesh.name === name) this.device.queue.writeBuffer(mesh.node, 64, light);
  }

  /** `position` is the model's origin and `axes` its x, y and z, all in surface axes. */
  draw(pass: GPURenderPassEncoder, view: ViewState, position: Vec3, axes: readonly (readonly number[])[]): void {
    const m = this.matrix;
    for (let column = 0; column < 3; column++) m.set(axes[column], 4 * column);
    // Planet coordinates do not fit in 32 bits: subtract the camera here, in 64.
    for (let c = 0; c < 3; c++) m[12 + c] = position[c] - view.surfacePos[c];
    m[15] = 1;
    this.device.queue.writeBuffer(this.uniform, 0, m);
    if (this.ridesCamera) this.riders.add(this);
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(2, this.scene.lighting.bindGroup);
    this.meshDraws(pass);
  }

  /** The depth of it, where `draw` last placed it. */
  drawDepth(pass: GPURenderPassEncoder): void {
    pass.setPipeline(this.depthPipeline);
    this.meshDraws(pass);
  }

  private meshDraws(pass: GPURenderPassEncoder): void {
    for (const mesh of this.meshes) {
      if (this.hidden.has(mesh.name)) continue;
      pass.setBindGroup(1, mesh.bindGroup);
      pass.setVertexBuffer(0, mesh.vertices);
      pass.setIndexBuffer(mesh.indices, "uint32");
      pass.drawIndexed(mesh.count);
    }
  }
}

/** Makes the one pipeline; returns a function that turns parts into a model. */
export function painter(scene: Scene): (parts: Part[]) => Model {
  const { device } = scene;
  const layout = device.createBindGroupLayout({
    entries: [GPUShaderStage.VERTEX, GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT].map((visibility, binding) => ({ binding, visibility, buffer: {} })),
  });
  const module = device.createShaderModule({ label: "model", code: `${scene.frame.wgsl}\n${scene.lighting.wgsl}\n${paint}\n${shader}` });
  const vertex: GPUVertexState = {
    module,
    entryPoint: "vs",
    buffers: [{
      arrayStride: VERTEX * 4,
      attributes: [
        { shaderLocation: 0, offset: 0, format: "float32x3" },
        { shaderLocation: 1, offset: 12, format: "float32x3" },
        { shaderLocation: 2, offset: 24, format: "float32x3" },
        { shaderLocation: 3, offset: 36, format: "float32x2" },
      ],
    }],
  };
  const primitive: GPUPrimitiveState = { topology: "triangle-list", cullMode: "none" };
  const depthStencil: GPUDepthStencilState = { format: scene.depthFormat, depthWriteEnabled: true, depthCompare: "greater" };
  const pipeline = device.createRenderPipeline({
    label: "model",
    layout: device.createPipelineLayout({ bindGroupLayouts: [scene.frame.layout, layout, scene.lighting.layout] }),
    vertex,
    fragment: { module, entryPoint: "fs", targets: [{ format: scene.colorFormat }] },
    primitive,
    depthStencil,
    multisample: { count: scene.sampleCount },
  });
  const depthPipeline = device.createRenderPipeline({
    label: "model depth",
    layout: device.createPipelineLayout({ bindGroupLayouts: [scene.frame.layout, layout] }),
    vertex,
    primitive,
    depthStencil,
  });
  // Models that ride with the camera and were drawn this frame.
  const riders = new Set<Model>();
  scene.add(() => riders.clear(), {
    ridesCamera: (pass) => riders.forEach((model) => model.drawDepth(pass)),
  });

  const upload = (data: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>, usage: number): GPUBuffer => {
    const buffer = device.createBuffer({ size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  };

  return (parts) => {
    const uniform = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    return new Model(device, scene, pipeline, depthPipeline, riders, uniform, parts.map((part) => {
      // At rest, where the model has it.
      const rest = new Float32Array(20);
      rest.set(IDENTITY);
      rest.set(part.pivot ?? [0, 0, 0], 12);
      const node = upload(rest, GPUBufferUsage.UNIFORM);
      return {
        name: part.name,
        vertices: upload(new Float32Array(part.vertices), GPUBufferUsage.VERTEX),
        indices: upload(new Uint32Array(part.indices), GPUBufferUsage.INDEX),
        count: part.indices.length,
        node,
        bindGroup: device.createBindGroup({
          layout,
          entries: [{ binding: 0, resource: { buffer: uniform } }, { binding: 1, resource: { buffer: node } }],
        }),
      };
    }));
  };
}
