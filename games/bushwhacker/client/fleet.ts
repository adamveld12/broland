/**
 * Draws the other players' planes, instanced: one mesh and one draw call for
 * each model file. Cockpits' controls are left out, control surfaces stay at
 * neutral, and what others can see move or vanish is a part that the shader
 * turns or hides.
 */
import type { ViewState } from "../../../src/contracts.ts";
import type { Scene } from "../../../src/scene.ts";
import { GLOW, loadGlb, VERTEX } from "../../../examples/shared/model.ts";
import paint from "../../../examples/shared/paint.wgsl" with { type: "text" };
import { config, gearNodes, isBush, modelFile, type Gear, type PlaneId } from "./flight.ts";
import type { Other } from "./others.ts";
import { lampColour } from "./rig.ts";
import shader from "./fleet.wgsl" with { type: "text" };

/** As in fleet.wgsl. */
const PARTS = 16;
const [FIXED, PROPELLER, GEAR, SKI, RAMP, DOOR, LAMP, BUSH_GEAR] = [0, 1, 2, 3, 4, 5, 6, 7];
const BUSH: readonly Gear[] = ["kestrel", "osprey", "lynx"];
/** The lamps' bits in a packet, in this order from 0. */
const LAMPS = ["nav", "strobe", "taxi", "landing"];
const STROBE = 2, RAMP_OPEN = 64;
/** Seconds the cargo door and ramp take to open. */
const OPENING = 6;
/** Floats per vertex, with its part, and per plane; the most planes of a model. */
const STRIDE = VERTEX + 1, PLANE = 16, MOST = 64;

interface Mesh {
  readonly vertices: GPUBuffer;
  readonly indices: GPUBuffer;
  readonly count: number;
  readonly planes: GPUBuffer;
  readonly bindGroup: GPUBindGroup;
  readonly data: Float32Array<ArrayBuffer>;
  readonly words: Uint32Array<ArrayBuffer>;
  /** How many planes of it are drawn this frame. */
  drawn: number;
}

/** What goes on moving on a plane, from one frame to the next. */
interface Motion { angle: number; open: number; readonly phase: number }

