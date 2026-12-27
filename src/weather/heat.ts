/**
 * How the sun warms the planet through the year: what the season adds to the
 * climate, which is the yearly mean, how warm the sea is, and the contrast
 * between warm and cold from which storms draw their strength. Functions of
 * latitude and season alone. `z` is the sine of the latitude, +z the spin axis.
 */
import { bodyRotation, bodyState } from "../bodies/system.ts";
import type { Placed, System } from "../bodies/body.ts";
import { rotate, type MVec3 } from "../nav/math.ts";
import { smoothstep } from "../planet/biomes.ts";
import source from "./heat.wgsl" with { type: "text" };

/**
 * How far the year is, as land and sea feel it: 1 at the height of the north's
 * summer, -1 at that of its winter. Each lags the sun by the time it takes to warm.
 */
export interface Season {
  readonly land: number;
  readonly sea: number;
}

export const EQUINOX: Season = { land: 0, sea: 0 };

/** Whether the clock was set to another part of the year, rather than running on. */
export const seasonJumped = (from: Season, to: Season): boolean => Math.abs(to.land - from.land) + Math.abs(to.sea - from.sea) > 0.1;

/** Days that land and sea lag the sun by. */
const LAG_LAND = 25;
const LAG_SEA = 55;
/** Parts of the season that make a difference: it changes a few times a day, not every frame. */
const GRAIN = 512;

/** Degrees by which land swings about its yearly mean at the pole, less towards the equator. */
export const SWING_LAND = 22;
/** Degrees by which the sea does outside the tropics. */
export const SWING_SEA = 4.5;

const position: MVec3 = [0, 0, 0];
const velocity: MVec3 = [0, 0, 0];

/** Sine of the sun's latitude over the most it reaches in the year. */
function sunAt(system: System, placed: Placed, time: number): number {
  bodyState(system, placed, time, position, velocity);
  const pole = rotate(bodyRotation(system, placed, time), [0, 0, 1]);
  const height = -(pole[0] * position[0] + pole[1] * position[1] + pole[2] * position[2]) / Math.hypot(...position);
  return height / Math.max(Math.abs(Math.sin(placed.body.tilt)), 1e-6);
}

export function seasonOf(system: System, placed: Placed, time: number): Season {
  const { day } = placed.body;
  const lagged = (days: number): number => Math.round(sunAt(system, placed, time - days * day) * GRAIN) / GRAIN;
  return { land: lagged(LAG_LAND), sea: lagged(LAG_SEA) };
}

/** Degrees of the season over the yearly mean, where `land` of the surroundings is land. heat_season in heat.wgsl. */
export function seasonAt(z: number, land: number, season: Season): number {
  const sea = SWING_SEA * smoothstep(0, 0.6, Math.abs(z)) * Math.sign(z) * season.sea;
  return sea + (SWING_LAND * z * Math.abs(z) * season.land - sea) * land;
}

/** WGSL's heat_season, the same as seasonAt. */
export const HEAT_WGSL = source.replace("${SWING_SEA}", SWING_SEA.toFixed(1)).replace("${SWING_LAND}", SWING_LAND.toFixed(1));

/** Degrees C of the sea's surface, without the temperature control. */
export const seaTemperature = (z: number, season: Season): number =>
  Math.max(-1.8, 28.5 - 34 * Math.abs(z) ** 2.4 + seasonAt(z, 0, season));

/**
 * Degrees by which it gets colder for each degree of latitude towards the pole,
 * over surroundings of which `land` is land. 0.8 at 45 degrees in the yearly mean.
 */
export function contrastAt(z: number, land: number, season: Season): number {
  const flat = Math.sqrt(Math.max(0, 1 - z * z));
  // The climate's own fall by latitude, and what the season adds to it over land.
  const mean = 92 * Math.abs(z);
  const summer = 2 * SWING_LAND * Math.abs(z) * land * season.land * Math.sign(z);
  return Math.max(0, mean - summer) * flat * (Math.PI / 180);
}
