/**
 * Where rivers and lakes are frozen. ice.wgsl has the same formulas for the
 * picture; these are for walking and for simulators.
 */
import { type Vec3 } from "../contracts.ts";
import { smoothstep } from "../planet/biomes.ts";

/** Degrees below zero, by the day's mean, at which still water starts to freeze in its shallows. */
const START = 0.5;
/** Degrees more before the last of the deep water has frozen over. */
const SPREAD = 3.5;
/** Degrees more for each m/s of flow, and for white water, which stays open. */
const PER_SPEED = 5;
const PER_FOAM = 20;
/** Water this deep, metres, freezes as late as any. */
const SHALLOW = 4;
/** Degrees past freezing over in which a spot goes from open to covered. */
const EDGE = 0.4;
/** Degrees past freezing over at which the ice is thick: grey-white, and it carries a walker. */
const THICK = 1.5;
/** Degrees either way by which the picture's edge of the ice is ragged. */
const RAGGED = 0.45;
/** Sizes of the patches that freeze early or late, metres. */
const PATCHES = [220, 55] as const;

/** The constants that ice.wgsl shares with this file. */
export const iceConstants = (): string => `const ice_START = ${START};
const ice_SPREAD = ${SPREAD};
const ice_PER_SPEED: f32 = ${PER_SPEED};
const ice_PER_FOAM: f32 = ${PER_FOAM};
const ice_SHALLOW: f32 = ${SHALLOW};
const ice_EDGE: f32 = ${EDGE};
const ice_THICK: f32 = ${THICK};
const ice_RAGGED: f32 = ${RAGGED};
const ice_PATCHES = vec2f(${PATCHES[0]}, ${PATCHES[1]});`;

/** Degrees of frost the water feels: the day's mean at its surface, C, less what its flow holds off. */
export const iceFrost = (temperature: number, speed: number, foam: number): number =>
  -temperature - PER_SPEED * speed - PER_FOAM * foam;

/**
 * Degrees by which the frost is past what freezes this spot: shallows first, deep
 * water and some patches later. `dir` is a unit direction in surface axes.
 */
export function iceExcess(radius: number, frost: number, depth: number, [x, y, z]: Vec3): number {
  const R = radius;
  const wide = noise((x * R) / PATCHES[0], (y * R) / PATCHES[0], (z * R) / PATCHES[0]);
  const near = noise((x * R) / PATCHES[1], (y * R) / PATCHES[1], (z * R) / PATCHES[1]);
  const patch = Math.min(1, Math.max(0, 2 * (0.65 * wide + 0.35 * near) - 0.5));
  const place = 0.55 * Math.min(1, depth / SHALLOW) + 0.45 * patch;
  return frost - START - SPREAD * place;
}

/** Share of the water under ice, 0 to 1. */
export const iceCover = (excess: number): number => smoothstep(0, EDGE, excess);

/** Share of a lake's waves at a spot: none wherever the ragged edge of the ice may reach. */
export const iceStill = (excess: number): number => 1 - iceCover(excess + RAGGED);

/** Whether the ice carries a walker. */
export const iceCarries = (excess: number): boolean => excess > THICK;

/** precip_noise of precipitation.wgsl. */
function noise(x: number, y: number, z: number): number {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
  const fx = x - i, fy = y - j, fz = z - k;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy), sz = fz * fz * (3 - 2 * fz);
  let sum = 0;
  for (let c = 0; c < 8; c++) {
    const a = c & 1, b = (c >> 1) & 1, d = c >> 2;
    sum += (a ? sx : 1 - sx) * (b ? sy : 1 - sy) * (d ? sz : 1 - sz) * hash(i + a, j + b, k + d);
  }
  return sum;
}

function hash(x: number, y: number, z: number): number {
  let h = Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(z, 0xcb1ab31f);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 13), 0x297a2d39);
  return (h >>> 16) / 65535;
}
