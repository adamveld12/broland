/**
 * Lakes near the camera, whose waves move their surface: a quadtree of grids in each
 * lake's own plane, morphing between levels as the terrain's tiles do (Strugar 2009,
 * "Continuous distance-dependent level of detail"), cut to the shore by a map of
 * the lake. Further away a lake is its flat mesh (mesh.ts).
 */
import type { Body } from "../bodies/body.ts";
import type { Vec3 } from "../contracts.ts";
import { LAKE_WAVE_RANGE } from "../ocean/index.ts";
import { Mirror } from "../upload.ts";
import type { ResolvedArea, ResolvedCurve } from "../vector/types.ts";
import { tangentBasis, toMetres } from "./flow.ts";
import mapSource from "./lakemap.wgsl" with { type: "text" };
import { simplify } from "./mesh.ts";

/** Lakes drawn with waves at once; as `Lakes` in rivers.wgsl. */
const MAX_LAKES = 16;
/** Texels a side of a lake's map. */
const MAP = 512;
/** Quads a side of a node's grid. */
export const QUADS = 32;
/** Side of the finest nodes, metres: vertices 0.25 m apart. */
const LEAF = 8;
/** A node is split while the camera is nearer than half this many of its sides; rivers.wgsl morphs up to all of them. */
export const RANGE = 5;
const MAX_NODES = 2048;
/** vec4f of the segments that one map is drawn from. */
const MAX_SEGMENTS = 4096;
/** Floats of a `Lake` in rivers.wgsl, after a header of four. */
const LAKE_FLOATS = 24;
/** Water closer than this, metres, has the sea's waves simulated for it, however high it lies. */
const WAVES_RUN = 3_000;

/** What of a lake's mesh is used here. */
export interface LakeMesh {
  readonly feature: ResolvedArea | ResolvedCurve;
  readonly origin: Vec3;
  readonly radius: number;
  /** As the mesh's: its origin on the ice's pattern and its share of depth between meshes. */
  readonly anchor: number[];
  readonly tie: number;
}

export interface Around {
  curves: ResolvedCurve[];
  areas: ResolvedArea[];
}

/** A lake's plane: the tangent at its middle, on which its points lie as seen from the planet's centre. */
interface Lake {
  readonly area: ResolvedArea;
  /** Where the plane touches the water, and its axes. */
  readonly centre: Vec3;
  readonly east: Vec3;
  readonly north: Vec3;
  readonly up: Vec3;
  /** From the planet's centre to the water. */
  readonly radius: number;
  /** Outline as x, y pairs. */
  readonly outline: number[][];
  /** The mesh's origin on the ice's pattern and its cube face. */
  readonly anchor: number[];
  readonly tie: number;
  /** Corner and side of the square that the map and the quadtree cover. */
  readonly x: number;
  readonly y: number;
  readonly map: number;
  readonly side: number;
  /** Which nodes touch the lake. */
  readonly wet: Map<number, boolean>;
  layer: number;
}

export class Lakes {
  /** `Lakes` of rivers.wgsl. */
  readonly uniform: GPUBuffer;
  /** Nodes to draw: x, y, side, lake. */
  readonly nodes: GPUBuffer;
  readonly indices: GPUBuffer;
  readonly indexCount = QUADS * QUADS * 6;
  /** One layer per lake drawn with waves; made when the first comes near. */
  view: GPUTextureView;
  /** The view changed, and with it what binds it. */
  onView: () => void = () => {};
  /** First node and number of nodes of each lake to draw. */
  readonly draws: { first: number; count: number }[] = [];
  private texture: GPUTexture;
  private readonly lakes = new Map<LakeMesh, Lake>();
  private readonly used = new Set<LakeMesh>();
  private readonly free = Array.from({ length: MAX_LAKES }, (_, i) => i);
  private readonly uniformData = new ArrayBuffer(16 + MAX_LAKES * LAKE_FLOATS * 4);
  private readonly uniformFloats = new Float32Array(this.uniformData);
  private readonly uniformWords = new Uint32Array(this.uniformData);
  private readonly uniformMirror: Mirror;
  private readonly nodeData = new ArrayBuffer(MAX_NODES * 16);
  private readonly nodeFloats = new Float32Array(this.nodeData);
  private readonly nodeWords = new Uint32Array(this.nodeData);
  private readonly nodeMirror: Mirror;
  private count = 0;
  private readonly bake: { pipeline: GPURenderPipeline; group: GPUBindGroup; params: GPUBuffer; segments: GPUBuffer };

