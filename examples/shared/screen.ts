/**
 * A screen in the world: one node of a GLB, a mesh with texture coordinates,
 * drawn with a canvas as its picture. It is unlit, so that it reads by day and
 * by night. For gauges, maps and the like.
 */
import type { ViewState } from "../../src/contracts.ts";
import type { Scene } from "../../src/scene.ts";
import shader from "./screen.wgsl" with { type: "text" };

/** Floats per vertex: position and texture coordinates. */
const VERTEX = 5;

export interface GltfNode {
  name: string;
  mesh?: number;
  translation?: [number, number, number];
  rotation?: [number, number, number, number];
  extras?: Record<string, unknown>;
}

/**
 * The triangles of node `name` of a GLB, and all of the file's nodes, for what
 * else it says: where a seat or a camera is. The node may not be moved within
 * the model, and its positions and texture coordinates must be floats.
 */
export async function loadScreen(url: string, name: string): Promise<{ vertices: Float32Array<ArrayBuffer>; nodes: GltfNode[] }> {
  const file = await (await fetch(url)).arrayBuffer();
  const jsonLength = new DataView(file).getUint32(12, true);
  const gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 20, jsonLength)));
  const data = new DataView(file, 28 + jsonLength);
  const nodes: GltfNode[] = gltf.nodes;
  const primitive = gltf.meshes[nodes.find((node) => node.name === name)!.mesh!].primitives[0];

  const read = (index: number, size: number): number[][] => {
    const accessor = gltf.accessors[index];
    const view = gltf.bufferViews[accessor.bufferView];
    const bytes = accessor.componentType === 5123 ? 2 : 4;
    const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    return Array.from({ length: accessor.count }, (_, i) => Array.from({ length: size }, (_, c) => {
      const at = start + i * (view.byteStride ?? size * bytes) + c * bytes;
      if (accessor.componentType === 5126) return data.getFloat32(at, true);
      return bytes === 2 ? data.getUint16(at, true) : data.getUint32(at, true);
    }));
  };

  const positions = read(primitive.attributes.POSITION, 3);
  const uvs = read(primitive.attributes.TEXCOORD_0, 2);
  const indices = primitive.indices === undefined ? positions.map((_, i) => i) : read(primitive.indices, 1).map(([i]) => i);
  return { vertices: new Float32Array(indices.flatMap((i) => [...positions[i], ...uvs[i]])), nodes };
}

type Vec3 = readonly [number, number, number];

/** A screen placed in the world, once; `position` and `axes` are as `Model.draw` takes them. */
export interface Screen {
  /** True if the camera is within `range` metres and on the side that the screen faces, its +z. */
  seen(view: ViewState, position: Vec3, axes: readonly (readonly number[])[], range: number): boolean;
  /** Copies the canvas, which has the size given when the screen was made. */
  show(canvas: HTMLCanvasElement): void;
  draw(pass: GPURenderPassEncoder, view: ViewState, position: Vec3, axes: readonly (readonly number[])[]): void;
  /** True for a screen that the camera travels with, so that motion blur leaves it sharp. */
  ridesCamera: boolean;
  destroy(): void;
}

/** Makes the one pipeline; returns a function that makes screens. */
export function screens(scene: Scene): (vertices: Float32Array<ArrayBuffer>, width: number, height: number) => Screen {
  const { device } = scene;
  const layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: {} },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: {} },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
    ],
  });
  const module = device.createShaderModule({ label: "screen", code: `${scene.frame.wgsl}\n${scene.lighting.wgsl}\n${shader}` });
  const vertex: GPUVertexState = {
    module,
    entryPoint: "vs",
    buffers: [{
      arrayStride: VERTEX * 4,
      attributes: [
        { shaderLocation: 0, offset: 0, format: "float32x3" },
        { shaderLocation: 1, offset: 12, format: "float32x2" },
      ],
    }],
  };
  const primitive: GPUPrimitiveState = { topology: "triangle-list", cullMode: "none" };
  const depthStencil: GPUDepthStencilState = { format: scene.depthFormat, depthWriteEnabled: true, depthCompare: "greater" };
  const pipeline = device.createRenderPipeline({
    label: "screen",
    layout: device.createPipelineLayout({ bindGroupLayouts: [scene.frame.layout, layout, scene.lighting.layout] }),
    vertex,
    fragment: { module, entryPoint: "fs", targets: [{ format: scene.colorFormat }] },
    primitive,
    depthStencil,
    multisample: { count: scene.sampleCount },
  });
  const depthPipeline = device.createRenderPipeline({
    label: "screen depth",
    layout: device.createPipelineLayout({ bindGroupLayouts: [scene.frame.layout, layout] }),
    vertex,
    primitive,
    depthStencil,
  });
  // Screens that ride with the camera and were drawn this frame.
  const riders = new Set<(pass: GPURenderPassEncoder) => void>();
  scene.add(() => riders.clear(), { ridesCamera: (pass) => riders.forEach((draw) => draw(pass)) });
  const sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });

  return (vertices, width, height) => {
    const buffer = device.createBuffer({ size: vertices.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(buffer, 0, vertices);
    const uniform = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const texture = device.createTexture({
      size: [width, height],
      format: "rgba8unorm-srgb",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    const bindGroup = device.createBindGroup({
      layout,
      entries: [
        { binding: 0, resource: { buffer: uniform } },
        { binding: 1, resource: texture.createView() },
        { binding: 2, resource: sampler },
      ],
    });
    const matrix = new Float32Array(16);
    const mesh = (pass: GPURenderPassEncoder): void => {
      pass.setBindGroup(1, bindGroup);
      pass.setVertexBuffer(0, buffer);
      pass.draw(vertices.length / VERTEX);
    };
    const depth = (pass: GPURenderPassEncoder): void => {
      pass.setPipeline(depthPipeline);
      mesh(pass);
    };
    return {
      ridesCamera: false,
      seen(view, position, axes, range) {
        const toCamera = view.surfacePos.map((c, i) => c - position[i]);
        // Along the model's z, the camera is beyond the screen's first corner.
        const before = toCamera[0] * axes[2][0] + toCamera[1] * axes[2][1] + toCamera[2] * axes[2][2] > vertices[2];
        return before && Math.hypot(...toCamera) < range;
      },
      show(canvas) {
        device.queue.copyExternalImageToTexture({ source: canvas }, { texture }, [width, height]);
      },
      draw(pass, view, position, axes) {
        for (let column = 0; column < 3; column++) matrix.set(axes[column], 4 * column);
        // Subtract the camera here, in 64 bits: planet coordinates do not fit in 32.
        for (let c = 0; c < 3; c++) matrix[12 + c] = position[c] - view.surfacePos[c];
        matrix[15] = 1;
        device.queue.writeBuffer(uniform, 0, matrix);
        if (this.ridesCamera) riders.add(depth);
        pass.setPipeline(pipeline);
        pass.setBindGroup(2, scene.lighting.bindGroup);
        mesh(pass);
      },
      destroy() {
        buffer.destroy();
        uniform.destroy();
        texture.destroy();
      },
    };
  };
}
