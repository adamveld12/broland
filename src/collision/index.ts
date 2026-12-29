/** Camera-independent town and building queries. No renderer or GPU resources. */
import type { Vec3 } from "../contracts.ts";
import { describeBuilding, partFrame, shapeOfBuilding, type BuildingDescription } from "../towns/geometry.ts";
import type { Towns } from "../towns/index.ts";
import { CLEAR, piecesIn, SHORTEST, SIZES, YARD } from "../towns/lines.ts";
import { Plane } from "../towns/plane.ts";
import type { Ground } from "../towns/squares.ts";
import type { Border, Point, Standing, Town } from "../towns/types.ts";
import { BUCKET, bucketKey, enter } from "../vector/buckets.ts";
import type { ChangedRegion } from "../vector/types.ts";
import type { Box, BuildingShape, LocalContact } from "./geometry.ts";
import { overlapBoxes, overlapSphere, sweepBoxes, sweepSphere, touchesBoxes } from "./narrow.ts";
import type { BorderCollider, BuildingCollider, BuildingRef, CollisionQueries, Contact, Impact, SphereRequest, SweepRequest, TownArea } from "./types.ts";
export type { BorderCollider, BuildingBlock, BuildingCollider, BuildingRef, CollisionQueries, Contact, Detail, Impact, SphereRequest, SweepRequest, TownArea } from "./types.ts";

/** The largest rendered lateral addition is the roof eave (0.4 m). This also
 * covers jetties, church spires, chimneys, and small differences of radial axes. */
const MARGIN = 2;
const OUTLINE_TOLERANCE = 0.05;

interface LotEntry {
  readonly at: number;
  readonly dir: Vec3;
  readonly reach: number;
  ref: BuildingRef;
  description: BuildingDescription | null | undefined;
  shape: BuildingShape | undefined;
  collider: BuildingCollider | undefined;
  stamp: number;
  candidate: { index: Index; lot: LotEntry } | undefined;
}

interface LineEntry {
  readonly border: Border;
  readonly pieces: number;
  readonly size: { readonly height: number; readonly thickness: number };
  /** The ground at the ends of the pieces, null where a road leaves the line out; empty until asked for. */
  feet: (Vec3 | null)[];
}

interface Index {
  readonly standing: Standing;
  readonly plane: Plane;
  readonly lots: LotEntry[];
  readonly lines: readonly LineEntry[];
  readonly buckets: Map<number, number[]>;
  readonly centre: Point;
  readonly reach: number;
  readonly area: { readonly value: TownArea; readonly points: readonly Point[]; readonly centre: Point; readonly reach: number } | null;
}

function direction(at: Vec3): Vec3 {
  const length = Math.hypot(...at);
  return length === 0 ? [0, 0, 0] : [at[0] / length, at[1] / length, at[2] / length];
}

function offset(at: Vec3, origin: Vec3): Vec3 {
  return [at[0] - origin[0], at[1] - origin[1], at[2] - origin[2]];
}

function distance2(x: number, y: number, a: Point, b: Point): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / length));
  return (x - a[0] - t * dx) ** 2 + (y - a[1] - t * dy) ** 2;
}

/** Whether a line comes within `radius` metres of a direction, along the ground. */
function near(plane: Plane, dir: Vec3, radius: number, { from, to }: Border): boolean {
  const { origin } = plane;
  // The far side of the planet has the same map.
  if (dir[0] * origin[0] + dir[1] * origin[1] + dir[2] * origin[2] <= 0) return false;
  const [x, y] = plane.to(dir);
  return distance2(x, y, from, to) <= radius * radius;
}

/** De Casteljau subdivision: the control hull is within tolerance of its chord. */
function flatten(a: Point, b: Point, c: Point, d: Point, out: Point[]): void {
  if (Math.max(distance2(b[0], b[1], a, d), distance2(c[0], c[1], a, d)) <= OUTLINE_TOLERANCE ** 2) {
    out.push(d);
    return;
  }
  const ab: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const bc: Point = [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2];
  const cd: Point = [(c[0] + d[0]) / 2, (c[1] + d[1]) / 2];
  const abc: Point = [(ab[0] + bc[0]) / 2, (ab[1] + bc[1]) / 2];
  const bcd: Point = [(bc[0] + cd[0]) / 2, (bc[1] + cd[1]) / 2];
  const mid: Point = [(abc[0] + bcd[0]) / 2, (abc[1] + bcd[1]) / 2];
  flatten(a, ab, abc, mid, out);
  flatten(mid, bcd, cd, d, out);
}

