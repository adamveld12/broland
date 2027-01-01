/**
 * The GPU's view of the ruts: the cells around the camera in one buffer, and
 * the quads of the terrain's mesh that are drawn fine enough to sink into them.
 * terrain.wgsl reads both through tracks.wgsl.
 */
import { TILE_QUADS, type TileId, type Vec3, type ViewState } from "../contracts.ts";
import { faceOf, faceUv, SIDE, type Region, type TrackStore } from "./tiles.ts";

/** Cells per side of the window: 128 m. */
const WINDOW = 1280;
/** Cells the camera may stray from the window's middle. */
const STRAY = 64;
/** Metres around the camera within which ruts are given depth; less if that takes too many quads. */
const PATCH = 30;
/** Metres above the ground past which ruts are too small to draw. */
const SEEN = 80;
const MAX_QUADS = 16384;
/** Sides of a patch quad per side of a level-18 quad, which makes them 6 cm; half as many on level 19. */
export const PATCH_SUB = 12;

export class TrackWindow {
  readonly uniform: GPUBuffer;
  readonly cells: GPUBuffer;
  readonly quads: GPUBuffer;
  /** A byte a cell: see `material` in tiles.ts. */
  readonly materials: GPUBuffer;
  /** There are ruts to shade. */
  active = false;
  private readonly data = new Float32Array(WINDOW * WINDOW);
  private readonly kinds = new Uint8Array(WINDOW * WINDOW);
  private readonly params = new Float32Array(20);
  private readonly list = new Uint32Array(MAX_QUADS);
  /** Face and first cell of the window; face -1 before the first. */
  private face = -1;
  private i0 = 0;
  private j0 = 0;
  private lastWeather = NaN;
  private lastJumps = 0;
  private dir: Vec3 = [1, 0, 0];

  constructor(
    private readonly device: GPUDevice,
    private readonly store: TrackStore,
    private readonly heightAt: (dir: Vec3) => number,
  ) {
    const buffer = (size: number, usage: number) => device.createBuffer({ label: "snow tracks", size, usage: usage | GPUBufferUsage.COPY_DST });
    this.uniform = buffer(this.params.byteLength, GPUBufferUsage.UNIFORM);
    this.cells = buffer(this.data.byteLength, GPUBufferUsage.STORAGE);
    this.quads = buffer(this.list.byteLength, GPUBufferUsage.STORAGE);
    this.materials = buffer(this.kinds.byteLength, GPUBufferUsage.STORAGE);
  }

  /**
   * Call once a frame before the terrain's update. `weather` is the planet's
   * seconds, `jumps` counts the times the clock has been set, and `snowfall` and
   * `rainfall` are mm of water an hour falling as each.
   */
  update(view: ViewState, weather: number, jumps: number, snowfall: number, rainfall: number): void {
    const elapsed = jumps === this.lastJumps && !Number.isNaN(this.lastWeather) ? weather - this.lastWeather : 0;
    this.lastWeather = weather;
    this.lastJumps = jumps;
    const camera = view.surfacePos;
    this.store.update(camera, elapsed, snowfall, rainfall);
    const changed = this.store.drain();
    this.active = false;
    if (this.store.tiles.size === 0) {
      this.face = -1;
      return;
    }
    const length = Math.hypot(...camera);
    const dir: Vec3 = [camera[0] / length, camera[1] / length, camera[2] / length];
    const ground = this.heightAt(dir);
    if (length - this.store.radius - ground > SEEN) {
      this.face = -1;
      return;
    }
    this.active = true;
    this.dir = dir;
    const face = faceOf(dir);
    const [ci, cj] = this.store.cellOf(face, dir)!;
    const half = WINDOW / 2;
    if (face !== this.face || Math.abs(ci - this.i0 - half) > STRAY || Math.abs(cj - this.j0 - half) > STRAY) {
      this.face = face;
      this.i0 = Math.round(ci) - half;
      this.j0 = Math.round(cj) - half;
      this.data.fill(0);
      this.kinds.fill(0);
      this.copy({ face, i0: this.i0, j0: this.j0, i1: this.i0 + WINDOW, j1: this.j0 + WINDOW });
    } else {
      for (const region of changed) this.copy(region);
    }
    this.write(camera, dir, ground);
  }

  /** Copies the tiles' cells of a region into the window and uploads those rows. */
  private copy({ face, i0, j0, i1, j1 }: Region): void {
    if (face !== this.face) return;
    const a = Math.max(i0, this.i0), b = Math.min(i1, this.i0 + WINDOW);
    const c = Math.max(j0, this.j0), d = Math.min(j1, this.j0 + WINDOW);
    if (b <= a || d <= c) return;
    for (let y = Math.floor(c / SIDE); y * SIDE < d; y++) {
      for (let x = Math.floor(a / SIDE); x * SIDE < b; x++) {
        const tile = this.store.tile(face, x, y);
        if (!tile) continue;
        const left = Math.max(a, x * SIDE), right = Math.min(b, (x + 1) * SIDE);
        for (let j = Math.max(c, y * SIDE); j < Math.min(d, (y + 1) * SIDE); j++) {
          const from = (j - y * SIDE) * SIDE + left - x * SIDE;
          const to = (j - this.j0) * WINDOW + left - this.i0;
          this.data.set(tile.cells.subarray(from, from + right - left), to);
          this.kinds.set(tile.materials.subarray(from, from + right - left), to);
        }
      }
    }
    const first = (c - this.j0) * WINDOW;
    this.device.queue.writeBuffer(this.cells, first * 4, this.data, first, (d - c) * WINDOW);
    this.device.queue.writeBuffer(this.materials, first, this.kinds, first, (d - c) * WINDOW);
  }

