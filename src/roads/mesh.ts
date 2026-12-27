/** Road meshes on the finest terrain: ribbons along paths, junction surfaces and gores. */
import { type Vec3 } from "../contracts.ts";
import { halfOf, type Cross } from "./profile.ts";
import type { Rail } from "./rails.ts";
import { addScaled, cross, dot, normalize, sub, type MVec3 } from "../nav/math.ts";
import { columnCount, columns, frameAt, rightOf, type End, type NodePlan, type Path } from "./plan.ts";

/** Floats per vertex: position 3, coords 2, section 4, extra 4. */
export const VERTEX = 13;
/** Metres the surface stands above the ground. */
const LIFT = 0.02;
/** Ribs per piece of a ribbon. */
export const CHUNK_RIBS = 64;
/** Metres between the heights looked up inside a junction. */
const SPACING = 1;
const KIND_JUNCTION = 1;
const KIND_GORE = 2;
/** A ribbon's merge value on a deck, as in roads.wgsl: it is seen from further off. */
const ON_DECK = 3;

export interface Heights {
  /** Height of the finest tiles where features level the ground fully: cheap. */
  level(dir: Vec3): number;
  /** The same anywhere. */
  exact(dir: Vec3): number;
  /** And inside a junction's outline, where most of the ground is level. */
  within(dir: Vec3): number;
  /** Inland water's surface there, or -Infinity. */
  water(dir: Vec3): number;
}

export interface MeshData {
  /** Vertex positions are offsets from this point, metres. */
  readonly origin: MVec3;
  radius: number;
  readonly vertices: Float32Array<ArrayBuffer>;
  readonly indices: Uint32Array<ArrayBuffer>;
  /** How many of the first indices cast a shadow. */
  readonly cast?: number;
  /** What of the mesh is solid rail. */
  readonly rails?: readonly Rail[];
}

class Writer {
  private readonly vertices: Float32Array<ArrayBuffer>;
  private readonly indices: number[] = [];
  private count = 0;
  private radius = 0;
  private readonly origin: MVec3;

  constructor(private readonly planet: number, vertices: number, near: Vec3, height: (dir: Vec3) => number) {
    this.vertices = new Float32Array(vertices * VERTEX);
    const u = normalize(near);
    const r = this.planet + height(u);
    this.origin = [u[0] * r, u[1] * r, u[2] * r];
  }

  /** `p` lies on the sea-level sphere. */
  vertex(p: Vec3, height: (dir: Vec3) => number, ...rest: number[]): void {
    const dir = normalize(p);
    const r = this.planet + height(dir) + LIFT;
    const o = this.count++ * VERTEX;
    const x = dir[0] * r - this.origin[0], y = dir[1] * r - this.origin[1], z = dir[2] * r - this.origin[2];
    this.vertices.set([x, y, z, ...rest], o);
    this.radius = Math.max(this.radius, Math.hypot(x, y, z));
  }

  /** Two triangles for every cell of the last `rows * cols` vertices. */
  grid(rows: number, cols: number): void {
    const first = this.count - rows * cols;
    for (let i = 0; i + 1 < rows; i++) {
      for (let c = 0; c + 1 < cols; c++) {
        const a = first + i * cols + c, b = a + 1, d = a + cols, e = d + 1;
        this.indices.push(a, d, b, b, d, e);
      }
    }
  }

  data(): MeshData {
    return { origin: this.origin, radius: this.radius, vertices: this.vertices, indices: new Uint32Array(this.indices) };
  }
}

/** Distances along the path of the ribbon's cross-lines, between what its nodes cut off. */
export function ribsOf(path: Path, plans: readonly [NodePlan, NodePlan], arms: readonly [number, number]): number[] {
  const a = plans[0].ends[arms[0]], b = plans[1].ends[arms[1]];
  const from = a.trim - a.extend, to = path.length - b.trim + b.extend;
  if (to - from < 0.05) return [];
  const ribs = [from];
  if (a.extend > 0) ribs.push(0);
  for (const f of path.frames) if (f.s > ribs[ribs.length - 1] + 0.3 && f.s < to - 0.3) ribs.push(f.s);
  if (b.extend > 0) ribs.push(path.length);
  ribs.push(to);
  return ribs;
}

/** The cross-section at distance `s` along the path, between what its nodes taper it into. */
export function sectionAt(path: Path, ends: readonly [End, End], s: number, out: Cross = { ...path.cross }): Cross {
  Object.assign(out, path.cross);
  for (let e = 0; e < 2; e++) {
    const { taper } = ends[e];
    const from = e === 0 ? s : path.length - s;
    if (!taper || from >= taper.length) continue;
    const x = Math.max(0, from / taper.length);
    const keep = x * x * (3 - 2 * x);
    for (const key of ["right", "left", "median", "shoulder", "lane"] as const) out[key] = taper.to[key] + (out[key] - taper.to[key]) * keep;
  }
  return out;
}

/** A mesh under way: it yields after each small step, so that building can stop for the frame. */
export type Build = Generator<undefined, MeshData>;

