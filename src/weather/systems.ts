/**
 * The centres of pressure: lows, highs and tropical clusters that move, and seats
 * that stay over the large land areas. Each is a function of the weather time,
 * the seed and the season alone, so any moment can be computed directly: a moving
 * slot holds one system after another, each born where its kind belongs, carried
 * by the wind of its latitude, winding up and fading over a few days.
 */
import type { Body } from "../bodies/body.ts";
import type { Vec3 } from "../contracts.ts";
import { smoothstep } from "../planet/biomes.ts";
import { CpuHeightField } from "../planet/terrain.ts";
import { contrastAt, seaTemperature, seasonAt, type Season } from "./heat.ts";

/**
 * The belts of east wind that the weather map and the wind share: the trades',
 * then what the westerlies and after them the polar easterlies add, m/s, and the
 * latitudes over which each of those two comes in, degrees.
 */
export const BELT_SPEEDS = [-6, 17, -14] as const;
export const BELT_EDGES = [20, 42, 62, 75] as const;
/** The same for WGSL: fills `${BELTS}`, `${WEST}` and `${POLAR}`. */
export function withBelts(code: string): string {
  const list = (numbers: readonly number[]) => numbers.map((n) => n.toFixed(1)).join(", ");
  return code.replace("${BELTS}", list(BELT_SPEEDS))
    .replace("${WEST}", list(BELT_EDGES.slice(0, 2)))
    .replace("${POLAR}", list(BELT_EDGES.slice(2)));
}

/** Lows of the mid-latitudes, half in each hemisphere, then highs, tropical clusters, and centres that stay over land and sea. */
export const LOWS = 24;
export const HIGHS = 12;
export const TROPICS = 12;
export const SEATS = 12;
export const SYSTEMS = LOWS + HIGHS + TROPICS + SEATS;
/**
 * Numbers of one system in `Systems.state`: centre x y z, radius in planet
 * radii, strength of its cloud, twist, phase, kind (the hemisphere's sign, times
 * 2 for a tropical cluster, 3 for a high and 4 for one that stays), its travel
 * east and north in metres a second of weather time at normal wind, and its
 * depth in hPa, negative for a low.
 */
export const STATE = 11;
/** Generations of a slot whose birthplaces are remembered, for looks back in time. */
const REMEMBERED = 8;
/** Words of one system: eight snorm16. */
export const SYSTEM_WORDS = 4;
/** Places tried for a tropical birth; the wettest wins. */
const TRIES = 6;
const DEGREES = Math.PI / 180;
/** hPa of the shallowest low and what the rare severe one adds to it. */
const LOW_DEPTH = 13;
const LOW_SEVERE = 26;
/** The contrast at 45 degrees in the yearly mean, at which a low has that depth. */
const USUAL_CONTRAST = 0.8;
/** hPa of every tropical cluster, the least and most that a storm has, and how many grow into one. */
const CLUSTER_DEPTH = 3;
const STORM_DEPTH = [17, 29] as const;
const STORMS = 0.12;
/** hPa of a seat for each degree that its land is warmer than the sea, and its radius. */
const SEAT_DEPTH = 0.5;
const SEAT_RADIUS = 0.22;

export type Climate = (dir: Vec3, height: number) => { temperature: number; moisture: number };

/** Two values, each within its scale, as map.wgsl unpacks them. */
const pack = (a: number, b: number): number => (Math.round(a * 32767) & 0xffff) | (Math.round(b * 32767) << 16);

/** 0 to 1, the same for the same whole numbers. */
function hash(a: number, b: number, c: number, d: number): number {
  let h = Math.imul(a ^ 0x2c1b3c6d, 0x297a2d39) ^ b;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) ^ c;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) ^ d;
  h = Math.imul(h ^ (h >>> 16), 0x27d4eb2f);
  return (h ^ (h >>> 15)) / 4294967296 + 0.5;
}

