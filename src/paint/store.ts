/**
 * Painted data in sparse square tiles on the six cube faces, at every second
 * quadtree level, one array per channel that is painted. A brush writes into
 * the level that suits its size (`own`); `sum` adds what all finer levels hold,
 * averaged, for terrain too coarse to sample them. Samples are a function of
 * direction alone, so terrain tiles, collision and plants agree, across tile
 * and cube edges too.
 */
import { FACE_AXIS, FACE_U, FACE_V, PLANET, type Vec3 } from "../contracts.ts";
import { BIOME, CALM, CHANNELS, DENSITY, FIRST_BYTE, HEIGHT, MOISTURE, NATURAL, TEMPERATURE } from "./channels.ts";

/** Quads per paint tile side. */
export const QUADS = 32;
export const SIDE = QUADS + 1;
export const SAMPLES = SIDE * SIDE;
export const COARSEST = 2;
/** The finest level, which is also what collision and plants sample as. */
export const FINEST = 18;
/**
 * Bytes of samples beyond which new paint is refused: with the copies of the
 * plant and vector workers and the GPU's tile buffer this stays under 60 MB.
 */
const CAPACITY = 17 * 2 ** 20;
/** What summed levels may add, within what paint.wgsl carries. */
const MAX_DEGREES = 50;
const MAX_MOISTURE = 1;
/** Milliseconds of queued work at a time, so a large stamp never holds up a frame for long. */
const SLICE_MS = 8;

/** Metres between samples of a level at a face centre, where they are widest. */
export const texelSize = (level: number): number => (2 * PLANET.radius) / 2 ** level / QUADS;

/** The finest paint level whose samples are no closer than a terrain tile's vertices. */
export const sampledLevel = (terrainLevel: number): number => Math.min(FINEST, Math.max(COARSEST, (terrainLevel + 1) & ~1));

export type Plane = Float32Array | Uint8Array;
/** One array per channel, null where it is zero all over. */
export type Planes = (Plane | null)[];

export const makePlane = (channel: number): Plane => (channel < FIRST_BYTE ? new Float32Array(SAMPLES) : new Uint8Array(SAMPLES));
/** A value as a plane of the channel holds it; bytes round down, so shares never pass 1 together. */
export const encode = (channel: number, value: number): number =>
  channel < FIRST_BYTE ? Math.fround(value) : Math.min(255, Math.max(0, Math.floor(value * 255 + 1e-4)));
export const decode = (channel: number, stored: number): number => (channel < FIRST_BYTE ? stored : stored / 255);

export interface PaintTile {
  readonly face: number;
  readonly level: number;
  readonly x: number;
  readonly y: number;
  own: Planes;
  /** Shares the array of `own` where finer levels add nothing. */
  sum: Planes;
}

export interface PaintRegion {
  /** Unit direction. */
  readonly centre: Vec3;
  /** Metres along the ground. */
  readonly radius: number;
  /** Small changes add up in coarse tiles, so this is unbounded for paint. */
  readonly width: number;
  /** The ground may have moved by any amount. */
  readonly reshapes: boolean;
}

export interface PaintChange {
  readonly regions: readonly PaintRegion[];
  /** Ids of the tiles that differ, for `delta`. */
  readonly tiles: readonly number[];
  /** Temperature or moisture may differ. */
  readonly climate: boolean;
}

/** Tiles to bring a copy of the store up to date; `own` is null for a removed tile. */
export type PaintDelta = readonly { readonly id: number; readonly own: Planes | null; readonly sum: Planes | null }[];

/** Samples of a tile that changed, as inclusive ranges of its columns and rows. */
interface Changed {
  readonly face: number;
  readonly x: number;
  readonly y: number;
  i0: number;
  j0: number;
  i1: number;
  j1: number;
}
/** Per level, by tile id. */
type Changes = Map<number, Changed>[];
const makeChanges = (): Changes => Array.from({ length: FINEST + 1 }, () => new Map<number, Changed>());

export const tileId = (face: number, level: number, x: number, y: number): number => ((y * 2 ** level + x) * 6 + face) * 32 + level;

