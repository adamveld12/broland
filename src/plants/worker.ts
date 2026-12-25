/**
 * Decides which cells exist, builds them and hands them to the main thread, so
 * that generation and its garbage never delay a frame.
 */
import { PLANET, type Vec3 } from "../contracts.ts";
import { climateAt, CpuHeightField } from "../planet/index.ts";
import { CellBuilder, cellsPerFace, faceDirection, INSTANCE_STRIDE, LAYERS, type Cell, type LayerSpec } from "./place.ts";
import { LAYER_GRASS, LAYER_SHRUB, LAYER_TREE } from "./meshes.ts";

export type ToWorker =
  | { type: "init"; seed: number }
  | { type: "view"; pos: Vec3; altitude: number | null; speed: number }
  | { type: "exclude"; dir: Vec3; trees: number; shrubs: number }
  | { type: "taken" };

export type FromWorker =
  | { type: "cell"; layer: number; cell: Cell; data: ArrayBuffer; pending: number }
  | { type: "evict"; layer: number; slot: number }
  | { type: "pending"; pending: number };

const MAX_ALTITUDE = 5_000;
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
  readonly slots: (Cell | null)[];
  private readonly free: number[];
  wanted: Wanted[] = [];
  cursor = 0;
  pending = 0;
  active = false;
  /** Camera position the wanted list was made at. */
  at: Vec3 = [0, 0, 0];

  constructor(readonly spec: LayerSpec) {
    this.slots = new Array<Cell | null>(spec.slots).fill(null);
    this.free = Array.from({ length: spec.slots }, (_, i) => spec.slots - 1 - i);
  }

  evict(cell: Cell): void {
    this.cells.delete(cell.key);
    if (cell.slot < 0) return;
    this.slots[cell.slot] = null;
    this.free.push(cell.slot);
    send({ type: "evict", layer: this.spec.id, slot: cell.slot });
  }

  /** Gives the cell a slot, dropping a farther one if need be; false if none is farther. */
  claim(cell: Cell, pos: Vec3): boolean {
    if (this.free.length === 0) {
      let farthest: Cell | null = null;
      let distance = groundDistance(pos, cell.ox, cell.oy, cell.oz);
      for (const other of this.slots) {
        const d = groundDistance(pos, other!.ox, other!.oy, other!.oz);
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
function groundDistance(pos: Vec3, x: number, y: number, z: number): number {
  // Not Math.hypot: V8 runs it many times slower, and this runs for every listed cell.
  const a = PLANET.radius / Math.sqrt(pos[0] * pos[0] + pos[1] * pos[1] + pos[2] * pos[2]);
  const b = PLANET.radius / Math.sqrt(x * x + y * y + z * z);
  const dx = pos[0] * a - x * b, dy = pos[1] * a - y * b, dz = pos[2] * a - z * b;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/** Lists every cell of a layer within its range of `pos`, nearest first. */
function wantedCells(spec: LayerSpec, pos: Vec3): Wanted[] {
  const n = cellsPerFace(spec);
  const [px, py, pz] = pos;
  const ax = Math.abs(px), ay = Math.abs(py), az = Math.abs(pz);
  const faceOf = (x: number, y: number, z: number): number => {
    const bx = Math.abs(x), by = Math.abs(y), bz = Math.abs(z);
    if (bx >= by && bx >= bz) return x > 0 ? 0 : 1;
    if (by >= bz) return y > 0 ? 2 : 3;
    return z > 0 ? 4 : 5;
  };
  // (s, t) of a direction on a face, the inverse of faceDirection.
  const coords = (face: number, x: number, y: number, z: number): [number, number] => {
    const major = face < 2 ? Math.abs(x) : face < 4 ? Math.abs(y) : Math.abs(z);
    // FACE_U and FACE_V are unit axes, so these pick one component each.
    const u = [y, z, z, x, x, y][face] / major;
    const v = [z, y, x, z, y, x][face] / major;
    return [(Math.atan(u) * 4) / Math.PI, (Math.atan(v) * 4) / Math.PI];
  };

  const home = faceOf(ax === Math.max(ax, ay, az) ? px : 0, ay === Math.max(ax, ay, az) ? py : 0, az === Math.max(ax, ay, az) ? pz : 0);
  const [s, t] = coords(home, px, py, pz);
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
        const [cs, ct] = coords(face, dir[0], dir[1], dir[2]);
        i = Math.min(n - 1, Math.max(0, Math.floor(((cs + 1) / 2) * n)));
        j = Math.min(n - 1, Math.max(0, Math.floor(((ct + 1) / 2) * n)));
      }
      const key = face * n * n + j * n + i;
      if (beyond) {
        if (seen.has(key)) continue;
        seen.add(key);
      }
      faceDirection(face, (2 * (i + 0.5)) / n - 1, (2 * (j + 0.5)) / n - 1, dir);
      const distance = groundDistance(pos, dir[0], dir[1], dir[2]);
      if (distance < limit) list.push({ key, face, i, j, distance });
    }
  }
  return list.sort((a, b) => a.distance - b.distance);
}

const send = (message: FromWorker, transfer: Transferable[] = []): void => postMessage(message, { transfer });

const layers = LAYERS.map((spec) => new Layer(spec));
let builder: CellBuilder;
/** The layer the builder is working for. */
let building: Layer | null = null;
let pos: Vec3 | null = null;
let untaken = 0;
let scheduled = false;
// A message channel yields to the queue without the delay timers are clamped to.
const channel = new MessageChannel();
channel.port1.onmessage = work;

function schedule(): void {
  if (scheduled) return;
  scheduled = true;
  channel.port2.postMessage(null);
}

const pendingCells = (): number => layers.reduce((sum, layer) => sum + (layer.active ? layer.pending : 0), 0);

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
    layer.wanted = wantedCells(spec, next);
    layer.cursor = 0;
    for (const cell of layer.cells.values()) {
      if (groundDistance(next, cell.ox, cell.oy, cell.oz) > spec.range + spec.size * 2) layer.evict(cell);
    }
    layer.pending = 0;
    for (const wanted of layer.wanted) if (!layer.cells.has(wanted.key)) layer.pending++;
  }
  send({ type: "pending", pending: pendingCells() });
}

