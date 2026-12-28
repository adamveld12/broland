/**
 * Draws the fences and hedges of towns: short pieces along each line, both ends
 * stood on the ground, a few a frame and sent once when a town changes.
 */
import { bodyWgsl, type Body } from "../bodies/body.ts";
import { DEPTH_FORMAT, HDR_FORMAT, SCENE_SAMPLES, type Lighting, type ShadowCascade, type ShadowCaster, type Vec3, type ViewState } from "../contracts.ts";
import { random } from "../flora/builder.ts";
import { rotate } from "../nav/math.ts";
import type { VectorRegion } from "../vector/types.ts";
import frameShader from "../frame.wgsl" with { type: "text" };
import source from "./borders.wgsl" with { type: "text" };
import { Plane } from "./plane.ts";
import type { Border, Town, TownId } from "./types.ts";

/** Hedges are drawn this far, and from no higher, metres; fences less far. As in borders.wgsl. */
const REACH = 5000;
const FENCE_REACH = 1200;
/** Squares further than this take the coarse mesh, metres. */
const COARSE = 400;
/** Side of the squares whose pieces are culled and placed together, metres. */
const SQUARE = 128;
/** Milliseconds a frame for standing pieces on the ground. */
const BUDGET = 1;
/** Ground heights looked up in one step of that. */
const SAMPLES = 8;
/** Bytes of `Instance` in borders.wgsl. */
const STRIDE = 44;
/** Lengths of pieces, metres, stretched so that a line holds a whole number. */
const PIECE = { fence: 2.5, hedge: 2 };
/** Lines shorter than this are round yards: low hedges, and some painted pickets. */
const YARD = 30;
/** Nothing stands nearer to a road than this, metres; bushes keep their crowns off it. */
const CLEAR = 0.3;
const BUSH_CLEAR = 2.5;

/** The types of instance, which lie in this order in a square. */
const RAIL_FENCE = 0, PICKET_FENCE = 1, HEDGEROW = 2, BUSH = 3, TYPES = 4;
/** Bits of `code` in borders.wgsl above the type. */
const CLOSED_A = 4, CLOSED_B = 8, LOW = 16;

/** The parts of the unit mesh, as in borders.wgsl. */
const POST = 0, END_POST = 1, RAIL = 2, PICKET = 3, BODY = 4, CAP = 5, CROWN = 6, TRUNK = 7;

/** One instance before it is packed. */
interface Piece {
  /** The ends, from the planet's centre. */
  readonly a: Vec3;
  readonly b: Vec3;
  readonly up: Vec3;
  readonly along: number;
  /** `code` of borders.wgsl without the square. */
  readonly code: number;
  readonly seed: number;
}

interface Square {
  readonly origin: Vec3;
  readonly radius: number;
  /** Of each type. */
  readonly first: readonly number[];
  readonly count: readonly number[];
  /** From the camera, at the last update. */
  distance: number;
  seen: boolean;
}

interface Mesh {
  readonly centre: Vec3;
  readonly radius: number;
  readonly squares: readonly Square[];
  readonly instances: GPUBuffer;
  readonly origins: GPUBuffer;
  /** What `origins` holds. */
  readonly data: Float32Array<ArrayBuffer>;
  readonly bindGroup: GPUBindGroup;
  /** Within reach at the last update, so its origins are current. */
  near: boolean;
}

interface Entry {
  town: Town;
  /** Metres from the origin that its lines reach. */
  radius: number;
  dirty: boolean;
  /** The lines as last made whole, shown until their successors are. */
  mesh: Mesh | null;
}

/** The vertices of one type in the unit mesh. */
interface Range {
  readonly first: number;
  readonly count: number;
}

/**
 * Triangles of (x, y, z, part, normal, w) for each type, fine and coarse; see
 * `shape` in borders.wgsl.
 */
