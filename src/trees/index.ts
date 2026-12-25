/**
 * Tree models and their depth views. `createTrees` builds the close-up meshes,
 * bakes the views on the GPU and returns what a pipeline needs to draw distant
 * trees with the `tree_` functions of tree.wgsl.
 */
import type { Vec3 } from "../contracts.ts";
import type { Mesh } from "../plants/meshes.ts";
import bakeWgsl from "./bake.wgsl" with { type: "text" };
import { treeTriangles, uploadMeshes, type Triangle } from "./meshes.ts";
import treeSource from "./tree.wgsl" with { type: "text" };

export { BROADLEAF, CONIFER, TREE_VERTEX_STRIDE } from "./meshes.ts";

const SPECIES = 2;
const GRID = 8;
const VIEWS = GRID * GRID;
const SIZE = 128;
const MIPS = 8;
/** Matches tree.wgsl. */
const BELOW = (20 * Math.PI) / 180;
const DATA_FLOATS = (SPECIES + 2 * VIEWS + SPECIES * VIEWS) * 4;

export interface Trees {
  /** Close-up meshes, indexed by species, in the vertex layout of uploadMeshes (uint16 indices). */
  readonly vertices: GPUBuffer;
  readonly indices: GPUBuffer;
  readonly meshes: readonly Mesh[];
  /** rgba8unorm, 64 layers per species: nearest depth, farthest depth, sky seen, each times a = opacity. */
  readonly views: GPUTexture;
  /** tree_Data of tree.wgsl. */
  readonly data: GPUBuffer;
  /** Per species: height of the model's top at scale 1, in metres. */
  readonly height: readonly number[];
  /** The tree_ declarations, with their three bindings at `group`, `first` to `first + 2`. */
  wgsl(group: number, first: number): string;
  layoutEntries(first: number): GPUBindGroupLayoutEntry[];
  bindEntries(first: number): GPUBindGroupEntry[];
}

/** Unit direction towards the eye of the view at grid point (i, j). */
function viewDirection(i: number, j: number): Vec3 {
  const u = (2 * i) / (GRID - 1) - 1, v = (2 * j) / (GRID - 1) - 1;
  const x = (u + v) / 2, z = (u - v) / 2;
  const y = Math.max(1 - Math.abs(x) - Math.abs(z), 0);
  const flat = Math.hypot(x, z);
  const elevation = Math.atan2(y, flat) * ((Math.PI / 2 + BELOW) / (Math.PI / 2)) - BELOW;
  const c = Math.cos(elevation) / (flat || 1);
  return [x * c, Math.sin(elevation), z * c];
}

/** Share of the upper sky seen from points inside a tree, from its leaf area on a grid. */
function occlusionField(soup: readonly Triangle[], centerY: number, radius: number): (p: Vec3) => number {
  const n = 32, cell = (2 * radius) / n;
  const density = new Float32Array(n * n * n);
  const seen = new Float32Array(n * n * n).fill(-1);
  const index = (x: number, y: number, z: number): number => {
    const i = Math.floor((x + radius) / cell), j = Math.floor((y - centerY + radius) / cell), k = Math.floor((z + radius) / cell);
    return i < 0 || j < 0 || k < 0 || i >= n || j >= n || k >= n ? -1 : i + n * (j + n * k);
  };
  for (const { points: [a, b, c] } of soup) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const area = 0.5 * Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
    const at = index((a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3);
    // Randomly turned leaves cover half their area in any direction.
    if (at >= 0) density[at] += (0.5 * area) / cell ** 3;
  }
  const rays: Vec3[] = [];
  for (let i = 0; i < 10; i++) {
    const up = Math.sqrt(1 - (i + 0.5) / 10), flat = Math.sqrt(1 - up * up), angle = i * 2.39996;
    rays.push([Math.cos(angle) * flat * cell, up * cell, Math.sin(angle) * flat * cell]);
  }
  return ([x, y, z]) => {
    const at = index(x, y, z);
    if (at < 0) return 1;
    if (seen[at] < 0) {
      let sum = 0;
      for (const [dx, dy, dz] of rays) {
        let depth = 0;
        for (let s = 1, next = index(x + dx, y + dy, z + dz); next >= 0; s++, next = index(x + dx * s, y + dy * s, z + dz * s)) {
          depth += density[next] * cell;
        }
        sum += Math.exp(-depth);
      }
      seen[at] = sum / rays.length;
    }
    return seen[at];
  };
}

