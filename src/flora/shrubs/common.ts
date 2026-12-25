/**
 * What shrubs and ground plants share. Their tiles are painted in greys about
 * GREY, so that one tile serves many species: the vertex colour carries the hue.
 */
import type { Vec3 } from "../../contracts.ts";
import { add, cross, type Card, MeshBuilder, random, scale, unit } from "../builder.ts";
import type { Rgb } from "../paint.ts";
import type { Biome, PlantForm, PlantSpecies } from "../types.ts";

/** sRGB value that a tile's typical texel has. */
export const GREY = 170;

export const grey = (value: number): Rgb => [value, value, value];

const linear = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** Linear colour of an sRGB hex value. */
const albedo = (hex: number): Vec3 => {
  const rgb: Vec3 = [linear((hex >> 16) / 255), linear(((hex >> 8) & 255) / 255), linear((hex & 255) / 255)];
  if (rgb[1] <= rgb[0] || rgb[1] <= rgb[2]) return rgb;
  // Greens are drawn towards grey, as living foliage is duller than a screen's green.
  const luminance = 0.21 * rgb[0] + 0.72 * rgb[1] + 0.07 * rgb[2];
  return rgb.map((v) => v + (luminance - v) * 0.2) as [number, number, number];
};

/** The vertex colour that makes a grey tile look like `hex`. */
export const tint = (hex: number): Vec3 => scale(albedo(hex), 1 / linear(GREY / 255));

export type Rng = () => number;

export const between = (rnd: Rng, low: number, high: number): number => low + (high - low) * rnd();

/** A colour varied in brightness and a little towards yellow or blue. */
export const vary = (color: Vec3, rnd: Rng, amount = 0.2): Vec3 => {
  const light = 1 + (rnd() - 0.5) * 2 * amount;
  const warm = 1 + (rnd() - 0.5) * amount;
  return [color[0] * light * warm, color[1] * light, (color[2] * light) / warm];
};

/** Builds one plant of height `h` and widest reach `r` into `b`. */
export type Grow = (b: MeshBuilder, rnd: Rng, h: number, r: number, detail: 0 | 1) => void;

/** A card given by its middle and the direction its tip points. */
export function centred(
  b: MeshBuilder, center: Vec3, up: Vec3, roll: number, width: number, height: number,
  card: Pick<Card, "tile" | "color" | "sway">,
): void {
  const axis = unit(up);
  const level = Math.abs(axis[1]) > 0.99 ? [1, 0, 0] as Vec3 : unit(cross(axis, [0, 1, 0]));
  const side = add(scale(level, Math.cos(roll)), cross(axis, level), Math.sin(roll));
  b.card({ ...card, base: add(center, axis, -height / 2), axis: scale(axis, height), side, width });
}

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

export interface Row {
  name: string;
  biomes: Partial<Record<Biome, number>>;
  height: readonly [number, number];
  /** The half width that the grower aims for; leaves stick out somewhat beyond it. */
  reach: number;
  spacing: number;
  /** sRGB colour seen from above. */
  look: number;
  grow: Grow;
}

export function species(form: PlantForm, row: Row): PlantSpecies {
  const { name, biomes, height, reach, spacing, look, grow } = row;
  const salt = hash(name);
  const build = (seed: number, detail: 0 | 1) => {
    const b = new MeshBuilder();
    grow(b, random(salt ^ Math.imul(seed + 1, 2654435761)), (height[0] + height[1]) / 2, reach, detail);
    return b.build();
  };
  let measured = 0;
  return {
    name, form, biomes, height, spacing, build,
    tint: scale(albedo(look), 0.8),
    /** Measured from a mesh, on first use. */
    get reach() {
      if (measured === 0) {
        const { positions } = build(0, 0);
        for (let i = 0; i < positions.length; i += 3) measured = Math.max(measured, Math.hypot(positions[i], positions[i + 2]));
      }
      return measured;
    },
  };
}
