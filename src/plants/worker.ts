/**
 * Decides which cells exist, builds them and hands them to the main thread, so
 * that generation and its garbage never delay a frame.
 */
import type { Body } from "../bodies/body.ts";
import type { Vec3 } from "../contracts.ts";
import { CitySites, type City } from "../cities/sites.ts";
import { faceOf, project } from "../cube.ts";
import { PaintStore, type PaintDelta } from "../paint/index.ts";
import { CpuHeightField } from "../planet/index.ts";
import { FeatureSnapshot, type FeatureData } from "../vector/snapshot.ts";
import type { VectorRegion } from "../vector/types.ts";
import {
  CellBuilder, cellsPerFace, faceDirection, INSTANCE_STRIDE, LAYER_GRASS, LAYER_SHRUB, LAYER_TREE, LAYERS, type Cell, type LayerSpec,
} from "./place.ts";

export type ToWorker =
  | { type: "init"; body: Body }
  | { type: "view"; pos: Vec3; altitude: number | null; speed: number }
  | { type: "exclude"; dir: Vec3; trees: number; shrubs: number }
  /** Rivers, lakes, roads and cities around the camera, and where they changed since the last message. */
  | { type: "features"; data: FeatureData; cities: readonly City[]; changed: readonly VectorRegion[] }
  | { type: "paint"; delta: PaintDelta; changed: readonly VectorRegion[] }
  | { type: "taken" };

export type FromWorker =
  | { type: "cell"; layer: number; cell: Cell; data: ArrayBuffer }
  | { type: "evict"; layer: number; slot: number }
  /**
   * After the first `seen` messages, `taken` not counted, every wanted cell
   * nearer than `metres` along the ground is there, and every tree cell nearer
   * than `trees`; Infinity when none is left.
   */
  | { type: "reach"; seen: number; metres: number; trees: number };

const MAX_ALTITUDE = 5_000;
/** The reach is reported in steps of this many metres. */
const REACH_STEP = 100;
/** Cells the main thread may have waiting before the worker pauses. */
const MAX_UNTAKEN = 24;
/** Longest stretch of work before messages are read again. */
const SLICE_MS = 6;

interface Wanted {
  readonly key: number;
  readonly face: number;
  readonly i: number;
  readonly j: number;
  /** Distance along the ground to the cell centre when the list was made. */
  readonly distance: number;
}

class Layer {
  readonly cells = new Map<number, Cell>();
  /** Resident cells whose features or paint changed; they keep their plants until rebuilt. */
  readonly stale = new Set<number>();
  readonly slots: (Cell | null)[];
  private readonly free: number[];
  wanted: Wanted[] = [];
  cursor = 0;
  active = false;
  /** Camera position the wanted list was made at. */
  at: Vec3 = [0, 0, 0];

  constructor(readonly spec: LayerSpec) {
    this.slots = new Array<Cell | null>(spec.slots).fill(null);
    this.free = Array.from({ length: spec.slots }, (_, i) => spec.slots - 1 - i);
  }

  evict(cell: Cell): void {
    this.cells.delete(cell.key);
    this.stale.delete(cell.key);
    if (cell.slot < 0) return;
    this.slots[cell.slot] = null;
    this.free.push(cell.slot);
    send({ type: "evict", layer: this.spec.id, slot: cell.slot });
  }

  /** Gives the cell a slot, dropping a farther one if need be; false if none is farther. */
  claim(cell: Cell, pos: Vec3): boolean {
    if (this.free.length === 0) {
      let farthest: Cell | null = null;
      let distance = groundDistance(body.radius, pos, cell.ox, cell.oy, cell.oz);
      for (const other of this.slots) {
        const d = groundDistance(body.radius, pos, other!.ox, other!.oy, other!.oz);
        if (d > distance) {
          farthest = other;
          distance = d;
        }
      }
      if (!farthest) return false;
      this.evict(farthest);
    }
    cell.slot = this.free.pop()!;
    this.slots[cell.slot] = cell;
    return true;
  }
}

