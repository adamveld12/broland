/**
 * The towns of the planet: each as it was made, and what has been asked of it
 * since. A change that rests is made: a worker plans it, the streets become
 * roads, the ground learns of the buildings, and it all is one step to undo.
 */
import type { Body } from "../bodies/body.ts";
import type { Vec3 } from "../contracts.ts";
import type { Op } from "../editor/history.ts";
import { normalize } from "../nav/math.ts";
import type { PaintStore } from "../paint/index.ts";
import { startWorker } from "../shell/worker.ts";
import type { Vectors } from "../vector/index.ts";
import { FOOTPRINT, PLOT, type ChangedRegion, type FeatureId, type TownGround, type VectorCurve, type VectorRegion } from "../vector/types.ts";
import { specOf } from "./layouts/index.ts";
import { Plane } from "./plane.ts";
import { addStreets, placed, removeStreets } from "./streets.ts";
import {
  PLOTS, type FromTowns, type Plan, type Road, type Site, type Standing, type ToTowns, type Town, type TownDraft, type TownId,
} from "./types.ts";

/** A town is made once nothing about it has changed for this long, milliseconds. */
const REST = 200;
/** How far around its outline the worker is told of the land, and a town's streets are looked for, metres. */
const AROUND = 200;
const OFF = "Towns are off: the part that lays them out failed.";

/** What the ground is told of a town, or of buildings that stand without one. */
type Grounded = Pick<Town, "origin" | "lots" | "plots" | "clearing" | "trees">;

/** What a town has been asked to be, until it is. */
interface Asked {
  /** The town as made, or blank, under the outline and settings last asked for. */
  view: Town;
  /** When it last changed. */
  at: number;
  /** Of the last change. */
  serial: number;
}

/** A town's streets as they were made, to tell whether they were changed by hand. */
interface Streets {
  readonly curves: ReadonlyMap<FeatureId, VectorCurve>;
  /** The features' version that `edited` was found for. */
  version: number;
  edited: boolean;
}

interface Bounds {
  readonly centre: Vec3;
  /** Metres. */
  readonly radius: number;
}

export class Towns {
  version = 0;
  /** The planet was left: nothing is made any more. */
  destroyed = false;
  private readonly made = new Map<TownId, Town>();
  private readonly asked = new Map<TownId, Asked>();
  /** What each made town with buildings or plots does to the ground, and each stand with buildings, and what it was built from. */
  private readonly grounds = new Map<TownId, { of: Grounded; ground: TownGround }>();
  /** Buildings and borders that are no town, under ids below 0, which no town has. */
  private readonly stands = new Map<TownId, Standing>();
  private nextStand = -1;
  /** Those waiting for a town to be made. */
  private readonly waiting = new Map<TownId, ReturnType<typeof Promise.withResolvers<Town | undefined>>>();
  /** Share of the fullest tile's segments, from the last making. */
  private readonly rooms = new Map<TownId, number>();
  private readonly streets = new Map<TownId, Streets>();
  /** Towns put back or loaded, whose streets are taken as they are found. */
  private readonly unseen = new Set<TownId>();
  private unseenAt = -1;
  private readonly bounds = new WeakMap<readonly Vec3[], Bounds>();
  private nextId = 1;
  private serial = 0;
  /**
   * Of the request the worker has, 0 if it has none. It has one at a time, so
   * that each plan is made with the streets and buildings of those before it.
   */
  private planning = 0;
  private worker: Worker | null = null;
  /** The worker failed. */
  private off = false;
  private readonly repaintedTiles = new Set<number>();
  private readonly madeListeners = new Set<(ops: Op[]) => void>();
  private readonly townListeners = new Set<(id: TownId, town: Standing | null) => void>();
  private readonly editListeners = new Set<() => void>();

  constructor(private readonly body: Body, private readonly vectors: Vectors, private readonly paint: PaintStore) {
    paint.onChange(({ tiles }) => {
      for (const id of tiles) this.repaintedTiles.add(id);
    });
  }

  near(region: VectorRegion): readonly Town[] {
    const [x, y, z] = region.centre;
    const touches = (town: Town): boolean => {
      const { centre, radius } = this.boundsOf(town.outline);
      const reach = (region.radius + radius) / this.body.radius;
      return (centre[0] - x) ** 2 + (centre[1] - y) ** 2 + (centre[2] - z) ** 2 <= reach * reach;
    };
    const found: Town[] = [];
    for (const { view } of this.asked.values()) if (touches(view)) found.push(view);
    for (const town of this.made.values()) if (!this.asked.has(town.id) && touches(town)) found.push(town);
    return found;
  }