export function faceOf(x: number, y: number, z: number): number {
  const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
  if (ax >= ay && ax >= az) return x > 0 ? 0 : 1;
  if (ay >= az) return y > 0 ? 2 : 3;
  return z > 0 ? 4 : 5;
}

/** Unit direction of the point (u, v) in [-1, 1] of a face. */
export function cubeDirection(face: number, u: number, v: number, out: [number, number, number]): [number, number, number] {
  const a = FACE_AXIS[face], du = FACE_U[face], dv = FACE_V[face];
  const x = a[0] + u * du[0] + v * dv[0];
  const y = a[1] + u * du[1] + v * dv[1];
  const z = a[2] + u * du[2] + v * dv[2];
  const k = 1 / Math.sqrt(x * x + y * y + z * z);
  out[0] = x * k;
  out[1] = y * k;
  out[2] = z * k;
  return out;
}

/** Where `dir` pierces the plane of a face, into `projected`. */
const projected = { u: 0, v: 0 };
function project(face: number, dir: Vec3): typeof projected {
  const a = FACE_AXIS[face], du = FACE_U[face], dv = FACE_V[face];
  const major = dir[0] * a[0] + dir[1] * a[1] + dir[2] * a[2];
  projected.u = (dir[0] * du[0] + dir[1] * du[1] + dir[2] * du[2]) / major;
  projected.v = (dir[0] * dv[0] + dir[1] * dv[1] + dir[2] * dv[2]) / major;
  return projected;
}

const probe: [number, number, number] = [0, 0, 0];
const corner: [number, number, number] = [0, 0, 0];

/**
 * How near a tile comes to `dir` and how far it reaches from it, as bounds on
 * the chord on the unit sphere.
 */
export function tileSpan(face: number, level: number, x: number, y: number, dir: Vec3): { near: number; far: number } {
  const size = 2 / 2 ** level;
  const u = -1 + x * size, v = -1 + y * size;
  cubeDirection(face, u + size / 2, v + size / 2, probe);
  let radius = 0;
  for (let c = 0; c < 4; c++) {
    cubeDirection(face, u + (c & 1) * size, v + (c >> 1) * size, corner);
    radius = Math.max(radius, Math.hypot(corner[0] - probe[0], corner[1] - probe[1], corner[2] - probe[2]));
  }
  const distance = Math.hypot(probe[0] - dir[0], probe[1] - dir[1], probe[2] - dir[2]);
  return { near: distance - radius, far: distance + radius };
}

/** Calls `visit` for every tile address of a level within `angle` of `dir`. */
export function tilesNear(level: number, dir: Vec3, angle: number, visit: (face: number, x: number, y: number) => void): void {
  const descend = (face: number, l: number, x: number, y: number): void => {
    if (tileSpan(face, l, x, y, dir).near > angle) return;
    if (l === level) return visit(face, x, y);
    for (let c = 0; c < 4; c++) descend(face, l + 1, 2 * x + (c & 1), 2 * y + (c >> 1));
  };
  for (let face = 0; face < 6; face++) descend(face, 0, 0, 0);
}

/**
 * Notes that samples changed, given as ranges of the level's sample indices
 * across the whole face. Samples on a face's edge are noted on every face that
 * has them.
 */
