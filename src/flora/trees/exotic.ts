/** Palms and tree ferns, forking rosette trees, columnar cacti, and creeping mats. */
import type { Vec3 } from "../../contracts.ts";
import { across, add, along, curve, heading, lerp, scale, sub, unit } from "../builder.ts";
import type { Grow, Grower } from "./grow.ts";
import { CACTUS_RIBS, type Leaves } from "./tiles.ts";

export interface Palm {
  bark: number;
  leaves: Leaves;
  tint?: Vec3;
  barkTint?: Vec3;
  trunk: number;
  fronds: number;
  /** Frond length, share of height, and width over length. */
  length: number;
  width: number;
  /** How far frond tips hang, share of length. */
  droop: number;
  /** Sideways curve of the trunk, share of height. */
  lean: number;
  stems?: number;
  /** A skirt of dead fronds. */
  dead?: number;
  /** Elevation of the oldest and youngest green fronds, radians. */
  rise?: readonly [number, number];
}

/** A head of fronds around `top`. */
function head({ b, rand, far }: Grow, spec: Palm, top: Vec3, length: number): void {
  const { leaves, tint = [1, 1, 1] } = spec;
  const mark = b.mark();
  // Frond cards are cheap at distance, and the head thins badly without them.
  const count = spec.fronds;
  const dead = far ? 0 : spec.dead ?? 0;
  const [low, high] = spec.rise ?? [-0.25, 1.35];
  for (let i = 0; i < count + dead; i++) {
    const old = i >= count;
    const a = i * 2.39996 + rand() * 0.4;
    // Young fronds rise from the middle, old ones hang.
    const elevation = old ? -1.25 + rand() * 0.3 : lerp(low, high, ((i + 0.5) / count) ** 1.2) + (rand() - 0.5) * 0.2;
    const size = length * (old ? 0.7 : 0.8 + 0.35 * rand());
    const out = heading(a, elevation);
    const width = size * spec.width;
    const sag = spec.droop * (old ? 0.2 : 1 - 0.5 * Math.max(0, Math.sin(elevation)));
    b.card({
      tile: leaves.tile, base: top, axis: scale(out, size), side: across(out, (rand() - 0.5) * 0.9),
      width, color: old ? [2.6, 1.15, 0.7] : scale(tint, 0.85 + 0.3 * rand()), sway: [0.3, 1],
      bend: [0, -size * sag, 0], segments: far ? 2 : 6, fold: far ? 0 : width * 0.16,
    });
  }
  b.crown(mark, add(top, [0, -length * 0.1, 0]), [length, length * 0.7, length], 0.5, 0.5);
}

export function palm(spec: Palm): Grower {
  return (grow) => {
    const { b, rand, h, far } = grow;
    const stems = spec.stems ?? 1;
    const length = spec.length * h;
    for (let stem = 0; stem < stems; stem++) {
      const a = (stem / stems) * 2 * Math.PI + rand() * 2;
      const tall = (stems > 1 ? 0.65 + 0.35 * (stem / (stems - 1)) : 1) * h - length * 0.45;
      const foot: Vec3 = stems > 1 ? scale(heading(a, 0), 0.25) : [0, 0, 0];
      const top = add(add(foot, heading(a, 0), spec.lean * h * (0.5 + rand())), [0, tall, 0]);
      // Bowed below, upright again above.
      const points = curve(add(foot, [0, -0.4, 0]), top, far ? 3 : 9, scale(heading(a, 0), spec.lean * h * 0.35));
      const r = spec.trunk * h;
      const radii = points.map((_, i) => r * (1 - 0.25 * (i / points.length) + (i === 0 ? 0.7 : i === 1 ? 0.2 : 0)));
      b.tube(points, radii, { tile: spec.bark, sides: far ? 5 : 9, color: spec.barkTint, sway: [0, 0.3], cap: r });
      head(grow, spec, top, length);
    }
  };
}

export interface Forked {
  bark: number;
  leaves: Leaves;
  tint?: Vec3;
  barkTint?: Vec3;
  trunk: number;
  /** Trunk height before the first fork, share of height. */
  fork: number;
  depth: number;
  /** Angle between a branch and its parent, radians. */
  spread: number;
  /** Rosette size, share of height. */
  rosette: number;
}

