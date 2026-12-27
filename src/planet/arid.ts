/**
 * The large features of a world that has air but no sea or life: smooth
 * lowlands under old highlands, a broad rise with shield volcanoes, basins,
 * canyons, ice caps and dunes. Where they lie is data; their shapes come from
 * noise and the body's seed. Mirrors arid.wgsl, formula for formula.
 */
import type { Body } from "../bodies/body.ts";
import type { Vec3 } from "../contracts.ts";
import type { AirSettings, Colour } from "../sky/air.ts";
import type { AridClimate } from "../weather/arid.ts";
import { clamp01, EARLY, Land, mix, type Own } from "./bare.ts";
import { smoothstep } from "./biomes.ts";
import shader from "./arid.wgsl" with { type: "text" };
import { hash } from "./noise.ts";

/** Degrees north and east. */
interface Spot {
  readonly lat: number;
  readonly lon: number;
}

/** A round feature; `radius` in metres. */
interface Round extends Spot {
  readonly radius: number;
}

export interface AridLand {
  /** Colour of the dusty air at the rim of its ball, linear. */
  readonly haze: Colour;
  /** What the ground throws back of the light, on the whole. */
  readonly ground: Colour;
  readonly colours: {
    readonly dust: Colour;
    /** Ground that the wind has swept. */
    readonly dark: Colour;
    readonly rock: Colour;
    readonly sand: Colour;
    readonly frost: Colour;
    /** Ice under dust. */
    readonly veil: Colour;
    /** Steep walls, of rock and of ice. */
    readonly wall: Colour;
    readonly strata: Colour;
  };
  readonly air: AirSettings;
  readonly climate: AridClimate;
  /** Heights of the two halves, and the ellipse of the low one: half axes in radians, the short one along the meridian. */
  readonly high: number;
  readonly low: Spot & { readonly long: number; readonly short: number; readonly height: number };
  readonly rise: Round & { readonly height: number };
  /** `rise` above the land around, of which `scarp` is the cliff round the foot; `caldera` its radius, `pit` its depth. */
  readonly shields: readonly (Round & { readonly rise: number; readonly scarp: number; readonly caldera: number; readonly pit: number })[];
  readonly basins: readonly (Round & { readonly depth: number })[];
  /** Points along the floor: degrees north and east, going on past 360 where it does, half the floor's width and its height; `chaos` is how far blocks stand on it, 0 to 1. */
  readonly canyons: readonly { readonly points: readonly (readonly [lat: number, lon: number, half: number, floor: number])[]; readonly chaos?: number;
    /** How many side canyons and landslides its walls have. */
    readonly sides?: number; readonly slides?: number }[];
  /** A dome of layered ice and dust about each pole, on a plain of height `base`, and the bright ice on it. */
  readonly caps: readonly [north: Cap, south: Cap];
  readonly dunes: readonly Round[];
  /** Dark ground, or with a negative `amount` bright. */
  readonly shades: readonly (Round & { readonly amount: number })[];
}

export interface Cap {
  readonly radius: number;
  readonly height: number;
  readonly base: number;
  readonly ice: Round;
  /** Depth of its spiral troughs. */
  readonly troughs: number;
}

/** Old highlands are full of craters, which dust and lava have filled a good part of. */
const CROWD = 3;
const DEPTH = 0.62;
/** Noises that the large features use, from the first. */
const NEAR = 15;
/** Metres of a layer in the canyons' walls, and in the caps' edge. */
const LAYER = 700;
const CAP_LAYER = 130;
/** Metres from one spiral trough to the next, and how many arms they make. */
const TROUGH = 48_000;
const ARMS = 6;
/** Noises whose lattices carry the dunes: 390 m, 98 m and 12 m apart. */
const DUNES = [12, 14, 17] as const;

const DEG = Math.PI / 180;
const direction = ({ lat, lon }: Spot): Vec3 => [Math.cos(lat * DEG) * Math.cos(lon * DEG), Math.cos(lat * DEG) * Math.sin(lon * DEG), Math.sin(lat * DEG)];
const away = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const fract = (x: number): number => x - Math.floor(x);

/** A stretch of canyon: arid_Trough. */
interface Trough {
  readonly at: Vec3;
  readonly along: Vec3;
  readonly half: readonly [number, number];
  readonly floor: readonly [number, number];
  readonly chaos: number;
}