function noteChange(
  changes: Changes, face: number, level: number, i0: number, j0: number, i1: number, j1: number, spread = true,
): void {
  const n = 2 ** level, end = n * QUADS;
  i0 = Math.max(0, i0);
  j0 = Math.max(0, j0);
  i1 = Math.min(end, i1);
  j1 = Math.min(end, j1);
  for (let y = Math.max(0, Math.ceil(j0 / QUADS) - 1); y <= Math.min(n - 1, Math.floor(j1 / QUADS)); y++) {
    for (let x = Math.max(0, Math.ceil(i0 / QUADS) - 1); x <= Math.min(n - 1, Math.floor(i1 / QUADS)); x++) {
      const id = tileId(face, level, x, y);
      const a = Math.max(0, i0 - x * QUADS), b = Math.max(0, j0 - y * QUADS);
      const c = Math.min(QUADS, i1 - x * QUADS), d = Math.min(QUADS, j1 - y * QUADS);
      const rect = changes[level].get(id);
      if (!rect) changes[level].set(id, { face, x, y, i0: a, j0: b, i1: c, j1: d });
      else {
        rect.i0 = Math.min(rect.i0, a);
        rect.j0 = Math.min(rect.j0, b);
        rect.i1 = Math.max(rect.i1, c);
        rect.j1 = Math.max(rect.j1, d);
      }
    }
  }
  if (!spread || (i0 > 0 && j0 > 0 && i1 < end && j1 < end)) return;
  const point: [number, number, number] = [0, 0, 0];
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      if (i > 0 && i < end && j > 0 && j < end) continue;
      cubeDirection(face, (i * 2) / end - 1, (j * 2) / end - 1, point);
      for (let other = 0; other < 6; other++) {
        const a = FACE_AXIS[other];
        if (other === face || point[0] * a[0] + point[1] * a[1] + point[2] * a[2] <= 0) continue;
        const { u, v } = project(other, point);
        if (Math.abs(u) > 1 || Math.abs(v) > 1) continue;
        const gi = Math.round(((u + 1) / 2) * end), gj = Math.round(((v + 1) / 2) * end);
        noteChange(changes, other, level, gi, gj, gi, gj, false);
      }
    }
  }
}

/** The layers of shares: those of `covering` hide as much of what lies under the layer's `channels`. */
const LAYERS_OF: readonly { readonly channels: readonly number[]; readonly covering: readonly number[] }[] = [
  { channels: Array.from({ length: NATURAL - BIOME + 1 }, (_, i) => BIOME + i), covering: Array.from({ length: NATURAL - BIOME + 1 }, (_, i) => BIOME + i) },
  ...[0, 3, 6].map((i) => ({ channels: [DENSITY + i, DENSITY + i + 1, DENSITY + i + 2], covering: [DENSITY + i, DENSITY + i + 2] })),
];

/** Per axis of a sampled grid: tile, sample within it and the way to the next. */
let columnTiles = new Int32Array(0), rowTiles = new Int32Array(0);
let scratch = {
  column: new Int32Array(0), across: new Float32Array(0), row: new Int32Array(0), down: new Float32Array(0),
  keep: new Float32Array(0), top: new Float32Array(0),
};
function gridScratch(count: number): typeof scratch {
  if (scratch.column.length !== count) {
    columnTiles = new Int32Array(count);
    rowTiles = new Int32Array(count);
    scratch = {
      column: new Int32Array(count), across: new Float32Array(count), row: new Int32Array(count), down: new Float32Array(count),
      keep: new Float32Array(count * count), top: new Float32Array(count * count),
    };
  }
  return scratch;
}

/** Bilinear values of one plane over a run of grid points, as stored, into `out`. */
function blend(
  values: Plane, i0: number, i1: number, j0: number, j1: number, count: number,
  column: Int32Array, across: Float32Array, row: Int32Array, down: Float32Array, out: Float32Array,
): void {
  for (let j = j0; j < j1; j++) {
    const base = row[j] * SIDE, fy = down[j];
    for (let i = i0; i < i1; i++) {
      const k = base + column[i], fx = across[i];
      const low = values[k] + (values[k + 1] - values[k]) * fx;
      const high = values[k + SIDE] + (values[k + SIDE + 1] - values[k + SIDE]) * fx;
      out[j * count + i] = low + (high - low) * fy;
    }
  }
}

/** Puts `top` over `out`. */
function over(out: Float32Array, top: Float32Array): void {
  out[HEIGHT] += top[HEIGHT];
  out[CALM] = top[CALM] + out[CALM] * (1 - top[CALM]);
  out[TEMPERATURE] += top[TEMPERATURE];
  out[MOISTURE] += top[MOISTURE];
  let share = 0;
  for (let c = BIOME; c <= NATURAL; c++) share += top[c];
  for (let c = BIOME; c <= NATURAL; c++) out[c] = top[c] + out[c] * (1 - share);
  for (let c = DENSITY; c < CHANNELS; c += 3) {
    const keep = 1 - top[c] - top[c + 2];
    out[c] = top[c] + out[c] * keep;
    out[c + 1] = top[c + 1] + out[c + 1] * keep;
    out[c + 2] = top[c + 2] + out[c + 2] * keep;
  }
}

