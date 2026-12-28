/**
 * Draws the buildings of towns: a few boxes and a roof for each lot, stood on
 * the ground a few lots a frame and sent once when a town changes.
 */
import { bodyWgsl, type Body } from "../bodies/body.ts";
import { DEPTH_FORMAT, HDR_FORMAT, SCENE_SAMPLES, type Lighting, type ShadowCascade, type ShadowCaster, type Vec3, type ViewState } from "../contracts.ts";
import { random } from "../flora/builder.ts";
import { cross, rotate } from "../nav/math.ts";
import type { VectorRegion } from "../vector/types.ts";
import frameShader from "../frame.wgsl" with { type: "text" };
import source from "./buildings.wgsl" with { type: "text" };
import { Plane } from "./plane.ts";
import { BUILDINGS, type BuildingKind, type Looks, type Lot, type Town, type TownId, type Wall } from "./types.ts";

/** Buildings are drawn this far, and from no higher, metres. */
const REACH = 6000;
/** Side of the squares whose buildings are culled and placed together, metres. */
const SQUARE = 128;
/** Milliseconds a frame for standing buildings on the ground: as a rule, and until those of a town that has just come stand. */
const BUDGET = 1;
const FIRST_BUDGET = 4;
/** Bytes of `Instance` in buildings.wgsl. */
const STRIDE = 64;
/** How far the plinth reaches below the lowest ground under it, metres. */
const SUNK = 0.5;
const WALLS: readonly Wall[] = ["boards", "plaster", "stone", "timber"];
/** Of an old town's church where the houses are timbered. */
const CHURCH_STONE = [0.36, 0.32, 0.26] as const;
/** How far an old house in a row may lie below the highest ground under it, so that its door stays near the street. */
const DUG = 1.2;
/** Colours that stand in for the town's on some buildings, the more the higher its variety. Linear. */
const WALL_COLOURS = [[0.28, 0.05, 0.03], [0.5, 0.31, 0.1], [0.72, 0.7, 0.64], [0.19, 0.25, 0.3], [0.23, 0.2, 0.16]] as const;
const ROOF_COLOURS = [[0.05, 0.055, 0.065], [0.2, 0.06, 0.035], [0.09, 0.09, 0.08]] as const;

/** A lot found fit to build on. */
interface Stood {
  readonly lot: Lot;
  /** Of the plinth's foot above sea level, and of the floor above the foot. */
  readonly foot: number;
  readonly floor: number;
}

/** One instance before it is packed. */
interface Part {
  readonly dir: Vec3;
  readonly front: Vec3;
  readonly foot: number;
  readonly floor: number;
  readonly halfWidth: number;
  readonly halfDepth: number;
  readonly wall: number;
  readonly roof: number;
  /** `code` of buildings.wgsl without the square. */
  readonly code: number;
  readonly seed: number;
  readonly wallColour: readonly number[];
  readonly roofColour: readonly number[];
  /** Metres from the plinth's foot to the highest point. */
  readonly height: number;
}

interface Square {
  readonly origin: Vec3;
  readonly radius: number;
  readonly first: number;
  readonly count: number;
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
  /** Metres from the origin that its lots reach. */
  radius: number;
  dirty: boolean;
  /** The buildings as last made whole, shown until their successors are. */
  mesh: Mesh | null;
}

/** Unit box faces and roofs as triangles of (u, v, part, face); see `shape` in buildings.wgsl. */
function unitBody(): Float32Array<ArrayBuffer> {
  const out: number[] = [];
  const quad = [-1, 0, 1, 0, 1, 1, -1, 0, 1, 1, -1, 1];
  const triangle = [-1, 0, 1, 0, 0, 1];
  const add = (part: number, faces: number, corners: readonly number[]): void => {
    for (let face = 0; face < faces; face++) {
      for (let i = 0; i < corners.length; i += 2) out.push(corners[i], corners[i + 1], part, face);
    }
  };
  add(0, 4, quad); // walls with their plinth
  add(1, 4, quad); // tower
  add(2, 2, triangle); // gable ends
  add(3, 2, quad); // gabled roof
  add(4, 4, quad); // hipped roof
  add(5, 5, quad); // chimney and its top
  add(6, 4, triangle); // spire
  return new Float32Array(out);
}