function areaOf(town: Town, plane: Plane): Index["area"] {
  if (town.outline.length === 0) return null;
  const controls = town.outline.map((p) => plane.to(p));
  const points: Point[] = [controls[0]];
  for (let i = 0; i < controls.length; i += 3) {
    flatten(controls[i], controls[i + 1], controls[i + 2], controls[(i + 3) % controls.length], points);
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of controls) {
    minX = Math.min(minX, x); minY = Math.min(minY, y);
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  }
  return {
    value: { id: town.id, kind: town.layout }, points,
    centre: [(minX + maxX) / 2, (minY + maxY) / 2],
    reach: Math.hypot(maxX - minX, maxY - minY) / 2,
  };
}

/** Inclusive broad-phase slab test; unlike a collision sweep, tangency must not be rejected. */
function reachesBounds(from: Vec3, to: Vec3, radius: number, boxes: readonly Box[]): boolean {
  for (const box of boxes) {
    let first = 0, last = 1;
    for (let k = 0; k < 3; k++) {
      const movement = to[k] - from[k], low = box.min[k] - radius, high = box.max[k] + radius;
      if (movement === 0) {
        if (from[k] < low || from[k] > high) { last = -1; break; }
      } else {
        const a = (low - from[k]) / movement, b = (high - from[k]) / movement;
        first = Math.max(first, Math.min(a, b)); last = Math.min(last, Math.max(a, b));
      }
    }
    if (first <= last) return true;
  }
  return false;
}

export class Collision implements CollisionQueries {
  private readonly indexes = new Map<number, Index>();
  private revision = 0;
  private stamp = 0;
  private readonly contacts: LocalContact[] = [];
  private readonly candidates: { index: Index; lot: LotEntry }[] = [];
  private readonly unsubscribe: () => void;
  private readonly footprintScale: number;

  /** minimumHeight is the body's global land lower bound, not a sampled height. */
  constructor(private readonly radius: number, private readonly ground: Ground, towns: Pick<Towns, "standings" | "committed" | "onTown">, minimumHeight: number) {
    // The grounded plinth reaches 0.5 m below the lowest sample. Projection
    // expands lateral offsets below sea level; positive elevations only shrink them.
    this.footprintScale = Math.max(1, radius / (radius + minimumHeight - 0.5));
    for (const { id, standing } of towns.standings()) this.set(id, standing, towns.committed(id));
    this.unsubscribe = towns.onTown((id, standing) => this.set(id, standing, towns.committed(id)));
  }

  destroy(): void {
    this.unsubscribe();
    this.indexes.clear();
    this.candidates.length = 0;
    this.contacts.length = 0;
  }

  /** Only affected lots lose grounded geometry; descriptors and buckets survive. */
  invalidate(regions: readonly ChangedRegion[]): void {
    for (const { lot } of this.collectRegions(regions)) {
      lot.ref = { ...lot.ref, revision: ++this.revision };
      lot.description = undefined;
      lot.shape = undefined;
      lot.collider = undefined;
    }
    for (const index of this.indexes.values()) {
      for (const line of index.lines) {
        if (line.feet.length > 0 && regions.some(({ centre, radius }) => near(index.plane, centre, radius * this.footprintScale, line.border))) line.feet = [];
      }
    }
  }