export class PaintStore {
  private readonly tiles = new Map<number, PaintTile>();
  /** Tiles per level, so that empty levels cost nothing. */
  private readonly counts = new Int32Array(FINEST + 1);
  /** The last tile looked up per level, or its absence: neighbouring samples share it. */
  private readonly lastId = new Float64Array(FINEST + 1).fill(-1);
  private readonly lastTile: (PaintTile | undefined)[] = new Array(FINEST + 1);
  private readonly listeners: ((change: PaintChange) => void)[] = [];
  /** Tiles altered since the last `publish`. */
  private readonly dirty = new Set<number>();
  private readonly finer = new Float32Array(CHANNELS);
  private readonly mixed = new Float32Array(CHANNELS);
  private readonly read = new Float32Array(CHANNELS);
  private readonly fine = new Float32Array(CHANNELS);
  private readonly sampled = new Float32Array(CHANNELS);
  private readonly dir: [number, number, number] = [0, 0, 0];
  /** Work still to do: tiles to stamp, then samples whose sums are out of date. */
  private readonly tasks: (() => void)[] = [];
  private readonly pending: Changes = makeChanges();
  private readonly regions: PaintRegion[] = [];
  private climate = false;
  /** The timer of the next slice, 0 if none is due. */
  private timer = 0;

  /** True while a large stamp is still being worked through; a brush should wait. */
  get busy(): boolean {
    return this.timer !== 0;
  }

  /** Queues work that `settle` does before it rebuilds any sum. */
  defer(task: () => void): void {
    this.tasks.push(task);
  }

  /** As noteChange; `settle` rebuilds what is noted. */
  note(face: number, level: number, i0: number, j0: number, i1: number, j1: number): void {
    noteChange(this.pending, face, level, i0, j0, i1, j1);
  }

  /**
   * Does the queued work for a few milliseconds and tells the listeners; what
   * is left follows on later turns, and the listeners hear again at its end.
   */
  settle(regions: readonly PaintRegion[], climate: boolean): void {
    this.regions.push(...regions);
    this.climate ||= climate;
    if (!this.busy) this.work(performance.now() + SLICE_MS, true);
  }

  /** Does all queued work now. */
  flush(): void {
    if (!this.busy) return;
    clearTimeout(this.timer);
    this.timer = 0;
    this.work(Infinity, false);
  }

  private work(end: number, first: boolean): void {
    let done = 0;
    while (done < this.tasks.length && performance.now() < end) this.tasks[done++]();
    this.tasks.splice(0, done);
    let left = this.tasks.length > 0;
    for (let level = FINEST; level >= COARSEST && !left; level -= 2) {
      for (const [id, rect] of this.pending[level]) {
        if (performance.now() >= end) {
          left = true;
          break;
        }
        this.pending[level].delete(id);
        this.rebuildTile(level, rect);
        if (level === COARSEST) continue;
        // A coarser sample averages three finer ones to each side.
        const i = rect.x * QUADS, j = rect.y * QUADS;
        this.note(rect.face, level - 2,
          Math.ceil((i + rect.i0 - 3) / 4), Math.ceil((j + rect.j0 - 3) / 4),
          Math.floor((i + rect.i1 + 3) / 4), Math.floor((j + rect.j1 + 3) / 4));
      }
    }
    if (left) {
      this.timer = self.setTimeout(() => {
        this.timer = 0;
        this.work(performance.now() + SLICE_MS, false);
      });
    }
    if (first || !left) this.publish(this.regions, this.climate);
    if (left) return;
    this.regions.length = 0;
    this.climate = false;
  }

  /** Forgets a channel of a tile, sums too: for a tile whose finer levels are all going. */
  drop(tile: PaintTile, channel: number): void {
    tile.own[channel] = tile.sum[channel] = null;
    this.dirty.add(tileId(tile.face, tile.level, tile.x, tile.y));
    this.prune(tile);
  }