/** Nodes of the coarse map of land, round the equator and from pole to pole. */
const EAST = 48;
const NORTH = 25;
/** Places at which the ground is asked for, and the chord in planet radii (1500 km) over which they are smoothed. */
const SAMPLES = 3000;
const SMOOTH = 0.236;
/** Cosine of the angle within which no second seat is chosen. */
const APART = Math.cos(0.5);

/** What the weather knows of the unpainted planet: its land, coarsely. */
interface Coast {
  /** Share of land around each node, south to north, east from longitude 0. */
  readonly land: Float64Array;
  /** x, y, z and land share of each seat. */
  readonly seats: Float64Array;
}

const coasts = new WeakMap<Body, Coast>();

/** Built once for a body, without paint or features, so that editing a world does not change its weather. */
function coastOf(body: Body): Coast {
  let coast = coasts.get(body);
  if (coast) return coast;
  const field = new CpuHeightField(body);
  // Evenly spread places, along a spiral.
  const places = new Float64Array(SAMPLES * 4);
  for (let i = 0; i < SAMPLES; i++) {
    const z = 1 - (2 * i + 1) / SAMPLES, flat = Math.sqrt(1 - z * z), a = i * Math.PI * (3 - Math.sqrt(5));
    const x = flat * Math.cos(a), y = flat * Math.sin(a);
    places.set([x, y, z, field.heightAt([x, y, z]) > 0 ? 1 : 0], i * 4);
  }
  const land = new Float64Array(EAST * NORTH), nodes = new Float64Array(EAST * NORTH * 3);
  for (let j = 0; j < NORTH; j++) {
    const lat = (j / (NORTH - 1) - 0.5) * Math.PI;
    for (let i = 0; i < EAST; i++) {
      const lon = (i / EAST) * 2 * Math.PI, at = j * EAST + i;
      const x = Math.cos(lat) * Math.cos(lon), y = Math.cos(lat) * Math.sin(lon), z = Math.sin(lat);
      nodes.set([x, y, z], at * 3);
      let sum = 0, all = 0;
      for (let p = 0; p < places.length; p += 4) {
        const dx = x - places[p], dy = y - places[p + 1], dz = z - places[p + 2];
        const t = 1 - (dx * dx + dy * dy + dz * dz) / (SMOOTH * SMOOTH);
        if (t <= 0) continue;
        sum += places[p + 3] * t * t;
        all += t * t;
      }
      land[at] = sum / all;
    }
  }
  // The largest areas first, each weighted by how much its season differs from the sea's.
  const full: Season = { land: 1, sea: 1 };
  const scores = land.map((share, at) => {
    const z = nodes[at * 3 + 2];
    return share * Math.abs(seasonAt(z, 1, full) - seasonAt(z, 0, full));
  });
  const seats = new Float64Array(SEATS * 4);
  for (let s = 0; s < SEATS; s++) {
    let best = 0;
    for (let at = 1; at < scores.length; at++) if (scores[at] > scores[best]) best = at;
    const [x, y, z] = nodes.subarray(best * 3, best * 3 + 3);
    seats.set([x, y, z, scores[best] > 0 ? land[best] : 0], s * 4);
    for (let at = 0; at < scores.length; at++) {
      if (x * nodes[at * 3] + y * nodes[at * 3 + 1] + z * nodes[at * 3 + 2] > APART) scores[at] = -1;
    }
  }
  coast = { land, seats };
  coasts.set(body, coast);
  return coast;
}

/** Share of land around a direction, between the nodes of the coarse map. */
function landAt({ land }: Coast, x: number, y: number, z: number): number {
  const u = (Math.atan2(y, x) / (2 * Math.PI) + 1) * EAST;
  const v = (Math.asin(Math.min(1, Math.max(-1, z))) / Math.PI + 0.5) * (NORTH - 1);
  const i = Math.floor(u), j = Math.min(NORTH - 2, Math.floor(v));
  const a = u - i, b = v - j, west = i % EAST, east = (i + 1) % EAST, row = j * EAST;
  const south = land[row + west] + (land[row + east] - land[row + west]) * a;
  const north = land[row + EAST + west] + (land[row + EAST + east] - land[row + EAST + west]) * a;
  return south + (north - south) * b;
}

