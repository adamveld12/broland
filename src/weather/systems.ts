/**
 * The moving lows and tropical clusters. Each is a function of the weather time
 * and the seed alone, so any moment can be computed directly: a slot holds one
 * system after another, each born where its kind belongs, carried by the wind of
 * its latitude, winding up and fading over a few days.
 */
import type { Body } from "../bodies/body.ts";
import type { Vec3 } from "../contracts.ts";
import { smoothstep } from "../planet/biomes.ts";
import type { Season } from "./heat.ts";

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
    for (let i = 0; i < SYSTEMS; i++) {
      const tropical = i >= LOWS + HIGHS && i < LOWS + HIGHS + TROPICS;
      // Without strength or depth nothing reads a centre.
      if (i >= LOWS && !tropical) {
        out.fill(0, i * STATE, (i + 1) * STATE);
        out[i * STATE + 2] = 1;
        out[i * STATE + 3] = 0.1;
        continue;
      }
      const life = day * (3 + 5 * hash(seed, i, 0, 0));
      const turns = time / life + hash(seed, i, 0, 1);
      const generation = Math.floor(turns);
      const age = turns - generation;
      const birth = this.birth(seed, i, generation);
      const hemisphere = Math.sign(birth.lat) || 1;
      const seconds = age * life;
      // Trades carry tropical clusters west, westerlies carry lows east; both drift poleward.
      const north = hemisphere * (tropical ? 0.5 : 1.5);
      const east = tropical ? -6 : 11;
      const lat = birth.lat + (north * seconds) / planet;
      const lon = birth.lon + (east * seconds) / (planet * Math.cos(birth.lat));
      const size = hash(seed, i, generation, 2);
      const radius = (tropical ? 0.06 + 0.07 * size : 0.1 + 0.13 * size) * (0.7 + 0.4 * smoothstep(0, 0.7, age));
      const envelope = smoothstep(0, 0.25, age) * (1 - smoothstep(0.65, 1, age));
      const strength = envelope * (tropical ? Math.max(0, 1 + 0.05 * warmth) : 1);
      // The turning goes with the system: where one ends the next begins elsewhere.
      // Winding much further draws the pattern into threads finer than the map's
      // texels; the arms, a formula, carry the spiral instead.
      const twist = (0.4 + 0.5 * smoothstep(0, 0.8, age)) * smoothstep(0, 0.15, age) * (1 - smoothstep(0.7, 1, age));
      // The arms go round once in about five days.
      const phase = ((seconds * 2 * Math.PI) / (2.5 * day) + 2 * Math.PI * size) % (2 * Math.PI);
      const at = i * STATE;
      out[at] = Math.cos(lat) * Math.cos(lon);
      out[at + 1] = Math.cos(lat) * Math.sin(lon);
      out[at + 2] = Math.sin(lat);
      out[at + 3] = radius;
      out[at + 4] = strength;
      out[at + 5] = twist;
      out[at + 6] = phase;
      out[at + 7] = hemisphere * (tropical ? 2 : 1);
      out[at + 8] = (east * Math.cos(lat)) / Math.cos(birth.lat);
      out[at + 9] = north;
    }
  }

  private birth(seed: number, i: number, generation: number): Birth {
    const birth = this.births[i * REMEMBERED + (((generation % REMEMBERED) + REMEMBERED) % REMEMBERED)];
    if (birth.seed === seed && birth.generation === generation) return birth;
    birth.seed = seed;
    birth.generation = generation;
    if (i < LOWS) {
      const hemisphere = i % 2 === 0 ? 1 : -1;
      birth.lat = hemisphere * (36 + 20 * hash(seed, i, generation, 3)) * DEGREES;
      // Spread round each hemisphere, moving on with every generation.
      birth.lon = (2 * Math.PI * ((i >> 1) + 0.8 * hash(seed, i, generation, 4))) / (LOWS / 2) + 2.4 * generation;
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
