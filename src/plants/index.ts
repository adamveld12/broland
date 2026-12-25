import { DEPTH_FORMAT, HDR_FORMAT, PLANET, type HeightField, type Vec3, type ViewState } from "../contracts.ts";
import { rotate, type MVec3 } from "../nav/math.ts";
import { buildMeshes, VERTEX_STRIDE, type Mesh } from "./meshes.ts";
import {
  CellBuilder, cellsPerFace, faceDirection, INSTANCE_STRIDE, LAYERS, RANK_BUCKETS,
  type Cell, type ClimateAt, type LayerSpec,
} from "./place.ts";
import shader from "./plants.wgsl" with { type: "text" };

const BUDGET_MS = 1.5;
const MAX_ALTITUDE = 5_000;
/** Words per cell in the storage buffer; matches `Cell` in plants.wgsl. */
const CELL_WORDS = 8;
/** Height above the root that impostors turn about, per layer. */
const PIVOT = [0.15, 0.5, 6];
const CAMERA_RIGHT: Vec3 = [1, 0, 0];
const CAMERA_UP: Vec3 = [0, 1, 0];
const CAMERA_FORWARD: Vec3 = [0, 0, -1];

interface Wanted {
  readonly key: number;
  readonly face: number;
  readonly i: number;
  readonly j: number;
  /** Distance along the ground to the cell centre when the list was made. */
  readonly distance: number;
}

class Layer {
  readonly instances: GPUBuffer;
  readonly cellBuffer: GPUBuffer;
  readonly cellData: Float32Array<ArrayBuffer>;
  readonly group: GPUBindGroup;
  readonly pipelines: GPURenderPipeline[] = [];
  readonly cells = new Map<number, Cell>();
  readonly slots: (Cell | null)[];
  readonly free: number[];
  /** Slots that pass the frustum this frame, with their distance range. */
  readonly visible: Int32Array;
  readonly near: Float64Array;
  readonly far: Float64Array;
  visibleCount = 0;
  highWater = 0;
  wanted: Wanted[] = [];
  cursor = 0;
  pending = 0;
  active = false;
  /** Camera position the wanted list was made at. */
  at: Vec3 = [0, 0, 0];

  constructor(device: GPUDevice, readonly spec: LayerSpec, layout: GPUBindGroupLayout) {
    this.instances = device.createBuffer({
      label: "plant instances",
      size: spec.slots * spec.capacity * INSTANCE_STRIDE,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    this.cellData = new Float32Array(spec.slots * CELL_WORDS);
    this.cellBuffer = device.createBuffer({ label: "plant cells", size: this.cellData.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.group = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: this.cellBuffer } }] });
    this.slots = new Array<Cell | null>(spec.slots).fill(null);
    this.free = Array.from({ length: spec.slots }, (_, i) => spec.slots - 1 - i);
    this.visible = new Int32Array(spec.slots);
    this.near = new Float64Array(spec.slots);
    this.far = new Float64Array(spec.slots);
  }

  evict(cell: Cell): void {
    this.cells.delete(cell.key);
    if (cell.slot < 0) return;
    this.slots[cell.slot] = null;
    this.free.push(cell.slot);
  }
}

