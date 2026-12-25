/**
 * The moving lows and tropical clusters. Each is a function of the weather time
 * and the seed alone, so any moment can be computed directly: a slot holds one
 * system after another, each born where its kind belongs, carried by the wind of
 * its latitude, winding up and fading over a few days.
 */
import { PLANET, type Vec3 } from "../contracts.ts";

/** Lows of the mid-latitudes, half in each hemisphere, then tropical clusters. */
const LOWS = 20;
export const SYSTEMS = 32;
/** Words of one system: eight snorm16. */
export const SYSTEM_WORDS = 4;
const DAY = PLANET.dayLength;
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

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

interface Birth {
  seed: number;
  generation: number;
  lat: number;
  lon: number;
}

export class Systems {
  private readonly births: Birth[] = Array.from({ length: SYSTEMS }, () => ({ seed: NaN, generation: NaN, lat: 0, lon: 0 }));

  constructor(private readonly climateAt: Climate) {}

  /** Forgets where tropical clusters were born, as the climate changed. */
  reset(): void {
    for (const birth of this.births) birth.generation = NaN;
  }

  /** Writes map.wgsl's systems as they are once the winds have blown for `time` seconds. */
  write(out: Uint32Array, seed: number, time: number, warmth: number): void {
    for (let i = 0; i < SYSTEMS; i++) {
      const tropical = i >= LOWS;
      const life = DAY * (3 + 5 * hash(seed, i, 0, 0));
      const turns = time / life + hash(seed, i, 0, 1);
      const generation = Math.floor(turns);
      const age = turns - generation;
      const birth = this.birth(seed, i, generation);
      const hemisphere = Math.sign(birth.lat) || 1;
      const seconds = age * life;
      // Trades carry tropical clusters west, westerlies carry lows east; both drift poleward.
      const lat = birth.lat + (hemisphere * seconds * (tropical ? 0.5 : 1.5)) / PLANET.radius;
      const lon = birth.lon + ((tropical ? -6 : 11) * seconds) / (PLANET.radius * Math.cos(birth.lat));
      const size = hash(seed, i, generation, 2);
      const radius = (tropical ? 0.06 + 0.07 * size : 0.1 + 0.13 * size) * (0.7 + 0.4 * smooth(0, 0.7, age));
      const envelope = smooth(0, 0.25, age) * (1 - smooth(0.65, 1, age));
      const strength = envelope * (tropical ? Math.max(0, 1 + 0.05 * warmth) : 1);
      // The turning goes with the system: where one ends the next begins elsewhere.
      // Winding much further draws the pattern into threads finer than the map's
      // texels; the arms, a formula, carry the spiral instead.
      const twist = (0.4 + 0.5 * smooth(0, 0.8, age)) * smooth(0, 0.15, age) * (1 - smooth(0.7, 1, age));
      // The arms go round once in about five days.
      const phase = ((seconds * 2 * Math.PI) / (2.5 * DAY) + 2 * Math.PI * size) % (2 * Math.PI);
      const at = i * SYSTEM_WORDS;
      out[at] = pack(Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon));
      out[at + 1] = pack(Math.sin(lat), radius);
      out[at + 2] = pack(strength / 4, twist / 4);
      out[at + 3] = pack(phase / 8, (hemisphere * (tropical ? 2 : 1)) / 4);
    }
  }

  private birth(seed: number, i: number, generation: number): Birth {
    const birth = this.births[i];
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