/** A piece of wall that came down: the bowl it left and how far it ran. */
interface Slide {
  readonly at: Vec3;
  readonly bowl: number;
  readonly run: number;
}

/** The unit direction `metres` from `from`, `turn` radians on from the way to `to`. */
function step(radius: number, from: Vec3, to: Vec3, turn: number, metres: number): Vec3 {
  const lean = from[0] * to[0] + from[1] * to[1] + from[2] * to[2];
  const u: [number, number, number] = [to[0] - lean * from[0], to[1] - lean * from[1], to[2] - lean * from[2]];
  const length = Math.hypot(...u), a = (Math.cos(turn) * metres) / radius / length, b = (Math.sin(turn) * metres) / radius / length;
  const x = from[0] + a * u[0] + b * (from[1] * u[2] - from[2] * u[1]);
  const y = from[1] + a * u[1] + b * (from[2] * u[0] - from[0] * u[2]);
  const z = from[2] + a * u[2] + b * (from[0] * u[1] - from[1] * u[0]);
  const size = Math.hypot(x, y, z);
  return [x / size, y / size, z / size];
}

function makeCanyons({ canyons }: AridLand, { radius, seed }: Body): { troughs: Trough[]; slides: Slide[] } {
  const troughs: Trough[] = [], slides: Slide[] = [];
  const add = (a: Vec3, b: Vec3, half: readonly [number, number], floor: readonly [number, number], chaos: number): void =>
    void troughs.push({ at: a, along: [b[0] - a[0], b[1] - a[1], b[2] - a[2]], half, floor, chaos });
  canyons.forEach(({ points, chaos = 0, sides = 0, slides: falls = 0 }, c) => {
    // A bend in place of each corner: every way in two, over the middle of the curve through its neighbours.
    const middle = (i: number): (typeof points)[number] => {
      const [p, q, r, s] = [points[Math.max(i - 1, 0)], points[i], points[i + 1], points[Math.min(i + 2, points.length - 1)]];
      const at = (k: number, swing: number): number => (q[k] + r[k]) / 2 + ((q[k] + r[k] - p[k] - s[k]) / 16) * swing;
      return [at(0, 1), at(1, 1), at(2, 0), at(3, 0)];
    };
    const bent = points.flatMap((p, i) => (i < points.length - 1 ? [p, middle(i)] : [p]));
    const ways = bent.slice(1).map((to, i) => ({ from: bent[i], to, a: direction({ lat: bent[i][0], lon: bent[i][1] }), b: direction({ lat: to[0], lon: to[1] }) }));
    for (const { from, to, a, b } of ways) add(a, b, [from[2], to[2]], [from[3], to[3]], chaos);
    for (let i = 0; i < sides + falls; i++) {
      const random = (k: number): number => hash(i, k, c, seed ^ 0x5ca1e) / 4294967296;
      // Spread along the canyon, not in clumps.
      const x = ((i + 0.2 + 0.6 * random(0)) / (sides + falls)) * ways.length;
      const { from, to, a, b } = ways[Math.floor(x)];
      const t = x - Math.floor(x), half = mix(from[2], to[2], t), floor = mix(from[3], to[3], t);
      const mid = step(radius, a, b, 0, away(a, b) * radius * t);
      const side = random(1) < 0.5 ? 1 : -1, turn = side * (Math.PI / 2 + 0.7 * (random(2) - 0.5));
      if (i % 3 === 0 && slides.length < falls) {
        const bowl = 9_000 + 9_000 * random(3);
        slides.push({ at: step(radius, mid, b, turn, half + 0.35 * bowl), bowl, run: Math.min(1.5 * half, 30_000 + 35_000 * random(4)) });
        continue;
      }
      // Two reaches, bent, each narrower and higher than the last.
      const long = 35_000 + 65_000 * random(3) ** 2, wide = 1_500 + 2_500 * random(4);
      const mouth = step(radius, mid, b, turn, half), bend = step(radius, mid, b, turn, half + 0.5 * long);
      const head = step(radius, bend, mouth, Math.PI + 0.9 * (random(5) - 0.5), 0.6 * long);
      add(mouth, bend, [wide, 0.6 * wide], [floor + 700, floor + 2_600], 0);
      add(bend, head, [0.6 * wide, 0], [floor + 2_600, floor + 6_500], 0);
    }
  });
  return { troughs, slides };
}

