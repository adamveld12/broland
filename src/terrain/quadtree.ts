import type { Body } from "../bodies/body.ts";
import { FACE_AXIS, FACE_U, FACE_V, MAX_LEVEL, type ViewState } from "../contracts.ts";

/**
 * A tile splits when closer than `split` times its size. Levels of neighbours
 * differ by at most one for split > sqrt(2); it is lowered within this range
 * when a view needs more tiles than the cache holds.
 */
export const MIN_SPLIT = 1.6;
export const MAX_SPLIT = 2;
/** Share of the parent's split distance before which a level does not start to morph. */
const MORPH_FROM = 0.7;

/** Edge length of a level's tiles at a face centre, where they are largest. */
export function tileSize(radius: number, level: number): number {
  return (2 * radius) / 2 ** level;
}

export function tileKey(face: number, level: number, x: number, y: number): number {
  const side = 2 ** level;
  return ((side * side - 1) / 3 + y * side + x) * 6 + face;
}

/**
 * Corner unit directions (order 00 10 01 11) and cube-point norms of the tile
 * last passed to `set`, one scratch entry per level so recursion can reuse them.
 */
export class Corners {
  readonly dirs = Array.from({ length: MAX_LEVEL + 1 }, () => new Float64Array(12));
  readonly norms = Array.from({ length: MAX_LEVEL + 1 }, () => new Float64Array(4));

  set(face: number, level: number, x: number, y: number): void {
    const dirs = this.dirs[level];
    const norms = this.norms[level];
    const axis = FACE_AXIS[face], fu = FACE_U[face], fv = FACE_V[face];
    const step = 2 / 2 ** level;
    for (let c = 0; c < 4; c++) {
      const u = -1 + (x + (c & 1)) * step;
      const v = -1 + (y + (c >> 1)) * step;
      const norm = Math.sqrt(1 + u * u + v * v);
      norms[c] = norm;
      for (let k = 0; k < 3; k++) dirs[3 * c + k] = (axis[k] + u * fu[k] + v * fv[k]) / norm;
    }
  }
}

/** Camera quantities shared by all culling and distance tests of one frame. */
export class Camera {
  x = 0; y = 0; z = 0;
  /** Height of the ground under the camera, the reference for tile distances. */
  ground = 0;
  private radius = 0;
  private altitude = 0;
  /** Right, up, forward. */
  private readonly basis = new Float64Array(9);
  private tanH = 0;
  private tanV = 0;
  private secH = 0;
  private secV = 0;
  private scale = 1;
  /** Changes must be gradual: morph distances follow it. */
  split = MAX_SPLIT;
  /** How far water may be displaced from sea level. */
  waveHeight = 0;
  /** The level that is not split. */
  finest = MAX_LEVEL;
  /**
   * Metres from the camera, near the ground, within which the finest level
   * shows, then the next coarser and so on; levels beyond the list follow
   * `split`. `reachShare` is lowered when tiles run out.
   */
  reaches: readonly number[] = [];
  reachShare = 1;
  /** Per level, the distance within which its tiles split; of the last `set`. */
  private readonly splits = new Float64Array(MAX_LEVEL + 1);

  constructor(private readonly body: Body) {}