export function fleet(scene: Scene) {
  const { device } = scene;
  const layout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: {} }] });
  const module = device.createShaderModule({ label: "fleet", code: `${scene.frame.wgsl}\n${scene.lighting.wgsl}\n${paint}\n${shader}` });
  const attributes = (first: number, formats: readonly [GPUVertexFormat, number][]): GPUVertexAttribute[] => {
    let offset = 0;
    return formats.map(([format, floats], i) => ({ shaderLocation: first + i, format, offset: (offset += floats * 4) - floats * 4 }));
  };
  const pipeline = device.createRenderPipeline({
    label: "fleet",
    layout: device.createPipelineLayout({ bindGroupLayouts: [scene.frame.layout, layout, scene.lighting.layout] }),
    vertex: {
      module,
      entryPoint: "vs",
      buffers: [
        { arrayStride: STRIDE * 4, attributes: attributes(0, [["float32x3", 3], ["float32x3", 3], ["float32x3", 3], ["float32x2", 2], ["float32", 1]]) },
        { arrayStride: PLANE * 4, stepMode: "instance", attributes: attributes(5, [["float32x4", 4], ["float32x4", 4], ["float32x4", 4], ["float32x2", 2], ["uint32x2", 2]]) },
      ],
    },
    fragment: { module, entryPoint: "fs", targets: [{ format: scene.colorFormat }] },
    primitive: { topology: "triangle-list", cullMode: "none" },
    depthStencil: { format: scene.depthFormat, depthWriteEnabled: true, depthCompare: "greater" },
    multisample: { count: scene.sampleCount },
  });

  const upload = (data: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>, usage: number): GPUBuffer => {
    const buffer = device.createBuffer({ size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  };

  /** Merges a model's nodes into one mesh. */
  async function load(id: PlaneId): Promise<Mesh> {
    const nodes = await loadGlb(`${modelFile(id)}.glb`);
    const { rig } = config(id);
    /** The gear of the bush plane that a node belongs to. */
    const gearOf = new Map(isBush(id) ? BUSH.flatMap((gear, i) => gearNodes(gear).map((name) => [name, i] as const)) : []);
    // Eight floats a part: pivot and kind, glow and value. The first is what does nothing.
    const parts = new Float32Array(8 * PARTS);
    const kinds = new Uint32Array(parts.buffer);
    const known = [String([0, 0, 0, FIXED, 0, 0, 0, 0])];
    const vertices: number[] = [], indices: number[] = [];
    for (const node of nodes) {
      const moves = rig[node.name] as { switch?: string; pedal?: number; lever?: string; light?: string; gear?: boolean; ski?: boolean; travelDeg?: number } | undefined;
      // What only the pilot sees.
      if (node.name === "InstrumentPanel" || /^(Stick|Throttle)/.test(node.name) || moves?.switch || moves?.pedal || moves?.lever) continue;
      const pivot = node.pivot ?? [0, 0, 0];
      let kind = FIXED, value = 0, turns: readonly number[] = [0, 0, 0], glow: readonly number[] = [0, 0, 0];
      if (gearOf.has(node.name)) [kind, value] = [BUSH_GEAR, gearOf.get(node.name)!];
      else if (/^Prop(eller|\d)$/.test(node.name)) [kind, turns] = [PROPELLER, pivot];
      else if (moves?.ski) kind = SKI;
      else if (moves?.gear) kind = GEAR;
      else if (moves?.travelDeg) [kind, turns, value] = [node.name === "CargoRamp" ? RAMP : DOOR, pivot, (moves.travelDeg * Math.PI) / 180];
      else if (moves?.light) [kind, value, glow] = [LAMP, LAMPS.indexOf(moves.light), lampColour(node.name).map((c) => GLOW * c)];
      const part = [...turns, kind, ...glow, value];
      let index = known.indexOf(String(part));
      if (index < 0) {
        index = known.push(String(part)) - 1;
        parts.set(part, 8 * index);
        kinds[8 * index + 3] = kind;
      }
      const first = vertices.length / STRIDE;
      for (let i = 0; i < node.vertices.length; i += VERTEX) {
        for (let c = 0; c < VERTEX; c++) vertices.push(node.vertices[i + c] + (c < 3 ? pivot[c] : 0));
        vertices.push(index);
      }
      for (const i of node.indices) indices.push(first + i);
    }
    const data = new Float32Array(PLANE * MOST);
    return {
      vertices: upload(new Float32Array(vertices), GPUBufferUsage.VERTEX),
      indices: upload(new Uint32Array(indices), GPUBufferUsage.INDEX),
      count: indices.length,
      planes: device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST }),
      bindGroup: device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: upload(parts, GPUBufferUsage.UNIFORM) } }] }),
      data,
      words: new Uint32Array(data.buffer),
      drawn: 0,
    };
  }

  /** By file: null while it loads. */
  const meshes = new Map<string, Mesh | null>();
  const motions = new WeakMap<Other, Motion>();
  let last = performance.now();

  return {
    /** `planes` are those to draw, where `show` put them at `now`. */
    draw(pass: GPURenderPassEncoder, view: ViewState, planes: readonly Other[], now: number): void {
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      for (const mesh of meshes.values()) if (mesh) mesh.drawn = 0;
      for (const plane of planes) {
        const file = modelFile(plane.plane);
        const mesh = meshes.get(file);
        if (mesh === undefined) {
          meshes.set(file, null);
          void load(plane.plane).then((loaded) => meshes.set(file, loaded));
        }
        if (!mesh || mesh.drawn === MOST) continue;
        const open = plane.bits & RAMP_OPEN;
        let motion = motions.get(plane);
        if (!motion) motions.set(plane, (motion = { angle: 0, open: open ? OPENING : 0, phase: Math.random() * 1.25 }));
        // A guess from the speed: slow enough that the blades never seem to turn backwards.
        motion.angle = (motion.angle + Math.min(20, 10 + plane.speed / 4) * dt) % (2 * Math.PI);
        motion.open = Math.max(0, Math.min(OPENING, motion.open + (open ? dt : -dt)));
        const { data, words } = mesh;
        const at = PLANE * mesh.drawn++;
        for (let row = 0; row < 3; row++) {
          for (let column = 0; column < 3; column++) data[at + 4 * row + column] = plane.axes[column][row];
          // Planet coordinates do not fit in 32 bits: subtract the camera here, in 64.
          data[at + 4 * row + 3] = plane.position[row] - view.surfacePos[row];
        }
        data[at + 12] = motion.angle;
        data[at + 13] = motion.open;
        const flash = (now / 1000 + motion.phase) % 1.25 < 0.09;
        words[at + 14] = flash ? plane.bits : plane.bits & ~STROBE;
        words[at + 15] = Math.max(0, BUSH.indexOf(plane.plane as Gear));
      }
      pass.setPipeline(pipeline);
      pass.setBindGroup(2, scene.lighting.bindGroup);
      for (const mesh of meshes.values()) {
        if (!mesh?.drawn) continue;
        device.queue.writeBuffer(mesh.planes, 0, mesh.data, 0, PLANE * mesh.drawn);
        pass.setBindGroup(1, mesh.bindGroup);
        pass.setVertexBuffer(0, mesh.vertices);
        pass.setVertexBuffer(1, mesh.planes);
        pass.setIndexBuffer(mesh.indices, "uint32");
        pass.drawIndexed(mesh.count, mesh.drawn);
      }
    },
  };
}