export class Arid extends Land {
  readonly own: Own;
  private readonly troughs: Trough[];
  private readonly slides: Slide[];
  private readonly low: { readonly at: Vec3; readonly east: Vec3; readonly north: Vec3 };
  private readonly rise: Vec3;
  private readonly shields: Vec3[];
  private readonly basins: Vec3[];
  private readonly ice: Vec3[];
  private readonly dunes: Vec3[];
  private readonly shades: Vec3[];
  private readonly n = new Float64Array(NEAR);
  override readonly crowd = CROWD;
  override readonly depth = DEPTH;
  // Boulders lie over them.
  override readonly mound = 0.62;
  // Rims and cliffs are sharp.
  override readonly hold = 30;

  constructor(body: Body, private readonly data: AridLand) {
    super(body);
    ({ troughs: this.troughs, slides: this.slides } = makeCanyons(data, body));
    const lat = data.low.lat * DEG, lon = data.low.lon * DEG;
    this.low = {
      at: direction(data.low), east: [-Math.sin(lon), Math.cos(lon), 0],
      north: [-Math.sin(lat) * Math.cos(lon), -Math.sin(lat) * Math.sin(lon), Math.cos(lat)],
    };
    this.rise = direction(data.rise);
    this.shields = data.shields.map(direction);
    this.basins = data.basins.map(direction);
    this.ice = data.caps.map(({ ice }) => direction(ice));
    this.dunes = data.dunes.map(direction);
    this.shades = data.shades.map(direction);
    const counts = { TROUGHS: this.troughs.length, SLIDES: this.slides.length, SHIELDS: this.shields.length, BASINS: this.basins.length, DUNES: this.dunes.length, SHADES: this.shades.length };
    this.own = {
      shader: Object.entries({ ...counts, SEED: `${body.seed}u`, NEAR, LAYER: `${LAYER}.0`, CAP_LAYER: `${CAP_LAYER}.0`, TROUGH: `${TROUGH}.0`, ARMS: `${ARMS}.0` })
        .map(([name, value]) => `const arid_${name} = ${value};\n`)
        .concat(Object.entries(data.colours).map(([name, colour]) => `const arid_${name} = vec3f(${colour.join(", ")});\n`)).join("") + shader,
      words: 4 * (4 + 2 + 2 * 4 + 3 * counts.TROUGHS + 2 * counts.SLIDES + 3 * counts.SHIELDS + 2 * counts.BASINS + counts.DUNES + 2 * counts.SHADES),
    };
  }

  protected writeOwn(c: Vec3, f32: Float32Array, at: number): void {
    const { data } = this;
    const put = (...v: number[]): void => {
      f32.set(v, at);
      at += 4;
    };
    const relative = (v: Vec3): [number, number, number] => [v[0] - c[0], v[1] - c[1], v[2] - c[2]];
    put(...this.low.at, data.high);
    put(...this.low.east, 1 / data.low.long);
    put(...this.low.north, 1 / data.low.short);
    put(data.low.height, 0, 0, 0);
    put(...relative(this.rise), data.rise.radius);
    put(data.rise.height, 0, 0, 0);
    data.caps.forEach((cap, i) => {
      // Polar coordinates about the tile's centre, whose own part is worked out here.
      const out = Math.hypot(c[0], c[1]), x = out > 0 ? c[0] / out : 1, y = out > 0 ? c[1] / out : 0;
      put(x, y, out, fract((out * this.body.radius) / TROUGH - ((i === 0 ? 1 : -1) * ARMS * Math.atan2(y, x)) / (2 * Math.PI)));
      put(cap.radius, cap.height, cap.base, cap.troughs);
      put(...relative(this.ice[i]), cap.ice.radius);
      put(i === 0 ? 1 : -1, 0, 0, 0);
    });
    for (const t of this.troughs) {
      put(...relative(t.at), t.chaos);
      put(...t.along, 1 / (t.along[0] ** 2 + t.along[1] ** 2 + t.along[2] ** 2));
      put(...t.half, ...t.floor);
    }
    for (const s of this.slides) {
      put(...relative(s.at), s.bowl);
      put(s.run, 0, 0, 0);
    }
    data.shields.forEach((s, i) => {
      const { lat, lon } = s;
      put(...relative(this.shields[i]), s.radius);
      put(s.rise - s.scarp, s.scarp, s.caldera, s.pit);
      // A tangent, for the angle about it.
      put(-Math.sin(lon * DEG), Math.cos(lon * DEG), 0, lat * DEG);
    });
    data.basins.forEach((b, i) => {
      put(...relative(this.basins[i]), b.radius);
      put(b.depth, 0, 0, 0);
    });
    data.dunes.forEach((d, i) => put(...relative(this.dunes[i]), d.radius));
    data.shades.forEach((s, i) => {
      put(...relative(this.shades[i]), s.radius);
      put(s.amount, 0, 0, 0);
    });
  }

