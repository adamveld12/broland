/**
 * The vector features of the planet: the spline network, its spatial index,
 * procedural basins loaded around the camera, and editing with incremental
 * updates whose cost follows the size of the edit (Bruneton and Neyret 2008,
 * sections 4 and 6).
 */
import { startWorker } from "../shell/worker.ts";
import { FACE_AXIS, FACE_U, FACE_V, TILE_QUADS, type Vec3 } from "../contracts.ts";
import { CitySites } from "../cities/sites.ts";
import { faceOf, project } from "../cube.ts";
import type { Body } from "../bodies/body.ts";
import type { PaintStore } from "../paint/store.ts";
import { CpuHeightField } from "../planet/terrain.ts";
import { Plane } from "../towns/plane.ts";
import { buildArea, CHUNK, Network, type AreaRecord, type CurveRecord, type NodeRecord } from "./network.ts";
import { basinKey, basinOf, BASINS, type Basin } from "./procedural.ts";
import { received, type Posted } from "./post.ts";
import { Releveller } from "./relevel.ts";
import { finestSpacing, MAX_SEGMENTS, pack, seaPoint, SHAPE_WORDS, THINNEST } from "./shape.ts";
import { FeatureCells, indexTown, townEdges, type FeatureData, type GroundEdges, type TownIndex } from "./snapshot.ts";
import { FIRST_USER_ID, type ChangedRegion, type FeatureId, type PlacedCurve, type ResolvedArea, type TownGround, type VectorArea, type VectorCurve, type VectorFeatures, type VectorNode, type VectorRegion } from "./types.ts";
import type { BasinRequest } from "./worker.ts";

/** Basins load within three altitudes of the camera, between these distances. */
const MIN_LOAD = 60_000;
const MAX_LOAD = 150_000;
/**
 * Above each altitude only features this wide are kept: narrower ones cover
 * less than a quarter of a pixel there. Above the last nothing is loaded.
 */
const BANDS = [
  { altitude: 0, width: 0 },
  { altitude: 8_000, width: 12 },
  { altitude: 30_000, width: 40 },
] as const;
/** Metres, over that of any road between cities. */
const WIDEST_ROAD = 12;
const MAX_LOAD_ALTITUDE = 100_000;
/** A lake must be this many times wider than a river to be worth keeping: it is compact, not a line. */
const AREA_WIDTHS = 8;
/** A basin keeps its detail until the camera is this much above the band's altitude. */
const BAND_HYSTERESIS = 1.3;
/** Segments of a road per changed region: short, so that an edit redoes little around what it did not move. */
const STRETCH = CHUNK / 4;
/** How far around its centre a terrain tile packs features, in sample spacings, as in src/planet/producer.ts. */
const TILE_REACH = (TILE_QUADS / 2 + 4) * 1.5;
/** The segments of a tile that curves may fill, as in shape.ts. */
const CURVE_ROOM = MAX_SEGMENTS - 256;
/** Tile levels that `room` counts: from about 3 km across to the finest. */
const ROOM_LEVELS = { from: 12, to: 18 } as const;

/** Every change by hand, resolved: what `Vectors.edits` gives and `restore` takes. */
export interface Edits {
  /** The id the next new feature gets. */
  readonly next: FeatureId;
  /** Procedural features removed. */
  readonly removed: readonly FeatureId[];
  readonly nodes: readonly NodeRecord[];
  readonly curves: readonly CurveRecord[];
  readonly areas: readonly AreaRecord[];
}

/** One square of the spatial index. */
interface Bucket {
  readonly curves: Set<FeatureId>;
  readonly areas: Set<FeatureId>;
  /** x, y, z, r around the footprints, metres; recomputed when `stale`. */
  readonly sphere: Float64Array;
  stale: boolean;
  /** Holds a change made by hand, so it is never unloaded. */
  edited: boolean;
}

export class Vectors implements VectorFeatures {
  version = 0;
  /** Those of the basins loaded so far; `onChange` tells of new ones. */
  readonly cities = new CitySites();
  /** The ground without features, painted and as generated. */
  private readonly raw: CpuHeightField;
  private readonly unpainted: CpuHeightField;
  private readonly releveller: Releveller;
  private readonly network: Network;
  private readonly buckets = new Map<number, Bucket>();
  private readonly home = new Map<FeatureId, number>();
  /** Loaded basins and the band they are filtered for. */
  private readonly loaded = new Map<number, number>();
  private readonly listeners = new Set<(regions: readonly ChangedRegion[]) => void>();
  private readonly worker = startWorker(VECTOR_WORKER_URL);
  private busy = false;
  private failed = false;
  /** The band wanted at the camera's altitude, and the one to thin down to. */
  private band = 0;
  /** The band of the basin on its way. */
  private asked = 0;
  private coarse = 0;
  private readonly cells: FeatureCells;
  private nextId = FIRST_USER_ID;
  /** Features removed by hand, which reloading must not bring back. */
  private readonly removed = new Set<FeatureId>();
  /** Features added or changed since the planet was untouched. */
  private readonly touched = new Set<FeatureId>();
  private readonly editListeners = new Set<() => void>();
  private readonly camera: [number, number, number] = [0, 0, 0];
  private loadRadius = 0;
  /** Curves changed within `batch`, by id, still to be rebuilt. */
  private batched: Map<FeatureId, VectorCurve> | null = null;
  /** What towns do to the ground; not a feature, and not saved with them. */
  private towns: readonly TownGround[] = [];
  private indexed: readonly TownIndex[] = [];
  /** Streets that `room` built on the terrain, by where they run, for a `swapCurves` that lays them at once. */
  private readonly tried = new Map<string, CurveRecord>();