  /** `Tracks` of tracks.wgsl: positions from the camera. */
  private write(camera: Vec3, dir: Vec3, ground: number): void {
    const half = WINDOW / 2;
    const middle = this.store.cellDir(this.face, this.i0 + half, this.j0 + half);
    const [ei, ej] = this.store.cellAxes(this.face, this.i0 + half, this.j0 + half);
    // The dual basis: cells per metre, at the camera's height.
    const ii = ei[0] ** 2 + ei[1] ** 2 + ei[2] ** 2, jj = ej[0] ** 2 + ej[1] ** 2 + ej[2] ** 2;
    const ij = ei[0] * ej[0] + ei[1] * ej[1] + ei[2] * ej[2];
    const k = this.store.radius / ((this.store.radius + ground) * (ii * jj - ij * ij));
    const radius = this.store.radius + ground;
    const p = this.params;
    for (let c = 0; c < 3; c++) {
      p[c] = middle[c] * radius - camera[c];
      p[4 + c] = (jj * ei[c] - ij * ej[c]) * k;
      p[8 + c] = (ii * ej[c] - ij * ei[c]) * k;
      p[12 + c] = dir[c] * radius - camera[c];
      p[16 + c] = dir[c];
    }
    p[3] = this.store.filled;
    p[11] = this.store.settled;
  }

  /**
   * Lists the pressed quads of the drawn tiles within the patch: the draw, and
   * the quad within its tile. Returns how many; call after `update`.
   */
  patch(drawn: number, tileOf: (draw: number) => TileId): number {
    if (!this.active) return 0;
    // Without room for all of them, the patch would leave holes: a smaller one has fewer.
    let radius = PATCH;
    let count = this.collect(drawn, tileOf, radius);
    while (count > MAX_QUADS && radius > PATCH / 8) count = this.collect(drawn, tileOf, (radius *= 0.7));
    // Still too many: no patch, and so no opening in the mesh.
    if (count > MAX_QUADS) radius = count = 0;
    this.params[7] = radius;
    this.device.queue.writeBuffer(this.uniform, 0, this.params);
    this.device.queue.writeBuffer(this.quads, 0, this.list, 0, count);
    return count;
  }

  /** The cell along a face edge at `tiles` tiles of cube side `side` from its start. */
  private cell(tiles: number, side: number): number {
    return (Math.atan(tiles * side - 1) + Math.PI / 4) / this.store.angle;
  }

  private collect(drawn: number, tileOf: (draw: number) => TileId, radius: number): number {
    let count = 0;
    for (let draw = 0; draw < drawn && count <= MAX_QUADS; draw++) {
      const { face, level, x, y } = tileOf(draw);
      const uv = faceUv(face, this.dir);
      if (!uv) continue;
      const [u, v] = uv;
      const side = 2 / 2 ** level;
      // The centre in this tile's quads, and the patch's radius in the smallest of them.
      const gx = ((u + 1) / side - x) * TILE_QUADS, gy = ((v + 1) / side - y) * TILE_QUADS;
      const quad = ((this.store.radius * side) / TILE_QUADS / (1 + u * u + v * v)) * Math.min(Math.hypot(1, u), Math.hypot(1, v));
      const reach = (1.2 * radius) / quad + 1.5;
      const low = Math.max(0, Math.floor(gy - reach)), high = Math.min(TILE_QUADS, Math.ceil(gy + reach));
      for (let qy = low; qy < high; qy++) {
        const across = Math.sqrt(Math.max(0, reach ** 2 - (qy + 0.5 - gy) ** 2));
        const end = Math.min(TILE_QUADS, Math.ceil(gx + across));
        for (let qx = Math.max(0, Math.floor(gx - across)); qx < end; qx++) {
          // The quad's cells, and two more round it.
          const i0 = this.cell(x + qx / TILE_QUADS, side), i1 = this.cell(x + (qx + 1) / TILE_QUADS, side);
          const j0 = this.cell(y + qy / TILE_QUADS, side), j1 = this.cell(y + (qy + 1) / TILE_QUADS, side);
          if (!this.store.pressed(face, i0 - 2, j0 - 2, i1 + 2, j1 + 2)) continue;
          if (count < MAX_QUADS) this.list[count] = draw | (qx << 11) | (qy << 17);
          count++;
        }
      }
    }
    return count;
  }
}