  get(id: TownId): Town | undefined {
    return this.asked.get(id)?.view ?? this.made.get(id);
  }

  create(draft: TownDraft): TownId {
    const id = this.nextId++;
    const mean: [number, number, number] = [0, 0, 0];
    for (let i = 0; i < draft.outline.length; i += 3) for (let c = 0; c < 3; c++) mean[c] += draft.outline[i][c];
    const view: Town = { ...draft, id, origin: normalize(mean), lots: [], plots: [], borders: [], clearing: [], cuts: [], problem: null };
    // Not being dragged yet, so there is nothing to wait for.
    this.asked.set(id, { view, at: -Infinity, serial: ++this.serial });
    this.version++;
    return id;
  }

  change(id: TownId, change: Partial<TownDraft>): void {
    let asked = this.asked.get(id);
    const view = asked?.view ?? this.made.get(id);
    if (!view) return;
    if (!asked) this.asked.set(id, (asked = { view, at: 0, serial: 0 }));
    asked.view = { ...view, ...change };
    asked.at = performance.now();
    asked.serial = ++this.serial;
    this.version++;
  }

  remove(id: TownId): void {
    const dropped = this.asked.delete(id);
    const before = this.made.get(id);
    if (!before) {
      if (dropped) this.version++;
      return;
    }
    const ops = removeStreets(this.body.radius, this.vectors, before);
    this.rooms.delete(id);
    this.streets.delete(id);
    this.unseen.delete(id);
    this.commit(id, null, ops);
  }

  status(id: TownId): { busy: boolean; problem: string | null; room: number | null; edited: boolean } {
    return {
      busy: !this.off && this.asked.has(id),
      problem: this.off ? OFF : (this.made.get(id)?.problem ?? null),
      room: this.rooms.get(id) ?? null,
      edited: this.edited(id),
    };
  }

  onMade(listener: (ops: Op[]) => void): void {
    this.madeListeners.add(listener);
  }

  /** Told of every town as made and every stand, and with `null` when one is gone. */
  onTown(listener: (id: TownId, town: Standing | null) => void): () => void {
    this.townListeners.add(listener);
    return () => { this.townListeners.delete(listener); };
  }

  /** Committed buildings, including unsaved stands retained across world loads. */
  standings(): readonly { readonly id: TownId; readonly standing: Standing }[] {
    return [
      ...Array.from(this.made, ([id, standing]) => ({ id, standing })),
      ...Array.from(this.stands, ([id, standing]) => ({ id, standing })),
    ];
  }

  /** The committed outline, not the editor's pending layout. */
  committed(id: TownId): Town | undefined {
    return this.made.get(id);
  }

  /**
   * Shows buildings and borders that are no town, and keeps plants off the
   * buildings. They are not saved, not undone and not found with the towns;
   * loading a world leaves them. Returns what takes them away again.
   */
  stand(standing: Standing): () => void {
    const id = this.nextStand--;
    this.stands.set(id, standing);
    const show = (now: Standing | null): void => {
      this.publish(this.ground(id, now && { ...now, plots: [], clearing: [], trees: 1 }));
      for (const listener of this.townListeners) listener(id, now);
    };
    show(standing);
    return () => {
      if (this.stands.delete(id)) show(null);
    };
  }

  /** Resolves when nothing more is asked of a town, with the town as made, or nothing if there is none. */
  whenMade(id: TownId): Promise<Town | undefined> {
    let waiting = this.waiting.get(id);
    if (!waiting) this.waiting.set(id, (waiting = Promise.withResolvers()));
    return waiting.promise;
  }

  onEdit(listener: () => void): void {
    this.editListeners.add(listener);
  }

  put(id: TownId, town: Town | null): void {
    this.asked.delete(id);
    this.rooms.delete(id);
    this.streets.delete(id);
    this.unseen.delete(id);
    if (town) {
      this.made.set(id, town);
      this.nextId = Math.max(this.nextId, id + 1);
      // The streets have steps of their own, which may not have run yet.
      if (town.lots.length > 0) this.see(id);
    } else {
      this.made.delete(id);
    }
    this.publish(this.ground(id, town));
    this.tell(id, town);
  }

