/**
 * Profiles on painted ground. A group of features is solved again from what it
 * was before any paint, so the result depends on the ground alone and not on
 * when the features loaded or in which order the ground was painted.
 */
import type { PaintStore } from "../paint/store.ts";
import type { ChangedRegion } from "./types.ts";
import { buildArea, MAX_CUT, MAX_ROAD_SIDE, type AreaRecord, type CurveRecord, type Network, type NodeRecord } from "./network.ts";
import { basinFootprint, basinOf, BASINS, type Basin } from "./procedural.ts";
import type { FeatureId } from "./types.ts";

export interface Group {
  /** Procedural features as generated, on unpainted ground. */
  readonly natural: { readonly nodes: readonly NodeRecord[]; readonly curves: readonly CurveRecord[]; readonly areas: readonly AreaRecord[] };
  /** Features made or changed by hand, as they are now. */
  readonly edited: { readonly nodes: readonly NodeRecord[]; readonly curves: readonly CurveRecord[]; readonly areas: readonly AreaRecord[] };
}

const same = (a?: ArrayLike<number>, b?: ArrayLike<number>): boolean =>
  a === b || (!!a && !!b && a.length === b.length && Array.prototype.every.call(a, (v: number, i: number) => v === b[i]));

/**
 * Solves a group into the empty `network`, a few features at a time, and
 * returns whether paint reaches any of them, as `painted` tells. `built` keeps
 * curves sampled from the painted ground until it changes under them.
 *
 * Roads, drawn and generated, are solved after the waters have their final beds,
 * banks and buried stretches, which they ford and lie against.
 */
export function* relevel(
  network: Network, { natural, edited }: Group,
  painted: (record: CurveRecord | AreaRecord) => boolean, built: Map<FeatureId, CurveRecord>,
): Generator<void, boolean> {
  const reached = new Set<FeatureId>();
  let tested = 0;
  for (const records of [natural.curves, natural.areas, edited.curves, edited.areas]) {
    for (const record of records) {
      if (painted(record)) reached.add("curve" in record ? record.curve.id : record.area.id);
      if (++tested % 64 === 0) yield;
    }
  }
  const asGenerated = reached.size === 0 && edited.curves.length === 0 && edited.areas.length === 0;

  for (const n of [...natural.nodes, ...edited.nodes]) network.nodes.set(n.id, asGenerated ? n : { ...n, z: NaN, natural: NaN });
  if (asGenerated) {
    for (const c of natural.curves) network.put(c);
    for (const a of natural.areas) network.areas.set(a.area.id, a);
    return false;
  }

  function* build(c: CurveRecord, footprintWidth: number): Generator<void, CurveRecord> {
    let record = built.get(c.curve.id);
    if (!record) {
      built.set(c.curve.id, (record = yield* network.building({ ...c.curve, footprintWidth })));
      yield;
    }
    // Solving writes into records, which must not reach the cache.
    return { ...record, natural: NaN, excess: 0 };
  }
  const streams = natural.curves.filter((c) => c.curve.kind === "river"), tracks = natural.curves.filter((c) => c.curve.kind === "road");
  for (const c of streams) {
    const footprintWidth = basinFootprint(c.curve.width);
    if (++tested % 64 === 0) yield;
    if (reached.has(c.curve.id)) {
      network.put(yield* build(c, footprintWidth));
    } else {
      // The same ground: only its footprint goes back to what `slope` started from.
      const grow = (c.curve.footprintWidth - footprintWidth) / 2;
      const chunks = c.chunks.slice(), bounds = c.bounds.slice();
      for (let i = 3; i < chunks.length; i += 4) chunks[i] -= grow;
      bounds[3] -= grow;
      network.put({ ...c, curve: { ...c.curve, footprintWidth }, chunks, bounds, natural: NaN, excess: 0, flow: 0, buried: undefined });
    }
  }
  const roads = edited.curves.filter((c) => c.curve.kind === "road");
  for (const c of edited.curves) if (c.curve.kind === "river") network.put(yield* build(c, c.curve.footprintWidth));

  for (const a of natural.areas) {
    const shore = !a.area.island && reached.has(a.area.id) ? network.areaLevel(a.area, a.shore) : a.shore;
    network.areas.set(a.area.id, { ...a, z: a.area.island ? a.z : shore, shore, loweredBy: undefined, buried: false });
    yield;
  }
  for (const { area } of edited.areas) {
    if (!area.island) network.areas.set(area.id, buildArea(network.body.radius, area, network.areaLevel(area)));
    yield;
  }
  yield* network.solving(network.curves.keys());

  for (const c of streams) {
    const id = c.curve.id;
    const solved = network.curves.get(id)!;
    if (!reached.has(id) && solved.z.every((z, i) => z === c.z[i])) {
      network.curves.set(id, { ...solved, curve: c.curve, chunks: c.chunks, bounds: c.bounds });
      continue;
    }
    network.bury(id, c);
    network.slope(id);
    yield;
  }
  for (const c of edited.curves) if (c.curve.kind === "river" && reached.has(c.curve.id)) network.bury(c.curve.id);

  for (const a of natural.areas) {
    const now = network.areas.get(a.area.id)!;
    if (a.area.island) {
      network.areas.set(a.area.id, { ...now, z: network.areaLevel(a.area) });
      yield;
    }
    else if (now.shore - now.z > MAX_CUT + a.shore - a.z) network.areas.set(a.area.id, { ...now, buried: true });
  }
  for (const { area } of edited.areas) {
    if (area.island) {
      const level = network.areaLevel(area);
      network.areas.set(area.id, buildArea(network.body.radius, { ...area, bankWidth: network.islandBank(area, level) }, level));
      yield;
    } else {
      const now = network.areas.get(area.id)!;
      if (reached.has(area.id) && now.shore - now.z > MAX_CUT) network.areas.set(area.id, { ...now, buried: true });
    }
  }
  for (const c of roads) network.put(yield* build(c, c.curve.footprintWidth));
  // Generated roads keep their profiles, but where paint or other water reaches them.
  const wetter = new Set<FeatureId>();
  for (const c of streams) if (!same(network.curves.get(c.curve.id)!.z, c.z)) wetter.add(c.curve.id);
  const moved = [...network.curves.values()].filter((c) => wetter.has(c.curve.id)).map((c) => c.bounds);
  for (const a of natural.areas) if (network.areas.get(a.area.id)!.z !== a.z) moved.push(a.bounds);
  const again = roads.map((c) => c.curve.id);
  for (const c of tracks) {
    const b = c.bounds;
    const wet = moved.some((m) => Math.hypot(m[0] - b[0], m[1] - b[1], m[2] - b[2]) < m[3] + b[3]);
    if (reached.has(c.curve.id)) network.put(yield* build(c, c.curve.footprintWidth));
    else network.put(c);
    if (wet || reached.has(c.curve.id)) again.push(c.curve.id);
    yield;
  }
  yield* network.solving(again);
  return reached.size > 0;
}

