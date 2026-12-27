// The landforms of each biome. Mirrors landforms.wgsl, which describes them; the
// GPU's octave fades are 1 at the CPU's full detail and so are left out here.
import type { Vec3 } from "../contracts.ts";
import type { Body } from "../bodies/body.ts";
import { awayFromHome, smoothstep } from "./biomes.ts";
import { hash, sample, sampleSlope, type Octave } from "./noise.ts";

const [RAINFOREST, SAVANNA, DESERT, SHRUBLAND, STEPPE, TEMPERATE, WETLAND, BOREAL, TUNDRA, ALPINE] =
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
/** How much of the planet's general hilliness each biome keeps. */
const ROUGH = [0.7, 0.25, 0.25, 0.9, 0.3, 1, 0.05, 0.35, 0.12, 1];
/** The index among the octaves of the 32 km detail lattice; each following one halves. */
const LATTICE = 23;
/** Depth of a gully per metre between it and the next. */
const GULLY_DEPTH = 0.1;

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
/** A wave of period 1 between -1 and 1, near enough to a cosine; as land_wave. */
const wave = (x: number): number => {
  // x > -4: truncating is far cheaper than Math.floor here.
  const a = Math.abs(2 * (x + 4 - ((x + 4) | 0)) - 1);
  return a * a * (6 - 4 * a) - 1;
};
/** The sign of a noise, passing through 0 so that slopes turn without a jump. */
const turn = (n: number): number => Math.min(Math.max(12 * n, -1), 1);
const ridge = (n: number): number => Math.max(1 - Math.abs(2 * n), 0);
// 1 on plains, 0 in mountains.
const calmness = (mountain: number): number => 1 - smoothstep(0.02, 0.25, mountain);

export class Landforms {
  // The warped point, and the unit direction.
  private x = 0;
  private y = 0;
  private z = 0;
  private dir: Vec3 = [0, 0, 0];
  private erg = 0;
  private playa = 0;
  private mountain = 0;
  /** Share of painted biomes. */
  private painted = 0;
  /** Share of painted pond water at the last point shaped, as in the GPU's mark. */
  pond = 0;
  /** Loose dune sand and dry wash beds at the last point shaped, for the plants. */
  sand = 0;
  wash = 0;
  private readonly north = [0, 0, 1];
  // Nearest point of the last cell lookup: offset from it in metres, distances
  // to it and to the next in cells, and two random numbers.
  private vx = 0;
  private vy = 0;
  private vz = 0;
  private d1 = 0;
  private d2 = 0;
  private r1 = 0;
  private r2 = 0;
  private readonly slopeA = new Float64Array(3);
  private readonly slopeB = new Float64Array(3);

  constructor(private readonly body: Body, private readonly octaves: Octave[]) {}

  /** Noise with a wavelength of 2^e metres. */
  private n(e: number, salt: number): number {
    return sample(this.octaves[LATTICE + 15 - e], this.x, this.y, this.z, salt);
  }

  /** Hills between valley floors at 0, which join up so that water drains. */
  private hills(e: number, salt: number, floor: number): number {
    return smoothstep(floor, 0.55, Math.min(Math.abs(2 * this.n(e, salt)), Math.abs(2 * this.n(e, salt + 40))));
  }

  private cells(e: number, salt: number): void {
    const o = this.octaves[LATTICE + 15 - e];
    const seed = o.seed ^ Math.imul(salt, 0x9e3779b1);
    const k = 1 / o.wavelength;
    const qx = this.x * k + o.shift[0], qy = this.y * k + o.shift[1], qz = this.z * k + o.shift[2];
    const bx = Math.floor(qx - 0.5), by = Math.floor(qy - 0.5), bz = Math.floor(qz - 0.5);
    let d1 = 1e9, d2 = 1e9, nx = 0, ny = 0, nz = 0;
    for (let c = 0; c < 8; c++) {
      const cx = bx + (c & 1), cy = by + ((c >> 1) & 1), cz = bz + (c >> 2);
      const h = hash(cx, cy, cz, seed);
      const dx = qx - (cx + 0.5 + ((h & 1023) / 1023 - 0.5) * 0.5);
      const dy = qy - (cy + 0.5 + (((h >>> 10) & 1023) / 1023 - 0.5) * 0.5);
      const dz = qz - (cz + 0.5 + (((h >>> 20) & 1023) / 1023 - 0.5) * 0.5);
      const d = dx * dx + dy * dy + dz * dz;
      if (d < d1) {
        d2 = d1;
        d1 = d;
        this.vx = dx * o.wavelength;
        this.vy = dy * o.wavelength;
        this.vz = dz * o.wavelength;
        nx = cx;
        ny = cy;
        nz = cz;
      } else if (d < d2) {
        d2 = d;
      }
    }
    const r = hash(nx, ny, nz, seed ^ 0x5b);
    this.r1 = (r & 65535) / 65535;
    this.r2 = (r >>> 16) / 65535;
    this.d1 = Math.sqrt(d1);
    this.d2 = Math.sqrt(d2);
  }

