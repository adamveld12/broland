/**
 * The sea at a place: a wind sea grown by the last two days of wind over the
 * open water upwind, and swell from the lows of the last four days. It is a
 * function of place, weather time, seed and the controls alone.
 */
import { gravityOf, type Body } from "../bodies/body.ts";
import type { HeightField, Vec3 } from "../contracts.ts";
import type { Weather } from "../weather/index.ts";
import { LOWS, STATE, SYSTEMS } from "../weather/systems.ts";
import type { Wind } from "../wind/index.ts";
import { smoothstep } from "../planet/biomes.ts";
import { bands, type Bands } from "./spectrum.ts";

export interface WaveTrain {
  /** Significant height, metres. */
  readonly height: number;
  /** Peak period, seconds. */
  readonly period: number;
  /** Unit vector in surface axes towards which the waves travel. */
  readonly direction: Vec3;
}

export interface Swell extends WaveTrain {
  /** Metres to the storm that sent it, and seconds it has travelled. */
  readonly distance: number;
  readonly travel: number;
  /** Index of the storm in the weather's systems; -1 for a sea left by a wind that turned. */
  readonly storm: number;
}

export interface SeaState {
  /** Wind speed given to the wind sea's spectrum, m/s at 10 m. */
  readonly windSpeed: number;
  /** Inverse wave age given to it: 0.84 fully grown, up to 5 for a very young sea. */
  readonly waveAge: number;
  /** Metres of open water upwind. */
  readonly fetch: number;
  /** Significant height of the whole sea, metres. */
  readonly significantHeight: number;
  /** Period (s) and direction of travel (unit, surface axes) of its highest train. */
  readonly peakPeriod: number;
  readonly direction: Vec3;
  readonly windSea: WaveTrain;
  /** At most three, highest first. */
  readonly swells: readonly Swell[];
}

export type SeaWeather = Pick<Weather, "settings" | "season" | "time" | "driftAt" | "systems">;

export interface Sea {
  readonly state: SeaState;
  /** The wind sea's variances. */
  readonly bands: Bands;
  /** Of the long waves in its spectrum, which keeps the height of a sea made shorter. */
  readonly gain: number;
  /** m/s of the wind under which a fully grown sea would break as much as this one does. */
  readonly breaking: number;
}

export const TRAINS = 3;
const HOUR = 3600;
/** Nondimensional fetch gF/U² at which a sea is fully grown: its inverse wave age is 0.84. */
const FULL = 17_890;
/** Above this wind at 10 m, m/s, a sea stops short of fully grown: strong winds seldom last long enough. */
const FULL_WIND = 10;
/** By how much a storm's waves are shorter than the spectrum has them, and the winds over which that comes in. */
const SHORTER = 1.45;
const SHORTER_WINDS = [10, 20] as const;
/** Height over length past which no sea is shortened: about the steepest that storms were measured to have. */
const STEEPEST = 0.05;
/**
 * A wind sea is never less than what a breeze of this speed, m/s at 10 m, raises over this much
 * water, m: about 9 cm high and 1.25 s. In calm air the formulas give waves of a hand's breadth,
 * which leaves a mirror by which no height can be judged.
 */
const LEAST_WIND = 4;
const LEAST_FETCH = 2000;
/** Metres of open water upwind taken for a lake, and how far from the camera one counts as at hand. */
const LAKE_FETCH = 2000;
const LAKE_NEAR = 200;
const FETCH_LIMIT = 1_000_000;
/** Far ends of the stretches of the upwind ray, metres: short near the place, where the wind changes the sea most. */
const STRETCHES = [20_000, 50_000, 100_000, 175_000, 275_000, 425_000, 650_000, FETCH_LIMIT];
/** Hours between looks back at the local wind, and how many. */
const STEP = 3;
const STEPS = 16;
/** Hours between looks back at the lows, and how many. */
const SWELL_STEP = 6;
const SWELL_STEPS = 16;