  constructor(private readonly device: GPUDevice, private readonly body: Body) {
    const buffer = (size: number, usage: number) => device.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST });
    this.uniform = buffer(this.uniformData.byteLength, GPUBufferUsage.UNIFORM);
    this.nodes = buffer(this.nodeData.byteLength, GPUBufferUsage.VERTEX);
    this.uniformMirror = new Mirror(device, this.uniform);
    this.nodeMirror = new Mirror(device, this.nodes);

    const side = QUADS + 1;
    const index = new Uint16Array(this.indexCount);
    for (let y = 0, n = 0; y < QUADS; y++) {
      for (let x = 0; x < QUADS; x++, n += 6) {
        const a = y * side + x, b = a + 1, c = a + side, d = c + 1;
        index.set([a, b, c, b, d, c], n);
      }
    }
    this.indices = buffer(index.byteLength, GPUBufferUsage.INDEX | GPUBufferUsage.STORAGE);
    device.queue.writeBuffer(this.indices, 0, index);

    this.texture = this.makeMap(1, 1);
    this.view = this.texture.createView({ dimension: "2d-array" });

    const module = device.createShaderModule({ label: "lake map", code: mapSource });
    const pipeline = device.createRenderPipeline({
      label: "lake map",
      layout: "auto",
      vertex: { module, entryPoint: "vs" },
      fragment: { module, entryPoint: "fs", targets: [{ format: "rg16float" }] },
    });
    const params = buffer(32, GPUBufferUsage.UNIFORM);
    const segments = buffer(MAX_SEGMENTS * 16, GPUBufferUsage.STORAGE);
    const group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: params } }, { binding: 1, resource: { buffer: segments } }],
    });
    this.bake = { pipeline, group, params, segments };
  }

  get gpuBytes(): number {
    const t = this.texture;
    return this.uniform.size + this.nodes.size + this.indices.size + this.bake.params.size + this.bake.segments.size
      + t.width * t.height * t.depthOrArrayLayers * 4;
  }

  /** The lake is drawn with waves this frame, in place of its mesh. */
  has(mesh: LakeMesh): boolean {
    return this.used.has(mesh);
  }

  forget(mesh: LakeMesh): void {
    const lake = this.lakes.get(mesh);
    if (!lake) return;
    if (lake.layer >= 0) this.free.push(lake.layer);
    this.lakes.delete(mesh);
    this.used.delete(mesh);
  }

  /**
   * Chooses the lakes near `camera` and their nodes, drawing at most one map. `around`
   * gives the water within a sphere. Returns the camera's height over the nearest
   * lake's level, of those whose waves should be simulated; Infinity without one.
   */
  update(camera: Vec3, forward: Vec3, cone: number, meshes: Iterable<LakeMesh>,
    around: (centre: Vec3, reach: number) => Around, encoder: GPUCommandEncoder): number {
    this.used.clear();
    this.draws.length = 0;
    this.count = 0;
    let below = Infinity, closest = Infinity;
    const near: { mesh: LakeMesh; lake: Lake; distance: number }[] = [];
    for (const mesh of meshes) {
      const feature = mesh.feature;
      if ("curve" in feature) continue;
      const away = Math.hypot(mesh.origin[0] - camera[0], mesh.origin[1] - camera[1], mesh.origin[2] - camera[2]) - mesh.radius;
      if (away > WAVES_RUN) continue;
      const height = Math.hypot(...camera) - this.body.radius - feature.z;
      if (away < closest) {
        closest = away;
        below = height;
      }
      if (away > LAKE_WAVE_RANGE) continue;
      let lake = this.lakes.get(mesh);
      if (!lake) this.lakes.set(mesh, (lake = this.plan(mesh, feature)));
      const [x, y] = this.onPlane(lake, camera);
      const outside = inside(lake.outline, x, y) ? 0 : outlineDistance(lake.outline, x, y);
      const distance = Math.hypot(outside, height);
      if (distance < LAKE_WAVE_RANGE) near.push({ mesh, lake, distance });
    }
    near.sort((a, b) => a.distance - b.distance);
    if (near.length > MAX_LAKES) near.length = MAX_LAKES;

    let baked = false;
    let lakes = 0;
    for (const { mesh, lake } of near) {
      if (lake.layer < 0) {
        // One map a frame: the lake stays flat until its turn.
        if (baked || !this.take(lake, near)) continue;
        this.draw(lake, around(lake.centre, mesh.radius), encoder);
        baked = true;
      }
      const first = this.count;
      const eye: Vec3 = [...this.onPlane(lake, camera), Math.hypot(...camera) - lake.radius];
      this.visit(lake, lakes, camera, eye, forward, cone, lake.x, lake.y, lake.side);
      // Out of nodes: better flat than in pieces.
      if (this.count === MAX_NODES) {
        this.count = first;
        break;
      }
      this.draws.push({ first, count: this.count - first });
      this.write(lake, lakes++, camera);
      this.used.add(mesh);
    }
    this.uniformWords[0] = lakes;
    this.uniformMirror.write(this.uniformWords, 4 + lakes * LAKE_FLOATS);
    this.nodeMirror.write(this.nodeWords, this.count * 4);
    return below;
  }

  private write(lake: Lake, i: number, camera: Vec3): void {
    const f = this.uniformFloats, at = 4 + i * LAKE_FLOATS;
    const { centre, east, north, up, radius, area, x, y, map, layer, anchor, tie } = lake;
    f.set([centre[0] - camera[0], centre[1] - camera[1], centre[2] - camera[2], radius], at);
    f.set([...east, area.z], at + 4);
    f.set([...north, 1 / map], at + 8);
    f.set([...up, tie], at + 12);
    f.set([x, y, anchor[0], anchor[1]], at + 16);
    f.set([anchor[2], layer], at + 20);
  }

  private plan(mesh: LakeMesh, area: ResolvedArea): Lake {
    const radius = this.body.radius + area.z;
    const metres = area.points.map((p) => toMetres(radius, p));
    const middle = [0, 1, 2].map((k) => metres.reduce((sum, p) => sum + p[k], 0) / metres.length);
    const k = 1 / Math.hypot(middle[0], middle[1], middle[2]);
    const up: Vec3 = [middle[0] * k, middle[1] * k, middle[2] * k];
    const centre: Vec3 = [up[0] * radius, up[1] * radius, up[2] * radius];
    const { east, north } = tangentBasis(centre);
    const frame = { centre, east, north, up, radius };
    const points = metres.map((p) => this.onPlane(frame, p));
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of points) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    // Room past the shore, so that the map says "outside" at its rim.
    const x = Math.floor((minX - 4) / LEAF) * LEAF, y = Math.floor((minY - 4) / LEAF) * LEAF;
    const map = Math.max(maxX + 4 - x, maxY + 4 - y);
    let side = LEAF;
    while (side < map) side *= 2;
    return {
      ...frame, area, outline: thinned(points, Math.max(0.1, 0.25 * map / MAP)), anchor: mesh.anchor,
      tie: mesh.tie, x, y, map, side, wet: new Map(), layer: -1,
    };
  }

  private onPlane({ east, north, up, radius }: Pick<Lake, "east" | "north" | "up" | "radius">, p: ArrayLike<number>): [number, number] {
    const k = radius / (p[0] * up[0] + p[1] * up[1] + p[2] * up[2]);
    return [k * (p[0] * east[0] + p[1] * east[1] + p[2] * east[2]), k * (p[0] * north[0] + p[1] * north[1] + p[2] * north[2])];
  }

  /** A layer of the maps for `lake`, from one that is no longer near if all are taken. */
  private take(lake: Lake, near: readonly { lake: Lake }[]): boolean {
    if (this.texture.width !== MAP) {
      this.texture.destroy();
      this.texture = this.makeMap(MAP, MAX_LAKES);
      this.view = this.texture.createView({ dimension: "2d-array" });
      this.onView();
    }
    let layer = this.free.pop();
    if (layer === undefined) {
      for (const other of this.lakes.values()) {
        if (other.layer < 0 || near.some((n) => n.lake === other)) continue;
        layer = other.layer;
        other.layer = -1;
        break;
      }
    }
    if (layer === undefined) return false;
    lake.layer = layer;
    return true;
  }

  private makeMap(size: number, layers: number): GPUTexture {
    return this.device.createTexture({
      label: "lake maps",
      size: [size, size, layers],
      format: "rg16float",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
  }

  private draw(lake: Lake, { curves, areas }: Around, encoder: GPUCommandEncoder): void {
    const segments: number[] = [];
    const ring = (points: number[][]): void => {
      for (let i = 0; i < points.length; i++) segments.push(...points[i], ...points[(i + 1) % points.length]);
    };
    const tolerance = Math.max(0.1, 0.25 * lake.map / MAP);
    ring(lake.outline);
    const shore = segments.length / 4;
    for (const area of areas) {
      if (!area.area.island) continue;
      ring(thinned(area.points.map((p) => this.onPlane(lake, toMetres(lake.radius, p))), tolerance));
    }
    const islands = segments.length / 4 - shore;
    let rivers = 0;
    for (const curve of curves) {
      const r = curve.curve.width / 2;
      const points = curve.points.map((p) => this.onPlane(lake, toMetres(lake.radius, p)));
      for (let i = 0; i + 1 < points.length && segments.length / 4 + 2 <= MAX_SEGMENTS; i++) {
        const [ax, ay] = points[i], [bx, by] = points[i + 1];
        if (curve.buried?.[i] || Math.max(ax, bx) < lake.x - r || Math.min(ax, bx) > lake.x + lake.map + r
          || Math.max(ay, by) < lake.y - r || Math.min(ay, by) > lake.y + lake.map + r) continue;
        segments.push(ax, ay, bx, by, r, curve.depth, 0, 0);
        rivers++;
      }
    }
    const params = new ArrayBuffer(32);
    new Float32Array(params).set([lake.x, lake.y, lake.map / MAP]);
    new Uint32Array(params).set([shore, islands, rivers], 3);
    this.device.queue.writeBuffer(this.bake.params, 0, params);
    this.device.queue.writeBuffer(this.bake.segments, 0, new Float32Array(segments.slice(0, MAX_SEGMENTS * 4)));
    const pass = encoder.beginRenderPass({
      colorAttachments: [{
        view: this.texture.createView({ dimension: "2d", baseArrayLayer: lake.layer, arrayLayerCount: 1 }),
        loadOp: "clear",
        storeOp: "store",
      }],
    });
    pass.setPipeline(this.bake.pipeline);
    pass.setBindGroup(0, this.bake.group);
    pass.draw(3);
    pass.end();
  }

  /** `eye`: the camera in the lake's plane and its height over the water. */
  private visit(lake: Lake, index: number, camera: Vec3, eye: Vec3, forward: Vec3, cone: number, x: number, y: number, side: number): void {
    // Nodes of one size never overlap, so their number on the lake's square names them.
    const key = side * 1e9 + ((y - lake.y) / side) * 1e4 + (x - lake.x) / side;
    let wet = lake.wet.get(key);
    if (wet === undefined) {
      const cx = x + side / 2, cy = y + side / 2;
      lake.wet.set(key, (wet = inside(lake.outline, cx, cy) || outlineDistance(lake.outline, cx, cy) < 0.71 * side + 2));
    }
    if (!wet) return;
    const { centre, east, north } = lake;
    const mx = x + side / 2, my = y + side / 2;
    const dx = centre[0] + east[0] * mx + north[0] * my - camera[0];
    const dy = centre[1] + east[1] * mx + north[1] * my - camera[1];
    const dz = centre[2] + east[2] * mx + north[2] * my - camera[2];
    const d = Math.hypot(dx, dy, dz);
    // Waves move water by a few metres at most; far nodes curve away from the plane.
    const reach = 0.71 * side + 3 + (mx * mx + my * my) / (2 * lake.radius);
    if (d > reach && Math.acos(Math.max(-1, Math.min(1, (dx * forward[0] + dy * forward[1] + dz * forward[2]) / d))) > cone + Math.asin(reach / d)) return;
    if (side > LEAF) {
      const [px, py, height] = eye;
      if (Math.hypot(Math.max(x - px, 0, px - x - side), Math.max(y - py, 0, py - y - side), height) < (RANGE * side) / 2) {
        const half = side / 2;
        for (let c = 0; c < 4; c++) this.visit(lake, index, camera, eye, forward, cone, x + (c & 1) * half, y + (c >> 1) * half, half);
        return;
      }
    }
    if (this.count === MAX_NODES) return;
    this.nodeFloats.set([x, y, side, index], 4 * this.count++);
  }
}

/** A closed ring without the points that lie within `error` of the line past them. */
function thinned(points: number[][], error: number): number[][] {
  const closed = [...points, points[0]].map(([x, y]) => [x, y, 0]);
  const kept = simplify(closed, new Float64Array(closed.length), error);
  kept.pop();
  return kept.map((i) => points[i]);
}

function outlineDistance(points: number[][], x: number, y: number): number {
  let best = Infinity;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[j];
    const ex = points[i][0] - ax, ey = points[i][1] - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey || 1)));
    best = Math.min(best, Math.hypot(x - ax - ex * t, y - ay - ey * t));
  }
  return best;
}

export function inside(p: number[][], x: number, y: number): boolean {
  let odd = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [ax, ay] = p[i], [bx, by] = p[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) odd = !odd;
  }
  return odd;
}