/** Trees that fork again and again, each end in a rosette: Joshua tree, quiver tree, doum palm. */
export function forked(spec: Forked): Grower {
  return ({ b, rand, h, far }) => {
    const { bark, leaves, tint = [1, 1, 1], barkTint = [1, 1, 1] } = spec;
    const size = spec.rosette * h;
    const tips: Vec3[] = [];
    const branch = (from: Vec3, direction: Vec3, length: number, radius: number, depth: number) => {
      const end = add(from, direction, length);
      const points = curve(from, end, far ? 1 : 3, [(rand() - 0.5) * length * 0.2, 0, (rand() - 0.5) * length * 0.2]);
      b.tube(points, points.map((_, i) => radius * (1 - 0.25 * (i / (points.length - 1)))), {
        tile: bark, sides: far ? 3 : 8, color: barkTint, sway: [0, 0.3], cap: radius * 0.4,
      });
      if (depth === 0) {
        tips.push(end);
        return;
      }
      const turn = rand() * 2 * Math.PI;
      const children = rand() < 0.25 ? 3 : 2;
      for (let i = 0; i < children; i++) {
        const around = across(direction, turn + (i / children) * 2 * Math.PI);
        const lean = spec.spread * (0.7 + 0.6 * rand());
        const next = unit(add(add(scale(direction, Math.cos(lean)), around, Math.sin(lean)), [0, 0.3, 0]));
        // Starting inside the parent, so that no open end shows.
        branch(add(end, direction, -radius * 0.5), next, length * (0.7 + 0.25 * rand()), radius * 0.72, depth - 1);
      }
    };
    const trunk = spec.fork * h;
    // What the forks climb above the trunk, so that the tips reach the height.
    let climb = 0;
    for (let i = 1; i <= spec.depth; i++) climb += 0.82 ** i * Math.cos(spec.spread * 0.7);
    const reach = (h - trunk - size * 0.4) / climb;
    b.tube([[0, -0.4, 0], [0, 0.2, 0], [0, trunk * 0.5, 0]], [spec.trunk * h * 1.5, spec.trunk * h * 1.15, spec.trunk * h], {
      tile: bark, sides: far ? 3 : 10, color: barkTint,
    });
    branch([0, trunk * 0.5, 0], [0, 1, 0], trunk * 0.5 + 0.001, spec.trunk * h, 0);
    const top = tips.pop()!;
    const forks = rand() < 0.5 ? 3 : 2;
    const turn = rand() * 6;
    for (let i = 0; i < forks; i++) {
      const around = heading(turn + (i / forks) * 2 * Math.PI, 0);
      const next = unit(add(scale([0, 1, 0], Math.cos(spec.spread)), around, Math.sin(spec.spread)));
      branch(top, next, reach, spec.trunk * h * 0.72, spec.depth - 1);
    }
    for (const tip of tips) {
      const mark = b.mark();
      for (let i = 0; i < (far ? 2 : 6); i++) {
        const axis = unit([rand() - 0.5, rand() * 1.2 - 0.2, rand() - 0.5]);
        const s = size * (far ? 1.2 : 0.85 + 0.3 * rand());
        b.card({
          tile: leaves.tile, base: add(tip, axis, -s * 0.4), axis: scale(axis, s), side: across(axis, rand() * 3),
          width: s, color: tint, sway: [0.3, 0.8],
        });
      }
      b.crown(mark, tip, [size * 0.6, size * 0.6, size * 0.6], 0.6, 0.55);
    }
  };
}

export interface Cactus {
  skin: number;
  tint?: Vec3;
  trunk: number;
  /** Arms branching from the main stem; with 0 arms, `stems` rise from the ground. */
  arms: number;
  stems?: number;
}

/** Ribbed columns: saguaro with raised arms, organ pipe with many stems. */
export function cactus(spec: Cactus): Grower {
  return ({ b, rand, h, far }) => {
    const sides = far ? 5 : CACTUS_RIBS * 2;
    const column = (points: Vec3[], radius: number) => {
      const end = points[points.length - 1];
      const direction = unit(sub(end, points[points.length - 2]));
      // Rounded top.
      const all = [...points, add(end, direction, radius * 0.6), add(end, direction, radius * 0.9)];
      const radii = all.map((_, i) => radius * (i === all.length - 1 ? 0.5 : i === all.length - 2 ? 0.85 : i === 0 ? 0.85 : 1));
      b.tube(all, radii, {
        tile: spec.skin, sides, color: spec.tint, repeat: 1, around: 1,
        shape: far ? undefined : (a) => 1 + 0.15 * Math.cos(a * CACTUS_RIBS),
        cap: radius * 0.2,
      });
    };
    const r = spec.trunk * h;
    if (spec.stems) {
      const stems = far ? 6 : spec.stems;
      for (let i = 0; i < stems; i++) {
        const a = i * 2.39996;
        const out = heading(a, 0);
        const spreadOut = h * 0.28 * Math.sqrt((i + 0.5) / stems);
        const tall = h * (i === 0 ? 1 : 0.55 + 0.4 * rand()) - r;
        const foot = scale(out, r * 1.5);
        const knee = add(scale(out, spreadOut * 0.8), [0, tall * 0.35, 0]);
        column([add(foot, [0, -0.3, 0]), add(scale(out, spreadOut * 0.5), [0, tall * 0.12, 0]), knee,
          add(scale(out, spreadOut), [0, tall, 0])], r);
      }
      return;
    }
    column([[0, -0.4, 0], [0, h * 0.3, 0], [0, h * 0.65, 0], [0, h - r * 1.2, 0]], r);
    for (let i = 0; i < spec.arms; i++) {
      const out = heading((i / spec.arms) * 2 * Math.PI + rand(), 0);
      const y = h * (0.35 + 0.22 * rand());
      const d = r * (2.6 + rand());
      const tip = y + h * (0.2 + 0.25 * rand());
      column([
        [0, y, 0], add(scale(out, d * 0.6), [0, y + r * 0.2, 0]), add(scale(out, d * 0.95), [0, y + r, 0]),
        add(scale(out, d), [0, y + r * 2.2, 0]), add(scale(out, d), [0, Math.max(tip, y + r * 3.5), 0]),
      ], r * 0.68);
    }
  };
}