  /** Wind and sand have worn the small craters away, and ice and dunes lie over them. */
  protected kept(radius: number, age: number): number {
    return clamp01((age - 0.92 * (1 - clamp01(Math.log2(radius / 40) / 7))) * 8) * (1 - Math.max(this.icy, this.sandy) * (1 - smoothstep(400, 3000, radius)));
  }

  /** arid_steps: a slope of `rise` metres in layers, seen from a slope with samples `spacing` apart. */
  private steps(rise: number, layer: number, share: number): number {
    const at = rise / layer;
    return mix(rise, layer * (Math.floor(at) + smoothstep(0.3, 0.9, fract(at))), share);
  }

  protected start(dir: Vec3, px: number, py: number, pz: number, spacing: number): void {
    const { data, n, early: e, state, body: { radius: R } } = this;
    for (let i = 0; i < NEAR; i++) {
      const w = i < EARLY ? 1 : this.weight(i, spacing);
      n[i] = i < EARLY ? e[i] : w > 0 ? w * this.noise(i, px, py, pz) : 0;
    }

    // Highlands, and the ellipse of the lowlands.
    const { at, east, north } = this.low;
    const lx = dir[0] * east[0] + dir[1] * east[1], ly = dir[0] * north[0] + dir[1] * north[1] + dir[2] * north[2];
    const lz = dir[0] * at[0] + dir[1] * at[1] + dir[2] * at[2];
    const across = Math.hypot(lx, ly);
    const reach = Math.atan2(across, lz) * Math.hypot(lx / data.low.long, ly / data.low.short) / Math.max(across, 1e-6);
    const low = 1 - smoothstep(0.95, 1.05, reach + 0.05 * n[2] + 0.035 * n[3] + 0.022 * n[4] + 0.014 * n[5] + 0.008 * n[6] + 0.005 * n[7]);
    let h = mix(data.high + 700 * n[0] + 600 * n[1] + 450 * n[2] + 280 * n[3], data.low.height + 250 * n[1] + 130 * n[2] + 70 * n[3], low);
    // Stones lie in fields, with bare dust between.
    let smooth = low, rough = 1, stony = 0.12 + 0.75 * smoothstep(-0.12, 0.3, n[10] + 0.7 * n[12]);
    let dark = 0.4 + 0.3 * n[1] + 0.3 * n[2] + 0.35 * n[3] + 0.3 * n[4] + 0.25 * n[5] + 0.2 * n[6] + 0.12 * n[7];

    const swell = 1 - smoothstep(0, 1, (away(dir, this.rise) * R) / data.rise.radius * (1 + 0.12 * n[1] + 0.08 * n[2]));
    h += data.rise.height * swell;
    const lava = smoothstep(0.08, 0.35, swell);
    smooth = Math.max(smooth, lava);
    let erased = Math.max(0.93 * low, 0.97 * lava);

    this.basins.forEach((b, i) => {
      const { radius, depth } = data.basins[i];
      const d = (away(dir, b) * R) / radius * (1 + 0.16 * n[2] + 0.1 * n[3] + 0.06 * n[4] + 0.03 * n[5]);
      if (d >= 1.8) return;
      const ring = (d - 1.12) / 0.2;
      const floor = 1 - smoothstep(0.5, 1.12, d);
      h += depth * (0.14 * Math.exp(-ring * ring) * clamp01((1.8 - d) * 2) - floor);
      smooth = Math.max(smooth, floor);
      erased = Math.max(erased, 0.92 * floor);
    });

    // Shield volcanoes, with a cliff round the foot of the greatest and pits at the top.
    this.shields.forEach((s, i) => {
      const { lat, lon, radius, scarp, caldera, pit, rise } = data.shields[i];
      const distance = away(dir, s) * R;
      if (distance >= 1.25 * radius) return;
      const x = distance / radius * (1 + 0.05 * n[4] + 0.035 * n[5] + 0.022 * n[6]
        + 0.022 * Math.abs(n[7]) + 0.014 * Math.abs(n[8]) + 0.007 * Math.abs(n[9]) + 0.003 * Math.abs(n[10]) - 0.01);
      const edge = 1 - smoothstep(0.975, 1.012, x);
      const fx = dir[0] - s[0], fy = dir[1] - s[1], fz = dir[2] - s[2];
      const te = -fx * Math.sin(lon * DEG) + fy * Math.cos(lon * DEG);
      const tn = (fz * Math.cos(lat * DEG) - (fx * Math.cos(lon * DEG) + fy * Math.sin(lon * DEG)) * Math.sin(lat * DEG));
      const turn = Math.atan2(tn, te) / (2 * Math.PI) + 0.5;
      // Lava ran down it in long narrow flows.
      let flows = 0;
      for (let k = 0; k < 2; k++) {
        const count = k === 1 ? 331 : 89;
        const place = turn * count + (k === 1 ? 2.2 : 1.4) * n[5] + 0.7 * n[6];
        const cell = Math.floor(place), t = smoothstep(0, 1, place - cell);
        const a = hash((cell + count) % count, i, k, 0x4c415641), b = hash((cell + 1 + count) % count, i, k, 0x4c415641);
        flows += (k === 1 ? 0.4 : 0.6) * (mix(a & 1023, b & 1023, t) / 511.5 - 1) * clamp01((distance * 6.2832) / count / (3 * Math.max(spacing, 0.001)) - 1);
      }
      flows *= smoothstep(0.08, 0.3, x) * edge;
      const top = h + rise;
      const flank = Math.max(0, 1 - x ** 1.4);
      const foot = scarp > 0 ? this.steps(scarp * edge, LAYER, 0.25 * this.weight(9, spacing)) : 0;
      h += foot + (rise - scarp) * flank + 220 * flows;
      for (let k = 0; k < 3; k++) {
        const roll = hash(k, i, 5, this.body.seed);
        const out = k === 0 ? 0 : 0.55 * caldera, size = caldera * (k === 0 ? 0.85 : 0.35 + 0.25 * ((roll & 1023) / 1023));
        const angle = ((roll >>> 10) & 1023) / 163;
        const d = Math.hypot(te * R - out * Math.cos(angle), tn * R - out * Math.sin(angle)) / size * (1 + 0.1 * n[6] + 0.07 * n[7] + 0.05 * n[8] + 0.03 * n[9]);
        const floor = top - pit * (k === 0 ? 0.7 : 0.85 + 0.15 * k * ((roll >>> 20) & 1023) / 1023);
        h = Math.min(h, mix(h, floor, 1 - smoothstep(0.86, 1, d)));
      }
      smooth = Math.max(smooth, edge);
      erased = Math.max(erased, 1.1 * edge);
      dark += (0.7 + 0.45 * flows - 0.3 * x - dark) * 0.85 * (scarp > 0 ? edge : smoothstep(0, 0.6, 1 - x));
    });

    // The caps: domes of layers, cut by troughs that wind out from the pole.
    let ice = 0, dust = 0;
    const cap = dir[2] > 0 ? 0 : 1;
    const { radius, height, base, troughs, ice: iceAt } = data.caps[cap];
    const out = Math.hypot(dir[0], dir[1]) * R;
    if (out < 1.4 * radius) {
      const ragged = 0.09 * n[2] + 0.07 * n[3] + 0.05 * n[4] + 0.03 * n[5] + 0.016 * n[6] + 0.008 * n[7] + 0.004 * n[8];
      const u = (out / radius) * (1 + ragged);
      const under = 1 - smoothstep(1, 1.25, u);
      h = mix(h, base + 0.12 * (h - base), under);
      smooth = Math.max(smooth, under);
      const inner = clamp01(1 - u);
      const layers = this.weight(9, spacing);
      const thick = this.steps(height * (0.36 * smoothstep(0, 13_000 / radius, inner) + 0.64 * inner * (1 + u)), CAP_LAYER, 0.55 * layers * (1 - smoothstep(0.02, 0.06, inner)));
      const winding = fract(out / TROUGH - ((cap === 0 ? 1 : -1) * ARMS * Math.atan2(dir[1], dir[0])) / (2 * Math.PI) + 0.5 * n[2] + 0.45 * n[3] + 0.22 * n[4] + 0.07 * n[5]);
      const cut = smoothstep(0.02, 0.15, winding) * (1 - smoothstep(0.15, 0.42, winding));
      const deep = smoothstep(50_000, 130_000, out) * clamp01(0.75 + 1.1 * n[4] + 0.6 * n[3]) * smoothstep(0.01, 0.06, inner);
      h += thick - troughs * cut * deep;
      const dome = smoothstep(0, 0.004, inner);
      const wide = (away(dir, this.ice[cap]) * R) / iceAt.radius * (1 + ragged) + 0.05 * n[6] + 0.05 * n[7] + 0.05 * n[8] + 0.03 * n[9];
      ice = 1 - smoothstep(0.985, 1.005, wide);
      // The wall towards the equator shows its layers; the ice thins to its edge.
      dust = clamp01(0.95 * deep * smoothstep(0.01, 0.06, winding) * (1 - smoothstep(0.13, 0.2, winding)) + 0.85 * smoothstep(0.8, 1, wide) + 0.25 * n[4] + 0.15 * n[5] - 0.05);
      // The warm south side of its ice is eaten into flat-floored pits.
      if (cap === 1) h -= 9 * ice * smoothstep(0.12, 0.2, n[13]);
      erased = Math.max(erased, 1.2 * (1 - smoothstep(0.98, 1.1, u)));
      stony *= 1 - Math.max(0.9 * dome, ice);
      rough *= 1 - 0.85 * ice;
      dark = mix(dark, 0.25, dome);
    }

    // Canyons: walls that rise from the edge of the nearest floor, whose height goes over from one stretch to the next.
    const spurs = 26_000 * n[4] + 17_000 * n[5] - 9000 * Math.abs(n[6]) - 6000 * Math.abs(n[7]) - 3200 * Math.abs(n[8]) - 1600 * Math.abs(n[9]) - 700 * Math.abs(n[10]) - 300 * Math.abs(n[11]) + 4500;
    // They wind: the ground is looked up some way aside.
    const wx = (8000 * n[4] + 3500 * n[6]) / R, wy = (8000 * n[5] - 2200 * n[7]) / R, wz = (7000 * n[5] - 5000 * n[4] + 1500 * n[8]) / R;
    let up = Infinity, inside = 0, blocks = 0, level = 0, shares = 0;
    for (const t of this.troughs) {
      const fx = dir[0] - t.at[0] + wx, fy = dir[1] - t.at[1] + wy, fz = dir[2] - t.at[2] + wz;
      const along = clamp01((fx * t.along[0] + fy * t.along[1] + fz * t.along[2]) / (t.along[0] ** 2 + t.along[1] ** 2 + t.along[2] ** 2));
      const x = fx - along * t.along[0], y = fy - along * t.along[1], z = fz - along * t.along[2];
      const half = mix(t.half[0], t.half[1], along);
      const radial = x * dir[0] + y * dir[1] + z * dir[2];
      // On the far side of the world.
      if (radial > 0.1) continue;
      const beyond = Math.sqrt(Math.max(x * x + y * y + z * z - radial * radial, 0)) * R - half + spurs * Math.min(1, 0.3 + half / 30_000);
      if (beyond > 40_000) continue;
      up = Math.min(up, Math.max(beyond, 0));
      const share = Math.exp(-Math.max(beyond, -half) / 12_000) - 0.0357;
      level += share * mix(t.floor[0], t.floor[1], along);
      shares += share;
      const floor = 1 - smoothstep(-3000, 1500, beyond);
      inside = Math.max(inside, floor);
      blocks = Math.max(blocks, t.chaos * floor);
    }
    let fallen = 0;
    this.slides.forEach((s, i) => {
      const distance = away(dir, s.at) * R;
      if (distance > 2 * s.run) return;
      up = Math.min(up, Math.max(distance - s.bowl + 0.35 * spurs, 0));
      const f = (distance / s.run) * (1 + 0.3 * n[5] + 0.25 * n[6] + 0.12 * n[7]);
      fallen = Math.max(fallen, clamp01((1 - f) * 22) * (450 + 500 * clamp01(1 - f)) * (1 + 0.5 * n[7] + 0.5 * n[8] + 0.4 * n[9]));
    });
    const wall = shares > 0 ? level / shares + up * (0.3 + 0.34 * clamp01(up / 9000)) : Infinity;
    if (wall < h) {
      const slope = clamp01((h - wall) / 300);
      const layers = 0.3 * this.weight(9, spacing) * (1 - inside) * clamp01((h - wall) / LAYER);
      const floor = 90 * n[7] + 60 * n[8] + 30 * n[9] + 1500 * blocks * smoothstep(-0.02, 0.2, n[7] + 0.5 * n[8] + 0.15 * n[9]);
      h = Math.min(h, this.steps(wall, LAYER, layers) + inside * slope * (floor + fallen));
      smooth = Math.max(smooth, slope);
      erased = Math.max(erased, 1.08 * slope);
      ice *= 1 - slope;
      dust *= 1 - slope;
      dark = mix(dark, 0.95 + 0.6 * n[4] + 0.4 * n[6], inside * slope);
    }

    // Dunes, in rows across the wind: a long back and a short steep face.
    let sand = 0;
    this.dunes.forEach((d, i) => {
      const x = (away(dir, d) * R) / data.dunes[i].radius + 0.35 * n[4] + 0.3 * n[5] + 0.2 * n[6] + 0.12 * n[7];
      sand = Math.max(sand, 1 - smoothstep(0.78, 0.95, x));
    });
    sand *= 1 - smoothstep(0, 0.6, ice);
    if (sand > 0) {
      const polar = Math.abs(dir[2]) > 0.75;
      const row = (k: number, bend: number): number => fract((polar ? this.lattice(DUNES[k], 0, px) : this.lattice(DUNES[k], 2, pz)) + bend);
      const crest = (t: number): number => (t < 0.7 ? 0.5 - 0.5 * Math.cos((Math.PI * t) / 0.7) : 0.5 + 0.5 * Math.cos((Math.PI * (t - 0.7)) / 0.3));
      const big = clamp01(0.62 + 1.1 * n[11] + 0.5 * n[9]);
      h += sand * (this.weight(DUNES[0] + 1, spacing) * 42 * big * crest(row(0, 0.9 * n[10] + 0.35 * n[11]))
        + this.weight(DUNES[1] + 1, spacing) * 4.5 * crest(row(1, 1.2 * n[12] + 0.5 * n[13]))
        + this.weight(DUNES[2] + 1, spacing) * 0.16 * crest(row(2, 2 * n[14])));
      stony *= 1 - sand;
      rough *= 1 - 0.85 * sand;
    }

    this.shades.forEach((s, i) => {
      const { radius, amount } = data.shades[i];
      const x = (away(dir, s) * R) / radius + 0.5 * n[2] + 0.5 * n[3] + 0.35 * n[4] + 0.25 * n[5] + 0.15 * n[6];
      dark += amount * (1 - smoothstep(0.2, 1.1, x)) * (1 - ice);
    });

    state.height = h;
    state.tone = 0.06 * n[4] + 0.06 * n[5] + 0.05 * n[6] + 0.05 * n[7];
    state.erased = erased;
    state.bright = 0;
    // On ice, the dust that veils it.
    state.rays = mix(smoothstep(0.05, 0.95, dark), dust, clamp01(ice));
    state.smooth = smooth;
    state.base = ice;
    state.rough = rough;
    state.stony = stony;
    this.icy = ice;
    this.sandy = sand;
  }

  protected tint(_dir: Vec3, _px: number, _py: number, _pz: number, out: [number, number, number]): void {
    const { tone, bright, rays, base: ice } = this.state;
    const { dust, dark, rock, sand, frost, veil } = this.data.colours;
    for (let i = 0; i < 3; i++) {
      const ground = mix(mix(mix(dust[i], dark[i], rays) * (1 + tone), rock[i], 0.6 * bright), sand[i], 0.85 * this.sandy);
      out[i] = mix(ground, mix(frost[i], veil[i], rays) * (1 + 0.15 * tone), ice);
    }
  }
}