/** Ground distance from the point below `pos` to the point below the cell. */
function groundDistance(radius: number, pos: Vec3, x: number, y: number, z: number): number {
  // Not Math.hypot: V8 runs it many times slower, and this runs for every listed cell.
  const a = radius / Math.sqrt(pos[0] * pos[0] + pos[1] * pos[1] + pos[2] * pos[2]);
  const b = radius / Math.sqrt(x * x + y * y + z * z);
  const dx = pos[0] * a - x * b, dy = pos[1] * a - y * b, dz = pos[2] * a - z * b;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/** Lists every cell of a layer within its range of `pos`, nearest first. */
function wantedCells(radius: number, spec: LayerSpec, pos: Vec3): Wanted[] {
  const n = cellsPerFace(radius, spec);
  const [px, py, pz] = pos;
  // (s, t) of a direction on a face, the inverse of faceDirection.
  const coords = (face: number, d: ArrayLike<number>): [number, number] => {
    const { u, v } = project(face, d);
    return [(Math.atan(u) * 4) / Math.PI, (Math.atan(v) * 4) / Math.PI];
  };

  const home = faceOf(px, py, pz);
  const [s, t] = coords(home, pos);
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
        const [cs, ct] = coords(face, dir);
        i = Math.min(n - 1, Math.max(0, Math.floor(((cs + 1) / 2) * n)));
        j = Math.min(n - 1, Math.max(0, Math.floor(((ct + 1) / 2) * n)));
      }
      const key = face * n * n + j * n + i;
      if (beyond) {
        if (seen.has(key)) continue;
        seen.add(key);
      }
      faceDirection(face, (2 * (i + 0.5)) / n - 1, (2 * (j + 0.5)) / n - 1, dir);
      const distance = groundDistance(radius, pos, dir[0], dir[1], dir[2]);
      if (distance < limit) list.push({ key, face, i, j, distance });
    }
  }
  return list.sort((a, b) => a.distance - b.distance);
}

const send = (message: FromWorker, transfer: Transferable[] = []): void => postMessage(message, { transfer });

const layers = LAYERS.map((spec) => new Layer(spec));
const features = new FeatureSnapshot();
const cities = new CitySites();
const paint = new PaintStore();
let builder: CellBuilder;
/** The world, from the first message. */
let body: Body;
/** Whether the cell being built replaces a resident one. */
let rebuilding = false;
/** Key of the cell being built. */
let buildingKey = 0;
/** The layer the builder is working for. */
let building: Layer | null = null;
let pos: Vec3 | null = null;
let untaken = 0;
let scheduled = false;
let seen = 0;
/** The reaches last reported since message `seen`, or -1. */
let reported = -1;
let reportedTrees = -1;
// A message channel yields to the queue without the delay timers are clamped to.
const channel = new MessageChannel();
channel.port1.onmessage = work;

function schedule(): void {
  if (scheduled) return;
  scheduled = true;
  channel.port2.postMessage(null);
}

function moveTo(next: Vec3, altitude: number | null, speed: number): void {
  pos = next;
  for (const layer of layers) {
    const { spec } = layer;
    layer.active = altitude !== null && altitude < Math.min(MAX_ALTITUDE, spec.range) && speed < spec.maxSpeed;
    if (!layer.active) continue;
    const moved = Math.hypot(next[0] - layer.at[0], next[1] - layer.at[1], next[2] - layer.at[2]);
    // The list reaches 0.75 cells past the range, so it stays complete until then.
    if (moved < spec.size / 2 && layer.wanted.length > 0) continue;
    layer.at = next;
    layer.wanted = wantedCells(body.radius, spec, next);
    layer.cursor = 0;
    for (const cell of layer.cells.values()) {
      if (groundDistance(body.radius, next, cell.ox, cell.oy, cell.oz) > spec.range + spec.size * 2) layer.evict(cell);
    }
  }
}

/** Drops the shrubs and trees around the spot so they are rebuilt without it. */
function exclude(dir: Vec3, trees: number, shrubs: number): void {
  const radii: number[] = [];
  radii[LAYER_GRASS] = 0;
  radii[LAYER_SHRUB] = shrubs;
  radii[LAYER_TREE] = trees;
  builder.exclude(dir, radii);
  building = null;
  const at: Vec3 = [dir[0] * body.radius, dir[1] * body.radius, dir[2] * body.radius];
  for (const layer of layers) {
    const radius = radii[layer.spec.id];
    if (radius === 0) continue;
    for (const cell of layer.cells.values()) {
      if (groundDistance(body.radius, at, cell.ox, cell.oy, cell.oz) < radius + layer.spec.size) {
        layer.evict(cell);
      }
    }
    layer.cursor = 0;
  }
}

/** Marks the cells that changed features or paint reach. */
function outdate(changed: readonly VectorRegion[]): void {
  const R = body.radius;
  for (const layer of layers) {
    for (const cell of layer.cells.values()) {
      const reach = layer.spec.size * 0.75;
      if (!changed.some((r) => groundDistance(R, [r.centre[0] * R, r.centre[1] * R, r.centre[2] * R], cell.ox, cell.oy, cell.oz) < reach + r.radius)) continue;
      layer.stale.add(cell.key);
    }
  }
  // Whatever is half built may have read the old features.
  if (changed.length > 0) building = null;
}

function start(layer: Layer, key: number, rebuild: boolean): void {
  const n = cellsPerFace(body.radius, layer.spec);
  builder.start(layer.spec, key, Math.floor(key / (n * n)), key % n, Math.floor((key % (n * n)) / n));
  building = layer;
  buildingKey = key;
  rebuilding = rebuild;
}