  constructor(readonly body: Body, private readonly paint: PaintStore) {
    const finest = finestSpacing(body.radius);
    this.cells = new FeatureCells(body.radius, (centre, reach, out) => this.clip(centre, reach, [finest], out));
    this.worker.postMessage(body);
    this.raw = new CpuHeightField(body, undefined, paint);
    this.unpainted = new CpuHeightField(body);
    this.network = this.scratch();
    this.releveller = new Releveller(
      {
        network: this.network, buckets: this.buckets, home: this.home, touched: this.touched, removed: this.removed,
        keyAt: (sphere) => this.keyAt(sphere),
      },
      paint, () => this.scratch(),
      (regions, edited) => {
        this.changed(regions);
        if (edited) for (const listener of this.editListeners) listener();
      },
    );
    this.worker.addEventListener("message", (event: MessageEvent<Posted>) => {
      this.busy = false;
      this.insert(received(event.data, this.body.radius));
      this.request();
    });
    this.worker.addEventListener("error", (event) => {
      // As with the plants' workers, the rest of the app carries on.
      event.preventDefault();
      this.worker.terminate();
      this.failed = true;
      console.error(`Rivers and lakes are off: ${VECTOR_WORKER_URL} failed. ${event.message ?? "It could not be loaded."}`);
    });
  }

  destroy(): void {
    this.worker.terminate();
  }

  /** The basins around the camera are loaded and shaped, or no more will come. */
  get settled(): boolean {
    return this.failed || (!this.busy && this.releveller.idle);
  }

  /** Call once per frame with the camera position in surface axes. */
  update(surfacePos: Vec3): void {
    const R = this.body.radius;
    const r = Math.hypot(...surfacePos);
    const altitude = r - R;
    for (let c = 0; c < 3; c++) this.camera[c] = (surfacePos[c] / r) * R;
    this.loadRadius = altitude > MAX_LOAD_ALTITUDE ? 0 : Math.max(MIN_LOAD, Math.min(MAX_LOAD, 3 * altitude));
    // A camera in a wave's trough is below sea level, and still low.
    this.band = Math.max(0, BANDS.findLastIndex((b) => altitude >= b.altitude));
    this.coarse = Math.max(0, BANDS.findLastIndex((b) => altitude >= b.altitude * BAND_HYSTERESIS));
    this.thin();
    this.releveller.work((key) => this.basinDistance(
      Math.floor(key / (BASINS * BASINS)), key % BASINS, Math.floor((key % (BASINS * BASINS)) / BASINS),
    ));
    if (!this.busy) this.request();
  }

  /** Asks the worker for the nearest missing basin, and forgets distant ones. */
  private request(): void {
    const R = this.body.radius;
    const [x, y, z] = this.camera;
    if (this.loadRadius === 0) return;
    let best = this.loadRadius, wanted: BasinRequest | undefined;
    for (let face = 0; face < 6; face++) {
      const axis = FACE_AXIS[face], fu = FACE_U[face], fv = FACE_V[face];
      const w = (x * axis[0] + y * axis[1] + z * axis[2]) / R;
      if (w < 0.4) continue;
      const u = (x * fu[0] + y * fu[1] + z * fu[2]) / R / w, v = (x * fv[0] + y * fv[1] + z * fv[2]) / R / w;
      const cu = Math.floor(((u + 1) / 2) * BASINS), cv = Math.floor(((v + 1) / 2) * BASINS);
      const span = Math.ceil((2 * this.loadRadius) / ((2 * R) / BASINS));
      for (let j = Math.max(0, cv - span); j <= Math.min(BASINS - 1, cv + span); j++) {
        for (let i = Math.max(0, cu - span); i <= Math.min(BASINS - 1, cu + span); i++) {
          const have = this.loaded.get(basinKey(face, i, j));
          if (have !== undefined && have <= this.band) continue;
          const d = this.basinDistance(face, i, j);
          if (d < best) { best = d; wanted = { face, x: i, y: j, roads: BANDS[this.band].width < WIDEST_ROAD }; }
        }
      }
    }
    if (wanted) {
      this.busy = true;
      this.asked = this.band;
      this.worker.postMessage(wanted);
    }
    for (const key of this.loaded.keys()) {
      const face = Math.floor(key / (BASINS * BASINS)), rest = key % (BASINS * BASINS);
      if (this.buckets.get(key)?.edited || this.basinDistance(face, rest % BASINS, Math.floor(rest / BASINS)) < 1.5 * this.loadRadius) continue;
      this.unload(key);
      return;
    }
  }