/** How far past its footprint a feature reads the ground, metres: a road looks out for the end of its sides. */
const beyond = (record: CurveRecord | AreaRecord): number =>
  "curve" in record && record.curve.kind === "road" ? MAX_ROAD_SIDE : 0;

/** Milliseconds a frame spent bringing features to the painted ground. */
const BUDGET = 1;
/** Milliseconds without new paint before that starts, so that a stroke is not solved again at every stamp. */
const QUIET = 150;

/** What `Releveller` works on, all of it owned by `Vectors`. */
export interface Features {
  readonly network: Network;
  readonly buckets: ReadonlyMap<number, { readonly curves: ReadonlySet<FeatureId>; readonly areas: ReadonlySet<FeatureId>; readonly edited: boolean; stale: boolean }>;
  readonly home: ReadonlyMap<FeatureId, number>;
  readonly touched: ReadonlySet<FeatureId>;
  readonly removed: ReadonlySet<FeatureId>;
  /** The basin a bounding sphere in metres is centred in. */
  readonly keyAt: (sphere: Float64Array) => number;
}

/** A group and the basins it spans. */
type Walked = Group & { readonly keys: ReadonlySet<number> };

/**
 * Keeps profiles in step with the paint: queues the groups that a change
 * reaches and works through them over frames once the paint rests. A group is a
 * basin, the hand-made features in it and the basins those lead on to.
 */
export class Releveller {
  /** Loaded basins as generated. */
  private readonly basins = new Map<number, Basin>();
  private readonly built = new Map<FeatureId, CurveRecord>();
  private readonly queue = new Set<number>();
  /** Groups whose profiles hold paint, which must be solved again once it is gone. */
  private readonly shaped = new Set<number>();
  private job: { readonly key: number; readonly keys: ReadonlySet<number>; readonly network: Network; readonly run: Generator<void, boolean> } | null = null;
  private quietUntil = 0;

  constructor(
    private readonly features: Features, private readonly paint: PaintStore,
    private readonly scratch: () => Network,
    private readonly publish: (regions: readonly ChangedRegion[], edited: boolean) => void,
  ) {
    paint.onChange(({ regions }) => this.repaint(regions));
  }