function colourOf(base: readonly number[], others: readonly (readonly number[])[], variety: number, next: () => number): number[] {
  const other = others[Math.floor(next() * others.length)];
  const share = next() < 0.6 * variety ? 0.4 + 0.6 * next() : 0;
  const shade = 1 + variety * (next() - 0.5) * 0.5;
  return base.map((c, i) => Math.min(1, (c + (other[i] - c) * share) * shade));
}

/** The instances of a building: its body, and behind some houses a lower wing. */
function partsOf(plane: Plane, looks: Looks, { lot, foot, floor }: Stood, out: Part[]): void {
  const next = random(lot.seed);
  const { kind } = lot;
  const house = kind === "house" || kind === "large";
  const old = kind === "row" || kind === "back" || kind === "inn";
  const c = Math.cos(lot.yaw), s = Math.sin(lot.yaw);
  const { east, north } = plane;
  const front: Vec3 = [east[0] * c + north[0] * s, east[1] * c + north[1] * s, east[2] * c + north[2] * s];
  const least = kind === "inn" ? 3 : 1, most = kind === "inn" ? 4 : kind === "back" ? 2 : 7;
  const storeys = house || old ? Math.max(least, Math.min(most, Math.round(lot.storeys))) : 1;
  const tall: Record<BuildingKind, number> = { house: storeys, large: storeys, barn: 1.6, shed: 0.85, church: 2.2, row: storeys, back: storeys, inn: storeys };
  // Neighbours in an old row differ a little in the height of their floors.
  const wall = tall[kind] * (looks.storeyHeight + (old ? (next() - 0.5) * 0.4 : 0));
  const jitter = (next() - 0.5) * 10;
  const pitch = kind === "row" || kind === "inn" ? Math.min(60, looks.pitch + jitter)
    : kind === "back" ? Math.max(35, Math.min(45, looks.pitch - 10 + jitter))
    : kind === "barn" ? Math.max(20, Math.min(35, looks.pitch - 10 + jitter))
    : kind === "church" ? 45 + next() * 10
    : kind === "shed" ? looks.pitch * 0.7
    : looks.pitch + jitter;
  const slope = Math.tan((pitch * Math.PI) / 180);
  const hipped = kind === "inn" || (kind === "large" && next() < 0.5);
  const flat = kind === "shed" && next() < 0.4;
  const stoneChurch = kind === "church" && looks.wall === "timber";
  // Old houses take a whole colour of the palette, not a tint towards it.
  const palette = old ? looks.palette : undefined;
  const base = stoneChurch ? CHURCH_STONE
    : palette?.length && next() < looks.variety ? palette[Math.floor(next() * palette.length)]
    : looks.wallColour;
  const wallColour = colourOf(base, palette || stoneChurch ? [base] : WALL_COLOURS, looks.variety, next);
  const roofColour = colourOf(looks.roofColour, ROOF_COLOURS, looks.variety, next);
  if (kind === "church") for (let i = 0; i < 3; i++) wallColour[i] += (0.75 - wallColour[i]) * 0.6;
  const chimney = (house || kind === "row" || kind === "inn") && looks.chimneys
    ? 32 | (Math.floor(next() * 8) << 12) | (next() < 0.5 ? 0x8000 : 0)
    : 0;
  const winged = kind === "house" && lot.width >= 8 && lot.depth >= 10 && next() < 0.35;
  const material = WALLS.indexOf(stoneChurch ? "stone" : looks.wall) << 7;
  // Narrow houses more often turn their gable to the street.
  const gabled = kind === "row" && next() < (lot.width < 6.5 ? 0.65 : lot.width < 9 ? 0.35 : 0.2);
  // Upper floors that jut out over the street, or the taller tower of a town's large church.
  const jetty = kind === "row" && looks.wall === "timber" && storeys > 1 && next() < 0.35;
  const grand = kind === "church" && lot.depth > 26 && (looks.wall === "timber" || (looks.wall === "stone" && !!looks.palette));

  /** A body `dz` metres towards the front of the lot's middle and `dx` to the side. */
  const body = (dx: number, dz: number, halfWidth: number, halfDepth: number, wallHeight: number, floors: number, ridgeZ: boolean, extra: number): void => {
    const half = ridgeZ ? halfWidth : halfDepth;
    const roof = flat ? 0.12 : half * slope;
    const spire = kind === "church" ? (grand ? 8 : 2.5) + 4 * Math.min(0.45 * halfWidth, 2.4) : 1;
    out.push({
      dir: plane.from(lot.x + c * dz - s * dx, lot.y + s * dz + c * dx),
      front, foot, floor, halfWidth, halfDepth, wall: wallHeight, roof,
      code: BUILDINGS.indexOf(kind) | (hipped ? 8 : 0) | (ridgeZ ? 16 : 0) | (jetty || grand ? 64 : 0) | material | (floors << 9) | extra,
      seed: lot.seed,
      wallColour, roofColour,
      height: floor + wallHeight + roof + spire,
    });
  };

  const w = lot.width / 2, d = lot.depth / 2;
  if (!winged) {
    body(0, 0, w, d, wall, storeys, kind === "row" ? gabled : d > w, chimney);
    return;
  }
  // The wing takes the back of the footprint, a little in from one side so that
  // no two walls lie in one plane.
  const mainHalf = 0.65 * d, wingHalf = 0.55 * w;
  body(0, d - mainHalf, w, mainHalf, wall, storeys, mainHalf > w, chimney);
  const side = next() < 0.5 ? -1 : 1;
  body(side * (w - wingHalf - 0.15), -d / 2, wingHalf, d / 2, looks.storeyHeight * (storeys > 1 ? 1 : 0.85), 1, true, 0);
}

