/**
 * The debug HUD's wireframe views. A kind of thing shown as wireframe is drawn
 * with the edges of its triangles as lines, in a colour of its own: a pipeline
 * of line topology over indices made from the triangles'. Nothing is made until
 * a kind is first switched on. Shadows are cast as ever.
 */
import { HDR_FORMAT } from "./contracts.ts";
import { element } from "./shell/dom.ts";
import { switchRow } from "./studio/controls.ts";

const KINDS = {
  terrain: { label: "Terrain", colour: [0.35, 0.9, 0.3] },
  plants: { label: "Trees and plants", colour: [1, 0.75, 0.15] },
  vectors: { label: "Roads and rivers", colour: [1, 0.3, 0.2] },
  water: { label: "Ocean and lakes", colour: [0.15, 0.6, 1] },
  towns: { label: "Towns", colour: [0.9, 0.35, 1] },
} as const;

export type WireKind = keyof typeof KINDS;

/** For a wireframe shader of one's own. */
export const WIRE_COLOURS = { terrain: KINDS.terrain.colour, water: KINDS.water.colour };

/** What is shown as wireframe. */
export const wire: Record<WireKind, boolean> = { terrain: false, plants: false, vectors: false, water: false, towns: false };

const blend = { r: 1, g: 1, b: 1, a: 1 };

/** The lines are as bright on screen whatever the exposure; call for each pass that may draw them. */
export function wireExposure(pass: GPURenderPassEncoder, exposure: number): void {
  if (!wire.terrain && !wire.plants && !wire.vectors && !wire.water && !wire.towns) return;
  blend.r = blend.g = blend.b = 1 / exposure;
  pass.setBlendConstant(blend);
}

export function wireSwitches(parent: HTMLElement): void {
  const group = element(parent, "fieldset", "rows");
  element(group, "legend", "h-label", "Wireframe");
  for (const kind in KINDS) switchRow(group, KINDS[kind as WireKind].label, (on) => (wire[kind as WireKind] = on));
}

const FLAT = `override R: f32; override G: f32; override B: f32;
@fragment fn wire_fs() -> @location(0) vec4f { return vec4f(R, G, B, 1.0); }`;

/**
 * The line form of a pipeline of triangles. Its fragments take the colour of
 * `kind`, or are those of `fragment`. A strip's lines are its zigzag only.
 */
export function wirePipeline(
  device: GPUDevice,
  descriptor: GPURenderPipelineDescriptor,
  kind: WireKind,
  fragment?: { module: GPUShaderModule; entryPoint: string; constants?: Record<string, number> },
): GPURenderPipeline {
  const [R, G, B] = KINDS[kind].colour;
  const shade = fragment ?? { module: device.createShaderModule({ label: "wireframe", code: FLAT }), entryPoint: "wire_fs", constants: { R, G, B } };
  return device.createRenderPipeline({
    ...descriptor,
    label: `${kind} wireframe`,
    fragment: {
      ...shade,
      targets: [{
        format: HDR_FORMAT,
        blend: { color: { srcFactor: "constant", dstFactor: "zero" }, alpha: { srcFactor: "one", dstFactor: "zero" } },
      }],
    },
    primitive: { topology: descriptor.primitive?.topology === "triangle-strip" ? "line-strip" : "line-list" },
    depthStencil: { ...descriptor.depthStencil!, depthWriteEnabled: true, depthCompare: "greater" },
  });
}

const EDGES = `override SHORT: bool;
@group(0) @binding(0) var<storage, read> triangles: array<u32>;
@group(0) @binding(1) var<storage, read_write> lines: array<u32>;
fn index(i: u32) -> u32 {
  if (SHORT) { return (triangles[i / 2u] >> (16u * (i % 2u))) & 0xffffu; }
  return triangles[i];
}
@compute @workgroup_size(64)
fn edges(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let t = id.x + id.y * groups.x * 64u;
  if (6u * t >= arrayLength(&lines)) { return; }
  let a = index(3u * t);
  let b = index(3u * t + 1u);
  let c = index(3u * t + 2u);
  let at = 6u * t;
  lines[at] = a; lines[at + 1u] = b;
  lines[at + 2u] = b; lines[at + 3u] = c;
  lines[at + 4u] = c; lines[at + 5u] = a;
}`;

/** Workgroups in a row of a dispatch. */
const ROW = 1024;

const converted = new WeakMap<GPUBuffer, GPUBuffer>();

/**
 * The edges of a list of triangles' indices, as uint32 indices of a list of
 * lines, twice as many. The source needs the storage usage and must not change
 * after; the lines go when it is destroyed.
 */
export function lineIndices(device: GPUDevice, indices: GPUBuffer, format: GPUIndexFormat): GPUBuffer {
  let lines = converted.get(indices);
  if (lines) return lines;
  const short = format === "uint16";
  const triangles = Math.floor(indices.size / (short ? 6 : 12));
  lines = device.createBuffer({ label: "wireframe indices", size: triangles * 24, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDEX });
  const pipeline = device.createComputePipeline({
    label: "wireframe edges",
    layout: "auto",
    compute: { module: device.createShaderModule({ label: "wireframe edges", code: EDGES }), constants: { SHORT: Number(short) } },
  });
  const encoder = device.createCommandEncoder();
  const pass = encoder.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: indices } }, { binding: 1, resource: { buffer: lines } }],
  }));
  const groups = Math.ceil(triangles / 64);
  pass.dispatchWorkgroups(Math.min(groups, ROW), Math.ceil(groups / ROW));
  pass.end();
  device.queue.submit([encoder.finish()]);
  converted.set(indices, lines);
  const made = lines, free = indices.destroy.bind(indices);
  indices.destroy = () => {
    made.destroy();
    return free();
  };
  return lines;
}

const sequences = new WeakMap<GPUDevice, GPUBuffer>();

/** The same for vertices that are drawn without indices: at least `vertices` of them, three a triangle. */
export function sequenceLines(device: GPUDevice, vertices: number): GPUBuffer {
  let lines = sequences.get(device);
  if (lines && lines.size >= vertices * 8) return lines;
  const count = 3 * 2 ** Math.ceil(Math.log2(vertices / 3));
  const data = new Uint32Array(2 * count);
  for (let i = 0; i < count; i++) {
    data[2 * i] = i;
    data[2 * i + 1] = i - (i % 3) + ((i + 1) % 3);
  }
  // The smaller one is not destroyed: the pass being recorded may draw with it.
  lines = device.createBuffer({ label: "wireframe indices", size: data.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(lines, 0, data);
  sequences.set(device, lines);
  return lines;
}

/** `draw` of a list of triangles, or of their edges once `sequenceLines` is set as the index buffer. */
export function drawTriangles(pass: GPURenderPassEncoder, lined: boolean, vertices: number, instances: number, first = 0, firstInstance = 0): void {
  if (lined) pass.drawIndexed(2 * vertices, instances, 2 * first, 0, firstInstance);
  else pass.draw(vertices, instances, first, firstInstance);
}