  private readonly painted = (record: CurveRecord | AreaRecord): boolean => {
    const b = record.bounds;
    const l = Math.hypot(b[0], b[1], b[2]);
    return this.paint.touches([b[0] / l, b[1] / l, b[2] / l], (b[3] + beyond(record)) / this.features.network.body.radius);
  };

  private keys(): Set<number> {
    const keys = new Set(this.basins.keys());
    for (const [key, bucket] of this.features.buckets) if (bucket.edited) keys.add(key);
    return keys;
  }

  /** The hand-made features of a bucket. */
  private *handMade(key: number): Generator<CurveRecord | AreaRecord> {
    const { network, buckets, touched } = this.features;
    const bucket = buckets.get(key);
    if (!bucket?.edited) return;
    for (const id of bucket.curves) if (touched.has(id)) yield network.curves.get(id)!;
    for (const id of bucket.areas) if (touched.has(id)) yield network.areas.get(id)!;
  }

  /** The basins a hand-made feature lies in or is joined to. */
  private spans(record: CurveRecord | AreaRecord): number[] {
    const { home, keyAt } = this.features;
    const ids = "curve" in record ? [record.curve.id, record.curve.from, record.curve.to] : [record.area.id];
    // Ids of hand-made things are past every basin's.
    const keys = ids.map(basinOf).filter((key) => key < 6 * BASINS * BASINS);
    keys.push(home.get("curve" in record ? record.curve.id : record.area.id)!);
    if ("curve" in record) for (let i = 0; i < record.chunks.length; i += 4) keys.push(keyAt(record.chunks.subarray(i, i + 4)));
    else keys.push(keyAt(record.bounds));
    return keys;
  }

  /** Null while a basin of the group has not loaded: profiles stay as they are until it has. */
  private group(key: number): Walked | null {
    const { network, buckets, touched, removed } = this.features;
    const keys = new Set([key]);
    let pending: { record: CurveRecord | AreaRecord; spans: number[] }[] = [];
    for (const [k, bucket] of buckets) {
      if (bucket.edited) for (const record of this.handMade(k)) pending.push({ record, spans: this.spans(record) });
    }
    const curves: CurveRecord[] = [], areas: AreaRecord[] = [];
    const nodes = new Map<FeatureId, NodeRecord>();
    for (let found = true; found;) {
      found = false;
      pending = pending.filter(({ record, spans }) => {
        if (!spans.some((k) => keys.has(k))) return true;
        for (const k of spans) keys.add(k);
        if ("curve" in record) {
          curves.push(record);
          for (const end of [record.curve.from, record.curve.to]) nodes.set(end, network.nodes.get(end)!);
        } else {
          areas.push(record);
        }
        found = true;
        return false;
      });
    }
    const basins: Basin[] = [];
    for (const k of [...keys].sort((a, b) => a - b)) {
      const basin = this.basins.get(k);
      if (!basin) return null;
      basins.push(basin);
    }
    const untouched = (id: FeatureId): boolean => !touched.has(id) && !removed.has(id);
    return {
      keys,
      natural: {
        nodes: basins.flatMap((b) => b.nodes),
        curves: basins.flatMap((b) => b.curves.filter((c) => untouched(c.curve.id))),
        areas: basins.flatMap((b) => b.areas.filter((a) => untouched(a.area.id))),
      },
      edited: { nodes: [...nodes.values()], curves, areas },
    };
  }

  private enqueue(key: number): void {
    const group = this.group(key);
    if (!group) return;
    const { natural, edited } = group;
    if (this.shaped.has(key) || [natural.curves, natural.areas, edited.curves, edited.areas].some((records) => records.some(this.painted))) {
      this.queue.add(key);
    }
  }

  /** Puts the job under way back if it covers one of these, its input being out of date. */
  private abandon(keys: Iterable<number>): void {
    const job = this.job;
    if (!job) return;
    for (const key of keys) {
      if (!job.keys.has(key)) continue;
      this.queue.add(job.key);
      this.job = null;
      return;
    }
  }