export class Buildings implements ShadowCaster {
  private readonly pipeline: GPURenderPipeline;
  private readonly casterPipeline: GPURenderPipeline;
  private readonly squaresLayout: GPUBindGroupLayout;
  private readonly geometry: GPUBuffer;
  private readonly vertices: number;
  private readonly towns = new Map<TownId, Entry>();
  private job: { id: TownId; steps: Generator<void, Mesh | null> } | null = null;
  private meshBytes = 0;
  /** Too high for any building to be seen. */
  private high = false;
  /** What a town that has just come has to show is not there yet. */
  private first = false;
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
    const unit = unitBody();
    this.vertices = unit.length / 4;
    this.geometry = device.createBuffer({ size: unit.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.geometry, 0, unit);
    this.squaresLayout = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } }],
    });
    const [shared, stages] = source.split("//#shadow");
    const [shadow, scene] = stages.split("//#scene");
    const module = device.createShaderModule({ label: "buildings", code: `${bodyWgsl(body)}${frameShader}\n${lighting.wgsl}\n${shared}${scene}` });
    const caster = device.createShaderModule({ label: "building shadows", code: `${shared}${shadow}` });
    const buffers: GPUVertexBufferLayout[] = [
      { arrayStride: 16, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x4" }] },
      {
        arrayStride: STRIDE,
        stepMode: "instance",
        attributes: [
          { shaderLocation: 1, offset: 0, format: "float32x3" },
          { shaderLocation: 2, offset: 12, format: "snorm16x4" },
          { shaderLocation: 3, offset: 20, format: "snorm16x4" },
          { shaderLocation: 4, offset: 28, format: "float32x4" },
          { shaderLocation: 5, offset: 44, format: "float32" },
          { shaderLocation: 6, offset: 48, format: "uint32x2" },
          { shaderLocation: 7, offset: 56, format: "unorm8x4" },
          { shaderLocation: 8, offset: 60, format: "unorm8x4" },
        ],
      },
    ];
    this.pipeline = device.createRenderPipeline({
      label: "buildings",
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, this.squaresLayout, lighting.layout] }),
      vertex: { module, entryPoint: "vs", buffers },
      fragment: { module, entryPoint: "fs", targets: [{ format: HDR_FORMAT }] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "greater" },
      multisample: { count: SCENE_SAMPLES },
    });
    this.casterPipeline = device.createRenderPipeline({
      label: "building shadows",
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
    this.first = true;
    let radius = 0;
    for (const { x, y, width, depth } of town.lots) radius = Math.max(radius, Math.sqrt(x * x + y * y) + Math.sqrt(width * width + depth * depth) / 2);
    if (entry) {
      entry.town = town;
      entry.radius = radius;
      entry.dirty = true;
    } else {
      this.towns.set(id, { town, radius, dirty: true, mesh: null });
    }
  }

  /** The ground changed there: buildings are stood on it again. */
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
      for (const square of mesh.squares) if (square.seen) pass.draw(this.vertices, square.count, 0, square.first);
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
        if (square.distance - square.radius > 1.5 * cascade.radius) continue;
        pass.draw(this.vertices, square.count, 0, square.first);
      }
    }
  }

  /** Stands buildings until the frame's time is used. */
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
        if (!this.job) {
          this.first = false;
          return;
        }
      }
      until ||= performance.now() + (this.first ? FIRST_BUDGET : BUDGET);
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

  /** The buildings of a town on the ground as it is, a lot a step. */
  private *stand(town: Town): Generator<void, Mesh | null> {
    const plane = new Plane(this.body.radius, town.origin);
    const stood: Stood[] = [];
    for (const lot of town.lots) {
      const c = Math.cos(lot.yaw), s = Math.sin(lot.yaw);
      const stepped = lot.kind === "row" || lot.kind === "back" || lot.kind === "inn";
      let low = Infinity, high = -Infinity, door = 0, clear = true;
      // Corners, the middles of the sides and the centre.
      for (let k = 0; k < 9 && clear; k++) {
        const dz = ((k % 3) - 1) * (lot.depth / 2), dx = (Math.floor(k / 3) - 1) * (lot.width / 2);
        const dir = plane.from(lot.x + c * dz - s * dx, lot.y + s * dz + c * dx);
        // An old town's houses front right on the street.
        if (this.ground.edges(dir).road < (stepped ? 0 : 0.5)) {
          clear = false;
        } else {
          const h = this.ground.heightAt(dir);
          low = Math.min(low, h);
          high = Math.max(high, h);
          // The middle of the front.
          if (k === 5) door = h;
        }
      }
      // Rows step down slopes: their floors follow the ground at the door, not the highest under them.
      const level = stepped ? Math.min(high, Math.max(door + 0.25, high - DUG)) : high;
      if (clear) stood.push({ lot, foot: low - SUNK, floor: level - low + SUNK });
      yield;
    }
    return this.upload(plane, town.looks, stood);
  }

  private upload(plane: Plane, looks: Looks, stood: readonly Stood[]): Mesh | null {
    const grouped = new Map<string, Part[]>();
    let count = 0;
    for (const one of stood) {
      // A wing stays in its house's square.
      const key = `${Math.floor(one.lot.x / SQUARE)}:${Math.floor(one.lot.y / SQUARE)}`;
      let parts = grouped.get(key);
      if (!parts) grouped.set(key, (parts = []));
      const before = parts.length;
      partsOf(plane, looks, one, parts);
      count += parts.length - before;
    }
    if (count === 0) return null;

    const bytes = new ArrayBuffer(count * STRIDE);
    const floats = new Float32Array(bytes), shorts = new Int16Array(bytes), words = new Uint32Array(bytes), colours = new Uint8Array(bytes);
    const squares: Square[] = [];
    const R = this.body.radius;
    let index = 0;
    for (const parts of grouped.values()) {
      const at = parts.map((p): Vec3 => [p.dir[0] * (R + p.foot), p.dir[1] * (R + p.foot), p.dir[2] * (R + p.foot)]);
      const origin = mean(at);
      let radius = 0;
      const first = index;
      for (let i = 0; i < parts.length; i++, index++) {
        const part = parts[i];
        const x = at[i][0] - origin[0], y = at[i][1] - origin[1], z = at[i][2] - origin[2];
        const { halfWidth: w, halfDepth: d, height, dir, front } = part;
        radius = Math.max(radius, Math.sqrt(x * x + y * y + z * z) + Math.sqrt(w * w + d * d + height * height) + 1);
        // Made square to up again in the shader.
        const right = cross(dir, front);
        const forward = cross(right, dir);
        const length = Math.sqrt(forward[0] * forward[0] + forward[1] * forward[1] + forward[2] * forward[2]);
        const o = index * STRIDE;
        floats.set([x, y, z], o / 4);
        for (let k = 0; k < 3; k++) {
          shorts[o / 2 + 6 + k] = Math.round(dir[k] * 32767);
          shorts[o / 2 + 10 + k] = Math.round((forward[k] / length) * 32767);
          colours[o + 56 + k] = Math.round(part.wallColour[k] * 255);
          colours[o + 60 + k] = Math.round(part.roofColour[k] * 255);
        }
        floats.set([w, d, part.floor, part.wall, part.roof], o / 4 + 7);
        words[o / 4 + 12] = (part.code | (squares.length << 16)) >>> 0;
        words[o / 4 + 13] = part.seed >>> 0;
      }
      squares.push({ origin, radius, first, count: parts.length, distance: Infinity, seen: false });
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
