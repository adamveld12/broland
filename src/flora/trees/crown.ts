/**
 * Trees of trunk, limbs, branches and leaf clumps: broadleaves, pines, umbrella
 * and weeping crowns, multi-stemmed dwarfs, and their roots.
 */
import type { Vec3 } from "../../contracts.ts";
import { across, add, along, curve, heading, lerp, scale, sub, unit } from "../builder.ts";
import type { Grow, Grower } from "./grow.ts";
import type { Leaves } from "./tiles.ts";

export interface Crown {
  bark: number;
  leaves: Leaves;
  /** Multiplies the leaf and bark colours. */
  tint?: Vec3;
  barkTint?: Vec3;
  /** Trunk radius at breast height, share of height. */
  trunk: number;
  /** Height at which the limbs leave the trunk, share of height. */
  fork: number;
  /** The trunk carries on to the top. */
  leader?: boolean;
  limbs: number;
  /** Bottom of the crown, and its radius, shares of height. */
  bottom: number;
  radius: number;
  /** Clumps gather on the upper surface: 0 a ball, 1 a flat-topped umbrella. */
  flat?: number;
  /** The crown narrows upward: 0 not, 1 to a point. */
  taper?: number;
  clumps: number;
  /** Card size, share of height. */
  clump: number;
  /** Cards per clump. */
  cards?: number;
  /** Cards lie level (1) or stand at random (0). */
  lie?: number;
  /** Crookedness of trunk and limbs. */
  gnarl?: number;
  stems?: number;
  /** Bare dead limbs that stick out of the crown. */
  snags?: number;
  /** Length of hanging shoots, share of height. */
  hang?: number;
  /** Widening of the trunk's foot, times its radius. */
  flare?: number;
  roots?: "buttress" | "planks" | "stilts" | "knees" | "lattice";
  /** Foliage is tufts on bent cards, springing from the branch ends. */
  needles?: boolean;
  /** Spiral fluting of trunk and limbs, radians per ring. */
  twist?: number;
  /** The windward half of the crown is dead: no foliage there. */
  halfDead?: boolean;
}