  /** The factor on the general relief up to 2 km; call before shape, at the same point. */
  begin(x: number, y: number, z: number, dir: Vec3, w: Float32Array, mountain: number, painted: number): number {
    this.mountain = mountain;
    this.painted = painted;
    this.pond = 0;
    this.sand = 0;
    this.wash = 0;
    this.x = x;
    this.y = y;
    this.z = z;
    this.dir = dir;
    this.erg = 0;
    this.playa = 0;
    if (w[DESERT] > 0) {
      const calm = calmness(mountain);
      // Painted desert leans towards sand.
      this.erg = smoothstep(-0.05, 0.12, this.n(15, 1) + 0.3 * this.n(13, 1) + 0.15 * painted) * calm;
      this.playa = smoothstep(0.27, 0.34, this.n(13, 2)) * (1 - this.erg) * calm;
    }
    let rough = 1;
    for (let i = 0; i < ROUGH.length; i++) rough += w[i] * (ROUGH[i] - 1);
    rough -= w[DESERT] * ROUGH[DESERT] * 0.95 * this.playa;
    return 1 + (rough - 1) * calmness(mountain);
  }

  /**
   * The height with the landforms of the biomes on it; adds their slope per
   * metre to `slope` where gullies follow it.
   */
  shape(height: number, w: Float32Array, slope: Float64Array): number {
    const dir = this.dir;
    const away = Math.max(this.painted, awayFromHome(this.body.radius, dir));
    const land = smoothstep(3, 40, height);
    // Hills stay low where the base is nearly flat, and water has no way round.
    const raised = smoothstep(20, 200, height);
    let relief = 0;
    if (land > 0) {
      if (w[DESERT] > 0) relief += w[DESERT] * this.desert();
      if (w[SAVANNA] > 0) relief += w[SAVANNA] * this.savanna();
      if (w[STEPPE] > 0) relief += w[STEPPE] * raised * this.hills(13, 11, 0) * (45 + 14 * this.n(10, 12));
      if (w[SHRUBLAND] > 0) {
        const rise = this.hills(11, 13, 0.03);
        const gully = Math.abs(this.n(8, 14) + 0.3 * this.n(6, 14));
        relief += w[SHRUBLAND] * raised * rise * (55 + 24 * ridge(this.n(9, 13)) - 7 * (1 - smoothstep(0, 0.08, gully)));
      }
      if (w[RAINFOREST] > 0) {
        const rise = this.hills(12, 15, 0.12);
        relief += w[RAINFOREST] * raised * rise * (120 + 22 * ridge(this.n(9, 15)) + 6 * ridge(this.n(7, 15)));
      }
      if (w[TEMPERATE] > 0 && away > 0) relief += w[TEMPERATE] * away * raised * 30 * Math.sqrt(this.hills(11, 16, 0));
      if (w[ALPINE] > 0) relief += w[ALPINE] * this.alpine(w[ALPINE], slope);
      if (w[BOREAL] > 0) relief += w[BOREAL] * this.boreal(w[BOREAL]);
      if (w[TUNDRA] > 0) relief += w[TUNDRA] * this.tundra(w[TUNDRA]);
    }
    // Hollows stay out of the sea: rivers are routed over this ground.
    let h = Math.max(height + land * relief, Math.min(height, 3));
    if (w[WETLAND] > 0 && h > 0) {
      // Painted wetland flattens only low ground, where the natural one lies.
      const wet = w[WETLAND] * (1 - this.painted * smoothstep(60, 140, h));
      h += (this.wetland() - h) * wet * smoothstep(0, 2, h);
    }
    return h;
  }

