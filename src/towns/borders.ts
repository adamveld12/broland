/**
 * Draws the fences and hedges of towns: short pieces along each line, both ends
 * stood on the ground. Each square of land holds them at the level of detail
 * its distance asks for, long pieces of few triangles far off, stood there a few
 * a frame and sent once.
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
/** How far each level of detail goes, metres. */
const LEVELS = [400, 1500, REACH];
/** A square turns coarser only this much further than it turns finer, so that it does not go to and fro. */
const HOLD = 1.15;
/** Side of the squares whose pieces are culled and built together, and of the blocks of squares that share buffers. */
const SQUARE = 128;
const BLOCK = 4;
/** Milliseconds a frame for standing pieces on the ground: as a rule, and until those of a town that has just come stand. */
const BUDGET = 1;
const FIRST_BUDGET = 4;
/** Ground heights looked up in one step of that. */
const SAMPLES = 8;
/** Bytes of `Instance` in borders.wgsl. */
const STRIDE = 44;
/** Lengths of pieces at each level, metres, stretched so that a whole number fits; 0 where there are none. */
const PIECE = { fence: [2.5, 5, 0], hedge: [2, 8, 20] };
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

/** A fence or hedge, as cut into near pieces. */
interface Line {
  /** Where it begins, and to its end, on the town's plane. */
  readonly x: number;
  readonly y: number;
  readonly dx: number;
  readonly dy: number;
  readonly length: number;
  readonly pieces: number;
  readonly type: number;
  /** `code` of borders.wgsl, but for the closed ends. */
  readonly code: number;
  readonly seed: number;
  readonly up: Vec3;
}

/**
 * The near pieces `from` up to `to` of a line: those in one square. Every level
 * divides the same stretch, so that squares of different levels meet.
 */
interface Run {
  readonly line: Line;
  readonly from: number;
  to: number;
}

/** A tree or bush, `s` metres along its hedge. */
interface Bush {
  readonly line: Line;
  readonly s: number;
  readonly seed: number;
}

interface Square {
  readonly i: number;
  readonly j: number;
  readonly dir: Vec3;
  /** From the planet's centre, at the height of the ground once it is known. */
  centre: Vec3;
  readonly runs: Run[];
  readonly bushes: Bush[];
  block: Block;
  /** By level and type: where its instances lie in the block's buffer, and how many fit there. */
  readonly first: number[][];
  readonly room: number[][];
  /** By level, the number of each type as built; null if not built. */
  readonly built: (readonly number[] | null)[];
  /** A bit for each level built on ground that has changed since. */
  stale: number;
  /** The level its distance asks for, LEVELS.length beyond reach; the level drawn, -1 for none. */
  want: number;
  shown: number;
  /** From the camera, at the last update. */
  distance: number;
  seen: boolean;
}

/** Neighbouring squares with one buffer for each level, so that they take few draws. */
interface Block {
  readonly squares: Square[];
  /** Instances of each level. */
  readonly room: number[];
  readonly buffers: (GPUBuffer | null)[];
  /** Squares built at each level: the buffer goes with the last. */
  readonly users: number[];
}

interface Mesh {
  readonly plane: Plane;
  /** What all instances are measured from. */
  readonly origin: Vec3;
  readonly centre: Vec3;
  readonly radius: number;
  readonly squares: readonly Square[];
  readonly blocks: readonly Block[];
  readonly uniform: GPUBuffer;
  /** What `uniform` holds: the origin from the camera. */
  readonly data: Float32Array<ArrayBuffer>;
  readonly bindGroup: GPUBindGroup;
  /** Within reach at the last update. */
  near: boolean;
}

interface Entry {
  town: Town;
  /** The lines being shown. */
  mesh: Mesh | null;
  /** Those of a changed town, shown once they are built. */
  next: Mesh | null;
}

/** A square's instances, type after type with the room each has, and how many there are. */
interface Stood {
  readonly bytes: ArrayBuffer;
  readonly count: readonly number[];
}

interface Job {
  readonly mesh: Mesh;
  readonly square: Square;
  readonly level: number;
  readonly steps: Generator<void, Stood>;
}

/** The vertices of one type in the unit mesh. */
interface Range {
  readonly first: number;
  readonly count: number;
}