  /**
   * Removes a tile that holds nothing and has nothing finer below it: `touches`
   * finds fine paint through its ancestors, even where it averages to zero.
   */
  private prune(tile: PaintTile): void {
    const { face, level, x, y } = tile;
    if (tile.own.some((data) => data) || tile.sum.some((data) => data)) return;
    if (!this.hasFiner(level, { face, x, y, i0: 0, j0: 0, i1: QUADS, j1: QUADS })) this.remove(tileId(face, level, x, y), level);
  }

  onChange(listener: (change: PaintChange) => void): void {
    this.listeners.push(listener);
  }

  /** Tells the listeners about the tiles altered since the last call. */
  private publish(regions: readonly PaintRegion[], climate: boolean): void {
    const change = { regions: [...regions], climate, tiles: [...this.dirty] };
    this.dirty.clear();
    for (const listener of this.listeners) listener(change);
  }

  /** Bytes of samples held. */
  get bytes(): number {
    let bytes = 0;
    for (const tile of this.tiles.values()) {
      for (let c = 0; c < CHANNELS; c++) {
        bytes += tile.own[c]?.byteLength ?? 0;
        if (tile.sum[c] !== tile.own[c]) bytes += tile.sum[c]?.byteLength ?? 0;
      }
    }
    return bytes;
  }

  get full(): boolean {
    return this.bytes > CAPACITY;
  }

  tile(face: number, level: number, x: number, y: number): PaintTile | undefined {
    return this.tiles.get(tileId(face, level, x, y));
  }

  get all(): IterableIterator<PaintTile> {
    return this.tiles.values();
  }

  /** The tile at an address, made empty if missing. */
  claim(face: number, level: number, x: number, y: number): PaintTile {
    const id = tileId(face, level, x, y);
    let tile = this.tiles.get(id);
    if (!tile) {
      tile = { face, level, x, y, own: new Array(CHANNELS).fill(null), sum: new Array(CHANNELS).fill(null) };
      this.tiles.set(id, tile);
      this.counts[level]++;
      this.lastId[level] = -1;
    }
    return tile;
  }

  /** Sets what one channel of a tile holds; `note` it, for `sum` and coarser levels to follow. */
  write(tile: PaintTile, channel: number, data: Plane | null): void {
    if (tile.sum[channel] === tile.own[channel]) tile.sum[channel] = data;
    tile.own[channel] = data;
    this.dirty.add(tileId(tile.face, tile.level, tile.x, tile.y));
  }

  /**
   * The paint at a unit direction as a terrain tile of `terrainLevel` sees it,
   * into `out`; false if there is none.
   */
  sample(dir: Vec3, terrainLevel: number, out: Float32Array): boolean {
    const face = faceOf(dir[0], dir[1], dir[2]);
    const { u, v } = project(face, dir);
    return this.sampleFace(face, u, v, terrainLevel, out);
  }

  /** As `sample`, at (u, v) in [-1, 1] of a face. */
  sampleFace(face: number, u: number, v: number, terrainLevel: number, out: Float32Array): boolean {
    out.fill(0);
    const last = sampledLevel(terrainLevel);
    let painted = false;
    for (let level = COARSEST; level <= last; level += 2) {
      if (this.counts[level] === 0 || !this.readLevel(level, face, u, v, level === last, this.read)) continue;
      over(out, this.read);
      painted = true;
    }
    if (painted) {
      out[TEMPERATURE] = Math.min(MAX_DEGREES, Math.max(-MAX_DEGREES, out[TEMPERATURE]));
      out[MOISTURE] = Math.min(MAX_MOISTURE, Math.max(-MAX_MOISTURE, out[MOISTURE]));
    }
    return painted;
  }