  private repaint(regions: readonly ChangedRegion[]): void {
    const R = this.features.network.body.radius;
    this.quietUntil = performance.now() + QUIET;
    const hit = new Set<number>();
    const test = (key: number, record: CurveRecord | AreaRecord): void => {
      const b = record.bounds;
      for (const { centre: c, radius } of regions) {
        if (Math.hypot(b[0] - c[0] * R, b[1] - c[1] * R, b[2] - c[2] * R) >= b[3] + beyond(record) + radius) continue;
        if ("curve" in record) this.built.delete(record.curve.id);
        hit.add(key);
        return;
      }
    };
    for (const [key, basin] of this.basins) {
      for (const curve of basin.curves) test(key, curve);
      for (const area of basin.areas) test(key, area);
    }
    for (const key of this.features.buckets.keys()) for (const record of this.handMade(key)) test(key, record);
    this.abandon(hit);
    for (const key of hit) this.enqueue(key);
  }

  load(basin: Basin): void {
    this.basins.set(basin.key, basin);
    this.enqueue(basin.key);
  }

  unload(key: number): void {
    for (const c of this.basins.get(key)?.curves ?? []) this.built.delete(c.curve.id);
    this.basins.delete(key);
    this.abandon([key]);
    this.queue.delete(key);
    this.shaped.delete(key);
  }

  /** These were changed by hand; what was under way is out of date. */
  edit(ids: Iterable<FeatureId>): void {
    if (this.job) this.queue.add(this.job.key);
    this.job = null;
    const keys = new Set<number>();
    for (const id of ids) {
      this.built.delete(id);
      const key = this.features.home.get(id);
      if (key !== undefined) keys.add(key);
    }
    for (const key of keys) this.enqueue(key);
  }

  /** Every hand-made feature was replaced. */
  restore(): void {
    this.job = null;
    this.built.clear();
    for (const key of this.keys()) this.enqueue(key);
  }

  get idle(): boolean {
    return !this.job && this.queue.size === 0;
  }

  /** Call once a frame; `distance` orders the queue, nearest first. */
  work(distance: (key: number) => number): void {
    // While a stroke goes on or a large stamp is still being applied, wait.
    if ((!this.job && this.queue.size === 0) || this.paint.busy || performance.now() < this.quietUntil) return;
    const end = performance.now() + BUDGET;
    do {
      if (!this.job) {
        let key: number | undefined;
        for (const k of this.queue) if (key === undefined || distance(k) < distance(key)) key = k;
        if (key === undefined) return;
        this.queue.delete(key);
        const group = this.group(key);
        if (!group) continue;
        for (const k of group.keys) this.queue.delete(k);
        const network = this.scratch();
        this.job = { key, keys: group.keys, network, run: relevel(network, group, this.painted, this.built) };
      }
      const step = this.job.run.next();
      if (!step.done) continue;
      for (const key of this.job.keys) {
        if (step.value) this.shaped.add(key);
        else this.shaped.delete(key);
      }
      this.apply(this.job.network);
      this.job = null;
    } while (performance.now() < end);
  }

  /** Takes over what differs from a solved group and reports what moved. */
  private apply(solved: Network): void {
    const { network, buckets, home, touched } = this.features;
    const regions: ChangedRegion[] = [];
    let edited = false;
    const moved = (id: FeatureId, bounds: Float64Array, width: number): void => {
      const bucket = buckets.get(home.get(id)!);
      if (bucket) bucket.stale = true;
      const l = Math.hypot(bounds[0], bounds[1], bounds[2]);
      regions.push({ centre: [bounds[0] / l, bounds[1] / l, bounds[2] / l], radius: bounds[3], width });
      edited ||= touched.has(id);
    };
    // Records that did not change are kept: water meshes are rebuilt for new ones.
    for (const [id, record] of solved.curves) {
      const old = network.curves.get(id);
      // Thinned out or removed since.
      if (!old) continue;
      const shown = same(old.z, record.z) && same(old.banks, record.banks) && same(old.buried, record.buried) &&
        old.curve.footprintWidth === record.curve.footprintWidth;
      if (shown && old.flow === record.flow && same(old.ground, record.ground)) continue;
      network.curves.set(id, record);
      if (!shown) moved(id, (old.bounds[3] > record.bounds[3] ? old : record).bounds, record.curve.width);
    }
    for (const [id, record] of solved.areas) {
      const old = network.areas.get(id);
      if (!old) continue;
      const shown = old.z === record.z && !old.buried === !record.buried && old.area.bankWidth === record.area.bankWidth;
      if (shown && old.shore === record.shore && old.loweredBy === record.loweredBy) continue;
      network.areas.set(id, record);
      if (!shown) moved(id, record.bounds, 2 * record.bounds[3]);
    }
    for (const [id, node] of solved.nodes) if (network.nodes.get(id)?.position === node.position) network.nodes.set(id, node);
    if (regions.length > 0) this.publish(regions, edited);
  }
}