interface Birth {
  seed: number;
  generation: number;
  lat: number;
  lon: number;
}

export class Systems {
  private readonly births: Birth[] = Array.from({ length: SYSTEMS * REMEMBERED }, () => ({ seed: NaN, generation: NaN, lat: 0, lon: 0 }));
  private readonly packing = new Float64Array(SYSTEMS * STATE);
  /** Counts resets, for those who keep a state. */
  version = 0;

  constructor(private readonly body: Body, private readonly climateAt: Climate) {}

  /** Forgets where tropical clusters were born, as the climate changed. */
  reset(): void {
    for (const birth of this.births) birth.generation = NaN;
    this.version++;
  }

  /** Writes map.wgsl's systems as they are once the winds have blown for `time` seconds. */
  write(out: Uint32Array, seed: number, time: number, warmth: number, season: Season): void {
    const s = this.packing;
    this.state(s, seed, time, warmth, season);
    for (let i = 0; i < SYSTEMS; i++) {
      const at = i * SYSTEM_WORDS, from = i * STATE;
      out[at] = pack(s[from], s[from + 1]);
      out[at + 1] = pack(s[from + 2], s[from + 3]);
      out[at + 2] = pack(s[from + 4] / 4, s[from + 5] / 4);
      out[at + 3] = pack(s[from + 6] / 8, s[from + 7] / 4);
    }
  }

  /** Every system once the winds have blown for `time` seconds, STATE numbers each. */
  state(out: Float64Array, seed: number, time: number, warmth: number, season: Season): void {
    const { day, radius: planet } = this.body;
    const coast = coastOf(this.body);
    for (let i = 0; i < SYSTEMS; i++) {
      const at = i * STATE;
      if (i >= LOWS + HIGHS + TROPICS) {
        const seat = (i - LOWS - HIGHS - TROPICS) * 4;
        const z = coast.seats[seat + 2], share = coast.seats[seat + 3];
        out.fill(0, at, at + STATE);
        for (let k = 0; k < 3; k++) out[at + k] = coast.seats[seat + k];
        out[at + 3] = SEAT_RADIUS;
        out[at + 7] = (Math.sign(z) || 1) * 4;
        // Warm land draws the air in, cold land presses it out.
        out[at + 10] = -SEAT_DEPTH * (seasonAt(z, 1, season) - seasonAt(z, 0, season)) * share;
        continue;
      }
      const high = i >= LOWS && i < LOWS + HIGHS;
      const tropical = i >= LOWS + HIGHS;
      const life = day * (high ? 5 + 7 * hash(seed, i, 0, 0) : 3 + 5 * hash(seed, i, 0, 0));
      const turns = time / life + hash(seed, i, 0, 1);
      const generation = Math.floor(turns);
      const age = turns - generation;
      const birth = this.birth(seed, i, generation);
      const hemisphere = Math.sign(birth.lat) || 1;
      const seconds = age * life;
      // Trades carry tropical clusters west, westerlies carry lows east; both drift poleward.
      const north = high ? 0 : hemisphere * (tropical ? 0.5 : 1.5);
      const east = high ? 4 : tropical ? -6 : 11;
      const lat = birth.lat + (north * seconds) / planet;
      const lon = birth.lon + (east * seconds) / (planet * Math.cos(birth.lat));
      const x = Math.cos(lat) * Math.cos(lon), y = Math.cos(lat) * Math.sin(lon), z = Math.sin(lat);
      const size = hash(seed, i, generation, 2);
      // Nothing at birth and death, so that nothing pops when the slot's next one begins.
      const envelope = smoothstep(0, 0.25, age) * (1 - smoothstep(0.65, 1, age));
      let radius: number, depth: number, cloud: number, twist = 0, phase = 0;
      if (high) {
        radius = 0.18 + 0.12 * size;
        depth = (6 + 10 * hash(seed, i, generation, 23)) * envelope;
        cloud = envelope;
      } else {
        // The turning goes with the system: where one ends the next begins elsewhere.
        // Winding much further draws the pattern into threads finer than the map's
        // texels; the arms, a formula, carry the spiral instead.
        twist = (0.4 + 0.5 * smoothstep(0, 0.8, age)) * smoothstep(0, 0.15, age) * (1 - smoothstep(0.7, 1, age));
        // The arms go round once in about five days.
        phase = ((seconds * 2 * Math.PI) / (2.5 * day) + 2 * Math.PI * size) % (2 * Math.PI);
        if (tropical) {
          radius = 0.04 + 0.05 * size;
          const grows = hash(seed, i, generation, 24) < STORMS;
          depth = grows ? STORM_DEPTH[0] + (STORM_DEPTH[1] - STORM_DEPTH[0]) * hash(seed, i, generation, 23) : CLUSTER_DEPTH;
          // Only warm sea feeds them, and land starves them.
          const fed = smoothstep(25.5, 28, seaTemperature(z, season) + warmth) * (1 - smoothstep(0.35, 0.8, landAt(coast, x, y, z)));
          depth *= -envelope * fed;
          // Cloud follows depth: 0.5 for a weak one, 1 for a middling one, up to 1.6.
          cloud = -depth / (12 - 0.45 * depth);
        } else {
          // Most are modest, few severe; the severe ones are tighter.
          const rank = hash(seed, i, generation, 23) ** 3;
          radius = (0.1 + 0.13 * size) * (1 - 0.35 * rank) * (0.7 + 0.4 * smoothstep(0, 0.7, age));
          // The wind of a low grows with about the root of the contrast that feeds it.
          const contrast = Math.sqrt(contrastAt(z, landAt(coast, x, y, z), season) / USUAL_CONTRAST);
          depth = -(LOW_DEPTH + LOW_SEVERE * rank) * envelope * contrast;
          cloud = -depth / (12 - 0.45 * depth);
        }
      }
      out[at] = x;
      out[at + 1] = y;
      out[at + 2] = z;
      out[at + 3] = radius;
      out[at + 4] = cloud;
      out[at + 5] = twist;
      out[at + 6] = phase;
      out[at + 7] = hemisphere * (high ? 3 : tropical ? 2 : 1);
      out[at + 8] = (east * Math.cos(lat)) / Math.cos(birth.lat);
      out[at + 9] = north;
      out[at + 10] = depth;
    }
  }