/** Drops the shrubs and trees around the spot so they are rebuilt without it. */
function exclude(dir: Vec3, trees: number, shrubs: number): void {
  const radii: number[] = [];
  radii[LAYER_GRASS] = 0;
  radii[LAYER_SHRUB] = shrubs;
  radii[LAYER_TREE] = trees;
  builder.exclude(dir, radii);
  building = null;
  const at: Vec3 = [dir[0] * PLANET.radius, dir[1] * PLANET.radius, dir[2] * PLANET.radius];
  for (const layer of layers) {
    const radius = radii[layer.spec.id];
    if (radius === 0) continue;
    for (const cell of layer.cells.values()) {
      if (groundDistance(at, cell.ox, cell.oy, cell.oz) < radius + layer.spec.size) {
        layer.evict(cell);
        layer.pending++;
      }
    }
    layer.cursor = 0;
  }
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
  const { key, face, i, j } = best.wanted[best.cursor];
  builder.start(best.spec, key, face, i, j);
  building = best;
  return true;
}

function store(layer: Layer, cell: Cell): void {
  // The wanted list may have been remade while this cell was being built.
  if (layer.cells.has(cell.key)) return;
  const { count, data } = builder;
  if (count > 0 && !layer.claim(cell, pos!)) {
    // Everything resident is nearer: the rest of the list cannot fit.
    layer.cursor = layer.wanted.length;
    layer.pending = 0;
    return;
  }
  layer.cells.set(cell.key, cell);
  layer.pending = Math.max(0, layer.pending - 1);
  if (count === 0) return;
  const copy = data.slice(0, count * INSTANCE_STRIDE);
  untaken++;
  send({ type: "cell", layer: layer.spec.id, cell, data: copy, pending: pendingCells() }, [copy]);
}

function work(): void {
  scheduled = false;
  if (!pos) return;
  const deadline = performance.now() + SLICE_MS;
  while (untaken < MAX_UNTAKEN) {
    if (!building && !startNearest()) {
      send({ type: "pending", pending: pendingCells() });
      return;
    }
    const cell = builder.step();
    if (cell) {
      store(building!, cell);
      building = null;
    }
    if (performance.now() >= deadline) {
      schedule();
      return;
    }
  }
}

onmessage = ({ data }: MessageEvent<ToWorker>): void => {
  if (data.type === "init") builder = new CellBuilder(data.seed, new CpuHeightField(data.seed), climateAt);
  else if (data.type === "view") moveTo(data.pos, data.altitude, data.speed);
  else if (data.type === "exclude") exclude(data.dir, data.trees, data.shrubs);
  else untaken--;
  schedule();
};