  /**
   * As `sampleFace` for a square grid of `count` points a side, `step` apart
   * from (u, v): those from `lo` to `hi` on each axis, which lie on the face.
   * Writes one plane of count² per channel of `out`; only the planes in the
   * returned mask hold anything.
   */
  sampleGrid(
    face: number, u: number, v: number, step: number, count: number, lo: readonly [number, number], hi: readonly [number, number],
    terrainLevel: number, out: Float32Array,
  ): number {
    const last = sampledLevel(terrainLevel);
    const area = count * count;
    const { column, across, row, down, keep, top } = gridScratch(count);
    let mask = 0;
    const planeOf = (c: number): Float32Array => {
      const plane = out.subarray(c * area, (c + 1) * area);
      if (!(mask & (1 << c))) plane.fill(0);
      mask |= 1 << c;
      return plane;
    };
    for (let level = COARSEST; level <= last; level += 2) {
      if (this.counts[level] === 0) continue;
      const n = 2 ** level;
      const cell = (at: number, sample: Int32Array, part: Float32Array, tiles: Int32Array): void => {
        for (let i = 0; i < count; i++) {
          const g = ((at + i * step + 1) / 2) * n * QUADS;
          const tile = Math.min(n - 1, Math.max(0, Math.floor(g / QUADS)));
          const local = g - tile * QUADS;
          const s = Math.min(QUADS - 1, Math.max(0, Math.floor(local)));
          tiles[i] = tile;
          sample[i] = s;
          part[i] = local - s;
        }
      };
      cell(u, column, across, columnTiles);
      cell(v, row, down, rowTiles);
      // Runs of the grid that fall into one paint tile.
      for (let j0 = lo[1], j1 = j0; j0 <= hi[1]; j0 = j1) {
        while (j1 <= hi[1] && rowTiles[j1] === rowTiles[j0]) j1++;
        for (let i0 = lo[0], i1 = i0; i0 <= hi[0]; i0 = i1) {
          while (i1 <= hi[0] && columnTiles[i1] === columnTiles[i0]) i1++;
          const tile = this.tiles.get(tileId(face, level, columnTiles[i0], rowTiles[j0]));
          if (!tile) continue;
          const data = level === last ? tile.sum : tile.own;
          // Layers first thin what lies below them.
          for (const layer of LAYERS_OF) {
            if (!layer.covering.some((c) => data[c])) continue;
            for (let j = j0; j < j1; j++) keep.fill(1, j * count + i0, j * count + i1);
            for (const c of layer.covering) {
              const values = data[c];
              if (!values) continue;
              blend(values, i0, i1, j0, j1, count, column, across, row, down, top);
              for (let j = j0; j < j1; j++) for (let at = j * count + i0; at < j * count + i1; at++) keep[at] -= top[at] / 255;
            }
            for (const c of layer.channels) {
              if (!(mask & (1 << c))) continue;
              const plane = out.subarray(c * area, (c + 1) * area);
              for (let j = j0; j < j1; j++) for (let at = j * count + i0; at < j * count + i1; at++) plane[at] *= keep[at];
            }
          }
          for (let c = 0; c < CHANNELS; c++) {
            const values = data[c];
            if (!values) continue;
            const plane = planeOf(c);
            blend(values, i0, i1, j0, j1, count, column, across, row, down, top);
            const unit = c < FIRST_BYTE ? 1 : 1 / 255;
            for (let j = j0; j < j1; j++) {
              for (let at = j * count + i0; at < j * count + i1; at++) {
                plane[at] = c === CALM ? top[at] + plane[at] * (1 - top[at]) : plane[at] + top[at] * unit;
              }
            }
          }
        }
      }
    }
    for (const [c, limit] of [[TEMPERATURE, MAX_DEGREES], [MOISTURE, MAX_MOISTURE]]) {
      if (!(mask & (1 << c))) continue;
      for (let at = c * area; at < (c + 1) * area; at++) out[at] = Math.min(limit, Math.max(-limit, out[at]));
    }
    return mask;
  }

  /** What the levels coarser than `level` paint at a direction, without the sums of finer ones; reused. */
  below(dir: Vec3, level: number): Float32Array {
    const face = faceOf(dir[0], dir[1], dir[2]);
    const { u, v } = project(face, dir);
    const out = this.mixed.fill(0);
    for (let l = COARSEST; l < level; l += 2) {
      if (this.counts[l] > 0 && this.readLevel(l, face, u, v, false, this.read)) over(out, this.read);
    }
    return out;
  }