  private birth(seed: number, i: number, generation: number): Birth {
    const birth = this.births[i * REMEMBERED + (((generation % REMEMBERED) + REMEMBERED) % REMEMBERED)];
    if (birth.seed === seed && birth.generation === generation) return birth;
    birth.seed = seed;
    birth.generation = generation;
    if (i < LOWS + HIGHS) {
      const low = i < LOWS;
      const hemisphere = i % 2 === 0 ? 1 : -1;
      const degrees = low ? 36 + 20 * hash(seed, i, generation, 3) : 24 + 14 * hash(seed, i, generation, 3);
      birth.lat = hemisphere * degrees * DEGREES;
      // Spread round each hemisphere. Lows move on with every generation. Highs keep
      // to their sector: several on one another would drive winds that no high does.
      const slot = (low ? i : i - LOWS) >> 1, slots = (low ? LOWS : HIGHS) / 2;
      birth.lon = (2 * Math.PI * (slot + 0.8 * hash(seed, i, generation, 4))) / slots + (low ? 2.4 * generation : 0);
      return birth;
    }
    let wettest = -Infinity;
    for (let k = 0; k < TRIES; k++) {
      const lat = (4 + 16 * hash(seed, i, generation, 5 + 2 * k)) * DEGREES * (hash(seed, i, generation, 17 + k) < 0.5 ? -1 : 1);
      const lon = 2 * Math.PI * hash(seed, i, generation, 6 + 2 * k);
      const { moisture } = this.climateAt([Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)], 0);
      if (moisture <= wettest) continue;
      wettest = moisture;
      birth.lat = lat;
      birth.lon = lon;
    }
    return birth;
  }
}