function unitMesh(): { vertices: Float32Array<ArrayBuffer>; ranges: readonly (readonly Range[])[] } {
  const out: number[] = [];
  const vertex = (part: number, x: number, y: number, z: number, nx = 0, ny = 0, nz = 0, w = 0): void => {
    out.push(x, y, z, part, nx, ny, nz, w);
  };
  /** Two triangles over the corners that `at` gives for 0 or 1 along and across. */
  const quad = (at: (u: number, v: number) => void): void => {
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) at(u, v);
  };

  const post = (part: number, top: number): void => {
    const h = 0.05;
    for (const [nx, nz] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
      quad((u, v) => vertex(part, h * (nx + nz * (2 * u - 1)), v ? top : -0.2, h * (nz - nx * (2 * u - 1)), nx, 0, nz));
    }
    quad((u, v) => vertex(part, h * (2 * u - 1), top, h * (2 * v - 1), 0, 1, 0));
  };
  const rail = (y: number): void => {
    const y0 = y - 0.045, y1 = y + 0.045, t = 0.02;
    for (const s of [-1, 1]) quad((u, v) => vertex(RAIL, u, v ? y1 : y0, s * t, 0, 0, s));
    quad((u, v) => vertex(RAIL, u, y1, v ? t : -t, 0, 1, 0));
  };

  const railFence = (): void => {
    post(POST, 1.1);
    post(END_POST, 1.1);
    for (const y of [0.35, 0.65, 0.95]) rail(y);
  };
  const picketFence = (): void => {
    post(POST, 1.05);
    post(END_POST, 1.05);
    for (const y of [0.3, 0.75]) rail(y);
    const count = 11, z = 0.055, half = 0.045;
    for (let i = 0; i < count; i++) {
      const t = (i + 0.5) / count;
      quad((u, v) => vertex(PICKET, t, v ? 0.95 : -0.05, z, 0, 0, 1, (2 * u - 1) * half));
      // The point.
      vertex(PICKET, t, 0.95, z, 0, 0, 1, -half);
      vertex(PICKET, t, 0.95, z, 0, 0, 1, half);
      vertex(PICKET, t, 1.08, z, 0, 0, 1, 0);
    }
  };
  // Fine and coarse hedges have the same ring, so that they fit where they meet.
  const hedge = (segments: number): void => {
    const spans = 6;
    for (let i = 0; i < segments; i++) {
      for (let j = 0; j < spans; j++) quad((u, v) => vertex(BODY, (i + u) / segments, (j + v) / spans, 1));
    }
    for (const end of [0, 1]) {
      for (let j = 0; j < spans; j++) {
        vertex(CAP, end, 0, 0);
        vertex(CAP, end, j / spans, 1);
        vertex(CAP, end, (j + 1) / spans, 1);
      }
    }
  };
  const bush = (around: number, rings: number, sides: number): void => {
    for (let i = 0; i < around; i++) {
      for (let j = 0; j < rings; j++) {
        quad((u, v) => {
          const a = (2 * Math.PI * (i + u)) / around, b = Math.PI * ((j + v) / rings - 0.5);
          vertex(CROWN, Math.cos(b) * Math.cos(a), Math.sin(b), Math.cos(b) * Math.sin(a));
        });
      }
    }
    for (let i = 0; i < sides; i++) {
      quad((u, v) => {
        const a = (2 * Math.PI * (i + u)) / sides;
        vertex(TRUNK, Math.cos(a), v, Math.sin(a));
      });
    }
  };

  const range = (make: () => void): Range => {
    const first = out.length / 8;
    make();
    return { first, count: out.length / 8 - first };
  };
  const rails = range(railFence), pickets = range(picketFence);
  const ranges = [
    [rails, pickets, range(() => hedge(4)), range(() => bush(10, 7, 5))],
    [rails, pickets, range(() => hedge(1)), range(() => bush(6, 4, 4))],
  ];
  return { vertices: new Float32Array(out), ranges };
}