  private basinDistance(face: number, i: number, j: number): number {
    const R = this.body.radius;
    const axis = FACE_AXIS[face], fu = FACE_U[face], fv = FACE_V[face];
    const u = -1 + (2 * i + 1) / BASINS, v = -1 + (2 * j + 1) / BASINS;
    const k = R / Math.hypot(1, u, v);
    return Math.hypot(
      (axis[0] + u * fu[0] + v * fv[0]) * k - this.camera[0],
      (axis[1] + u * fu[1] + v * fv[1]) * k - this.camera[1],
      (axis[2] + u * fu[2] + v * fv[2]) * k - this.camera[2],
    );
  }

  /** Drops what is too narrow to see from one basin, one a frame. */
  private thin(): void {
    const least = BANDS[this.coarse].width;
    for (const [key, band] of this.loaded) {
      const bucket = this.buckets.get(key);
      if (band >= this.coarse || !bucket || bucket.edited) continue;
      this.loaded.set(key, this.coarse);
      for (const id of bucket.curves) {
        if (this.network.curves.get(id)!.curve.width >= least) continue;
        this.network.drop(id);
        this.home.delete(id);
        bucket.curves.delete(id);
      }
      for (const id of bucket.areas) {
        if (areaWidth(this.network.areas.get(id)!) >= AREA_WIDTHS * least) continue;
        this.network.areas.delete(id);
        this.home.delete(id);
        bucket.areas.delete(id);
      }
      bucket.stale = true;
      // Too small to see, so no tile needs regenerating.
      this.version++;
      this.cells.clear();
      return;
    }
  }

  private insert(basin: Basin): void {
    // One made without roads is no more than that, even if the camera has come down since.
    const band = Math.max(this.band, this.asked);
    const least = BANDS[band].width;
    this.loaded.set(basin.key, band);
    // What is here already, moved or edited by hand, stays as it is.
    for (const n of basin.nodes) if (!this.network.nodes.has(n.id)) this.network.nodes.set(n.id, n);
    const regions: ChangedRegion[] = [];
    for (const c of basin.curves) {
      if (c.curve.width < least || this.network.curves.has(c.curve.id) || this.removed.has(c.curve.id)) continue;
      this.network.put(c);
      this.file(c.curve.id, basin.key);
      // A road touches little of the sphere around all of it.
      if (c.curve.kind === "road") spread(c, regions);
      else regions.push(region(c.bounds, c.curve.width));
    }
    for (const a of basin.areas) {
      if (areaWidth(a) < AREA_WIDTHS * least || this.network.areas.has(a.area.id) || this.removed.has(a.area.id)) continue;
      this.network.areas.set(a.area.id, a);
      this.file(a.area.id, basin.key);
      regions.push(region(a.bounds, 2 * a.bounds[3]));
    }
    if (this.cities.add(basin.key, basin.cities)) {
      for (const city of basin.cities) regions.push({ centre: city.centre, radius: city.outer + 100 });
    }
    if (regions.length > 0) this.changed(regions);
    this.releveller.load(basin);
  }

  private unload(key: number): void {
    this.loaded.delete(key);
    this.releveller.unload(key);
    const bucket = this.buckets.get(key);
    if (!bucket) return;
    // Far beyond any tile that shows these features, so nothing needs regenerating.
    for (const id of bucket.curves) { this.network.drop(id); this.home.delete(id); }
    for (const id of bucket.areas) { this.network.areas.delete(id); this.home.delete(id); }
    this.buckets.delete(key);
    this.version++;
    this.cells.clear();
  }

  private file(id: FeatureId, key: number): void {
    let bucket = this.buckets.get(key);
    if (!bucket) this.buckets.set(key, (bucket = { curves: new Set(), areas: new Set(), sphere: new Float64Array(4), stale: true, edited: false }));
    (this.network.curves.has(id) ? bucket.curves : bucket.areas).add(id);
    bucket.stale = true;
    this.home.set(id, key);
  }

  private changed(regions: readonly ChangedRegion[]): void {
    this.version++;
    this.cells.clear();
    for (const listener of this.listeners) listener(regions);
  }

  onChange(listener: (regions: readonly ChangedRegion[]) => void): void {
    this.listeners.add(listener);
  }