  set(view: ViewState, aspect: number): void {
    const R = this.body.radius;
    [this.x, this.y, this.z] = view.surfacePos;
    this.radius = Math.hypot(this.x, this.y, this.z);
    this.ground = view.altitudeGround === null ? 0 : Math.max(this.body.sea ? 0 : -Infinity, this.radius - R - view.altitudeGround);
    this.altitude = this.radius - R - this.ground;
    const [x, y, z, w] = view.orientation;
    const b = this.basis;
    b[0] = 1 - 2 * (y * y + z * z); b[1] = 2 * (x * y + w * z); b[2] = 2 * (x * z - w * y);
    b[3] = 2 * (x * y - w * z); b[4] = 1 - 2 * (x * x + z * z); b[5] = 2 * (y * z + w * x);
    b[6] = -2 * (x * z + w * y); b[7] = -2 * (y * z - w * x); b[8] = -(1 - 2 * (x * x + y * y));
    this.tanV = Math.tan(view.fovY / 2);
    this.tanH = this.tanV * aspect;
    this.secV = Math.hypot(1, this.tanV);
    this.secH = Math.hypot(1, this.tanH);

    // Cube projection shrinks tiles away from face centres, to 1 / sqrt(3) at corners.
    const ax = Math.abs(this.x), ay = Math.abs(this.y), az = Math.abs(this.z);
    const major = Math.max(ax, ay, az);
    const uv2 = (this.radius / major) ** 2 - 1;
    const uv = (ax === major ? ay * az : ay === major ? ax * az : ax * ay) / (major * major);
    this.scale = Math.sqrt(1 + uv2 / 2 + uv) / (1 + uv2);
    this.setSplits();
  }

  /**
   * `split` sizes, or more where a level is to reach further: a level's parents
   * then split within its reach, and each coarser level far enough beyond the
   * next for neighbours to differ by one level and for morphing to fit. A reach
   * fades out from half its height, where it could no longer show.
   */
  private setSplits(): void {
    let stretched = false;
    for (let level = MAX_LEVEL; level >= 0; level--) {
      let distance = this.split * this.localSize(level);
      // Level `l` shows where its parents split, so reaches[i] belongs to level finest - 1 - i.
      const reach = this.reaches[this.finest - 1 - level] ?? 0;
      const shown = this.reachShare * reach * Math.min(1, Math.max(0, 2 - (2 * this.altitude) / (reach || 1)));
      if (stretched) distance = Math.max(distance, this.splits[level + 1] + this.split * this.localSize(level + 1));
      if (shown > distance) {
        distance = shown;
        stretched = true;
      }
      this.splits[level] = distance;
    }
  }

  /**
   * Largest tile size of a level around the camera. Coarse levels reach far
   * enough from the camera to need the face-centre size.
   */
  private localSize(level: number): number {
    return Math.min(1, this.scale + 8 / 2 ** level) * tileSize(this.body.radius, level);
  }

  splitDistance(level: number): number {
    return this.splits[level];
  }

  /**
   * Morphing runs from here to where the parent stops splitting. Starting a
   * tile's diagonal beyond its own split distance keeps a coarse neighbour's
   * shared edge from having started to morph.
   */
  morphStart(level: number): number {
    if (level === 0) return 1e30;
    const clear = this.splits[level] + (Math.SQRT2 + 0.03) * this.localSize(level);
    return Math.max(clear, MORPH_FROM * this.splits[level - 1]);
  }

  /** Where the parent stops splitting. */
  morphEnd(level: number): number {
    return level === 0 ? 2e30 : this.splitDistance(level - 1);
  }

  /** Squared chord from the camera's nadir to the nearest point of a tile, on the unit sphere. */
  nearestChord2(d: Float64Array): number {
    const cx = this.x / this.radius, cy = this.y / this.radius, cz = this.z / this.radius;
    let inside = true;
    let best = Infinity;
    // Edges counter-clockwise seen from outside: 00 10 11 01.
    for (let e = 0; e < 4; e++) {
      const p = EDGE_ORDER[e] * 3, q = EDGE_ORDER[(e + 1) & 3] * 3;
      const px = d[p], py = d[p + 1], pz = d[p + 2], qx = d[q], qy = d[q + 1], qz = d[q + 2];
      let nx = py * qz - pz * qy, ny = pz * qx - px * qz, nz = px * qy - py * qx;
      const length = Math.hypot(nx, ny, nz);
      nx /= length; ny /= length; nz /= length;
      const side = nx * cx + ny * cy + nz * cz;
      if (side >= 0) continue;
      inside = false;
      let tx = cx - nx * side, ty = cy - ny * side, tz = cz - nz * side;
      const t = Math.hypot(tx, ty, tz);
      tx /= t; ty /= t; tz /= t;
      const afterP = (py * tz - pz * ty) * nx + (pz * tx - px * tz) * ny + (px * ty - py * tx) * nz;
      const beforeQ = (ty * qz - tz * qy) * nx + (tz * qx - tx * qz) * ny + (tx * qy - ty * qx) * nz;
      // At the pole of the edge's great circle t is rounding noise; the endpoints are as near as any point.
      const chord2 = t > 1e-9 && afterP >= 0 && beforeQ >= 0
        ? (cx - tx) ** 2 + (cy - ty) ** 2 + (cz - tz) ** 2
        : Math.min((cx - px) ** 2 + (cy - py) ** 2 + (cz - pz) ** 2, (cx - qx) ** 2 + (cy - qy) ** 2 + (cz - qz) ** 2);
      best = Math.min(best, chord2);
    }
    return inside ? 0 : best;
  }

