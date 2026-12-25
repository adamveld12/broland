/** Layered conifers: a straight trunk hung with drooping boughs whose tips turn up. */
import type { Vec3 } from "../../contracts.ts";
import { across, add, heading, lerp, scale } from "../builder.ts";
import type { Grower } from "./grow.ts";
import type { Leaves } from "./tiles.ts";

export interface Conifer {
  bark: number;
  leaves: Leaves;
  tint?: Vec3;
  barkTint?: Vec3;
  trunk: number;
  /** Lowest bough and longest bough, shares of height. */
  bottom: number;
  radius: number;
  /** How bough length falls with height: below 1 full and rounded, 1 a straight cone. */
  profile: number;
  /** Elevation of the lowest and highest boughs, radians. */
  pitch: readonly [number, number];
  /** How far tips curve up, share of bough length. */
  upturn: number;
  boughs: number;
  /** Bough width over length. */
  width: number;
  /** Width of the shaded boughs that fill the middle, over the longest bough. */
  core?: number;
}

export function conifer(spec: Conifer): Grower {
  return ({ b, rand, h, far }) => {
    const { bark, leaves, tint = [1, 1, 1], core = 1.1 } = spec;
    // In the shade of its own boughs.
    const barkTint = scale(spec.barkTint ?? [1, 1, 1], 0.55);
    const r0 = spec.trunk * h;
    const bottom = spec.bottom * h;
    const radius = spec.radius * h;
    const spine = (y: number): Vec3 => [0, y, 0];
    const stops = [-0.4, h * 0.03, h * 0.3, h * 0.65, h * 0.97];
    b.tube(stops.map(spine), [r0 * 1.6, r0 * 1.1, r0 * 0.75, r0 * 0.4, r0 * 0.04], {
      tile: bark, sides: far ? 4 : 8, color: barkTint, sway: [0, 0.3],
    });

    const mark = b.mark();
    const count = Math.round(spec.boughs * (far ? 0.5 : 1));
    const spread = far ? 1.45 : 1;
    for (let i = 0; i < count; i++) {
      const t = (i + 0.5 * rand()) / count;
      const a = i * 2.39996 + rand() * 0.5;
      const y = bottom + (h * 0.96 - bottom) * t;
      const length = radius * (0.1 + 0.9 * (1 - t) ** spec.profile) * (0.55 + 0.75 * rand());
      const elevation = lerp(spec.pitch[0], spec.pitch[1], t) + (rand() - 0.5) * 0.55;
      const out = heading(a, elevation);
      const side = across(out, (rand() - 0.5) * 0.7);
      const width = Math.max(length * spec.width, radius * 0.16) * spread;
      const color = scale(tint, 0.8 + 0.4 * rand());
      const bough = {
        tile: leaves.tile, base: spine(y), axis: scale(out, length), color, sway: [0.15, 1] as const,
        bend: [0, length * spec.upturn, 0] as Vec3, segments: far ? 1 : 3,
      };
      b.card({ ...bough, side, width, fold: far ? 0 : -width * 0.16 });
      // A hanging sheet under each bough gives the layers thickness from the side.
      if (!far) {
        b.card({
          ...bough, base: add(spine(y), [0, -width * 0.14, 0]), axis: scale(out, length * 0.9),
          side: across(side, Math.PI / 2 + (rand() - 0.5) * 0.4), width: width * 0.45, segments: 2,
        });
      } else if (i % 2 === 0) {
        b.card({ ...bough, side: across(out, Math.PI / 2), width: width * 0.6 });
      }
    }
    // Upright boughs along the trunk hide it and close the middle.
    const levels = far ? 2 : 5;
    const tall = ((h - bottom) / levels) * 1.5;
    for (let k = 0; k < levels; k++) {
      const y = bottom + ((h - bottom) * 0.9 * k) / levels;
      const width = radius * core * (0.12 + 0.88 * (1 - (k + 0.4) / levels) ** spec.profile);
      b.crossed({
        tile: leaves.tile, base: spine(y - tall * 0.12), axis: [0, Math.min(tall, h - y), 0], side: heading(k * 1.3, 0),
        width, color: scale(tint, 0.6), sway: [0.1, 0.6],
      }, far ? 2 : 3);
    }
    // The leader.
    const tip = Math.max(h * 0.1, 0.25);
    b.crossed({
      tile: leaves.tile, base: spine(h - tip), axis: [0, tip * 1.03, 0], side: [1, 0, 0], width: tip * 0.7,
      color: tint, sway: [0.6, 1],
    }, far ? 2 : 3);
    const half = (h - bottom) * 0.62;
    b.crown(mark, spine((h + bottom) / 2), [radius * 0.85, half, radius * 0.85], 0.55, 0.4);
  };
}