  /** Called after each edit by hand, not when features load. */
  onEdit(listener: () => void): void {
    this.editListeners.add(listener);
  }

  /** A network over the painted terrain without features, to rebuild saved features in. */
  scratch(): Network {
    return new Network(this.body, (dir) => this.raw.heightAt(dir), (dir, painted) => (this.paint.at(dir) ? this.unpainted.heightAt(dir) : painted));
  }

  /** What was changed by hand. */
  edits(): Edits {
    const nodes = new Map<FeatureId, NodeRecord>();
    const curves: CurveRecord[] = [], areas: AreaRecord[] = [];
    for (const id of [...this.touched].sort((a, b) => a - b)) {
      const curve = this.network.curves.get(id);
      if (curve) {
        curves.push(curve);
        for (const end of [curve.curve.from, curve.curve.to]) nodes.set(end, this.network.nodes.get(end)!);
      } else {
        areas.push(this.network.areas.get(id)!);
      }
    }
    return { next: this.nextId, removed: [...this.removed], nodes: [...nodes.values()], curves, areas };
  }

  /**
   * Replaces all changes by hand with these, whether or not the basins around
   * them have loaded: profiles are taken as saved, so nothing is solved.
   */
  restore(edits: Edits): void {
    const regions: ChangedRegion[] = [];
    // Forget what was changed; its basins load again as they were.
    for (const [key, bucket] of this.buckets) {
      if (!bucket.edited) continue;
      for (const id of bucket.curves) {
        const c = this.network.curves.get(id)!;
        regions.push(region(c.bounds, c.curve.width));
      }
      for (const id of bucket.areas) {
        const a = this.network.areas.get(id)!;
        regions.push(region(a.bounds, 2 * a.bounds[3]));
      }
      this.unload(key);
    }
    for (const id of this.removed) this.loaded.delete(basinOf(id));
    this.removed.clear();
    this.touched.clear();

    for (const id of [...edits.removed, ...edits.curves.map((c) => c.curve.id), ...edits.areas.map((a) => a.area.id)]) {
      const home = this.home.get(id);
      if (home === undefined) continue;
      const bucket = this.buckets.get(home)!;
      const curve = this.network.curves.get(id);
      if (curve) {
        regions.push(region(curve.bounds, curve.curve.width));
        this.network.drop(id);
        bucket.curves.delete(id);
      } else {
        const { bounds } = this.network.areas.get(id)!;
        regions.push(region(bounds, 2 * bounds[3]));
        this.network.areas.delete(id);
        bucket.areas.delete(id);
      }
      bucket.stale = true;
      this.home.delete(id);
    }
    for (const id of edits.removed) this.removed.add(id);
    for (const node of edits.nodes) this.network.nodes.set(node.id, { ...node });
    for (const c of edits.curves) {
      this.network.put(c);
      this.file(c.curve.id, c.curve.id < FIRST_USER_ID ? basinOf(c.curve.id) : this.keyAt(c.bounds));
      this.keep(c.curve.id);
      regions.push(region(c.bounds, c.curve.width));
    }
    for (const a of edits.areas) {
      this.network.areas.set(a.area.id, a);
      this.file(a.area.id, a.area.id < FIRST_USER_ID ? basinOf(a.area.id) : this.keyAt(a.bounds));
      this.keep(a.area.id);
      regions.push(region(a.bounds, 2 * a.bounds[3]));
    }
    this.nextId = Math.max(FIRST_USER_ID, edits.next);
    this.releveller.restore();
    this.changed(regions);
  }

  /** Features whose footprint comes within `radius` of a point on the sea-level sphere. */
  private near(centre: Vec3, radius: number, curves: CurveRecord[], areas: AreaRecord[]): void {
    const [x, y, z] = centre;
    const touches = (s: Float64Array): boolean => Math.hypot(s[0] - x, s[1] - y, s[2] - z) <= s[3] + radius;
    for (const bucket of this.buckets.values()) {
      if (bucket.stale) this.enclose(bucket);
      if (!touches(bucket.sphere)) continue;
      for (const id of bucket.curves) {
        const c = this.network.curves.get(id)!;
        if (touches(c.bounds)) curves.push(c);
      }
      for (const id of bucket.areas) {
        const a = this.network.areas.get(id)!;
        if (touches(a.bounds)) areas.push(a);
      }
    }
  }

  private enclose(bucket: Bucket): void {
    const spheres = [
      ...[...bucket.curves].map((id) => this.network.curves.get(id)!.bounds),
      ...[...bucket.areas].map((id) => this.network.areas.get(id)!.bounds),
    ];
    const s = bucket.sphere;
    s.fill(0);
    for (const b of spheres) for (let c = 0; c < 3; c++) s[c] += b[c] / spheres.length;
    for (const b of spheres) s[3] = Math.max(s[3], Math.hypot(b[0] - s[0], b[1] - s[1], b[2] - s[2]) + b[3]);
    bucket.stale = false;
  }