/** JONSWAP: nondimensional fetch after `seconds` of a wind `u`. */
const grown = (gravity: number, u: number, seconds: number) => Math.pow((gravity * seconds) / (68.8 * u), 1.5);
const periodOf = (gravity: number, x: number, u: number) => (0.286 * Math.cbrt(x) * u) / gravity;
const heightOf = (gravity: number, x: number, u: number) => (0.0016 * Math.sqrt(x) * u * u) / gravity;

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The least wind sea of a body: its inverse wave age and variances. */
export function leastSea(body: Body): { readonly age: number; readonly bands: Bands } {
  const G = gravityOf(body);
  const age = (2 * Math.PI * LEAST_WIND) / (G * periodOf(G, (G * LEAST_FETCH) / LEAST_WIND ** 2, LEAST_WIND));
  return { age, bands: bands(body, LEAST_WIND, age) };
}

/** Unit vector along the ground at `from` towards `to`, both unit directions. */
function bearing(from: Vec3, to: Vec3): Vec3 {
  const c = dot(from, to);
  const x = to[0] - from[0] * c, y = to[1] - from[1] * c, z = to[2] - from[2] * c;
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

/** The unit direction `metres` from `from` along the unit tangent `t`. */
function along(radius: number, from: Vec3, t: Vec3, metres: number): Vec3 {
  const c = Math.cos(metres / radius), s = Math.sin(metres / radius);
  return [from[0] * c + t[0] * s, from[1] * c + t[1] * s, from[2] * c + t[2] * s];
}

/** Open water from `dir` towards `upwind`, metres. Land within 5 km of a camera ashore is stepped over. */
function openWater(radius: number, field: HeightField, dir: Vec3, upwind: Vec3): number {
  let last = 0;
  let wet = false;
  for (let d = 500; d < FETCH_LIMIT; d = d * 1.25 + 500) {
    if (field.heightAt(along(radius, dir, upwind, d)) > 0) {
      if (wet || d > 5000) return Math.max(500, (last + d) / 2);
    } else wet = true;
    last = d;
  }
  return FETCH_LIMIT;
}

/**
 * The camera is over a lake or river, or beside one and away from the sea: the one sea is then
 * that lake's. The rays of `openWater` know only the sea, and would find it behind a hill.
 */
function atLake(radius: number, field: HeightField, dir: Vec3): boolean {
  const east = bearing(dir, [-dir[1], dir[0], 0]);
  const north: Vec3 = [
    dir[1] * east[2] - dir[2] * east[1],
    dir[2] * east[0] - dir[0] * east[2],
    dir[0] * east[1] - dir[1] * east[0],
  ];
  let found = false;
  for (let i = -1; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const at = i < 0 ? dir : along(radius, dir, [0, 1, 2].map((k) => east[k] * Math.cos(a) + north[k] * Math.sin(a)) as unknown as Vec3, LAKE_NEAR);
    const ground = field.heightAt(at);
    if ((field.waterAt?.(at) ?? -Infinity) > Math.max(ground, 0)) {
      if (i < 0) return true;
      found = true;
    } else if (ground <= 0) return false;
  }
  return found;
}

/** Computes the sea at unit direction `dir`, yielding between pieces of about a millisecond or less. */
export function* seaAt(body: Body, dir: Vec3, wind: Wind, weather: SeaWeather, field: HeightField): Generator<undefined, Sea> {
  const G = gravityOf(body), R = body.radius;
  const time = weather.time;
  const v: [number, number, number] = [0, 0, 0];
  /** Speed and unit direction of the smooth wind over open sea. */
  const windAt = (at: Vec3, secondsAgo: number): { speed: number; to: Vec3 } => {
    wind.at(at, 10, { secondsAgo, gusts: false, terrain: false }, v);
    const up = dot(v, at);
    const x = v[0] - up * at[0], y = v[1] - up * at[1], z = v[2] - up * at[2];
    const speed = Math.hypot(x, y, z);
    return { speed, to: speed > 1e-6 ? [x / speed, y / speed, z / speed] : bearing(at, [0, 0, 1]) };
  };

  const now = windAt(dir, 0);
  const lake = atLake(R, field, dir);
  yield;
  let fetch = LAKE_FETCH;
  if (!lake) {
    const upwind: Vec3 = [-now.to[0], -now.to[1], -now.to[2]];
    const side: Vec3 = [
      dir[1] * upwind[2] - dir[2] * upwind[1],
      dir[2] * upwind[0] - dir[0] * upwind[2],
      dir[0] * upwind[1] - dir[1] * upwind[0],
    ];
    const open: number[] = [];
    for (const turn of [-0.35, 0, 0.35]) {
      const c = Math.cos(turn), s = Math.sin(turn);
      open.push(openWater(R, field, dir, [upwind[0] * c + side[0] * s, upwind[1] * c + side[1] * s, upwind[2] * c + side[2] * s]));
      yield;
    }
    // The fetch ends where the wind that raises this sea ends: each stretch of open water
    // counts by how much its wind blows towards the place, compared with the wind here.
    fetch = 0;
    let start = 0;
    for (const end of STRETCHES) {
      let water = 0;
      for (const reach of open) water += Math.max(0, Math.min(reach, end) - start) / open.length;
      if (water > 0) {
        const point = along(R, dir, upwind, (start + end) / 2);
        const look = windAt(point, 0);
        const helps = (Math.max(0, dot(look.to, bearing(point, dir))) * look.speed) / Math.max(now.speed, 0.5);
        fetch += water * Math.min(1, helps * helps);
      }
      start = end;
    }
    fetch = Math.max(500, fetch);
  }
  yield;

  // The local sea, hour by hour: it grows with the time the wind has blown, up to the fetch.
  let period = 0, speed = 0.5;
  let to = now.to;
  let left: Swell | null = null;
  for (let k = STEPS - 1; k >= 0; k--) {
    // The middle of each step.
    const look = windAt(dir, (k + 0.5) * STEP * HOUR);
    const u = Math.max(look.speed, 0.5);
    const turn = dot(to, look.to);
    if (period > 0 && turn < 0.7) {
      // The wind has turned away: the old sea runs on as swell.
      const x = Math.pow((G * period) / (0.286 * speed), 3);
      left = { height: heightOf(G, x, speed) * (1 - Math.max(0, turn)), period, direction: to, distance: 0, travel: (k + 0.5) * STEP * HOUR, storm: -1 };
      period *= Math.max(0, turn);
      speed = u;
    }
    to = look.to;
    const limit = Math.min((G * fetch) / (u * u), FULL * Math.min(1, FULL_WIND / u));
    const before = 68.8 * (u / G) * Math.pow(Math.pow((G * period) / (0.286 * u), 3), 2 / 3);
    const x = Math.min(grown(G, u, before + STEP * HOUR), limit);
    // A sea outlasts its wind for a while.
    period = Math.max(periodOf(G, x, u), period * Math.exp(-STEP / 18));
    speed = Math.max(u, speed * Math.exp(-STEP / 9));
  }
  const grownAge = Math.min(5, Math.max(0.84, (2 * Math.PI * speed) / (G * period)));
  const usual = bands(body, speed, grownAge);
  const height = 4 * Math.sqrt(usual.height);
  // The same height on shorter waves: they are as tall, and steeper.
  const steep = (height * G * grownAge ** 2) / (2 * Math.PI * speed ** 2);
  const shorter = Math.max(1, Math.min(1 + (SHORTER - 1) * smoothstep(...SHORTER_WINDS, speed), STEEPEST / steep));
  const age = grownAge * Math.sqrt(shorter);
  // By the height that comes out of the spectrum, so that a higher sea is left as it is.
  const least = leastSea(body);
  const calm = usual.height < least.bands.height;
  const windSpeed = calm ? LEAST_WIND : speed;
  const waveAge = calm ? least.age : age;
  const gain = calm ? 1 : usual.height / bands(body, speed, age).height;
  const local = calm ? least.bands : bands(body, speed, age, gain);
  const windSea: WaveTrain = {
    height: calm ? 4 * Math.sqrt(local.height) : height,
    period: (2 * Math.PI * windSpeed) / (G * waveAge),
    direction: to,
  };
  // Whitecaps go with the wind's friction squared times the waves' period (Zhao and Toba 2001),
  // so the small waves near a coast that the wind blows off break less. The coverage in
  // surface.wgsl goes with the power 3.41 of this.
  const breaking = speed * (0.84 / grownAge) ** (1.09 / 3.41);
  yield;

  const { seed, temperature, wind: strength } = weather.settings;
  const states = new Float64Array(SYSTEMS * STATE);
  const best: (Swell | null)[] = new Array(LOWS).fill(null);
  const centres: Vec3[] = [];
  const radii: number[] = [];
  // No swell of the ocean runs on a lake.
  for (let step = 1; step <= SWELL_STEPS && strength > 0 && !lake; step++) {
    const age = step * SWELL_STEP * HOUR;
    weather.systems.state(states, seed, weather.driftAt(time - age), temperature, weather.season);
    // Copied first, as looking up the wind may move the systems to another time.
    const lows = states.slice(0, LOWS * STATE);
    for (let i = 0; i < LOWS; i++) {
      const at = i * STATE;
      const power = lows[at + 4];
      if (power < 0.5) continue;
      const centre: Vec3 = [lows[at], lows[at + 1], lows[at + 2]];
      const size = lows[at + 3] * R;
      const angle = Math.acos(Math.max(-1, Math.min(1, dot(dir, centre))));
      // Inside the storm its waves are the wind sea.
      if (angle * R < size) continue;
      const distance = angle * R - 0.5 * size;
      // The arrival time of a typical period rules out most before the wind is looked up.
      const arrives = (t: number) => Math.exp(-(((age - distance / ((G * t) / (4 * Math.PI))) / (18 * HOUR)) ** 2));
      if (Math.max(arrives(9), arrives(12), arrives(16)) < 0.05) continue;
      const east = bearing(centre, [-centre[1], centre[0], 0]);
      const north: Vec3 = [
        centre[1] * east[2] - centre[2] * east[1],
        centre[2] * east[0] - centre[0] * east[2],
        centre[0] * east[1] - centre[1] * east[0],
      ];
      // The wind on the ring where it is strongest, counting what blows this way most.
      let u = 0;
      for (let k = 0; k < 4; k++) {
        const a = (k * Math.PI) / 2;
        const out: Vec3 = [
          east[0] * Math.cos(a) + north[0] * Math.sin(a),
          east[1] * Math.cos(a) + north[1] * Math.sin(a),
          east[2] * Math.cos(a) + north[2] * Math.sin(a),
        ];
        const point = along(R, centre, out, 0.6 * size);
        const look = windAt(point, age);
        u = Math.max(u, look.speed * Math.sqrt(Math.max(0.25, dot(look.to, bearing(point, dir)))));
      }
      if (u < 8) continue;
      const x = Math.min((G * 2 * size) / (u * u), grown(G, u, 24 * HOUR), FULL);
      // Swell is longer than the sea that made it.
      const t = 1.2 * periodOf(G, x, u);
      // Spreading from a source of the storm's size, and a slow loss on the way.
      const height = heightOf(G, x, u) * Math.sqrt(size / (size + distance)) * Math.exp(-distance / 15_000_000) * arrives(t);
      if (height < 0.15 || height <= (best[i]?.height ?? 0)) continue;
      const towards = bearing(dir, centre);
      best[i] = { height, period: t, direction: [-towards[0], -towards[1], -towards[2]], distance, travel: age, storm: i };
      centres[i] = centre;
      radii[i] = size;
    }
    yield;
  }

  const swells: Swell[] = [];
  const candidates = best.filter((s): s is Swell => s !== null).sort((a, b) => b.height - a.height);
  for (const swell of candidates) {
    if (swells.length === TRAINS) break;
    const centre = centres[swell.storm];
    const towards = bearing(dir, centre);
    const reach = R * Math.acos(Math.max(-1, Math.min(1, dot(dir, centre)))) - radii[swell.storm];
    // Land on the great circle to the storm shades the place: one sample of it in part.
    let land = 0;
    for (let k = 0; k < 24 && land < 2; k++) {
      const d = 2000 + (reach - 2000) * (k / 24) ** 1.5;
      if (d > 0 && field.heightAt(along(R, dir, towards, d)) > 0 && (k > 2 || field.heightAt(dir) <= 0)) land++;
    }
    if (land < 2) swells.push({ ...swell, height: swell.height * (land ? 0.4 : 1) });
    yield;
  }
  if (left) {
    const height = left.height * Math.exp(-left.travel / (24 * HOUR)) * Math.min(1, fetch / 100_000);
    if (height > 0.15) swells.push({ ...left, height });
    swells.sort((a, b) => b.height - a.height);
    swells.length = Math.min(swells.length, TRAINS);
  }

  const highest = swells[0] && swells[0].height > windSea.height ? swells[0] : windSea;
  return {
    bands: local,
    gain,
    breaking,
    state: {
      windSpeed,
      waveAge,
      fetch,
      significantHeight: Math.hypot(windSea.height, ...swells.map((s) => s.height)),
      peakPeriod: highest.period,
      direction: highest.direction,
      windSea,
      swells,
    },
  };
}