  /** The paint at full detail, or null; the array is reused by the next call. */
  at(dir: Vec3): Float32Array | null {
    return this.tiles.size > 0 && this.sample(dir, FINEST, this.sampled) ? this.sampled : null;
  }

  /** Bilinear read of one level into `out`; false if nothing is there. */
  private readLevel(level: number, face: number, u: number, v: number, summed: boolean, out: Float32Array): boolean {
    const n = 2 ** level;
    const gx = ((u + 1) / 2) * n * QUADS, gy = ((v + 1) / 2) * n * QUADS;
    const x = Math.min(n - 1, Math.max(0, Math.floor(gx / QUADS)));
    const y = Math.min(n - 1, Math.max(0, Math.floor(gy / QUADS)));
    const id = tileId(face, level, x, y);
    if (this.lastId[level] !== id) {
      this.lastId[level] = id;
      this.lastTile[level] = this.tiles.get(id);
    }
    const tile = this.lastTile[level];
    if (!tile) return false;
    const lx = gx - x * QUADS, ly = gy - y * QUADS;
    const i = Math.min(QUADS - 1, Math.max(0, Math.floor(lx))), j = Math.min(QUADS - 1, Math.max(0, Math.floor(ly)));
    const fx = lx - i, fy = ly - j;
    const at = j * SIDE + i;
    const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
    const data = summed ? tile.sum : tile.own;
    out.fill(0);
    let any = false;
    for (let c = 0; c < CHANNELS; c++) {
      const values = data[c];
      if (!values) continue;
      any = true;
      const value = w00 * values[at] + w10 * values[at + 1] + w01 * values[at + SIDE] + w11 * values[at + SIDE + 1];
      out[c] = c < FIRST_BYTE ? value : value / 255;
    }
    return any;
  }

  /** The level below, averaged over one sample of `level` around (u, v) of a face. */
  private restrict(level: number, face: number, u: number, v: number, out: Float32Array): void {
    out.fill(0);
    const step = 2 / (2 ** (level + 2) * QUADS);
    for (let j = -3; j <= 3; j++) {
      for (let i = -3; i <= 3; i++) {
        let f = face, a = u + i * step, b = v + j * step;
        if (Math.abs(a) > 1 || Math.abs(b) > 1) {
          const d = cubeDirection(face, a, b, this.dir);
          f = faceOf(d[0], d[1], d[2]);
          ({ u: a, v: b } = project(f, d));
        }
        if (!this.readLevel(level + 2, f, a, b, true, this.fine)) continue;
        const weight = ((4 - Math.abs(i)) * (4 - Math.abs(j))) / 256;
        for (let c = 0; c < CHANNELS; c++) out[c] += weight * this.fine[c];
      }
    }
  }

  /** True if the next finer level has a tile that the noted samples average. */
  private hasFiner(level: number, { face, x, y, i0, j0, i1, j1 }: Changed): boolean {
    if (level === FINEST || this.counts[level + 2] === 0) return false;
    const n = 2 ** (level + 2);
    const from = (tile: number, sample: number): number => Math.floor(((tile * QUADS + sample) * 4 - 3) / QUADS);
    const to = (tile: number, sample: number): number => Math.floor(((tile * QUADS + sample) * 4 + 3) / QUADS);
    for (let cy = from(y, j0); cy <= to(y, j1); cy++) {
      for (let cx = from(x, i0); cx <= to(x, i1); cx++) {
        // Past the face's edge lies another face; assume it has one.
        if (cx < 0 || cy < 0 || cx >= n || cy >= n || this.tiles.has(tileId(face, level + 2, cx, cy))) return true;
      }
    }
    return false;
  }