  update(): void {
    if (this.unseen.size > 0 && this.vectors.version !== this.unseenAt) this.takeStreets();
    for (const id of this.waiting.keys()) if (this.off || !this.asked.has(id)) this.resolve(id, this.made.get(id));
    if (this.asked.size === 0) return;
    const now = performance.now();
    for (const [id, asked] of this.asked) {
      if (now - asked.at >= REST) this.act(id, asked);
    }
  }

  get settled(): boolean {
    return this.off || this.asked.size === 0;
  }

  all(): readonly Town[] {
    return [...this.made.values()];
  }

  restore(towns: readonly Town[]): void {
    const gone = new Set(this.made.keys());
    // Their ids may be those of loaded towns.
    for (const id of this.waiting.keys()) this.resolve(id, undefined);
    this.asked.clear();
    this.made.clear();
    this.rooms.clear();
    this.streets.clear();
    this.unseen.clear();
    const regions: ChangedRegion[] = [];
    for (const town of towns) {
      this.made.set(town.id, town);
      this.nextId = Math.max(this.nextId, town.id + 1);
      if (town.lots.length > 0) this.see(town.id);
      gone.delete(town.id);
      regions.push(...this.ground(town.id, town));
    }
    for (const id of gone) regions.push(...this.ground(id, null));
    this.publish(regions);
    this.version++;
    for (const listener of this.townListeners) {
      for (const id of gone) listener(id, null);
      for (const town of towns) listener(town.id, town);
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.worker?.terminate();
    this.stands.clear();
    for (const id of this.waiting.keys()) this.resolve(id, undefined);
  }

  private resolve(id: TownId, town: Town | undefined): void {
    this.waiting.get(id)!.resolve(town);
    this.waiting.delete(id);
  }

  /** A change has rested: applies it, or asks the worker for a plan. */
  private act(id: TownId, asked: Asked): void {
    const made = this.made.get(id), view = asked.view;
    if (made && samePlan(made, view)) {
      // Looks and trees need no new plan.
      this.asked.delete(id);
      if (made.trees === view.trees && JSON.stringify(made.looks) === JSON.stringify(view.looks)) this.version++;
      else this.commit(id, { ...made, looks: view.looks, trees: view.trees }, []);
      return;
    }
    if (this.off || this.planning !== 0) return;
    const worker = (this.worker ??= this.start());
    if (this.repaintedTiles.size > 0) {
      worker.postMessage({ type: "paint", delta: this.paint.delta(this.repaintedTiles) } satisfies ToTowns);
      this.repaintedTiles.clear();
    }
    const { outline, layout, seed, settings, looks, trees, origin } = view;
    const region = this.around(outline);
    const plane = new Plane(this.body.radius, origin);
    const roads: Road[] = [];
    for (const { curve, points } of this.vectors.curvesNear(region)) {
      if (curve.kind === "road" && curve.town !== id) roads.push({ points: points.map((p) => plane.to(p)), width: curve.width });
    }
    this.planning = asked.serial;
    worker.postMessage({
      type: "make",
      request: {
        outline, layout, seed, settings, looks, trees, origin, roads,
        serial: asked.serial,
        features: this.vectors.snapshot(region, new Set(this.ownStreets(id, region).keys())),
        // A village's houses may stand on other towns' plots; fields and old towns keep off them.
        taken: this.taken(id, region, plane, specOf(layout).avoidsPlots),
      },
    } satisfies ToTowns);
  }

  private start(): Worker {
    const worker = startWorker(TOWNS_WORKER_URL);
    worker.onmessage = ({ data }: MessageEvent<FromTowns>) => this.answer(data);
    worker.onerror = (event) => {
      // As with the plants' worker, the rest of the app carries on.
      event.preventDefault();
      worker.terminate();
      this.off = true;
      this.version++;
      console.error(`Towns are off: ${TOWNS_WORKER_URL} failed. ${event.message ?? "It could not be loaded."}`);
    };
    worker.postMessage({ type: "init", body: this.body } satisfies ToTowns);
    return worker;
  }

  /** A plan has arrived; it is dropped if its town has changed or gone since. */
  private answer({ serial, plan }: FromTowns): void {
    this.planning = 0;
    for (const [id, asked] of this.asked) {
      if (asked.serial !== serial) continue;
      this.asked.delete(id);
      this.make(id, asked.view, plan);
      return;
    }
  }

  /** Puts a plan in the place of the town as made. */
  private make(id: TownId, view: Town, plan: Plan): void {
    const R = this.body.radius;
    const before = this.made.get(id);
    const plane = new Plane(R, view.origin);
    const region = this.around(view.outline);
    const room = this.vectors.room(region.centre, region.radius, placed(R, id, plane, plan), new Set(this.ownStreets(id, region).keys()));
    // A plan without streets takes no room, so there is none to tell of.
    if (plan.streets.length === 0) this.rooms.delete(id);
    else this.rooms.set(id, room);
    const fits: Plan = plan.streets.length > 0 && room >= 1
      ? { nodes: [], streets: [], lots: [], plots: [], borders: [], clearing: [], problem: specOf(view.layout).tooFull }
      : plan;
    const removed = before ? removeStreets(R, this.vectors, before) : [];
    const { ops, cuts } = addStreets(R, this.vectors, id, plane, fits);
    const { lots, plots, borders, clearing, problem } = fits;
    const town: Town = { ...view, lots, plots, borders, clearing, cuts, problem };
    this.unseen.delete(id);
    this.streets.set(id, { curves: this.ownStreets(id, region), version: this.vectors.version, edited: false });
    this.commit(id, town, [...removed, ...ops]);
  }

  /** Stores a town as made and tells of it, with `ops` and the town itself as one step. */
  private commit(id: TownId, town: Town | null, ops: Op[]): void {
    const before = this.made.get(id) ?? null;
    if (town) this.made.set(id, town);
    else this.made.delete(id);
    this.publish(this.ground(id, town));
    this.tell(id, town);
    const step: Op[] = [...ops, { type: "town", id, before, after: town }];
    for (const listener of this.madeListeners) listener(step);
  }

  private tell(id: TownId, town: Town | null): void {
    this.version++;
    for (const listener of this.townListeners) listener(id, town);
    for (const listener of this.editListeners) listener();
  }

  /** Brings a town's ground up to date; returns where it differs. */
  private ground(id: TownId, town: Grounded | null): ChangedRegion[] {
    const old = this.grounds.get(id);
    if (old && town && old.of.lots === town.lots && old.of.plots === town.plots && old.of.clearing === town.clearing
      && old.of.trees === town.trees) {
      old.of = town;
      return [];
    }
    const regions: ChangedRegion[] = [];
    const changed = (ground: TownGround): void => void regions.push({ centre: normalize(ground.centre), radius: ground.radius });
    if (old) changed(old.ground);
    if (town && (town.lots.length > 0 || town.plots.length > 0)) {
      const ground = groundOf(this.body.radius, town);
      this.grounds.set(id, { of: town, ground });
      changed(ground);
    } else {
      this.grounds.delete(id);
    }
    return regions;
  }

  private publish(changed: readonly ChangedRegion[]): void {
    if (changed.length > 0) this.vectors.setTowns(Array.from(this.grounds.values(), (g) => g.ground), changed);
  }

  private boundsOf(outline: readonly Vec3[]): Bounds {
    let bounds = this.bounds.get(outline);
    if (bounds) return bounds;
    const sum: [number, number, number] = [0, 0, 0];
    for (let i = 0; i < outline.length; i += 3) for (let c = 0; c < 3; c++) sum[c] += outline[i][c];
    const centre = normalize(sum);
    // The curve stays within its handles, so they bound it.
    let reach = 0;
    for (const p of outline) reach = Math.max(reach, (p[0] - centre[0]) ** 2 + (p[1] - centre[1]) ** 2 + (p[2] - centre[2]) ** 2);
    bounds = { centre, radius: Math.sqrt(reach) * this.body.radius };
    this.bounds.set(outline, bounds);
    return bounds;
  }

  /** The land a town is made from. */
  private around(outline: readonly Vec3[]): VectorRegion {
    const { centre, radius } = this.boundsOf(outline);
    return { centre, radius: radius + AROUND };
  }

  private ownStreets(id: TownId, region: VectorRegion): Map<FeatureId, VectorCurve> {
    const own = new Map<FeatureId, VectorCurve>();
    for (const { curve } of this.vectors.curvesNear(region)) if (curve.town === id) own.set(curve.id, curve);
    return own;
  }

  /** Footprints of the other towns near a region, on a town's plane, with their plots if asked. */
  private taken(id: TownId, region: VectorRegion, plane: Plane, plots: boolean): Site["taken"] {
    const taken: Site["taken"][number][] = [];
    for (const [other, { of, ground }] of this.grounds) {
      const at = normalize(ground.centre);
      const apart = Math.hypot(at[0] - region.centre[0], at[1] - region.centre[1], at[2] - region.centre[2]) * this.body.radius;
      if (other === id || apart > region.radius + ground.radius) continue;
      const from = new Plane(this.body.radius, of.origin);
      const carry = ({ x, y, yaw, width, depth }: Site["taken"][number]): void => {
        const [u, v] = plane.to(from.from(x, y));
        // The planes' easts differ, so the way it faces is carried over by a point ahead of it.
        const [au, av] = plane.to(from.from(x + Math.cos(yaw), y + Math.sin(yaw)));
        taken.push({ x: u, y: v, yaw: Math.atan2(av - v, au - u), width, depth });
      };
      of.lots.forEach(carry);
      if (plots) of.plots.forEach(carry);
    }
    return taken;
  }

  private see(id: TownId): void {
    this.unseen.add(id);
    this.unseenAt = -1;
  }

  /** The features may load after the towns, so a town stays unseen until streets of it are there. */
  private takeStreets(): void {
    this.unseenAt = this.vectors.version;
    for (const id of this.unseen) {
      const curves = this.ownStreets(id, this.around(this.made.get(id)!.outline));
      if (curves.size === 0) continue;
      this.streets.set(id, { curves, version: this.unseenAt, edited: false });
      this.unseen.delete(id);
    }
  }

  private edited(id: TownId): boolean {
    const made = this.made.get(id), streets = this.streets.get(id);
    if (!made || !streets) return false;
    if (streets.version !== this.vectors.version) {
      streets.version = this.vectors.version;
      const now = this.ownStreets(id, this.around(made.outline));
      streets.edited = false;
      for (const [curveId, was] of streets.curves) {
        const is = now.get(curveId);
        if (is === was || (is && is.profile === was.profile && samePoints(is.controls, was.controls))) continue;
        streets.edited = true;
        break;
      }
    }
    return streets.edited;
  }
}

function samePoints(a: readonly Vec3[], b: readonly Vec3[]): boolean {
  return a === b || (a.length === b.length && a.every((p, i) => p[0] === b[i][0] && p[1] === b[i][1] && p[2] === b[i][2]));
}

/** Whether a layout would make the same of both. */
function samePlan(a: TownDraft, b: TownDraft): boolean {
  return a.layout === b.layout && a.seed === b.seed
    && a.looks.storeysFrom === b.looks.storeysFrom && a.looks.storeysTo === b.looks.storeysTo
    // Some layouts place houses by what they are built of.
    && (!specOf(a.layout).plansWalls || a.looks.wall === b.looks.wall)
    // Of one layout, so with the same settings.
    && Object.entries(a.settings).every(([key, value]) => b.settings[key] === value)
    && samePoints(a.outline, b.outline);
}

/** What buildings and plots do to the ground: see TownGround. */
function groundOf(R: number, town: Grounded): TownGround {
  const plane = new Plane(R, town.origin);
  const centre: Vec3 = [town.origin[0] * R, town.origin[1] * R, town.origin[2] * R];
  let radius = 0;
  const clearing = new Float64Array(3 * town.clearing.length);
  town.clearing.forEach(([x, y], i) => {
    const dir = plane.from(x, y);
    for (let c = 0; c < 3; c++) clearing[3 * i + c] = dir[c] * R;
    radius = Math.max(radius, Math.hypot(dir[0] * R - centre[0], dir[1] * R - centre[1], dir[2] * R - centre[2]));
  });
  const footprints = new Float64Array(FOOTPRINT * town.lots.length);
  town.lots.forEach(({ x, y, yaw, width, depth }, i) => {
    footprints.set([x, y, Math.cos(yaw), Math.sin(yaw), width / 2, depth / 2], FOOTPRINT * i);
    radius = Math.max(radius, Math.hypot(x, y) + Math.hypot(width, depth) / 2);
  });
  const plots = new Float64Array(PLOT * town.plots.length);
  town.plots.forEach(({ x, y, yaw, width, depth, kind, seed }, i) => {
    plots.set([x, y, Math.cos(yaw), Math.sin(yaw), width / 2, depth / 2, PLOTS.indexOf(kind), seed], PLOT * i);
    radius = Math.max(radius, Math.hypot(x, y) + Math.hypot(width, depth) / 2);
  });
  return { centre, radius, e1: plane.east, e2: plane.north, clearing, trees: town.trees, footprints, plots };
}