  node(id: FeatureId): VectorNode | undefined {
    return this.network.nodes.get(id);
  }

  curvesNear(area: VectorRegion): readonly CurveRecord[] {
    const curves: CurveRecord[] = [];
    this.near(seaPoint(this.body.radius, area.centre), area.radius, curves, []);
    return curves;
  }

  areasNear(area: VectorRegion): readonly ResolvedArea[] {
    const areas: AreaRecord[] = [];
    this.near(seaPoint(this.body.radius, area.centre), area.radius, [], areas);
    return areas;
  }

  curvesAt(node: FeatureId): readonly CurveRecord[] {
    return this.network.curvesAt(node);
  }

  /**
   * Packs the features of a tile for the height producer: around `centre`
   * (metres on the sea-level sphere) for each sample spacing. Returns the words
   * written, 0 if there are none.
   */
  clip(centre: Vec3, radius: number, spacings: readonly number[], out: Float32Array | Float64Array): number {
    let curves: CurveRecord[] = [];
    const areas: AreaRecord[] = [];
    this.near(centre, radius, curves, areas);
    const narrowest = Math.min(...spacings) / THINNEST;
    curves = curves.filter((c) => c.curve.width >= narrowest);
    const towns = this.townsNear(centre, radius);
    if (curves.length === 0 && areas.length === 0 && towns.length === 0) return 0;
    // The widest first, should a coarse tile hold more than fits.
    curves.sort((a, b) => b.curve.width - a.curve.width || a.curve.id - b.curve.id);
    areas.sort((a, b) => a.area.id - b.area.id);
    return pack(curves, areas, centre, radius, spacings, out, towns);
  }

  private townsNear([x, y, z]: Vec3, radius: number): readonly TownGround[] {
    return this.towns.filter(({ centre: c, radius: r }) => Math.hypot(c[0] - x, c[1] - y, c[2] - z) <= r + radius);
  }

  /** Replaces what towns do to the ground, and reports `changed`. */
  setTowns(towns: readonly TownGround[], changed: readonly ChangedRegion[]): void {
    this.towns = towns;
    const known = new Map(this.indexed.map((town) => [town.ground, town]));
    this.indexed = towns.map((ground) => known.get(ground) ?? indexTown(ground));
    this.changed(changed);
  }

  /**
   * How full the fullest terrain tile within `radius` of `centre` would be with
   * the curves of `add` and without those of `without`: the share of the curve
   * segments it holds, 1 or more if something would be left out.
   */
  room(centre: Vec3, radius: number, add: readonly PlacedCurve[], without: ReadonlySet<FeatureId>): number {
    const R = this.body.radius;
    // Nothing is solved, so only where the curves run matters and flat ground will do, except for
    // streets given a `step`: there the ground says into how many pieces they fall.
    const flat = new Network(this.body, () => 0), trial = this.scratch();
    const near: CurveRecord[] = [];
    const coarsest = (2 * R) / 2 ** ROOM_LEVELS.from / TILE_QUADS;
    this.near(seaPoint(R, centre), radius + TILE_REACH * coarsest, near, []);
    const curves = near.filter((c) => !without.has(c.curve.id));
    add.forEach((placed, i) => {
      const { curve, start, end } = placed;
      const network = curve.step === undefined ? flat : trial;
      network.nodes.set(curve.from, { id: curve.from, position: start, z: NaN, natural: NaN });
      network.nodes.set(curve.to, { id: curve.to, position: end, z: NaN, natural: NaN });
      const record = network.build({ ...curve, id: -1 - i });
      if (network === trial) this.tried.set(whereabouts(placed), record);
      curves.push(record);
    });
    // Not for later, when the ground may have been painted.
    if (this.tried.size > 0) queueMicrotask(() => this.tried.clear());
    const plane = new Plane(R, centre);
    const out = new Float32Array(SHAPE_WORDS);
    let most = 0;
    for (let level = ROOM_LEVELS.from; level <= ROOM_LEVELS.to; level++) {
      const spacing = (2 * R) / 2 ** level / TILE_QUADS;
      const side = spacing * TILE_QUADS;
      const wide = curves.filter((c) => c.curve.width >= spacing / THINNEST);
      const steps = Math.max(0, Math.ceil((radius - side / 2) / side));
      for (let j = -steps; j <= steps; j++) {
        for (let i = -steps; i <= steps; i++) {
          if ((i * i + j * j) * side * side > (radius + side / 2) ** 2) continue;
          pack(wide, [], seaPoint(R, plane.from(i * side, j * side)), TILE_REACH * spacing, [spacing, 2 * spacing], out);
          most = Math.max(most, out[0]!);
          if (most >= CURVE_ROOM) return most / CURVE_ROOM;
        }
      }
    }
    return most / CURVE_ROOM;
  }