  private rebuildTile(level: number, rect: Changed): void {
    const { face, x, y } = rect;
    const n = 2 ** level;
    const finer = this.hasFiner(level, rect);
    let tile = this.tile(face, level, x, y);
    if (finer) tile ??= this.claim(face, level, x, y);
    if (!tile) return;
    const point: [number, number, number] = [0, 0, 0];
    for (let j = rect.j0; j <= rect.j1; j++) {
      for (let i = rect.i0; i <= rect.i1; i++) {
        const at = j * SIDE + i;
        this.finer.fill(0);
        if (finer) {
          let f = face;
          let u = ((x * QUADS + i) * 2) / (n * QUADS) - 1, v = ((y * QUADS + j) * 2) / (n * QUADS) - 1;
          // Edge samples are averaged from the same face whichever tile asks.
          if (Math.abs(u) === 1 || Math.abs(v) === 1) {
            cubeDirection(face, u, v, point);
            f = faceOf(point[0], point[1], point[2]);
            ({ u, v } = project(f, point));
          }
          this.restrict(level, f, u, v, this.finer);
        }
        const mixed = this.mixed;
        for (let c = 0; c < CHANNELS; c++) mixed[c] = decode(c, tile?.own[c]?.[at] ?? 0);
        over(mixed, this.finer);
        for (let c = 0; c < CHANNELS; c++) {
          const own = tile?.own[c] ?? null, value = encode(c, mixed[c]);
          let sum = tile?.sum[c] ?? null;
          if (sum === own) {
            if (value === (own ? own[at] : 0)) continue;
            sum = tile.sum[c] = own ? own.slice() : makePlane(c);
          }
          sum![at] = value;
        }
      }
    }
    this.dirty.add(tileId(face, level, x, y));
    for (let c = 0; c < CHANNELS; c++) {
      const own = tile.own[c], sum = tile.sum[c];
      if (sum !== own && sum!.every((value, at) => value === (own ? own[at] : 0))) tile.sum[c] = own;
    }
    this.prune(tile);
  }

  private remove(id: number, level: number): void {
    if (!this.tiles.delete(id)) return;
    this.counts[level]--;
    this.lastId[level] = -1;
    this.dirty.add(id);
  }

  /** True if anything is painted within `angle` of `dir` that a terrain tile of this level samples. */
  touches(dir: Vec3, angle: number): boolean {
    if (this.tiles.size === 0) return false;
    const descend = (face: number, level: number, x: number, y: number): boolean => {
      const tile = this.tiles.get(tileId(face, level, x, y));
      if (!tile || tileSpan(face, level, x, y, dir).near > angle) return false;
      // Once the tiles are no larger than the area, any that reaches it is enough.
      if (level === FINEST || 2 / 2 ** level <= angle) return true;
      for (let c = 0; c < 16; c++) {
        if (descend(face, level + 2, 4 * x + (c & 3), 4 * y + (c >> 2))) return true;
      }
      // A coarse tile with paint of its own.
      return tile.own.some((data) => data !== null);
    };
    for (let face = 0; face < 6; face++) {
      for (let c = 0; c < 16; c++) {
        if (descend(face, COARSEST, c & 3, c >> 2)) return true;
      }
    }
    return false;
  }

  /** The state of these tiles, to post to a worker's copy. */
  delta(ids: Iterable<number>): PaintDelta {
    return Array.from(ids, (id) => {
      const tile = this.tiles.get(id);
      return { id, own: tile?.own ?? null, sum: tile?.sum ?? null };
    });
  }

  /** Every tile, for a worker that starts late. */
  snapshot(): PaintDelta {
    return this.delta(this.tiles.keys());
  }

  apply(delta: PaintDelta): void {
    for (const { id, own, sum } of delta) {
      const level = id % 32;
      if (!own || !sum) {
        this.remove(id, level);
        continue;
      }
      const packed = (id - level) / 32;
      const face = packed % 6, n = 2 ** level, cell = (packed - face) / 6;
      const tile = this.claim(face, level, cell % n, Math.floor(cell / n));
      tile.own = own;
      tile.sum = sum;
    }
    this.dirty.clear();
  }

  clear(): void {
    clearTimeout(this.timer);
    this.timer = 0;
    this.tasks.length = 0;
    this.regions.length = 0;
    for (const level of this.pending) level.clear();
    for (const [id, tile] of this.tiles) this.remove(id, tile.level);
  }
}