export interface Creeper {
  /** Wind from +x lays every stem and spray the other way, under a few ragged flag stems. */
  wind?: boolean;
  bark: number;
  leaves: Leaves;
  tint?: Vec3;
  barkTint?: Vec3;
  /** Radius of the mat, over height. */
  radius: number;
  stems: number;
  /** Card size over height. */
  clump: number;
}

/** Stems that run along the ground and lift their ends: dwarf willow, creeping juniper. */
export function creeper(spec: Creeper): Grower {
  return ({ b, rand, h, far }) => {
    const { bark, leaves, tint = [1, 1, 1], barkTint = [1, 1, 1] } = spec;
    const radius = spec.radius * h;
    const count = Math.round(spec.stems * (far ? 0.4 : 1));
    const size = spec.clump * h * (far ? 1.6 : 1);
    const mark = b.mark();
    const { wind = false } = spec;
    const spray = (p: Vec3, lift: number, s: number) => {
      const axis = unit(wind
        ? [-0.7 - rand() * 0.5, lift * 0.6, (rand() - 0.5) * 0.9]
        : [rand() - 0.5, 0.25 + rand() * lift, rand() - 0.5]);
      b.card({
        tile: leaves.tile, base: add(p, axis, -s * 0.2), axis: scale(axis, s), side: across(axis, (rand() - 0.5) * 2),
        width: s, color: scale(tint, 0.8 + 0.4 * rand()), sway: [0.1, 0.5],
      });
    };
    for (let i = 0; i < count; i++) {
      const a = wind ? Math.PI + (rand() - 0.5) * 1.7 : i * 2.39996 + rand();
      const reach = radius * (0.55 + 0.45 * rand());
      const foot: Vec3 = wind ? [radius * 0.4 * rand(), -0.1, (rand() - 0.5) * radius * 0.6] : [0, -0.1, 0];
      const end = add(add(foot, scale(heading(a, 0), reach)), [0, h * (0.2 + 0.4 * rand()), 0]);
      const points = curve(foot, end, far ? 2 : 4,
        add(scale(across(heading(a, 0)), (rand() - 0.5) * reach * 0.6), [0, h * 0.2, 0]));
      b.tube(points, points.map((_, k) => h * 0.06 * (1 - k / points.length)), {
        tile: bark, sides: 3, color: barkTint,
      });
      const clumps = far ? 2 : 5;
      for (let k = 0; k < clumps; k++) {
        const p = along(points, 0.3 + (0.7 * (k + rand() * 0.5)) / clumps);
        for (let j = 0; j < 2; j++) spray(p, j === 0 ? 0.2 : 1, size * (0.75 + 0.5 * rand()));
      }
    }
    for (let i = 0; wind && i < 4; i++) {
      const foot: Vec3 = [(rand() - 0.6) * radius, 0, (rand() - 0.5) * radius * 0.7];
      const top = add(foot, [-h * 0.3, h * (1 + 0.4 * rand()), 0]);
      b.tube([foot, top], [h * 0.035, h * 0.008], { tile: bark, sides: 3, color: barkTint });
      for (let k = 0; k < (far ? 2 : 5); k++) spray(along([foot, top], 0.45 + 0.55 * rand()), 0.5, size * 0.8);
    }
    b.crown(mark, [0, -h * 0.3, 0], [radius + size, h * 1.3, radius + size], 0.6, 0.5);
  };
}