/**
 * Triangles of (x, y, z, part, normal, w) for each type: near, near as cast into
 * the wider shadow maps, and the two levels further off; see `shape` in borders.wgsl.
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
  /** A fence from afar: flat posts and rails. */
  const thinFence = (): void => {
    for (const part of [POST, END_POST]) quad((u, v) => vertex(part, 0.05 * (2 * u - 1), v ? 1.1 : -0.2, 0, 0, 0, 1));
    for (const y of [0.35, 0.65, 0.95]) quad((u, v) => vertex(RAIL, u, v ? y + 0.045 : y - 0.045, 0, 0, 0, 1));
  };
  // The ring of 3 spans is every other point of that of 6, so that the levels meet.
  const hedge = (segments: number, spans: number, caps = true): void => {
    for (let i = 0; i < segments; i++) {
      for (let j = 0; j < spans; j++) quad((u, v) => vertex(BODY, (i + u) / segments, (j + v) / spans, 1));
    }
    for (const end of caps ? [0, 1] : []) {
      for (let j = 0; j < spans; j++) {
        vertex(CAP, end, 0, 0);
        vertex(CAP, end, j / spans, 1);
        vertex(CAP, end, (j + 1) / spans, 1);
      }
    }
  };
  const trunk = (sides: number): void => {
    for (let i = 0; i < sides; i++) {
      quad((u, v) => {
        const a = (2 * Math.PI * (i + u)) / sides;
        vertex(TRUNK, Math.cos(a), v, Math.sin(a));
      });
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
    trunk(sides);
  };
  /** A crown of eight triangles, its points out so far that it is as large as the round one. */
  const farBush = (sides: number): void => {
    const r = 1.25;
    for (const x of [-r, r]) {
      for (const y of [-r, r]) {
        for (const z of [-r, r]) {
          vertex(CROWN, x, 0, 0);
          vertex(CROWN, 0, y, 0);
          vertex(CROWN, 0, 0, z);
        }
      }
    }
    trunk(sides);
  };

  const range = (make: () => void): Range => {
    const first = out.length / 8;
    make();
    return { first, count: out.length / 8 - first };
  };
  const rails = range(railFence), pickets = range(picketFence), thin = range(thinFence);
  const ranges = [
    [rails, pickets, range(() => hedge(4, 6)), range(() => bush(10, 7, 5))],
    [rails, pickets, range(() => hedge(1, 6)), range(() => bush(6, 4, 4))],
    [thin, thin, range(() => hedge(1, 3)), range(() => farBush(3))],
    [thin, thin, range(() => hedge(1, 3, false)), range(() => farBush(0))],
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
  private readonly originLayout: GPUBindGroupLayout;
  private readonly geometry: GPUBuffer;
  private readonly ranges: readonly (readonly Range[])[];
  private readonly towns = new Map<TownId, Entry>();
  private job: Job | null = null;
  private meshBytes = 0;
  /** Some square still waits to be built. */
  private pending = false;
  /** What a town that has just come, or come near, has to show is not there yet. */
  private first = false;
  /** Metres to the road at the point `foot` last gave. */
  private road = 0;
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
    this.originLayout = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: "uniform" } }],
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
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, this.originLayout, lighting.layout] }),
      vertex: { module, entryPoint: "vs", buffers },
      fragment: { module, entryPoint: "fs", targets: [{ format: HDR_FORMAT }] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "greater" },
      multisample: { count: SCENE_SAMPLES },
    });
    this.casterPipeline = device.createRenderPipeline({
      label: "border shadows",
      layout: device.createPipelineLayout({ bindGroupLayouts: [casterLayout, this.originLayout] }),
      vertex: { module: caster, entryPoint: "vs_shadow", buffers },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "greater" },
    });
  }

  /** A town as made was added or replaced, or with `null` taken away. */
  set(id: TownId, town: Town | null): void {
    let entry = this.towns.get(id);
    if (entry?.town === town) return;
    const mesh = town && this.plan(town);
    if (entry) this.destroyMesh(entry.next);
    if (!town) {
      if (entry) this.destroyMesh(entry.mesh);
      this.towns.delete(id);
      return;
    }
    if (!entry) this.towns.set(id, (entry = { town, mesh: null, next: null }));
    this.first = true;
    entry.town = town;
    entry.next = null;
    // The old lines stay until the new are built; without either there is nothing to wait for.
    if (entry.mesh && mesh) {
      entry.next = mesh;
    } else {
      this.destroyMesh(entry.mesh);
      entry.mesh = mesh;
    }
    this.pending = true;
  }

  /** The ground changed there: the squares on it are stood again. */
  invalidate(regions: readonly VectorRegion[]): void {
    const R = this.body.radius;
    for (const entry of this.towns.values()) {
      const mesh = entry.next ?? entry.mesh;
      if (!mesh) continue;
      const o = mesh.plane.origin;
      for (const { centre, radius } of regions) {
        if (Math.hypot(o[0] - centre[0], o[1] - centre[1], o[2] - centre[2]) * R >= radius + mesh.radius) continue;
        for (const square of mesh.squares) {
          const d = square.dir;
          if (Math.hypot(d[0] - centre[0], d[1] - centre[1], d[2] - centre[2]) * R >= radius + SQUARE) continue;
          square.stale = (1 << LEVELS.length) - 1;
          if (this.job?.square === square) this.job = null;
          this.pending = true;
        }
      }
    }
  }

  get inView(): boolean {
    return this.seen;
  }

  get settled(): boolean {
    return this.high || !this.pending;
  }

  get gpuBytes(): number {
    return this.geometry.size + this.meshBytes;
  }

  /** Call before the scene pass. */
  update(view: ViewState, aspect: number): void {
    this.seen = false;
    const camera = view.surfacePos;
    const altitude = Math.hypot(camera[0], camera[1], camera[2]) - this.body.radius;
    const high = altitude > REACH + this.body.maxHeight || (view.altitudeGround ?? altitude) > REACH;
    if (high && !this.high) {
      for (const { mesh, next } of this.towns.values()) {
        if (mesh) this.drop(mesh);
        if (next) this.drop(next);
      }
    }
    this.high = high;
    if (high) return;

    const forward = rotate(view.orientation, [0, 0, -1], this.forward);
    const cone = Math.atan(Math.tan(view.fovY / 2) * Math.hypot(1, aspect));
    for (const { mesh, next } of this.towns.values()) {
      if (mesh) this.look(mesh, camera, forward, cone);
      if (next) this.look(next, camera, forward, cone);
    }
    this.build();
    for (const entry of this.towns.values()) {
      const { next } = entry;
      if (!next || (next.near && next.squares.some(waits))) continue;
      this.destroyMesh(entry.mesh);
      entry.mesh = next;
      entry.next = null;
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
      for (const block of mesh.blocks) this.drawBlock(pass, block, null);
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
      for (const block of mesh.blocks) this.drawBlock(pass, block, cascade);
    }
  }

  /** Squares that lie one after another in a buffer are drawn at once. */
  private drawBlock(pass: GPURenderPassEncoder, block: Block, cascade: ShadowCascade | null): void {
    for (let level = 0; level < LEVELS.length; level++) {
      const buffer = block.buffers[level];
      if (!buffer) continue;
      // Near pieces are simpler in the wider shadow maps.
      const detail = level > 0 ? level + 1 : cascade && cascade.index > 0 ? 1 : 0;
      let bound = false;
      for (let type = 0; type < TYPES; type++) {
        const fence = type === RAIL_FENCE || type === PICKET_FENCE;
        // Fences are too thin for the far cascade.
        if (fence && cascade && cascade.index >= 2) continue;
        let from = 0, to = 0;
        for (let i = 0; i <= block.squares.length; i++) {
          let first = 0, count = 0;
          if (i < block.squares.length) {
            const square = block.squares[i];
            const nearest = square.distance - SQUARE;
            if (square.shown !== level || (cascade ? nearest > 1.5 * cascade.radius : !square.seen) || (fence && nearest > FENCE_REACH)) continue;
            count = square.built[level]![type];
            if (count === 0) continue;
            first = square.first[level][type];
            if (first === to && to > from) {
              to += count;
              continue;
            }
          }
          if (to > from) {
            if (!bound) pass.setVertexBuffer(1, buffer);
            bound = true;
            const range = this.ranges[detail][type];
            pass.draw(range.count, to - from, range.first, from);
          }
          from = first;
          to = first + count;
        }
      }
    }
  }

  /** Where the camera is from a mesh's squares: what each asks for, and whether it is in sight. */
  private look(mesh: Mesh, camera: Vec3, forward: Vec3, cone: number): void {
    const { centre, origin, data, squares } = mesh;
    const near = Math.hypot(centre[0] - camera[0], centre[1] - camera[1], centre[2] - camera[2]) - mesh.radius < REACH;
    if (!near && mesh.near) this.drop(mesh);
    if (near && !mesh.near) this.first = true;
    mesh.near = near;
    if (!near) return;
    // Standing still nothing differs from what the buffer holds, so nothing is sent.
    const ox = origin[0] - camera[0], oy = origin[1] - camera[1], oz = origin[2] - camera[2];
    if (data[0] !== Math.fround(ox) || data[1] !== Math.fround(oy) || data[2] !== Math.fround(oz)) {
      data[0] = ox;
      data[1] = oy;
      data[2] = oz;
      this.device.queue.writeBuffer(mesh.uniform, 0, data);
    }
    for (const square of squares) {
      const x = square.centre[0] - camera[0], y = square.centre[1] - camera[1], z = square.centre[2] - camera[2];
      const d = Math.hypot(x, y, z);
      square.distance = d;
      square.seen = d - SQUARE < REACH && (d <= SQUARE
        || Math.acos(Math.max(-1, Math.min(1, (x * forward[0] + y * forward[1] + z * forward[2]) / d))) <= cone + Math.asin(SQUARE / d));
      if (square.seen) this.seen = true;
      let want = levelAt(d - SQUARE);
      if (want > square.want) want = Math.max(square.want, levelAt((d - SQUARE) / HOLD));
      square.want = want;
      // Other levels go once the one asked for is there.
      if (want === LEVELS.length || (square.built[want] && !waits(square))) {
        for (let level = 0; level < LEVELS.length; level++) if (level !== want) this.release(square, level);
      }
      square.shown = square.built[want] ? want : square.built.findIndex((count) => count !== null);
    }
  }

  /** Stands squares, the nearest first, until the frame's time is used. */
  private build(): void {
    let until = 0;
    for (;;) {
      if (!this.job) {
        let mesh: Mesh | null = null, square: Square | null = null;
        for (const entry of this.towns.values()) {
          const made = entry.next ?? entry.mesh;
          if (!made?.near) continue;
          for (const s of made.squares) {
            if ((square && s.distance >= square.distance) || !waits(s)) continue;
            mesh = made;
            square = s;
          }
        }
        if (!mesh || !square) {
          this.pending = false;
          this.first = false;
          return;
        }
        this.job = { mesh, square, level: square.want, steps: this.stand(mesh, square, square.want) };
      }
      until ||= performance.now() + (this.first ? FIRST_BUDGET : BUDGET);
      const step = this.job.steps.next();
      if (step.done) {
        this.keep(this.job.square, this.job.level, step.value);
        this.job = null;
      }
      if (performance.now() >= until) {
        this.pending = true;
        return;
      }
    }
  }

  /** Sends a square's instances to its place in the block's buffer. */
  private keep(square: Square, level: number, { bytes, count }: Stood): void {
    const { block } = square;
    if (!square.built[level]) block.users[level]++;
    square.built[level] = count;
    square.stale &= ~(1 << level);
    if (level === square.want || square.shown < 0) square.shown = level;
    if (block.room[level] === 0) return;
    let buffer = block.buffers[level];
    if (!buffer) {
      // Not mappedAtCreation: WebKit loses data written that way.
      buffer = block.buffers[level] = this.device.createBuffer({ size: block.room[level] * STRIDE, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
      this.meshBytes += buffer.size;
    }
    let offset = 0;
    for (let type = 0; type < TYPES; type++) {
      if (count[type] > 0) this.device.queue.writeBuffer(buffer, square.first[level][type] * STRIDE, bytes, offset * STRIDE, count[type] * STRIDE);
      offset += square.room[level][type];
    }
  }

  private release(square: Square, level: number): void {
    if (!square.built[level]) return;
    square.built[level] = null;
    const { block } = square;
    if (--block.users[level] > 0) return;
    const buffer = block.buffers[level];
    if (!buffer) return;
    this.meshBytes -= buffer.size;
    buffer.destroy();
    block.buffers[level] = null;
  }

  /** Frees all that is built of a mesh. */
  private drop(mesh: Mesh): void {
    if (this.job?.mesh === mesh) this.job = null;
    for (const square of mesh.squares) {
      for (let level = 0; level < LEVELS.length; level++) this.release(square, level);
      square.shown = -1;
    }
  }

  private destroyMesh(mesh: Mesh | null): void {
    if (!mesh) return;
    this.drop(mesh);
    this.meshBytes -= mesh.uniform.size;
    mesh.uniform.destroy();
  }

  /** A town's lines cut into squares, and the room each level needs; the ground is asked only for its middle. */
  private plan(town: Town): Mesh | null {
    const plane = new Plane(this.body.radius, town.origin);
    const height = this.body.radius + this.ground.heightAt(town.origin);
    const origin: Vec3 = [town.origin[0] * height, town.origin[1] * height, town.origin[2] * height];
    const squares = new Map<string, Square>();
    const squareAt = (x: number, y: number): Square => {
      const i = Math.floor(x / SQUARE), j = Math.floor(y / SQUARE);
      const key = `${i}:${j}`;
      let square = squares.get(key);
      if (!square) {
        const dir = plane.from((i + 0.5) * SQUARE, (j + 0.5) * SQUARE);
        square = {
          i, j, dir, centre: [dir[0] * height, dir[1] * height, dir[2] * height], runs: [], bushes: [], block: null!,
          first: [], room: [], built: LEVELS.map(() => null), stale: 0, want: LEVELS.length, shown: -1, distance: Infinity, seen: false,
        };
        squares.set(key, square);
      }
      return square;
    };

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
      const line: Line = {
        x: x0, y: y0, dx, dy, length, pieces: Math.max(1, Math.round(length / PIECE[border.kind][0])), type,
        code: type | (hedge && yard ? LOW : 0), seed: Math.floor(next() * 0x100000000), up: plane.from(x0 + dx / 2, y0 + dy / 2),
      };
      let square: Square | null = null, run: Run | null = null;
      for (let k = 0; k < line.pieces; k++) {
        const t = (k + 0.5) / line.pieces;
        const here = squareAt(x0 + dx * t, y0 + dy * t);
        if (run && here === square) {
          run.to = k + 1;
          continue;
        }
        square = here;
        run = { line, from: k, to: k + 1 };
        here.runs.push(run);
      }

      // Trees and bushes stand in seven hedges of ten.
      if (!hedge || yard || next() >= 0.7) continue;
      for (let s = 9 + 8 * next(); s < length - 4; s += 9 + 8 * next()) {
        squareAt(x0 + (dx * s) / length, y0 + (dy * s) / length).bushes.push({ line, s, seed: Math.floor(next() * 0x100000000) });
      }
    }
    if (squares.size === 0) return null;

    const blocks = new Map<string, Block>();
    for (const square of squares.values()) {
      const key = `${Math.floor(square.i / BLOCK)}:${Math.floor(square.j / BLOCK)}`;
      let block = blocks.get(key);
      if (!block) {
        block = { squares: [], room: LEVELS.map(() => 0), buffers: LEVELS.map(() => null), users: LEVELS.map(() => 0) };
        blocks.set(key, block);
      }
      square.block = block;
      block.squares.push(square);
    }
    for (const block of blocks.values()) {
      block.squares.sort((a, b) => a.j - b.j || a.i - b.i);
      for (let level = 0; level < LEVELS.length; level++) {
        for (const square of block.squares) {
          const room = [0, 0, 0, square.bushes.length];
          for (const run of square.runs) room[run.line.type] += piecesOf(run, level);
          square.room.push(room);
          square.first.push([0, 0, 0, 0]);
        }
        // Each type's squares lie side by side.
        for (let type = 0; type < TYPES; type++) {
          for (const square of block.squares) {
            square.first[level][type] = block.room[level];
            block.room[level] += square.room[level][type];
          }
        }
      }
    }

    const list = [...squares.values()];
    const centre = mean(list.map((s) => s.centre));
    let radius = 0;
    for (const s of list) radius = Math.max(radius, Math.hypot(s.centre[0] - centre[0], s.centre[1] - centre[1], s.centre[2] - centre[2]) + SQUARE);
    const data = new Float32Array(4).fill(NaN);
    const uniform = this.device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.meshBytes += uniform.size;
    const bindGroup = this.device.createBindGroup({ layout: this.originLayout, entries: [{ binding: 0, resource: { buffer: uniform } }] });
    // NaN equals nothing, so the first look sends the origin.
    return { plane, origin, centre, radius, squares: list, blocks: [...blocks.values()], uniform, data, bindGroup, near: false };
  }

  /** The point of the ground there, from the planet's centre; null within `clear` of a road. */
  private foot(plane: Plane, x: number, y: number, clear: number): Vec3 | null {
    const dir = plane.from(x, y);
    this.road = this.ground.edges(dir).road;
    if (this.road < clear) return null;
    const r = this.body.radius + this.ground.heightAt(dir);
    return [dir[0] * r, dir[1] * r, dir[2] * r];
  }

  /** A square's pieces at a level on the ground as it is, a few points a step. */
  private *stand(mesh: Mesh, square: Square, level: number): Generator<void, Stood> {
    const { plane, origin } = mesh;
    const { east, north } = plane;
    const room = square.room[level];
    const bytes = new ArrayBuffer((room[0] + room[1] + room[2] + room[3]) * STRIDE);
    const floats = new Float32Array(bytes), shorts = new Int16Array(bytes), words = new Uint32Array(bytes);
    const start = [0, room[0], room[0] + room[1], room[0] + room[1] + room[2]];
    const count = [0, 0, 0, 0];
    let height = 0;
    const add = (type: number, a: Vec3, b: Vec3, up: Vec3, along: number, code: number, seed: number): void => {
      const o = (start[type] + count[type]++) * STRIDE;
      const f = o / 4;
      for (let k = 0; k < 3; k++) {
        floats[f + k] = a[k] - origin[k];
        floats[f + 3 + k] = b[k] - origin[k];
        shorts[o / 2 + 12 + k] = Math.round(up[k] * 32767);
      }
      floats[f + 8] = along;
      words[f + 9] = code;
      words[f + 10] = seed;
      height ||= Math.hypot(a[0], a[1], a[2]);
    };
    let samples = 0;
    for (const run of square.runs) {
      const { line } = run;
      const pieces = piecesOf(run, level);
      if (pieces === 0) continue;
      const begin = (line.length * run.from) / line.pieces;
      const length = (line.length * (run.to - run.from)) / line.pieces;
      const step = length / pieces;
      const feet: (Vec3 | null)[] = [];
      // Where the line goes on in another square, its end is closed if a road may have taken the piece there.
      let closedA = run.from === 0, closedB = run.to === line.pieces;
      for (let k = 0; k <= pieces; k++) {
        const t = (begin + (length * k) / pieces) / line.length;
        feet.push(this.foot(plane, line.x + line.dx * t, line.y + line.dy * t, CLEAR));
        if (k === 0) closedA ||= this.road < CLEAR + step;
        if (k === pieces) closedB ||= this.road < CLEAR + step;
        if (++samples % SAMPLES === 0) yield;
      }
      for (let k = 0; k < pieces; k++) {
        const a = feet[k], b = feet[k + 1];
        if (!a || !b) continue;
        const code = line.code
          | ((k === 0 ? closedA : !feet[k - 1]) ? CLOSED_A : 0) | ((k === pieces - 1 ? closedB : !feet[k + 2]) ? CLOSED_B : 0);
        add(line.type, a, b, line.up, begin + (length * k) / pieces, code, line.seed);
      }
    }
    for (const { line, s, seed } of square.bushes) {
      // One metre along the line.
      const ux = line.dx / line.length, uy = line.dy / line.length;
      const a = this.foot(plane, line.x + ux * s, line.y + uy * s, BUSH_CLEAR);
      if (a) {
        const b: Vec3 = [a[0] + east[0] * ux + north[0] * uy, a[1] + east[1] * ux + north[1] * uy, a[2] + east[2] * ux + north[2] * uy];
        add(BUSH, a, b, line.up, 0, BUSH, seed);
      }
      if (++samples % SAMPLES === 0) yield;
    }
    if (height) square.centre = [square.dir[0] * height, square.dir[1] * height, square.dir[2] * height];
    return { bytes, count };
  }
}

/** The level of detail for a distance, LEVELS.length beyond reach. */
function levelAt(distance: number): number {
  let level = 0;
  while (level < LEVELS.length && distance >= LEVELS[level]) level++;
  return level;
}

/** Whether a square is to be built at the level it asks for. */
function waits({ want, built, stale }: Square): boolean {
  return want < LEVELS.length && (!built[want] || (stale & (1 << want)) !== 0);
}

/** How many pieces a run has at a level, before roads take any. */
function piecesOf({ line, from, to }: Run, level: number): number {
  if (level === 0) return to - from;
  const piece = PIECE[line.type === HEDGEROW ? "hedge" : "fence"][level];
  return piece ? Math.max(1, Math.round((line.length * (to - from)) / line.pieces / piece)) : 0;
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