/** A number that stays with a line. */
function seedOf({ from, to }: Border): number {
  let h = 0x811c9dc5;
  for (const v of [from[0], from[1], to[0], to[1]]) h = Math.imul(h ^ Math.round(v * 10), 0x01000193);
  return h >>> 0;
}

export class BorderLines implements ShadowCaster {
  private readonly pipeline: GPURenderPipeline;
  private readonly casterPipeline: GPURenderPipeline;
  private readonly squaresLayout: GPUBindGroupLayout;
  private readonly geometry: GPUBuffer;
  private readonly ranges: readonly (readonly Range[])[];
  private readonly towns = new Map<TownId, Entry>();
  private job: { id: TownId; steps: Generator<void, Mesh | null> } | null = null;
  private meshBytes = 0;
  /** Too high for any line to be seen. */
  private high = false;
  private seen = false;
  private readonly forward: [number, number, number] = [0, 0, 0];

  constructor(
    private readonly device: GPUDevice,
    private readonly body: Body,
    frameLayout: GPUBindGroupLayout,
    private readonly lighting: Lighting,
    casterLayout: GPUBindGroupLayout,
    private readonly ground: { heightAt(dir: Vec3): number; edges(dir: Vec3): { readonly road: number } },
  ) {
    const unit = unitMesh();
    this.ranges = unit.ranges;
    this.geometry = device.createBuffer({ size: unit.vertices.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.geometry, 0, unit.vertices);
    this.squaresLayout = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } }],
    });
    const [shared, stages] = source.split("//#shadow");
    const [shadow, scene] = stages.split("//#scene");
    const module = device.createShaderModule({ label: "borders", code: `${bodyWgsl(body)}${frameShader}\n${lighting.wgsl}\n${shared}${scene}` });
    const caster = device.createShaderModule({ label: "border shadows", code: `${shared}${shadow}` });
    const buffers: GPUVertexBufferLayout[] = [
      {
        arrayStride: 32,
        attributes: [
          { shaderLocation: 0, offset: 0, format: "float32x4" },
          { shaderLocation: 1, offset: 16, format: "float32x4" },
        ],
      },
      {
        arrayStride: STRIDE,
        stepMode: "instance",
        attributes: [
          { shaderLocation: 2, offset: 0, format: "float32x3" },
          { shaderLocation: 3, offset: 12, format: "float32x3" },
          { shaderLocation: 4, offset: 24, format: "snorm16x4" },
          { shaderLocation: 5, offset: 32, format: "float32" },
          { shaderLocation: 6, offset: 36, format: "uint32x2" },
        ],
      },
    ];
    this.pipeline = device.createRenderPipeline({
      label: "borders",
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, this.squaresLayout, lighting.layout] }),
      vertex: { module, entryPoint: "vs", buffers },
      fragment: { module, entryPoint: "fs", targets: [{ format: HDR_FORMAT }] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "greater" },
      multisample: { count: SCENE_SAMPLES },
    });
    this.casterPipeline = device.createRenderPipeline({
      label: "border shadows",
      layout: device.createPipelineLayout({ bindGroupLayouts: [casterLayout, this.squaresLayout] }),
      vertex: { module: caster, entryPoint: "vs_shadow", buffers },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "greater" },
    });
  }

  /** A town as made was added or replaced, or with `null` taken away. */
  set(id: TownId, town: Town | null): void {
    const entry = this.towns.get(id);
    if (entry?.town === town) return;
    if (this.job?.id === id) this.job = null;
    if (!town) {
      if (entry) this.destroyMesh(entry.mesh);
      this.towns.delete(id);
      return;
    }
    let radius = 0;
    for (const { from, to } of town.borders) radius = Math.max(radius, Math.hypot(from[0], from[1]), Math.hypot(to[0], to[1]));
    if (entry) {
      entry.town = town;
      entry.radius = radius;
      entry.dirty = true;
    } else {
      this.towns.set(id, { town, radius, dirty: true, mesh: null });
    }
  }

  /** The ground changed there: lines are stood on it again. */
  invalidate(regions: readonly VectorRegion[]): void {
    const R = this.body.radius;
    for (const entry of this.towns.values()) {
      const o = entry.town.origin;
      entry.dirty ||= regions.some(({ centre, radius }) => {
        const x = o[0] - centre[0], y = o[1] - centre[1], z = o[2] - centre[2];
        return Math.sqrt(x * x + y * y + z * z) * R < radius + entry.radius;
      });
    }
  }

  get inView(): boolean {
    return this.seen;
  }

  get settled(): boolean {
    if (this.high) return true;
    if (this.job) return false;
    for (const entry of this.towns.values()) if (entry.dirty) return false;
    return true;
  }

  get gpuBytes(): number {
    return this.geometry.size + this.meshBytes;
  }

  /** Call before the scene pass. */
  update(view: ViewState, aspect: number): void {
    this.seen = false;
    const camera = view.surfacePos;
    const altitude = Math.hypot(camera[0], camera[1], camera[2]) - this.body.radius;
    this.high = altitude > REACH + this.body.maxHeight || (view.altitudeGround ?? altitude) > REACH;
    if (this.high) return;
    this.build();

    const forward = rotate(view.orientation, [0, 0, -1], this.forward);
    const cone = Math.atan(Math.tan(view.fovY / 2) * Math.hypot(1, aspect));
    for (const { mesh } of this.towns.values()) {
      if (!mesh) continue;
      const { centre, data, squares } = mesh;
      mesh.near = Math.hypot(centre[0] - camera[0], centre[1] - camera[1], centre[2] - camera[2]) - mesh.radius < REACH;
      if (!mesh.near) continue;
      // Standing still nothing differs from what the buffer holds, so nothing is sent.
      let changed = false;
      for (let i = 0; i < squares.length; i++) {
        const square = squares[i];
        const x = square.origin[0] - camera[0], y = square.origin[1] - camera[1], z = square.origin[2] - camera[2];
        const d = Math.hypot(x, y, z);
        square.distance = d;
        square.seen = d - square.radius < REACH && (d <= square.radius
          || Math.acos(Math.max(-1, Math.min(1, (x * forward[0] + y * forward[1] + z * forward[2]) / d))) <= cone + Math.asin(square.radius / d));
        if (square.seen) this.seen = true;
        const o = 4 * i;
        if (data[o] === Math.fround(x) && data[o + 1] === Math.fround(y) && data[o + 2] === Math.fround(z)) continue;
        data[o] = x;
        data[o + 1] = y;
        data[o + 2] = z;
        changed = true;
      }
      if (changed) this.device.queue.writeBuffer(mesh.origins, 0, data);
    }
  }

  /** In the pass with SCENE_SAMPLES samples. Leaves group 0 as it was. */
  draw(pass: GPURenderPassEncoder): void {
    if (!this.seen) return;
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(2, this.lighting.bindGroup);
    pass.setVertexBuffer(0, this.geometry);
    for (const { mesh } of this.towns.values()) {
      if (!mesh?.near) continue;
      pass.setBindGroup(1, mesh.bindGroup);
      pass.setVertexBuffer(1, mesh.instances);
      for (const square of mesh.squares) {
        if (!square.seen) continue;
        const nearest = square.distance - square.radius;
        this.drawSquare(pass, square, nearest > COARSE ? 1 : 0, nearest < FENCE_REACH);
      }
    }
  }

  drawShadow(pass: GPURenderPassEncoder, cascade: ShadowCascade): void {
    if (this.high) return;
    pass.setPipeline(this.casterPipeline);
    pass.setBindGroup(0, cascade.bindGroup);
    pass.setVertexBuffer(0, this.geometry);
    for (const { mesh } of this.towns.values()) {
      if (!mesh?.near) continue;
      pass.setBindGroup(1, mesh.bindGroup);
      pass.setVertexBuffer(1, mesh.instances);
      for (const square of mesh.squares) {
        const nearest = square.distance - square.radius;
        if (nearest > 1.5 * cascade.radius) continue;
        // Fences are too thin for the far cascade.
        this.drawSquare(pass, square, cascade.index === 0 ? 0 : 1, cascade.index < 2 && nearest < FENCE_REACH);
      }
    }
  }

  private drawSquare(pass: GPURenderPassEncoder, square: Square, detail: number, fences: boolean): void {
    for (let type = fences ? RAIL_FENCE : HEDGEROW; type < TYPES; type++) {
      if (square.count[type] === 0) continue;
      const { first, count } = this.ranges[detail][type];
      pass.draw(count, square.count[type], first, square.first[type]);
    }
  }

  /** Stands lines until the frame's time is used. */
  private build(): void {
    let until = 0;
    for (;;) {
      if (!this.job) {
        for (const [id, entry] of this.towns) {
          if (!entry.dirty) continue;
          entry.dirty = false;
          this.job = { id, steps: this.stand(entry.town) };
          break;
        }
        if (!this.job) return;
      }
      until ||= performance.now() + BUDGET;
      const step = this.job.steps.next();
      if (step.done) {
        const entry = this.towns.get(this.job.id)!;
        this.destroyMesh(entry.mesh);
        entry.mesh = step.value;
        this.job = null;
      }
      if (performance.now() >= until) return;
    }
  }

  /** The point of the ground there, from the planet's centre; null within `clear` of a road. */
  private foot(plane: Plane, x: number, y: number, clear: number): Vec3 | null {
    const dir = plane.from(x, y);
    if (this.ground.edges(dir).road < clear) return null;
    const r = this.body.radius + this.ground.heightAt(dir);
    return [dir[0] * r, dir[1] * r, dir[2] * r];
  }

  /** The pieces of a town's lines on the ground as it is, a few a step. */
  private *stand(town: Town): Generator<void, Mesh | null> {
    const plane = new Plane(this.body.radius, town.origin);
    const { east, north } = plane;
    /** Pieces of each type, by square. */
    const grouped = new Map<string, Piece[][]>();
    const add = (x: number, y: number, type: number, piece: Piece): void => {
      const key = `${Math.floor(x / SQUARE)}:${Math.floor(y / SQUARE)}`;
      let types = grouped.get(key);
      if (!types) grouped.set(key, (types = Array.from({ length: TYPES }, () => [])));
      types[type].push(piece);
    };
    let samples = 0;
    for (const border of town.borders) {
      const [x0, y0] = border.from;
      const dx = border.to[0] - x0, dy = border.to[1] - y0;
      const length = Math.hypot(dx, dy);
      if (length < 0.5) continue;
      const seed = seedOf(border);
      const next = random(seed);
      const hedge = border.kind === "hedge";
      const yard = length < YARD;
      const type = hedge ? HEDGEROW : yard && next() < 0.5 ? PICKET_FENCE : RAIL_FENCE;
      const own = Math.floor(next() * 0x100000000);
      const up = plane.from(x0 + dx / 2, y0 + dy / 2);

      const pieces = Math.max(1, Math.round(length / PIECE[border.kind]));
      const feet: (Vec3 | null)[] = [];
      for (let k = 0; k <= pieces; k++) {
        feet.push(this.foot(plane, x0 + (dx * k) / pieces, y0 + (dy * k) / pieces, CLEAR));
        if (++samples % SAMPLES === 0) yield;
      }
      for (let k = 0; k < pieces; k++) {
        const a = feet[k], b = feet[k + 1];
        if (!a || !b) continue;
        const code = type | (hedge && yard ? LOW : 0)
          | (k === 0 || !feet[k - 1] ? CLOSED_A : 0) | (k === pieces - 1 || !feet[k + 2] ? CLOSED_B : 0);
        const t = (k + 0.5) / pieces;
        add(x0 + dx * t, y0 + dy * t, type, { a, b, up, along: (length * k) / pieces, code, seed: own });
      }

      // Trees and bushes stand in seven hedges of ten.
      if (!hedge || yard || next() >= 0.7) continue;
      // One metre along the line.
      const ux = dx / length, uy = dy / length;
      const ahead: Vec3 = [east[0] * ux + north[0] * uy, east[1] * ux + north[1] * uy, east[2] * ux + north[2] * uy];
      for (let s = 9 + 8 * next(); s < length - 4; s += 9 + 8 * next()) {
        const x = x0 + ux * s, y = y0 + uy * s;
        const a = this.foot(plane, x, y, BUSH_CLEAR);
        const leaves = Math.floor(next() * 0x100000000);
        if (a) add(x, y, BUSH, { a, b: [a[0] + ahead[0], a[1] + ahead[1], a[2] + ahead[2]], up, along: 0, code: BUSH, seed: leaves });
        if (++samples % SAMPLES === 0) yield;
      }
    }
    return this.upload(grouped);
  }

  private upload(grouped: ReadonlyMap<string, readonly (readonly Piece[])[]>): Mesh | null {
    let total = 0;
    for (const types of grouped.values()) for (const pieces of types) total += pieces.length;
    if (total === 0) return null;

    const bytes = new ArrayBuffer(total * STRIDE);
    const floats = new Float32Array(bytes), shorts = new Int16Array(bytes), words = new Uint32Array(bytes);
    const squares: Square[] = [];
    let index = 0;
    for (const types of grouped.values()) {
      const origin = mean(types.flatMap((pieces) => pieces.map((p) => p.a)));
      let radius = 0;
      const first: number[] = [], count: number[] = [];
      for (const pieces of types) {
        first.push(index);
        count.push(pieces.length);
        for (const { a, b, up, along, code, seed } of pieces) {
          const o = index * STRIDE;
          const f = o / 4;
          for (let k = 0; k < 3; k++) {
            floats[f + k] = a[k] - origin[k];
            floats[f + 3 + k] = b[k] - origin[k];
            shorts[o / 2 + 12 + k] = Math.round(up[k] * 32767);
          }
          floats[f + 8] = along;
          words[f + 9] = (code | (squares.length << 16)) >>> 0;
          words[f + 10] = seed;
          // Room for a tree's crown past the ends.
          radius = Math.max(radius, Math.hypot(floats[f], floats[f + 1], floats[f + 2]) + 10, Math.hypot(floats[f + 3], floats[f + 4], floats[f + 5]) + 10);
          index++;
        }
      }
      squares.push({ origin, radius, first, count, distance: Infinity, seen: false });
    }

    const centre = mean(squares.map((s) => s.origin));
    let radius = 0;
    for (const s of squares) radius = Math.max(radius, Math.hypot(s.origin[0] - centre[0], s.origin[1] - centre[1], s.origin[2] - centre[2]) + s.radius);
    // Not mappedAtCreation: WebKit loses data written that way.
    const instances = this.device.createBuffer({ size: bytes.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(instances, 0, bytes);
    // NaN equals nothing, so the first update sends every origin.
    const data = new Float32Array(4 * squares.length).fill(NaN);
    const origins = this.device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.meshBytes += instances.size + origins.size;
    const bindGroup = this.device.createBindGroup({ layout: this.squaresLayout, entries: [{ binding: 0, resource: { buffer: origins } }] });
    return { centre, radius, squares, instances, origins, data, bindGroup, near: false };
  }

  private destroyMesh(mesh: Mesh | null): void {
    if (!mesh) return;
    this.meshBytes -= mesh.instances.size + mesh.origins.size;
    mesh.instances.destroy();
    mesh.origins.destroy();
  }
}

function mean(points: readonly Vec3[]): Vec3 {
  let x = 0, y = 0, z = 0;
  for (const p of points) {
    x += p[0];
    y += p[1];
    z += p[2];
  }
  return [x / points.length, y / points.length, z / points.length];
}