  /** Raw terrain height as shaped by the features, as the finest tiles have it. */
  shape(dir: Vec3, height: number, raw: (dir: Vec3) => number): number {
    return this.cells.shape(dir, height, raw);
  }

  /** Inland water surface above sea level at a direction, or -Infinity. */
  waterAt(dir: Vec3): number {
    return this.cells.waterAt(dir);
  }

  /** Metres to the nearest water, roadway and town wall, negative inside. */
  edges(dir: Vec3): GroundEdges {
    return townEdges(this.cells.edges(dir), this.indexed, this.body.radius, dir);
  }

  /** Surface of a bridge deck at a direction, metres above sea level, or -Infinity. */
  deckAt(dir: Vec3): number {
    return this.cells.deckAt(dir);
  }

  /** A copy of the features around a region, for a worker: see snapshot.ts. */
  snapshot(area: VectorRegion, without?: ReadonlySet<FeatureId>): FeatureData {
    let curves: CurveRecord[] = [];
    const areas: AreaRecord[] = [];
    const centre = seaPoint(this.body.radius, area.centre);
    this.near(centre, area.radius, curves, areas);
    if (without) curves = curves.filter((c) => !without.has(c.curve.id));
    curves.sort((a, b) => b.curve.width - a.curve.width || a.curve.id - b.curve.id);
    areas.sort((a, b) => a.area.id - b.area.id);
    // Without what packing does not read, which is most of a record.
    return {
      radius: this.body.radius,
      curves: curves.map(({ curve: { id, width, footprintWidth, kind, profile, minor }, m, z, step, bounds, chunks, depth, buried, banks, deck }) =>
        ({ curve: { id, width, footprintWidth, kind, profile, minor }, m, z, step, bounds, chunks, depth, buried, banks, deck })),
      areas: areas.map(({ area: { id, island, bankWidth, height }, m, z, bounds, e1, e2, buried }) =>
        ({ area: { id, island, bankWidth, height }, m, z, bounds, e1, e2, buried })),
      towns: this.townsNear(centre, area.radius),
    };
  }

  addNode(position: Vec3): FeatureId {
    const node: NodeRecord = { id: this.nextId++, position, z: NaN, natural: NaN };
    this.network.nodes.set(node.id, node);
    return node.id;
  }

  moveNode(id: FeatureId, position: Vec3): void {
    const old = this.network.nodes.get(id);
    if (!old) return;
    this.network.nodes.set(id, { id, position, z: NaN, natural: NaN });
    this.apply(this.network.curvesAt(id).map((c) => this.batched?.get(c.curve.id) ?? c.curve));
  }

  addCurve(curve: Omit<VectorCurve, "id">): FeatureId {
    this.flush();
    const id = this.nextId++;
    this.rebuild([{ ...curve, id }]);
    return id;
  }

  swapCurves(remove: readonly FeatureId[], add: readonly PlacedCurve[]): readonly VectorCurve[] {
    this.flush();
    const before = new Map(this.network.curves);
    const regions: ChangedRegion[] = [];
    const ends = new Set<FeatureId>();
    const rivers: CurveRecord[] = [];
    for (const id of remove) {
      const curve = this.network.curves.get(id);
      if (!curve) continue;
      this.forget(id)!.curves.delete(id);
      this.network.drop(id);
      ends.add(curve.curve.from).add(curve.curve.to);
      if (curve.curve.kind === "river") rivers.push(curve);
      regions.push(region(curve.bounds, curve.curve.width));
    }
    const made = new Map<FeatureId, FeatureId>();
    const node = (id: FeatureId, at: Vec3): FeatureId => {
      let now = made.get(id);
      if (now !== undefined) return now;
      if (this.network.nodes.has(id)) return id;
      made.set(id, (now = this.addNode(at)));
      return now;
    };
    const added = add.map(({ curve, start, end }): VectorCurve =>
      ({ ...curve, id: this.nextId++, from: node(curve.from, start), to: node(curve.to, end) }));
    if (regions.length === 0 && added.length === 0) return added;
    added.forEach((curve, i) => {
      let record: CurveRecord | undefined;
      if (this.tried.size > 0) {
        const key = whereabouts(add[i]!);
        record = this.tried.get(key);
        this.tried.delete(key);
      }
      this.network.put(record ? { ...record, curve } : this.network.build(curve));
    });
    const dirty = added.map((c) => c.id);
    for (const end of ends) for (const c of this.network.curvesAt(end)) dirty.push(c.curve.id);
    // Roads that forded a river no longer have to.
    for (const river of rivers) dirty.push(...this.curveIdsNear(river.bounds));
    this.publish(this.network.solve(dirty), regions, before);
    return added;
  }