/** `profile` is the row in the shader's table. */
export function* ribbonMesh(
  path: Path, plans: readonly [NodePlan, NodePlan], arms: readonly [number, number],
  ribs: readonly number[], profile: number, heights: Heights, deck?: (s: number) => number | undefined,
): Build {
  const ends = [plans[0].ends[arms[0]], plans[1].ends[arms[1]]] as const;
  const base = path.cross;
  const count = columnCount(halfOf(base));
  // More ribs where the ground bends between them, as at the banks of water the road goes through.
  const lines = [ribs[0]];
  const offset = [-halfOf(base), 0, halfOf(base)];
  const ground = (s: number): number[] => {
    // A deck is level across and straight between the profile's points.
    const above = deck?.(s);
    if (above !== undefined) return offset.map(() => above);
    const frame = frameAt(path, s), right = rightOf(frame);
    return offset.map((x) => heights.level(normalize(addScaled(frame.p, right, x))));
  };
  const refine = (a: number, ha: number[], b: number, hb: number[]): void => {
    const mid = (a + b) / 2;
    const h = ground(mid);
    if (b - a > 0.8 && h.some((v, i) => Math.abs(v - (ha[i] + hb[i]) / 2) > 0.03)) {
      refine(a, ha, mid, h);
      refine(mid, h, b, hb);
    } else lines.push(b);
  };
  let last = ground(ribs[0]);
  for (let i = 1; i < ribs.length; i++) {
    const next = ground(ribs[i]);
    refine(ribs[i - 1], last, ribs[i], next);
    last = next;
    yield;
  }
  const writer = new Writer(path.radius, lines.length * count, frameAt(path, lines[lines.length >> 1]).p, heights.level);
  const offsets: number[] = [];
  const section: Cross = { ...base };
  const stop = [
    ends[0].stop ? ends[0].trim + 0.5 : -1e6,
    ends[1].stop ? path.length - ends[1].trim - 0.9 : -1e6,
  ];
  for (const s of lines) {
    sectionAt(path, ends, s, section);
    let open = 0;
    for (let e = 0; e < 2; e++) {
      const merge = ends[e].open;
      const from = e === 0 ? s : path.length - s;
      if (merge && from >= merge.from && from < merge.length) open = merge.side > 0 ? 1 : 2;
    }
    const frame = frameAt(path, s);
    const right = rightOf(frame);
    const above = deck?.(s);
    if (above !== undefined) open = ON_DECK;
    const height = above === undefined ? heights.level : () => above;
    for (const x of columns(halfOf(section), count, offsets)) {
      writer.vertex(addScaled(frame.p, right, x), height,
        x + (section.right - section.left) / 2, s,
        section.right, section.left, section.median, section.shoulder,
        section.lane, profile * 16 + 4 * open, stop[0], stop[1]);
    }
    yield;
  }
  writer.grid(lines.length, count);
  return writer.data();
}

/** The junction surface and the gore of a node; either may be absent. */
export function* nodeMesh(plan: NodePlan, profile: number, lane: number, heights: Heights): Build {
  const { outline, gore, centre } = plan;
  const n = outline.length;
  let reach = 0;
  for (const o of outline) reach = Math.max(reach, Math.hypot(...sub(o.p, centre)));
  const rings = Math.max(1, Math.ceil(reach / SPACING));
  const writer = new Writer(plan.radius, (n + 1) * (rings + 1) + gore.length * 2, centre, heights.level);
  // Arms that climb differently leave no plane where they meet, so the ground is
  // looked up all along the way from each outline point to the node.
  const middle = n > 0 ? heights.level(normalize(centre)) : 0;
  const spokes: number[][] = [];
  for (const o of outline) {
    const spoke: number[] = [];
    for (let r = 0; r <= rings; r++) {
      // Only a mouth is sure to be level: beyond the arms' pavement a height costs more.
      const height = r > 0 ? heights.within : o.mouth ? heights.level : heights.exact;
      spoke.push(r === rings ? middle : height(normalize(addScaled(o.p, sub(centre, o.p), r / rings))));
      yield;
    }
    spokes.push(spoke);
  }
  const up = normalize(centre);
  const east = normalize(cross([0, 0, 1], up)), north = cross(up, east);
  /** The outline's roadsides, each as its start, the way to its end, and its squared length. */
  const sides = outline.flatMap((o, k) => {
    if (!o.edge) return [];
    const next = outline[(k + 1) % n], side = sub(next.p, o.p);
    return [{ a: o.p, side, length2: dot(side, side) || 1, from: o.shoulder, change: next.shoulder - o.shoulder }];
  });
  // A grid about the node: a column for each spoke, the first again to close it.
  for (let r = 0; n > 0 && r <= rings; r++) {
    for (let k = 0; k <= n; k++) {
      const p = addScaled(outline[k % n].p, sub(centre, outline[k % n].p), r / rings);
      // Metres to the nearest roadside, from which shoulders and edge lines are measured, and its shoulder.
      let nearest = 1000 ** 2, shoulder = 0;
      for (const { a, side, length2, from, change } of sides) {
        const x = p[0] - a[0], y = p[1] - a[1], z = p[2] - a[2];
        const t = Math.max(0, Math.min(1, (x * side[0] + y * side[1] + z * side[2]) / length2));
        const d = (x - t * side[0]) ** 2 + (y - t * side[1]) ** 2 + (z - t * side[2]) ** 2;
        if (d >= nearest) continue;
        nearest = d;
        shoulder = from + t * change;
      }
      writer.vertex(p, () => spokes[k % n][r],
        dot(sub(p, centre), east), dot(sub(p, centre), north),
        Math.sqrt(nearest), 0, 0, shoulder,
        lane, profile * 16 + KIND_JUNCTION, 0, 0);
    }
    yield;
  }
  if (n > 0) writer.grid(rings + 1, n + 1);
  let s = 0;
  for (let i = 0; i < gore.length; i++) {
    const [a, b] = gore[i];
    if (i > 0) s += Math.hypot(...sub(a, gore[i - 1][0]));
    const width = Math.hypot(...sub(b, a));
    writer.vertex(a, heights.level, 0, s, width, 0, 0, 0, lane, profile * 16 + KIND_GORE, 0, 0);
    writer.vertex(b, heights.level, width, s, width, 0, 0, 0, lane, profile * 16 + KIND_GORE, 0, 0);
  }
  if (gore.length > 1) writer.grid(gore.length, 2);
  return writer.data();
}