  towns(at: Vec3, radius: number, out: TownArea[] = []): TownArea[] {
    out.length = 0;
    const dir = direction(at);
    for (const index of this.indexes.values()) {
      const area = index.area;
      if (!area) continue;
      // Opposite hemispheres share the same orthographic map, but not membership.
      if (dir[0] * index.plane.origin[0] + dir[1] * index.plane.origin[1] + dir[2] * index.plane.origin[2] <= 0) continue;
      const [x, y] = index.plane.to(dir);
      if (Math.hypot(x - area.centre[0], y - area.centre[1]) > area.reach + radius) continue;
      let inside = false, near = false;
      const points = area.points;
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const a = points[j], b = points[i];
        if (distance2(x, y, a, b) <= radius * radius) near = true;
        if ((a[1] > y) !== (b[1] > y) && x < a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1])) inside = !inside;
      }
      if (inside || near) out.push(area.value);
    }
    return out;
  }

  buildings(at: Vec3, radius: number, out: BuildingCollider[] = []): BuildingCollider[] {
    out.length = 0;
    for (const { index, lot } of this.collect(at, radius)) {
      const shape = this.prepare(index, lot);
      if (!shape || !touchesBoxes(offset(at, shape.origin), radius, shape.bounds)) continue;
      out.push(lot.collider!);
    }
    return out;
  }

  borders(at: Vec3, radius: number, out: BorderCollider[] = []): BorderCollider[] {
    out.length = 0;
    const dir = direction(at);
    for (const { plane, lines } of this.indexes.values()) {
      for (const line of lines) {
        const { border: { kind, from, to }, pieces, size } = line;
        if (!near(plane, dir, radius, line.border)) continue;
        const [x, y] = plane.to(dir), point = (k: number): Point => [from[0] + ((to[0] - from[0]) * k) / pieces, from[1] + ((to[1] - from[1]) * k) / pieces];
        for (let k = 0; k < pieces; k++) {
          if (distance2(x, y, point(k), point(k + 1)) > radius * radius) continue;
          const a = this.foot(plane, line, k, point(k)), b = this.foot(plane, line, k + 1, point(k + 1));
          if (a && b) out.push({ kind, a, b, height: size.height, thickness: size.thickness });
        }
      }
    }
    return out;
  }

  private foot(plane: Plane, { feet }: LineEntry, k: number, [x, y]: Point): Vec3 | null {
    const known = feet[k];
    if (known !== undefined) return known;
    const dir = plane.from(x, y);
    if (this.ground.edges(dir).road < CLEAR) return (feet[k] = null);
    const r = this.radius + this.ground.heightAt(dir);
    return (feet[k] = [dir[0] * r, dir[1] * r, dir[2] * r]);
  }

  overlapSphere({ at, radius, detail = "surface" }: SphereRequest, out: Contact[] = []): Contact[] {
    out.length = 0;
    for (const { index, lot } of this.collect(at, radius)) {
      const shape = this.prepare(index, lot);
      if (!shape) continue;
      const atLocal = offset(at, shape.origin);
      if (!touchesBoxes(atLocal, radius, shape.bounds)) continue;
      const local = detail === "bounds" ? overlapBoxes(atLocal, radius, shape.bounds, this.contacts)
        : overlapSphere(atLocal, radius, this.surface(lot).solids, this.contacts);
      for (const contact of local) out.push({
        ...contact, building: lot.ref,
        point: [shape.origin[0] + contact.point[0], shape.origin[1] + contact.point[1], shape.origin[2] + contact.point[2]],
      });
    }
    return out;
  }

  sweepSphere({ from, to, radius, detail = "surface" }: SweepRequest): Impact | null {
    const centre: Vec3 = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2];
    const reach = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) / 2 + radius;
    let first: Impact | null = null;
    for (const { index, lot } of this.collect(centre, reach)) {
      const shape = this.prepare(index, lot);
      if (!shape) continue;
      const fromLocal = offset(from, shape.origin), toLocal = offset(to, shape.origin);
      if (!reachesBounds(fromLocal, toLocal, radius, shape.bounds)) continue;
      const hit = detail === "bounds" ? sweepBoxes(fromLocal, toLocal, radius, shape.bounds)
        : sweepSphere(fromLocal, toLocal, radius, this.surface(lot).solids);
      if (hit && (!first || hit.fraction < first.fraction)) first = {
        ...hit, building: lot.ref,
        point: [shape.origin[0] + hit.point[0], shape.origin[1] + hit.point[1], shape.origin[2] + hit.point[2]],
      };
    }
    return first;
  }

  private set(id: number, standing: Standing | null, town: Town | undefined): void {
    if (!standing) { this.indexes.delete(id); return; }
    const plane = new Plane(this.radius, standing.origin), buckets = new Map<number, number[]>();
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const lots = standing.lots.map((lot, at): LotEntry => {
      const reach = (Math.hypot(lot.width, lot.depth) / 2 + MARGIN) * this.footprintScale;
      enter(buckets, at, lot.x, lot.y, reach, reach);
      minX = Math.min(minX, lot.x - reach); minY = Math.min(minY, lot.y - reach);
      maxX = Math.max(maxX, lot.x + reach); maxY = Math.max(maxY, lot.y + reach);
      return { at, dir: plane.from(lot.x, lot.y), reach, ref: { id: `${id}:${at}`, town: id < 0 ? null : id, revision: ++this.revision }, description: undefined, shape: undefined, collider: undefined, stamp: 0, candidate: undefined };
    });
    const lines = standing.borders.flatMap((border): LineEntry[] => {
      const length = Math.hypot(border.to[0] - border.from[0], border.to[1] - border.from[1]);
      if (length < SHORTEST) return [];
      const size = SIZES[border.kind === "hedge" && length < YARD ? "lowHedge" : border.kind];
      return [{ border, pieces: piecesIn(border.kind, length), size, feet: [] }];
    });
    const index: Index = {
      standing, plane, lots, lines, buckets,
      centre: lots.length ? [(minX + maxX) / 2, (minY + maxY) / 2] : [0, 0],
      reach: lots.length ? Math.hypot(maxX - minX, maxY - minY) / 2 : 0,
      area: town ? areaOf(town, plane) : null,
    };
    for (const lot of lots) lot.candidate = { index, lot };
    this.indexes.set(id, index);
  }

  private prepare(index: Index, lot: LotEntry): BuildingDescription | null {
    if (lot.description === undefined) {
      lot.description = describeBuilding(this.radius, index.standing, lot.at, this.ground);
      if (lot.description) lot.collider = {
        building: lot.ref, kind: index.standing.lots[lot.at].kind, origin: lot.description.origin,
        bounds: lot.description.bounds,
        blocks: lot.description.parts.map((part) => {
          const { origin, right, front } = partFrame(this.radius, part);
          return { foot: origin, right, front, halfWidth: part.halfWidth, halfDepth: part.halfDepth, height: part.floor + part.wall };
        }),
      };
    }
    return lot.description;
  }

  private surface(lot: LotEntry): BuildingShape {
    return lot.shape ??= shapeOfBuilding(this.radius, lot.description!);
  }

  /** A sphere enclosing the entire sweep is projected conservatively to each
   * tangent grid. Bucket visit stamps avoid duplicates without per-query Sets. */
  private collect(at: Vec3, radius: number): typeof this.candidates {
    this.candidates.length = 0;
    const length = Math.hypot(...at), dir = direction(at), stamp = ++this.stamp;
    // Normalization has derivative at most 1 / minimum distance to the centre.
    const reach = length > radius ? radius * this.radius / (length - radius) : Infinity;
    for (const index of this.indexes.values()) {
      if (index.lots.length === 0) continue;
      const dot = dir[0] * index.plane.origin[0] + dir[1] * index.plane.origin[1] + dir[2] * index.plane.origin[2];
      if (dot < 0 && -dot * length > radius) continue;
      const [x, y] = index.plane.to(dir);
      if (Math.hypot(x - index.centre[0], y - index.centre[1]) > reach + index.reach) continue;
      const left = Math.floor((x - reach) / BUCKET), right = Math.floor((x + reach) / BUCKET);
      const bottom = Math.floor((y - reach) / BUCKET), top = Math.floor((y + reach) / BUCKET);
      // Large sweeps visit occupied buckets, not millions of empty grid cells.
      if ((right - left + 1) * (top - bottom + 1) > index.buckets.size) {
        for (const list of index.buckets.values()) for (const at of list) {
          const lot = index.lots[at];
          if (lot.stamp === stamp) continue;
          lot.stamp = stamp;
          const source = index.standing.lots[at];
          if (Math.abs(source.x - x) <= reach + lot.reach && Math.abs(source.y - y) <= reach + lot.reach) this.candidates.push(lot.candidate!);
        }
      } else {
        for (let i = left; i <= right; i++) for (let j = bottom; j <= top; j++) {
          const list = index.buckets.get(bucketKey(i, j));
          if (!list) continue;
          for (const at of list) {
            const lot = index.lots[at];
            if (lot.stamp === stamp) continue;
            lot.stamp = stamp;
            this.candidates.push(lot.candidate!);
          }
        }
      }
    }
    return this.candidates;
  }

  private collectRegions(regions: readonly ChangedRegion[]): typeof this.candidates {
    // Invalidation is an edit-time operation; keep the warmed query grid intact.
    const affected: typeof this.candidates = [];
    const seen = new Set<LotEntry>();
    for (const region of regions) {
      const at: Vec3 = [region.centre[0] * this.radius, region.centre[1] * this.radius, region.centre[2] * this.radius];
      for (const candidate of this.collect(at, region.radius)) {
        const { lot } = candidate;
        const distance = Math.hypot(lot.dir[0] - region.centre[0], lot.dir[1] - region.centre[1], lot.dir[2] - region.centre[2]) * this.radius;
        if (distance <= region.radius + lot.reach && !seen.has(lot)) { seen.add(lot); affected.push(candidate); }
      }
    }
    return affected;
  }
}