  updateCurve(id: FeatureId, change: Partial<Pick<VectorCurve, "controls" | "width" | "footprintWidth" | "profile">>): void {
    const old = this.batched?.get(id) ?? this.network.curves.get(id)?.curve;
    if (old) this.apply([{ ...old, ...change }]);
  }

  batch(run: () => void): void {
    this.batched = new Map();
    try {
      run();
    } finally {
      this.flush();
      this.batched = null;
    }
  }

  private apply(curves: readonly VectorCurve[]): void {
    if (!this.batched) return this.rebuild(curves);
    for (const curve of curves) this.batched.set(curve.id, curve);
  }

  /** Rebuilds what a batch has gathered, before anything that reads the curves. */
  private flush(): void {
    if (!this.batched?.size) return;
    const curves = [...this.batched.values()];
    this.batched.clear();
    this.rebuild(curves);
  }

  /** Rebuilds these curves, solves what they affect and reports what moved. */
  private rebuild(curves: readonly VectorCurve[]): void {
    const before = new Map(this.network.curves);
    const dirty: FeatureId[] = [];
    for (const curve of curves) {
      this.network.put(this.network.build(curve));
      dirty.push(curve.id);
    }
    this.publish(this.network.solve(dirty), [], before);
  }

  /** Records a feature as changed: it is saved, and its basin stays loaded. */
  private keep(id: FeatureId): void {
    this.touched.add(id);
    this.buckets.get(this.home.get(id)!)!.edited = true;
  }

  /** `before` holds the curves as they were. */
  private publish(curves: readonly CurveRecord[], regions: ChangedRegion[], before: ReadonlyMap<FeatureId, CurveRecord>): void {
    for (const c of curves) {
      let key = this.home.get(c.curve.id);
      if (key === undefined) key = this.keyAt(c.bounds);
      this.file(c.curve.id, key);
      this.keep(c.curve.id);
      differences(before.get(c.curve.id), c, regions);
    }
    for (const id of this.network.relevelled) {
      const a = this.network.areas.get(id)!;
      regions.push(region(a.bounds, 2 * a.bounds[3]));
      this.keep(id);
    }
    // Island edits publish without solving, which must not find these again.
    this.releveller.edit([...curves.map((c) => c.curve.id), ...this.network.relevelled]);
    this.network.relevelled.clear();
    this.changed(regions);
    for (const listener of this.editListeners) listener();
  }

  /** The bucket of a new feature. */
  private keyAt(sphere: Float64Array): number {
    const face = faceOf(sphere[0], sphere[1], sphere[2]);
    const { u, v } = project(face, sphere);
    const cell = (t: number): number => Math.max(0, Math.min(BASINS - 1, Math.floor(((t + 1) / 2) * BASINS)));
    return basinKey(face, cell(u), cell(v));
  }

  addArea(area: Omit<VectorArea, "id">): FeatureId {
    const id = this.nextId++;
    this.setArea({ ...area, id }, []);
    return id;
  }

  updateArea(id: FeatureId, change: Partial<Pick<VectorArea, "outline" | "bankWidth" | "height">>): void {
    const old = this.network.areas.get(id);
    if (old) this.setArea({ ...old.area, ...change }, [region(old.bounds, 2 * old.bounds[3])]);
  }

  private setArea(area: VectorArea, regions: ChangedRegion[]): void {
    this.flush();
    this.network.areas.delete(area.id);
    const level = this.network.areaLevel(area);
    const record = buildArea(this.body.radius, area.island ? { ...area, bankWidth: this.network.islandBank(area, level) } : area, level);
    this.network.areas.set(area.id, record);
    this.file(area.id, this.home.get(area.id) ?? this.keyAt(record.bounds));
    this.keep(area.id);
    regions.push(region(record.bounds, 2 * record.bounds[3]));
    // A lake sets the level of the river nodes inside it.
    const before = new Map(this.network.curves);
    this.publish(area.island ? [] : this.network.solve(this.curveIdsNear(record.bounds)), regions, before);
  }

  private curveIdsNear(sphere: Float64Array): FeatureId[] {
    const curves: CurveRecord[] = [];
    this.near([sphere[0], sphere[1], sphere[2]], sphere[3], curves, []);
    return curves.map((c) => c.curve.id);
  }

  /** The bookkeeping for a feature about to be removed; returns its bucket, if there is such a feature. */
  private forget(id: FeatureId): Bucket | undefined {
    const key = this.home.get(id);
    if (key === undefined) return undefined;
    const bucket = this.buckets.get(key)!;
    bucket.edited = true;
    bucket.stale = true;
    this.home.delete(id);
    this.touched.delete(id);
    if (id < FIRST_USER_ID) this.removed.add(id);
    return bucket;
  }