/** Outdated cells come first, nearest first: they show plants in the wrong places. */
function startStale(): boolean {
  let best: Layer | null = null;
  let key = 0, distance = Infinity;
  for (const layer of layers) {
    for (const k of layer.stale) {
      const cell = layer.cells.get(k)!;
      const d = groundDistance(body.radius, pos!, cell.ox, cell.oy, cell.oz);
      if (d < distance) {
        best = layer;
        key = k;
        distance = d;
      }
    }
  }
  if (!best) return false;
  start(best, key, true);
  return true;
}

/**
 * A layer that is not being generated drops its outdated cells: they are still
 * drawn when in range, and would show the ground as it was.
 */
function dropStale(): void {
  for (const layer of layers) {
    if (layer.active || layer.stale.size === 0) continue;
    for (const key of layer.stale) layer.evict(layer.cells.get(key)!);
    // So that they are built again once the layer is.
    layer.cursor = 0;
  }
}

/** Puts the new content of a resident cell into its slot, so that it swaps without a gap. */
function replace(layer: Layer, cell: Cell): void {
  layer.stale.delete(buildingKey);
  const old = layer.cells.get(cell.key);
  if (!old) return;
  const { count, data } = builder;
  if (count === 0) {
    layer.evict(old);
    layer.cells.set(cell.key, cell);
    return;
  }
  if (old.slot >= 0) {
    cell.slot = old.slot;
    layer.slots[cell.slot] = cell;
  } else if (!layer.claim(cell, pos!)) {
    return;
  }
  layer.cells.set(cell.key, cell);
  const copy = data.slice(0, count * INSTANCE_STRIDE);
  untaken++;
  send({ type: "cell", layer: layer.spec.id, cell, data: copy }, [copy]);
}

function startNearest(): boolean {
  let best: Layer | null = null;
  let distance = Infinity;
  for (const layer of layers) {
    if (!layer.active) continue;
    while (layer.cursor < layer.wanted.length && layer.cells.has(layer.wanted[layer.cursor].key)) layer.cursor++;
    const next = layer.wanted[layer.cursor];
    if (next && next.distance < distance) {
      best = layer;
      distance = next.distance;
    }
  }
  if (!best) return false;
  report(distance);
  start(best, best.wanted[best.cursor].key, false);
  return true;
}

function report(metres: number): void {
  const tree = layers[LAYER_TREE];
  const step = Math.floor(metres / REACH_STEP) * REACH_STEP;
  const nearestTree = (tree.active ? tree.wanted[tree.cursor]?.distance : undefined) ?? Infinity;
  const trees = Math.floor(nearestTree / REACH_STEP) * REACH_STEP;
  if (step === reported && trees === reportedTrees) return;
  reported = step;
  reportedTrees = trees;
  send({ type: "reach", seen, metres: step, trees });
}

function store(layer: Layer, cell: Cell): void {
  // The wanted list may have been remade while this cell was being built.
  if (layer.cells.has(cell.key)) return;
  const { count, data } = builder;
  if (count > 0 && !layer.claim(cell, pos!)) {
    // Everything resident is nearer: the rest of the list cannot fit.
    layer.cursor = layer.wanted.length;
    return;
  }
  layer.cells.set(cell.key, cell);
  if (count === 0) return;
  const copy = data.slice(0, count * INSTANCE_STRIDE);
  untaken++;
  send({ type: "cell", layer: layer.spec.id, cell, data: copy }, [copy]);
}

function work(): void {
  scheduled = false;
  if (!pos) return;
  dropStale();
  const deadline = performance.now() + SLICE_MS;
  while (untaken < MAX_UNTAKEN) {
    if (!building && !startStale() && !startNearest()) {
      report(Infinity);
      return;
    }
    const cell = builder.step();
    if (cell) {
      (rebuilding ? replace : store)(building!, cell);
      building = null;
    }
    if (performance.now() >= deadline) {
      schedule();
      return;
    }
  }
}

onmessage = ({ data }: MessageEvent<ToWorker>): void => {
  if (data.type !== "taken") {
    seen++;
    reported = -1;
    reportedTrees = -1;
  }
  if (data.type === "init") {
    body = data.body;
    builder = new CellBuilder(body, new CpuHeightField(body, features, paint), features, cities);
  } else if (data.type === "features") {
    features.load(data.data);
    cities.load(data.cities);
    outdate(data.changed);
  } else if (data.type === "paint") {
    paint.apply(data.delta);
    outdate(data.changed);
  }
  else if (data.type === "view") moveTo(data.pos, data.altitude, data.speed);
  else if (data.type === "exclude") exclude(data.dir, data.trees, data.shrubs);
  else untaken--;
  schedule();
};