  /**
   * The gullies of land_carve, which describes them, at a warped point on ground
   * that rises by `slope` per metre.
   */
  carve(x: number, y: number, z: number, dir: Vec3, slope: Float64Array, amount: number): number {
    let gx = slope[0], gy = slope[1], gz = slope[2];
    const depth = GULLY_DEPTH * amount * smoothstep(0.08, 0.5, Math.sqrt(gx * gx + gy * gy + gz * gz));
    if (depth <= 0) return 0;
    let h = 0;
    for (let e = 11; e >= 6; e--) {
      const o = this.octaves[LATTICE + 15 - e];
      const seed = o.seed ^ Math.imul(31, 0x9e3779b1);
      // Across the slope.
      let sx = dir[1] * gz - dir[2] * gy, sy = dir[2] * gx - dir[0] * gz, sz = dir[0] * gy - dir[1] * gx;
      const length = 1 / Math.sqrt(sx * sx + sy * sy + sz * sz + 0.04);
      sx *= length;
      sy *= length;
      sz *= length;
      const k = 1 / o.wavelength;
      const qx = x * k + o.shift[0], qy = y * k + o.shift[1], qz = z * k + o.shift[2];
      const ix = Math.floor(qx), iy = Math.floor(qy), iz = Math.floor(qz);
      const a = qx - ix, b = qy - iy, c = qz - iz;
      const u = a * a * a * (a * (a * 6 - 15) + 10);
      const v = b * b * b * (b * (b * 6 - 15) + 10);
      const w = c * c * c * (c * (c * 6 - 15) + 10);
      let along = 0, across = 0;
      for (let i = 0; i < 8; i++) {
        const cx = i & 1, cy = (i >> 1) & 1, cz = i >> 2;
        const phase = (hash(ix + cx, iy + cy, iz + cz, seed) & 1023) / 1024 + (a - cx) * sx + (b - cy) * sy + (c - cz) * sz;
        const weight = (cx ? u : 1 - u) * (cy ? v : 1 - v) * (cz ? w : 1 - w);
        along += weight * wave(phase);
        across += weight * wave(phase - 0.25);
      }
      const m = 1 / Math.max(Math.sqrt(along * along + across * across), 0.5);
      h += depth * o.wavelength * (0.66 - Math.sqrt((1.1 - along * m) * 0.5));
      const turned = Math.PI * depth * across * m;
      gx -= sx * turned;
      gy -= sy * turned;
      gz -= sz * turned;
    }
    return h;
  }

  /** Scales the marks of the last point, where painting has levelled its landforms. */
  fade(share: number): void {
    this.pond *= share;
    this.sand *= share;
    this.wash *= share;
  }

  private dune(u: number, tall: number): number {
    const f = u - Math.floor(u);
    const slip = Math.max((1.48 * tall) / 256, 0.01);
    if (f >= 1 - slip) return (tall * (1 - f)) / slip;
    const x = f / (1 - slip);
    return tall * (0.6 * x * x * (3 - 2 * x) + 0.4 * x);
  }

  /** Sets `vx`, `vy`, `vz` to their part along the ground. */
  private flatten(): void {
    const dir = this.dir;
    const up = this.vx * dir[0] + this.vy * dir[1] + this.vz * dir[2];
    this.vx -= dir[0] * up;
    this.vy -= dir[1] * up;
    this.vz -= dir[2] * up;
  }

  private setNorth(): void {
    const dir = this.dir;
    const x = -dir[2] * dir[0], y = -dir[2] * dir[1], z = 1 - dir[2] * dir[2];
    const l = Math.hypot(x, y, z) || 1;
    this.north[0] = x / l;
    this.north[1] = y / l;
    this.north[2] = z / l;
  }

  /** Shortens the north-south part of the offset by `share`, and returns its length. */
  private stretched(share: number): number {
    const [nx, ny, nz] = this.north;
    const along = share * (this.vx * nx + this.vy * ny + this.vz * nz);
    return Math.hypot(this.vx - along * nx, this.vy - along * ny, this.vz - along * nz);
  }