  /** Metres above the ground under the camera. */
  get height(): number {
    return this.altitude;
  }

  /** Squared chord from the camera's nadir to a unit direction. */
  chord2(x: number, y: number, z: number): number {
    return (this.x / this.radius - x) ** 2 + (this.y / this.radius - y) ** 2 + (this.z / this.radius - z) ** 2;
  }

  /** Distance to a point at ground height whose direction is `chord2` from the nadir. */
  distance(chord2: number): number {
    const groundRadius = this.body.radius + this.ground;
    return Math.sqrt(this.altitude * this.altitude + groundRadius * this.radius * chord2);
  }

  /** Horizon and frustum test of a tile whose ground lies between heights lo and hi. */
  visible(dirs: Float64Array, chord2: number, lo: number, hi: number): boolean {
    // Water is drawn at sea level, moved by waves in any direction.
    const R = this.body.radius, occluder = R + this.body.minHeight;
    const wet = lo < 0 && this.body.sea;
    const waves = wet ? this.waveHeight : 0;
    lo = wet ? -waves : lo;
    if (this.body.sea) hi = Math.max(hi, waves);
    const angle = 2 * Math.asin(Math.min(1, Math.sqrt(chord2) / 2));
    if (angle > Math.acos(Math.min(1, occluder / this.radius)) + Math.acos(occluder / (R + hi))) return false;

    let mx = dirs[0] + dirs[3] + dirs[6] + dirs[9];
    let my = dirs[1] + dirs[4] + dirs[7] + dirs[10];
    let mz = dirs[2] + dirs[5] + dirs[8] + dirs[11];
    const length = Math.hypot(mx, my, mz);
    mx /= length; my /= length; mz /= length;
    const mid = R + (lo + hi) / 2;
    const ox = mx * mid, oy = my * mid, oz = mz * mid;
    let r2 = ((hi - lo) / 2) ** 2;
    for (let c = 0; c < 12; c += 3) {
      for (let top = 0; top < 2; top++) {
        const r = R + (top ? hi : lo);
        r2 = Math.max(r2, (dirs[c] * r - ox) ** 2 + (dirs[c + 1] * r - oy) ** 2 + (dirs[c + 2] * r - oz) ** 2);
      }
    }
    return this.inView(ox, oy, oz, Math.sqrt(r2) + waves);
  }

  /** Frustum test of a sphere about a point from the planet's centre. */
  inView(ox: number, oy: number, oz: number, radius: number): boolean {
    const sx = ox - this.x, sy = oy - this.y, sz = oz - this.z;
    const b = this.basis;
    const z = sx * b[6] + sy * b[7] + sz * b[8];
    if (z < -radius) return false;
    const x = sx * b[0] + sy * b[1] + sz * b[2];
    if (Math.abs(x) - z * this.tanH > radius * this.secH) return false;
    const y = sx * b[3] + sy * b[4] + sz * b[5];
    return Math.abs(y) - z * this.tanV <= radius * this.secV;
  }
}

const EDGE_ORDER = [0, 1, 3, 2];