/** Deterministic for a seed. The bake is submitted before this returns. */
export function createTrees(device: GPUDevice, seed = 1): Trees {
  const views = device.createTexture({
    label: "tree views",
    size: [SIZE, SIZE, VIEWS * SPECIES],
    format: "rgba8unorm",
    mipLevelCount: MIPS,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
  });
  const sampler = device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear" });
  const data = device.createBuffer({ label: "tree data", size: DATA_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const table = new Float32Array(DATA_FLOATS);
  const basisAt = SPECIES * 4, extentsAt = basisAt + VIEWS * 8;

  const axes: { right: Vec3; up: Vec3; toEye: Vec3 }[] = [];
  const viewData = new Float32Array(VIEWS * 12);
  for (let view = 0; view < VIEWS; view++) {
    const toEye = viewDirection(view % GRID, Math.floor(view / GRID));
    const flat = Math.hypot(toEye[0], toEye[2]);
    const right: Vec3 = [toEye[2] / flat, 0, -toEye[0] / flat];
    const up: Vec3 = [toEye[1] * right[2], toEye[2] * right[0] - toEye[0] * right[2], -toEye[1] * right[0]];
    axes.push({ right, up, toEye });
    viewData.set(right, view * 12);
    viewData.set(up, view * 12 + 4);
    viewData.set(toEye, view * 12 + 8);
    table.set(right, basisAt + view * 8);
    table.set(toEye, basisAt + view * 8 + 4);
  }

  const bake = device.createShaderModule({ label: "tree bake", code: bakeWgsl });
  const depthPipeline = (compare: GPUCompareFunction): GPURenderPipeline =>
    device.createRenderPipeline({
      layout: "auto",
      vertex: { module: bake, entryPoint: "vs", buffers: [{ arrayStride: 16, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x4" }] }] },
      fragment: { module: bake, entryPoint: "fs", targets: [{ format: "rgba8unorm" }] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: compare },
    });
  const passes = [
    { pipeline: depthPipeline("less"), clear: 1 },
    { pipeline: depthPipeline("greater"), clear: 0 },
  ];
  const resolve = device.createComputePipeline({ layout: "auto", compute: { module: bake, entryPoint: "resolve" } });
  const mip = device.createComputePipeline({ layout: "auto", compute: { module: bake, entryPoint: "mip" } });

  const atlasSize = SIZE * GRID * 2;
  const target = (format: GPUTextureFormat): GPUTexture =>
    device.createTexture({ size: [atlasSize, atlasSize], format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
  const near = target("rgba8unorm"), far = target("rgba8unorm"), depth = target("depth32float");
  const uniform = (values: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>): GPUBuffer => {
    const buffer = device.createBuffer({ size: values.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(buffer, 0, values);
    return buffer;
  };
  const viewBuffer = uniform(viewData);
  const temporary = [viewBuffer];

  const encoder = device.createCommandEncoder({ label: "tree bake" });
  const closeUps: Triangle[][] = [];
  const occlusion: ((p: Vec3) => number)[] = [];
  const height: number[] = [];
  for (let species = 0; species < SPECIES; species++) {
    const soup = treeTriangles(species, true, seed);
    let low = 0, top = 0;
    for (const { points } of soup) {
      for (const p of points) {
        low = Math.min(low, p[1]);
        top = Math.max(top, p[1]);
      }
    }
    // The buried foot of the trunk needs no texels.
    low = Math.max(low, -0.2);
    const centerY = (low + top) / 2;
    let radius = 0;
    for (const { points } of soup) {
      for (const p of points) radius = Math.max(radius, Math.hypot(p[0], Math.max(p[1], low) - centerY, p[2]));
    }
    radius *= 1.02;
    table.set([centerY, radius, top, 0], species * 4);
    height.push(top);

    const sky = occlusionField(soup, centerY, radius);
    occlusion.push(sky);
    closeUps.push(treeTriangles(species, false, seed));

    const corners = new Float32Array(soup.length * 12);
    let at = 0;
    for (const { points } of soup) {
      for (const p of points) {
        corners.set(p, at);
        corners[at + 3] = sky(p);
        at += 4;
      }
    }

    // Corners thinned to one per 10 cm, which is within a texel.
    const sparse = new Map<number, number>();
    for (let v = 0; v < corners.length; v += 4) {
      sparse.set(Math.round(corners[v] * 10) + 1024 * (Math.round(corners[v + 1] * 10) + 1024 * Math.round(corners[v + 2] * 10)), v);
    }
    const outline = [...sparse.values()];
    // How far the tree reaches in each view, one texel wider for filtering.
    for (let view = 0; view < VIEWS; view++) {
      const { right, up } = axes[view];
      let minX = 0, maxX = 0, minY = 0, maxY = 0;
      for (const v of outline) {
        const px = corners[v], py = Math.max(corners[v + 1], low) - centerY, pz = corners[v + 2];
        const x = px * right[0] + pz * right[2];
        const y = px * up[0] + py * up[1] + pz * up[2];
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
      const margin = 2 / SIZE;
      table.set(
        [maxX / radius + margin, maxY / radius + margin, -minX / radius + margin, -minY / radius + margin],
        extentsAt + (species * VIEWS + view) * 4,
      );
    }

    const vertices = device.createBuffer({ size: corners.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(vertices, 0, corners);
    const boundsBuffer = uniform(new Float32Array([0, centerY, 0, radius]));
    temporary.push(vertices, boundsBuffer);

    passes.forEach(({ pipeline, clear }, i) => {
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: (i === 0 ? near : far).createView(), loadOp: "clear", storeOp: "store" }],
        depthStencilAttachment: { view: depth.createView(), depthClearValue: clear, depthLoadOp: "clear", depthStoreOp: "discard" },
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: viewBuffer } }, { binding: 1, resource: { buffer: boundsBuffer } }],
      }));
      pass.setVertexBuffer(0, vertices);
      for (let view = 0; view < VIEWS; view++) {
        pass.setViewport((view % GRID) * SIZE * 2, Math.floor(view / GRID) * SIZE * 2, SIZE * 2, SIZE * 2, 0, 1);
        pass.draw(corners.length / 4, 1, 0, view);
      }
      pass.end();
    });

    const firstLayer = uniform(new Uint32Array([species * VIEWS, 0, 0, 0]));
    temporary.push(firstLayer);
    const pass = encoder.beginComputePass();
    pass.setPipeline(resolve);
    pass.setBindGroup(0, device.createBindGroup({
      layout: resolve.getBindGroupLayout(0),
      entries: [
        { binding: 2, resource: near.createView() },
        { binding: 3, resource: far.createView() },
        { binding: 4, resource: views.createView({ dimension: "2d-array", baseMipLevel: 0, mipLevelCount: 1 }) },
        { binding: 5, resource: { buffer: firstLayer } },
      ],
    }));
    pass.dispatchWorkgroups(SIZE / 8, SIZE / 8, VIEWS);
    pass.end();
  }

  const mips = encoder.beginComputePass();
  mips.setPipeline(mip);
  for (let level = 1; level < MIPS; level++) {
    mips.setBindGroup(0, device.createBindGroup({
      layout: mip.getBindGroupLayout(0),
      entries: [
        { binding: 4, resource: views.createView({ dimension: "2d-array", baseMipLevel: level, mipLevelCount: 1 }) },
        { binding: 6, resource: views.createView({ dimension: "2d-array", baseMipLevel: level - 1, mipLevelCount: 1 }) },
      ],
    }));
    const groups = Math.ceil((SIZE >> level) / 8);
    mips.dispatchWorkgroups(groups, groups, VIEWS * SPECIES);
  }
  mips.end();
  device.queue.submit([encoder.finish()]);
  device.queue.writeBuffer(data, 0, table);
  // Destroying after submit is safe: the queued work keeps what it uses.
  for (const texture of [near, far, depth]) texture.destroy();
  for (const buffer of temporary) buffer.destroy();

  const visibility = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
  return {
    ...uploadMeshes(device, closeUps, occlusion),
    views,
    data,
    height,
    wgsl: (group, first) =>
      treeSource
        .replaceAll("tree_GROUP", `${group}`)
        .replace("tree_FIRST_1", `${first + 1}`)
        .replace("tree_FIRST_2", `${first + 2}`)
        .replace("tree_FIRST", `${first}`),
    layoutEntries: (first) => [
      { binding: first, visibility, texture: { viewDimension: "2d-array" } },
      { binding: first + 1, visibility, sampler: {} },
      { binding: first + 2, visibility, buffer: { type: "uniform" } },
    ],
    bindEntries: (first) => [
      { binding: first, resource: views.createView({ dimension: "2d-array" }) },
      { binding: first + 1, resource: sampler },
      { binding: first + 2, resource: { buffer: data } },
    ],
  };
}