  /** 0 where the next point becomes the nearest. */
  private within(): number {
    return smoothstep(0, 0.12, this.d2 - this.d1);
  }

  private barchan(): number {
    this.cells(9, 6);
    if (this.r1 >= 0.85) return 0;
    const width = 50 + 45 * this.r2;
    this.flatten();
    this.setNorth();
    const sign = this.dir[2] >= 0 ? -1 : 1;
    const x = sign * (this.vx * this.north[0] + this.vy * this.north[1] + this.vz * this.north[2]);
    const across = Math.sqrt(Math.max(this.vx * this.vx + this.vy * this.vy + this.vz * this.vz - x * x, 0));
    const q = across / width;
    if (q >= 1) return 0;
    const tall = 0.13 * width * (1 - q * q);
    const crest = width * (1.1 * q * q - 0.3);
    if (x > crest) return Math.max(tall - (x - crest) / 1.48, 0) * this.within();
    const u = clamp01(1 - (crest - x) / (7 * tall + 0.01));
    return tall * u * u * (3 - 2 * u) * this.within();
  }

  private star(): number {
    this.cells(11, 7);
    this.flatten();
    this.setNorth();
    const dir = this.dir;
    const [nx, ny, nz] = this.north;
    const ex = ny * dir[2] - nz * dir[1], ey = nz * dir[0] - nx * dir[2], ez = nx * dir[1] - ny * dir[0];
    const angle = Math.atan2(this.vx * nx + this.vy * ny + this.vz * nz, this.vx * ex + this.vy * ey + this.vz * ez)
      + 6.28 * this.r1;
    const radius = 512 * (0.6 + 0.25 * this.r2);
    const arm = radius * (0.3 + 0.7 * Math.abs(Math.cos(1.5 * angle)) ** 4);
    const s = Math.hypot(this.vx, this.vy, this.vz) / arm;
    return s < 1 ? 0.18 * radius * (1 - s) ** 1.5 * this.within() : 0;
  }

  private desert(): number {
    let h = 0;
    const erg = this.erg;
    const dir = this.dir;
    if (erg > 0) {
      const kind = this.n(14, 3);
      const transverse = 1 - smoothstep(-0.12, -0.04, kind);
      const star = smoothstep(0.1, 0.18, kind);
      const barchan = 1 - transverse - star;
      const windward = smoothstep(0.04, 0.1, Math.abs(dir[2]));
      const lattice = this.octaves[LATTICE + 15 - 8];
      const u = -(dir[2] >= 0 ? 1 : -1) * (this.z / 256 + lattice.shift[2]) + 1.6 * this.n(11, 4) + 0.25 * this.n(8, 4);
      let dunes = 0;
      // Gravel shows through where the sand lies thin, between the dunes.
      let bare = 0;
      if (transverse > 0) {
        const tall = 10 + 14 * smoothstep(-0.2, 0.2, this.n(10, 5));
        const dune = this.dune(u, tall);
        dunes += transverse * windward * dune;
        bare += transverse * (1 - smoothstep(0.1 * tall, 0.45 * tall, dune));
      }
      if (barchan > 0) {
        const dune = this.barchan();
        dunes += barchan * windward * dune;
        bare += barchan * (1 - smoothstep(0, 1.5, dune));
      }
      if (star > 0) {
        const dune = this.star();
        dunes += star * dune;
        bare += star * (1 - smoothstep(0, 6, dune));
      }
      h += erg * dunes;
      this.sand = erg * (1 - 0.95 * bare * windward);
    }
    const hard = (1 - erg) * (1 - this.playa) * calmness(this.mountain);
    if (hard > 0) {
      const region = smoothstep(-0.02, 0.12, this.n(14, 8)) * hard;
      let rock = 0;
      if (region > 0) {
        const m = this.n(11, 9) + 0.35 * this.n(9, 9);
        rock = region * smoothstep(0.1, 0.24, m);
        h += region * (14 * clamp01((m - 0.08) / 0.14) + 42 * clamp01((m - 0.22) / 0.03)
          + 10 * clamp01((m - 0.25) / 0.17) + 34 * clamp01((m - 0.42) / 0.03));
      }
      const wash = Math.abs(this.n(11, 10) + 0.3 * this.n(8, 10));
      this.wash = (1 - smoothstep(0.02, 0.045, wash)) * hard * (1 - rock);
      h -= 4 * this.wash;
    }
    return h;
  }