  remove(id: FeatureId): void {
    this.flush();
    const bucket = this.forget(id);
    if (!bucket) return;
    const before = new Map(this.network.curves);
    const curve = this.network.curves.get(id);
    if (curve) {
      const ends = [curve.curve.from, curve.curve.to];
      this.network.drop(id);
      bucket.curves.delete(id);
      const dirty = ends.flatMap((node) => this.network.curvesAt(node).map((c) => c.curve.id));
      // Roads that forded a river no longer have to.
      if (curve.curve.kind === "river") dirty.push(...this.curveIdsNear(curve.bounds));
      this.publish(this.network.solve(dirty), [region(curve.bounds, curve.curve.width)], before);
      return;
    }
    const area = this.network.areas.get(id)!;
    this.network.areas.delete(id);
    bucket.areas.delete(id);
    const regions = [region(area.bounds, 2 * area.bounds[3])];
    this.publish(area.area.island ? [] : this.network.solve(this.curveIdsNear(area.bounds)), regions, before);
  }
}

/**
 * Where the ground differs between two records of a curve. Of a road that is
 * the stretch between the points both begin with and those both end with; a
 * river also carries flow, so all of it is reported.
 */
function differences(old: CurveRecord | undefined, now: CurveRecord, out: ChangedRegion[]): void {
  if (now.curve.kind !== "road") {
    if (old) out.push(region(old.bounds, old.curve.width));
    out.push(region(now.bounds, now.curve.width));
    return;
  }
  let head = 0, tail = 0;
  if (old && old.curve.width === now.curve.width && old.curve.footprintWidth === now.curve.footprintWidth && old.curve.profile === now.curve.profile) {
    const n = now.points.length, was = old.points.length;
    const same = (i: number, j: number): boolean =>
      old.m[3 * i] === now.m[3 * j] && old.m[3 * i + 1] === now.m[3 * j + 1] && old.m[3 * i + 2] === now.m[3 * j + 2] &&
      Math.abs(old.z[i] - now.z[j]) < 1e-3 && Math.abs((old.banks?.[i] ?? 0) - (now.banks?.[j] ?? 0)) < 1e-3 &&
      (old.deck?.[i] ?? 0) === (now.deck?.[j] ?? 0);
    while (head < Math.min(n, was) && same(head, head)) head++;
    if (head === n && n === was) return;
    while (tail < Math.min(n, was) - head && same(was - 1 - tail, n - 1 - tail)) tail++;
  }
  if (old) stretches(old, head, tail, out);
  stretches(now, head, tail, out);
}

/** The regions of a road but for its first `head` and last `tail` points, and the segments that reach them. */
function stretches(c: CurveRecord, head: number, tail: number, out: ChangedRegion[]): void {
  const { m } = c;
  const last = c.points.length - 1;
  const end = Math.min(last, last + 1 - tail);
  for (let from = Math.max(0, head - 1); from < end; from += STRETCH) {
    const to = Math.min(end, from + STRETCH);
    let x = 0, y = 0, z = 0;
    for (let i = from; i <= to; i++) { x += m[3 * i]; y += m[3 * i + 1]; z += m[3 * i + 2]; }
    x /= to - from + 1; y /= to - from + 1; z /= to - from + 1;
    let radius = 0;
    for (let i = from; i <= to; i++) {
      radius = Math.max(radius, Math.hypot(m[3 * i] - x, m[3 * i + 1] - y, m[3 * i + 2] - z) + Math.max(c.curve.footprintWidth / 2, c.banks?.[i] ?? 0));
    }
    const l = Math.hypot(x, y, z);
    out.push({ centre: [x / l, y / l, z / l], radius, width: c.curve.width });
  }
}

/** The regions of a whole road, by the spheres of its index, two together. */
function spread({ chunks, curve }: CurveRecord, out: ChangedRegion[]): void {
  for (let i = 0; i < chunks.length; i += 8) {
    const a = chunks.subarray(i, i + 4), b = i + 4 < chunks.length ? chunks.subarray(i + 4, i + 8) : a;
    const x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2, z = (a[2] + b[2]) / 2;
    out.push(region(Float64Array.of(x, y, z, Math.hypot(a[0] - x, a[1] - y, a[2] - z) + Math.max(a[3], b[3])), curve.width));
  }
}

/** Rough width of the water or island inside the banks. */
function areaWidth(a: AreaRecord): number {
  return 2 * (a.bounds[3] - a.area.bankWidth);
}

/** A bounding sphere in metres as a changed region. */
function region(sphere: Float64Array, width: number): ChangedRegion {
  const l = Math.hypot(sphere[0], sphere[1], sphere[2]);
  return { centre: [sphere[0] / l, sphere[1] / l, sphere[2] / l], radius: sphere[3], width };
}

/** What tells one laid street from another: the points it runs through, its width and its pieces. */
function whereabouts({ curve: { controls, width, step }, start, end }: PlacedCurve): string {
  return `${[start, ...controls, end]} ${width} ${step}`;
}