/** Ground distance from the point below `pos` to the point below the cell. */
function groundDistance(pos: Vec3, x: number, y: number, z: number): number {
  // Not Math.hypot: V8 runs it many times slower, and this runs for every listed cell.
  const a = PLANET.radius / Math.sqrt(pos[0] * pos[0] + pos[1] * pos[1] + pos[2] * pos[2]);
  const b = PLANET.radius / Math.sqrt(x * x + y * y + z * z);
  const dx = pos[0] * a - x * b, dy = pos[1] * a - y * b, dz = pos[2] * a - z * b;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/** Lists every cell of a layer within its range of `pos`, nearest first. */
function wantedCells(spec: LayerSpec, pos: Vec3): Wanted[] {
  const n = cellsPerFace(spec);
  const [px, py, pz] = pos;
  const ax = Math.abs(px), ay = Math.abs(py), az = Math.abs(pz);
  const faceOf = (x: number, y: number, z: number): number => {
    const bx = Math.abs(x), by = Math.abs(y), bz = Math.abs(z);
    if (bx >= by && bx >= bz) return x > 0 ? 0 : 1;
    if (by >= bz) return y > 0 ? 2 : 3;
    return z > 0 ? 4 : 5;
  };
  // (s, t) of a direction on a face, the inverse of faceDirection.
  const coords = (face: number, x: number, y: number, z: number): [number, number] => {
    const major = face < 2 ? Math.abs(x) : face < 4 ? Math.abs(y) : Math.abs(z);
    // FACE_U and FACE_V are unit axes, so these pick one component each.
    const u = [y, z, z, x, x, y][face] / major;
    const v = [z, y, x, z, y, x][face] / major;
    return [(Math.atan(u) * 4) / Math.PI, (Math.atan(v) * 4) / Math.PI];
  };

  const home = faceOf(ax === Math.max(ax, ay, az) ? px : 0, ay === Math.max(ax, ay, az) ? py : 0, az === Math.max(ax, ay, az) ? pz : 0);
  const [s, t] = coords(home, px, py, pz);
  const ci = Math.floor(((s + 1) / 2) * n), cj = Math.floor(((t + 1) / 2) * n);
  const limit = spec.range + spec.size * 0.75;
  // Cells shrink to about 0.7 of the nominal size towards cube corners.
  const reach = Math.ceil(limit / (spec.size * 0.7));
  const dir = new Float64Array(3);
  const seen = new Set<number>();
  const list: Wanted[] = [];
  for (let dj = -reach; dj <= reach; dj++) {
    for (let di = -reach; di <= reach; di++) {
      let face = home, i = ci + di, j = cj + dj;
      // Past an edge, find the neighbouring face's cell; several offsets can reach the same one.
      const beyond = i < 0 || i >= n || j < 0 || j >= n;
      if (beyond) {
        faceDirection(home, (2 * (i + 0.5)) / n - 1, (2 * (j + 0.5)) / n - 1, dir);
        face = faceOf(dir[0], dir[1], dir[2]);
        const [cs, ct] = coords(face, dir[0], dir[1], dir[2]);
        i = Math.min(n - 1, Math.max(0, Math.floor(((cs + 1) / 2) * n)));
        j = Math.min(n - 1, Math.max(0, Math.floor(((ct + 1) / 2) * n)));
      }
      const key = face * n * n + j * n + i;
      if (beyond) {
        if (seen.has(key)) continue;
        seen.add(key);
      }
      faceDirection(face, (2 * (i + 0.5)) / n - 1, (2 * (j + 0.5)) / n - 1, dir);
      const distance = groundDistance(pos, dir[0], dir[1], dir[2]);
      if (distance < limit) list.push({ key, face, i, j, distance });
    }
  }
  return list.sort((a, b) => a.distance - b.distance);
}

export class Plants {
  private readonly layers: Layer[];
  private readonly vertices: GPUBuffer;
  private readonly indices: GPUBuffer;
  private readonly meshes: Mesh[][][];
  private readonly builder: CellBuilder;
  /** The layer the builder is working for. */
  private building: Layer | null = null;
  private drawnCount = 0;
  private readonly right: MVec3 = [0, 0, 0];
  private readonly up: MVec3 = [0, 0, 0];
  private readonly forward: MVec3 = [0, 0, 0];

  constructor(
    private readonly device: GPUDevice,
    seed: number,
    heightField: HeightField,
    climateAt: ClimateAt,
    frameLayout: GPUBindGroupLayout,
    private readonly lighting: { wgsl: string; layout: GPUBindGroupLayout; bindGroup: GPUBindGroup },
  ) {
    this.builder = new CellBuilder(seed, heightField, climateAt);
    const { vertices, indices, meshes } = buildMeshes(device);
    this.vertices = vertices;
    this.indices = indices;
    this.meshes = meshes;

    const cellLayout = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } }],
    });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [frameLayout, cellLayout, lighting.layout] });
    const module = device.createShaderModule({ label: "plants", code: `${lighting.wgsl}\n${shader}` });
    this.layers = LAYERS.map((spec) => {
      const layer = new Layer(device, spec, cellLayout);
      for (let lod = 0; lod < 3; lod++) {
        layer.pipelines.push(device.createRenderPipeline({
          label: `plants ${spec.id} ${lod}`,
          layout,
          vertex: {
            module,
            entryPoint: "vs",
            constants: {
              CAPACITY: spec.capacity,
              // The first level has no fade in; the last fades out at the end of the range.
              IN_AT: lod === 0 ? -1000 : spec.lodAt[lod - 1],
              IN_WIDTH: lod === 0 ? 1 : spec.lodWidth[lod - 1],
              OUT_AT: lod === 2 ? spec.range * 0.9 : spec.lodAt[lod],
              OUT_WIDTH: lod === 2 ? spec.range * 0.1 : spec.lodWidth[lod],
              THIN_NEAR: spec.thinNear,
              THIN_MIN: spec.thinMin,
              IMPOSTOR: lod === 2 ? 1 : 0,
              PIVOT: PIVOT[spec.id],
            },
            buffers: [
              {
                arrayStride: VERTEX_STRIDE,
                attributes: [
                  { shaderLocation: 0, offset: 0, format: "float32x3" },
                  { shaderLocation: 1, offset: 12, format: "snorm8x4" },
                  { shaderLocation: 2, offset: 16, format: "unorm8x4" },
                ],
              },
              {
                arrayStride: INSTANCE_STRIDE,
                stepMode: "instance",
                attributes: [
                  { shaderLocation: 3, offset: 0, format: "float32x4" },
                  { shaderLocation: 4, offset: 16, format: "unorm8x4" },
                ],
              },
            ],
          },
          fragment: { module, entryPoint: "fs", targets: [{ format: HDR_FORMAT }] },
          primitive: { topology: "triangle-list", cullMode: "none" },
          depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "greater" },
        }));
      }
      return layer;
    });
  }

  get stats(): { drawn: number; pending: number; gpuBytes: number } {
    let pending = 0, gpuBytes = this.vertices.size + this.indices.size;
    for (const layer of this.layers) {
      if (layer.active) pending += layer.pending;
      gpuBytes += layer.instances.size + layer.cellBuffer.size;
    }
    return { drawn: this.drawnCount, pending, gpuBytes };
  }

  /** `aspect` is the viewport's width over height, for culling. */
  update(view: ViewState, aspect: number = globalThis.innerWidth / globalThis.innerHeight || 16 / 9): void {
    this.generate(view);
    this.cull(view, aspect);
  }

  private generate(view: ViewState): void {
    const deadline = performance.now() + BUDGET_MS;
    const altitude = view.altitudeGround;
    const pos = view.surfacePos;
    for (const layer of this.layers) {
      const { spec } = layer;
      layer.active = altitude !== null && altitude < Math.min(MAX_ALTITUDE, spec.range) && view.speed < spec.maxSpeed;
      if (!layer.active) continue;
      const moved = Math.hypot(pos[0] - layer.at[0], pos[1] - layer.at[1], pos[2] - layer.at[2]);
      // The list reaches 0.75 cells past the range, so it stays complete until then.
      if (moved < spec.size / 2 && layer.wanted.length > 0) continue;
      layer.at = [pos[0], pos[1], pos[2]];
      layer.wanted = wantedCells(spec, pos);
      layer.cursor = 0;
      for (const cell of layer.cells.values()) {
        if (groundDistance(pos, cell.ox, cell.oy, cell.oz) > spec.range + spec.size * 2) layer.evict(cell);
      }
      layer.pending = 0;
      for (const wanted of layer.wanted) if (!layer.cells.has(wanted.key)) layer.pending++;
    }

    while (performance.now() < deadline) {
      if (!this.building && !this.startNearest()) return;
      const cell = this.builder.step();
      if (cell) {
        this.store(this.building!, cell, pos);
        this.building = null;
      }
    }
  }

  private startNearest(): boolean {
    let best: Layer | null = null;
    let distance = Infinity;
    for (const layer of this.layers) {
      if (!layer.active) continue;
      while (layer.cursor < layer.wanted.length && layer.cells.has(layer.wanted[layer.cursor].key)) layer.cursor++;
      const next = layer.wanted[layer.cursor];
      if (next && next.distance < distance) {
        best = layer;
        distance = next.distance;
      }
    }
    if (!best) return false;
    const { key, face, i, j } = best.wanted[best.cursor];
    this.builder.start(best.spec, key, face, i, j);
    this.building = best;
    return true;
  }

  private store(layer: Layer, cell: Cell, pos: Vec3): void {
    // The wanted list may have been remade while this cell was being built.
    if (layer.cells.has(cell.key)) return;
    const { count, data } = this.builder;
    if (count > 0) {
      if (layer.free.length === 0) {
        let farthest: Cell | null = null;
        let distance = groundDistance(pos, cell.ox, cell.oy, cell.oz);
        for (const other of layer.slots) {
          const d = groundDistance(pos, other!.ox, other!.oy, other!.oz);
          if (d > distance) {
            farthest = other;
            distance = d;
          }
        }
        if (!farthest) {
          // Everything resident is nearer: the rest of the list cannot fit.
          layer.cursor = layer.wanted.length;
          layer.pending = 0;
          return;
        }
        layer.evict(farthest);
      }
      const slot = layer.free.pop()!;
      cell.slot = slot;
      layer.slots[slot] = cell;
      layer.highWater = Math.max(layer.highWater, slot + 1);
      this.device.queue.writeBuffer(layer.instances, slot * layer.spec.capacity * INSTANCE_STRIDE, data, 0, count * INSTANCE_STRIDE);
      const up = Math.hypot(cell.ox, cell.oy, cell.oz);
      layer.cellData.set([cell.ox / up, cell.oy / up, cell.oz / up], slot * CELL_WORDS + 4);
    }
    layer.cells.set(cell.key, cell);
    layer.pending = Math.max(0, layer.pending - 1);
  }

  private cull(view: ViewState, aspect: number): void {
    const q = view.orientation;
    const right = rotate(q, CAMERA_RIGHT, this.right);
    const up = rotate(q, CAMERA_UP, this.up);
    const forward = rotate(q, CAMERA_FORWARD, this.forward);
    const tanY = Math.tan(view.fovY / 2), tanX = tanY * aspect;
    const secY = Math.hypot(1, tanY), secX = Math.hypot(1, tanX);
    const [px, py, pz] = view.surfacePos;

    for (const layer of this.layers) {
      let visible = 0;
      for (let slot = 0; slot < layer.highWater; slot++) {
        const cell = layer.slots[slot];
        if (!cell) continue;
        const x = cell.ox - px, y = cell.oy - py, z = cell.oz - pz;
        const r = cell.radius;
        const distance = Math.sqrt(x * x + y * y + z * z);
        if (distance - r > layer.spec.range) continue;
        const depth = x * forward[0] + y * forward[1] + z * forward[2];
        if (depth < -r) continue;
        if (Math.abs(x * right[0] + y * right[1] + z * right[2]) > depth * tanX + r * secX) continue;
        if (Math.abs(x * up[0] + y * up[1] + z * up[2]) > depth * tanY + r * secY) continue;
        const at = slot * CELL_WORDS;
        layer.cellData[at] = x;
        layer.cellData[at + 1] = y;
        layer.cellData[at + 2] = z;
        layer.visible[visible] = slot;
        layer.near[visible] = Math.max(distance - r, 0);
        layer.far[visible] = distance + r;
        visible++;
      }
      layer.visibleCount = visible;
      if (visible > 0) this.device.queue.writeBuffer(layer.cellBuffer, 0, layer.cellData, 0, layer.highWater * CELL_WORDS);
    }
  }

  draw(pass: GPURenderPassEncoder): void {
    this.drawnCount = 0;
    pass.setBindGroup(2, this.lighting.bindGroup);
    pass.setVertexBuffer(0, this.vertices);
    pass.setIndexBuffer(this.indices, "uint16");
    for (const layer of this.layers) {
      if (layer.visibleCount === 0) continue;
      const { spec } = layer;
      pass.setBindGroup(1, layer.group);
      pass.setVertexBuffer(1, layer.instances);
      for (let lod = 0; lod < 3; lod++) {
        const from = lod === 0 ? 0 : spec.lodAt[lod - 1] - spec.lodWidth[lod - 1];
        const to = lod === 2 ? spec.range : spec.lodAt[lod] + spec.lodWidth[lod];
        pass.setPipeline(layer.pipelines[lod]);
        for (let v = 0; v < layer.visibleCount; v++) {
          if (layer.near[v] > to || layer.far[v] < from) continue;
          const cell = layer.slots[layer.visible[v]]!;
          // The nearest distance this level can show in the cell bounds how many survive thinning.
          const nearest = Math.max(layer.near[v], from);
          const keep = Math.min(1, Math.max(spec.thinMin, spec.thinNear / nearest) * 1.25);
          const bucket = Math.ceil(keep * RANK_BUCKETS);
          for (let species = 0; species < spec.species; species++) {
            const count = cell.ranks[species * (RANK_BUCKETS + 1) + bucket];
            if (count === 0) continue;
            const mesh = this.meshes[spec.id][species][lod];
            pass.drawIndexed(mesh.indexCount, count, mesh.firstIndex, mesh.baseVertex, cell.slot * spec.capacity + cell.first[species]);
            this.drawnCount += count;
          }
        }
      }
    }
  }
}