  private savanna(): number {
    this.cells(11, 11);
    if (this.r1 >= 0.22) return 0;
    const radius = 512 * (0.45 + 0.55 * this.r2);
    const s = (this.d1 * 2048) / radius;
    if (s >= 1) return 0;
    const dome = 0.42 * radius * (1 - smoothstep(0.55, 1, s)) * (1 - 0.3 * s * s);
    return dome * (1 + 0.12 * this.n(6, 11)) * calmness(this.mountain);
  }

  private alpine(share: number, slope: Float64Array): number {
    const trough = smoothstep(0.05, 0.22, Math.abs(this.n(13, 17)));
    if (trough <= 0) return 0;
    const o = this.octaves[LATTICE + 15 - 12];
    const na = sampleSlope(o, this.x, this.y, this.z, this.slopeA, 18);
    const nb = sampleSlope(o, this.x, this.y, this.z, this.slopeB, 58);
    const a = Math.abs(2 * na), b = Math.abs(2 * nb);
    const m = Math.max(Math.min(a, b) - 0.02, 0);
    const side = (1.6 * m * m) / (m + 0.1);
    const steep = share * trough * 480 * ((1.6 * m * (m + 0.2)) / ((m + 0.1) * (m + 0.1))) * 2;
    const first = clamp01(0.5 + 6 * (b - a));
    for (let k = 0; k < 3; k++) {
      slope[k] += steep * (first * turn(na) * this.slopeA[k] + (1 - first) * turn(nb) * this.slopeB[k]);
    }
    const crest = ridge(this.n(10, 18));
    const mass = trough * side * (480 + 140 * crest * crest);
    this.cells(11, 19);
    const bowl = this.r1 < 0.6 ? 1 - smoothstep(0.45, 1, (this.d1 * 2048) / 500) : 0;
    return mass - Math.min(0.7 * mass, 90) * bowl;
  }

  private boreal(share: number): number {
    let h = 0;
    this.setNorth();
    this.cells(10, 20);
    if (this.r1 < 0.7) {
      this.flatten();
      const s = this.stretched(0.75) / 125;
      if (s < 1) h += 30 * (1 - s * s) ** 2 * this.within();
    }
    this.cells(10, 21);
    const level = 1 - smoothstep(0, 0.3, this.mountain);
    if (this.r1 < 0.8 && level > 0) {
      this.flatten();
      const s = this.stretched(0.45) / (35 + 215 * this.r2 * this.r2) + 1.1 * this.n(8, 22) + 0.55 * this.n(6, 22)
        + 4 * (1 - this.within());
      h -= 5 * (1 - smoothstep(0.65, 1.05, s)) * level;
      this.pond += share * (1 - smoothstep(0.72, 0.82, s)) * level;
    }
    return h;
  }

  private tundra(share: number): number {
    const { mountain } = this;
    this.cells(4, 24);
    let h = -0.45 * (1 - smoothstep(0.4, 1.8, (this.d2 - this.d1) * 16)) + 1.4 * smoothstep(0, 0.5, this.n(5, 25));
    this.cells(8, 26);
    if (this.r1 < 0.45) {
      this.setNorth();
      this.flatten();
      const s = this.stretched(0.4) / (7 + 33 * this.r2 * this.r2) + 1.1 * this.n(5, 26) + 0.55 * this.n(4, 26)
        + 4 * (1 - this.within());
      const level = 1 - smoothstep(0, 0.3, mountain);
      h -= 1.3 * (1 - smoothstep(0.6, 1.1, s)) * level;
      this.pond += share * (1 - smoothstep(0.7, 0.85, s)) * level;
    }
    return h;
  }

  private wetland(): number {
    const level = 1.1 + 0.3 * this.n(3, 27) + 0.15 * this.n(2, 27) + 0.25 * this.n(6, 27);
    const channel = 1 - smoothstep(0.015, 0.05, Math.abs(this.n(9, 28) + 0.3 * this.n(7, 28)));
    const pool = smoothstep(0.22, 0.36, -this.n(7, 29));
    return level - 2 * Math.max(channel, pool);
  }
}