export function crownTree(spec: Crown): Grower {
  return (grow: Grow) => {
    const { b, rand, h, far } = grow;
    const {
      bark, leaves, tint = [1, 1, 1], barkTint = [1, 1, 1], stems = 1, gnarl = 0.3,
      flat = 0, taper = 0, lie = 0, flare = 0.5, roots, twist, needles = false,
    } = spec;
    const fluted = twist === undefined ? undefined : (a: number, i: number) => 1 + 0.24 * Math.sin(a * 3 + i * twist);
    const jitter = (amount: number): Vec3 =>
      [(rand() - 0.5) * amount, (rand() - 0.5) * amount * 0.6, (rand() - 0.5) * amount];
    const radius = spec.radius * h;
    const bottom = spec.bottom * h;
    const ry = (h - bottom) / 2;
    const center: Vec3 = [0, bottom + ry, 0];
    const r0 = spec.trunk * h;
    const sides = far ? 5 : roots === "buttress" ? 28 : r0 > 0.25 ? 10 : 7;
    /** Points that branches may leave from. */
    const joints: { p: Vec3; r: number }[] = [];
    const woody = (points: Vec3[], from: number, to: number, around: number) => {
      const radii = points.map((_, i) => lerp(from, to, i / (points.length - 1)));
      for (let i = 1; i < points.length; i++) joints.push({ p: points[i], r: radii[i] });
      // A collar where it leaves its parent.
      const collar = add(points[0], sub(points[1], points[0]), 0.3);
      b.tube([points[0], collar, ...points.slice(1)], [from * 1.55, from * 1.02, ...radii.slice(1)],
        { tile: bark, sides: around, color: barkTint, sway: [0, 0.15], cap: to, shape: fluted });
    };

    for (let stem = 0; stem < stems; stem++) {
      const azimuth = (stem / stems) * 2 * Math.PI + rand();
      const out = stems > 1 ? heading(azimuth, 0) : [0, 0, 0] as Vec3;
      const foot: Vec3 = scale(out, r0 * 1.5);
      const top = add(add(foot, out, radius * 0.35), [0, spec.fork * h, 0]);
      const bend = jitter(gnarl * spec.fork * h * 0.35);
      const path = (t: number) => add(add(foot, sub(top, foot), t), bend, 4 * t * (1 - t));
      // Close together near the ground, where the foot widens.
      const stops = far ? [0, 0.12, 0.5, 1] : [0, 0.05, 0.14, 0.3, 0.55, 0.78, 1];
      const points = stops.map((t) => add(path(t), [0, t === 0 ? -0.4 : 0, 0]));
      const widths = stops.map((t) => r0 * (1 - 0.3 * t + flare * Math.max(0, 1 - t / 0.14) ** 2));
      const fins = 5 + Math.floor(rand() * 3);
      b.tube(points, widths, {
        tile: bark, sides, color: barkTint, cap: r0 * 0.6,
        shape: roots === "buttress"
          ? (a, i) => 1 + Math.max(0, 1 - stops[i] / 0.32) * 2.6 * Math.max(0, Math.cos(a * fins)) ** 6
          : fluted ?? ((a) => 1 + 0.08 * gnarl * Math.sin(a * 3 + stem)),
      });
      joints.push({ p: top, r: r0 * 0.7 });
      let spine = [top];
      if (spec.leader) {
        const tip: Vec3 = add([0, bottom + ry * 1.7, 0], jitter(radius * 0.2));
        spine = curve(top, tip, far ? 2 : 5, jitter(gnarl * radius * 0.4));
        woody(spine, r0 * 0.7, r0 * 0.08, far ? 4 : 6);
      }
      const limbs = Math.max(2, Math.round(spec.limbs / stems));
      for (let i = 0; i < limbs; i++) {
        const a = stems > 1 ? azimuth + (i - (limbs - 1) / 2) * 0.9 : ((i + rand() * 0.6) / limbs) * 2 * Math.PI;
        const t = spine.length > 1 ? (i / limbs) * 0.75 : 0;
        // Inside the trunk, below its end.
        const start = spine.length > 1 ? along(spine, t) : add(top, [0, -r0, 0]);
        const rise = spec.leader ? Math.min(t + 0.15, 0.8) : 0.25 + 0.6 * rand();
        const reach = radius * 0.7 * (1 - taper * rise);
        const end: Vec3 = [Math.cos(a) * reach, bottom + 2 * ry * rise * (1 - 0.3 * flat) + flat * ry, Math.sin(a) * reach];
        const elbow = add(jitter(gnarl * radius * 0.5), [0, (spec.leader ? 0.05 : 0.22) * ry, 0]);
        const width = r0 * (spec.leader ? 0.34 : 0.55) / Math.sqrt(stems > 1 ? 1.5 : 1);
        woody(curve(start, end, far ? 2 : 4, elbow), width, width * (spec.halfDead ? 0.05 : 0.25), far ? 3 : 5);
      }
    }

    for (let i = 0; i < (spec.snags ?? 0); i++) {
      const a = (i + rand()) * 2.39996;
      const from: Vec3 = [0, spec.fork * h * (0.6 + 0.5 * rand()), 0];
      const out = radius * (0.5 + 0.6 * rand());
      const end: Vec3 = [Math.cos(a) * out, h * (0.55 + 0.45 * rand()), Math.sin(a) * out];
      const points = curve(from, end, far ? 2 : 5, add(jitter(gnarl * radius), [0, -0.1 * h, 0]));
      b.tube(points, points.map((_, k) => r0 * 0.38 * (1 - k / (points.length - 1)) ** 1.3 + 0.012),
        { tile: bark, sides: far ? 3 : 6, color: [barkTint[0] * 1.05, barkTint[1] * 1.08, barkTint[2] * 1.12], cap: 0.2 });
    }

    // Spread the clumps: of a few random places in the crown, take the one farthest from the rest.
    const count = Math.max(3, Math.round(spec.clumps * (far ? 0.29 : 1)));
    const places: Vec3[] = [];
    while (places.length < count) {
      let best: Vec3 = center, room = -1;
      for (let i = 0; i < 6; i++) {
        const y = lerp(rand() * 2 - 1, rand() ** 0.7, flat);
        const a = rand() * 2 * Math.PI;
        const out = (0.45 + 0.55 * Math.sqrt(rand())) * Math.sqrt(Math.max(0, 1 - y * y * (1 - 0.6 * flat)));
        const narrow = 1 - taper * (y * 0.5 + 0.5) * 0.85;
        const p: Vec3 = [
          Math.cos(a) * out * radius * narrow,
          center[1] + y * ry * (0.92 - 0.2 * flat * (out * out)),
          Math.sin(a) * out * radius * narrow,
        ];
        const gap = places.reduce((least, q) => Math.min(least, Math.hypot(...sub(p, q))), Infinity);
        if (gap > room && !(spec.halfDead && p[0] > radius * 0.1)) [best, room] = [p, gap];
      }
      places.push(best);
    }

    const size = spec.clump * h * (far ? 1.75 : 1);
    if (!far) {
      for (const p of places) {
        let near = joints[0], cost = Infinity;
        for (const joint of joints) {
          const c = Math.hypot(...sub(p, joint.p)) + 1.5 * Math.max(0, joint.p[1] - p[1]);
          if (c < cost) [near, cost] = [joint, c];
        }
        const width = Math.min(near.r * 0.7, r0 * 0.2);
        const points = curve(near.p, p, 2, add(jitter(gnarl * cost * 0.4), [0, cost * 0.08, 0]));
        b.tube(points, [width * 1.6, width * 0.6, width * 0.15], { tile: bark, sides: 3, color: barkTint, sway: [0.1, 0.4] });
      }
    }

    const mark = b.mark();
    const cards = far ? Math.min(3, spec.cards ?? 3) : spec.cards ?? 4;
    for (const p of places) {
      const outward = unit([p[0], 0, p[2]]);
      for (let i = 0; i < cards; i++) {
        // The first card of a level crown stands, so that it has a body from the side.
        const level = i === 0 ? lie * 0.3 : lie;
        const turn = heading(rand() * 2 * Math.PI, 0);
        const upright = unit(add([0, 1, 0], jitter(1.6)));
        const flatAxis = unit(add(add(turn, outward, 0.5), [0, 0.12, 0]));
        const axis = unit([
          lerp(upright[0], flatAxis[0], level), lerp(upright[1], flatAxis[1], level), lerp(upright[2], flatAxis[2], level),
        ]);
        const width = size * (0.85 + 0.3 * rand());
        const base = add(add(p, jitter(size * 0.6)), axis, needles ? -width * 0.4 : -width / 2);
        b.card({
          bend: needles ? [0, -width * 0.28, 0] : undefined, segments: needles && !far ? 2 : 1,
          tile: leaves.tile, base, axis: scale(axis, width), side: across(axis, (rand() - 0.5) * 2 * (1 - level) + i * 1.1 * (1 - level)),
          width, color: scale(tint, 0.85 + 0.3 * rand()), sway: [0.4, 1],
        });
      }
      if (spec.hang) {
        for (let i = 0; i < (far ? 1 : 2); i++) {
          const base = add(p, jitter(size));
          const length = Math.min(spec.hang * h * (0.6 + 0.6 * rand()), base[1] - 0.4);
          const side = heading(rand() * 2 * Math.PI, 0);
          b.card({
            tile: leaves.tile, base, axis: [outward[0] * length * 0.12, -length, outward[2] * length * 0.12], side,
            width: size * (far ? 1.2 : 0.8), color: tint, sway: [0.4, 1],
            bend: scale(outward, length * 0.15), segments: far ? 1 : 3,
          });
        }
      }
    }
    b.crown(mark, center, [radius + size / 2, ry + size / 2, radius + size / 2], 0.75, 0.38);

    if (roots === "stilts") {
      const n = far ? 5 : 14;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * 2 * Math.PI + rand();
        const reach = r0 * 2 + radius * (0.25 + 0.4 * rand());
        const foot: Vec3 = [Math.cos(a) * reach, -0.4, Math.sin(a) * reach];
        const high = spec.fork * h * (0.5 + 0.7 * rand());
        const arch: Vec3 = [Math.cos(a) * reach * 0.3, high * 0.35, Math.sin(a) * reach * 0.3];
        b.tube(curve([0, high, 0], foot, far ? 2 : 5, arch), r0 * 0.2, { tile: bark, sides: far ? 3 : 5, color: barkTint });
      }
    }
    if (roots === "lattice") {
      // Roots that wound down the host from both sides and grew together where they cross.
      const n = far ? 5 : 12;
      const rings = far ? 4 : 10;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * 2 * Math.PI;
        const turn = (i % 2 === 0 ? 1 : -1) * (1.6 + 1.2 * rand());
        const high = spec.fork * h * (0.75 + 0.45 * rand());
        const points = Array.from({ length: rings + 1 }, (_, k): Vec3 => {
          const t = k / rings;
          const out = r0 * (1.02 + 1.5 * t ** 5 + 0.14 * Math.sin(k * 2.3 + i));
          return [Math.cos(a + turn * t) * out, lerp(high, -0.4, t), Math.sin(a + turn * t) * out];
        });
        b.tube(points, r0 * (0.14 + 0.14 * rand()), { tile: bark, sides: far ? 3 : 5, color: barkTint });
      }
      // A few free roots hang from the crown.
      for (let i = 0; i < (far ? 0 : 6); i++) {
        const a = rand() * 2 * Math.PI;
        const out = radius * (0.2 + 0.5 * rand());
        const from: Vec3 = [Math.cos(a) * out, bottom + ry * 0.4, Math.sin(a) * out];
        b.tube(curve(from, [from[0], rand() * bottom * 0.5, from[2]], 4, jitter(0.8)), r0 * 0.04,
          { tile: bark, sides: 3, color: barkTint, sway: [0, 0.4] });
      }
    }
    if (roots === "planks") {
      const n = 6;
      for (let i = 0; i < n; i++) {
        const a = ((i + 0.5 * rand()) / n) * 2 * Math.PI;
        const reach = r0 * (3.8 + 2 * rand());
        const high = h * (0.1 + 0.025 * rand());
        const stops = far ? [0, 0.4, 1] : [0, 0.15, 0.32, 0.52, 0.75, 1];
        const bow = (rand() - 0.5) * 0.6;
        // Upright from the trunk's axis outward, so that the whole inner edge is in the trunk.
        for (const face of [-1, 1]) {
          const edge = (rise: number, thick: number) => stops.map((t): Vec3 => {
            const at = a + bow * t * (1 - t);
            const out = reach * t;
            const off = face * thick * (1 - 0.7 * t);
            const top = high * (1 - t) ** 1.7 + 0.15;
            return [
              Math.cos(at) * out - Math.sin(at) * off,
              lerp(-0.4, top, rise),
              Math.sin(at) * out + Math.cos(at) * off,
            ];
          });
          b.surface(
            [edge(0, 0.2), edge(0.55, 0.12), edge(1, 0.02)], (p) => [Math.hypot(p[0], p[2]) / 1.5, p[1] / 1.5], bark,
            () => barkTint, [-Math.sin(a) * face, 0.2, Math.cos(a) * face],
          );
        }
      }
    }
    if (roots === "knees" && !far) {
      for (let i = 0; i < 9; i++) {
        const a = rand() * 2 * Math.PI;
        const d = r0 * 2.5 + rand() * radius * 0.6;
        const foot: Vec3 = [Math.cos(a) * d, -0.2, Math.sin(a) * d];
        const high = 0.6 + rand() * 1.3;
        b.tube([foot, add(foot, [0, high * 0.6, 0]), add(foot, [0, high, 0])], [r0 * 0.28, r0 * 0.16, r0 * 0.09],
          { tile: bark, sides: 6, color: barkTint, cap: 0.08 });
      }
    }
  };
}
