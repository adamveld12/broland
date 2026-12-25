/**
 * The ground plant growers. Clumps are uneven and their feet lie below the root,
 * so that they sit on sloping ground and tile without a visible repeat.
 */
import type { Vec3 } from "../../contracts.ts";
import { add, heading, type MeshBuilder, scale, unit } from "../builder.ts";
import { between, centred, type Grow, type Rng, tint, vary } from "../shrubs/common.ts";
import * as T from "./tiles.ts";

const TAU = 2 * Math.PI;
const GOLDEN = 2.39996;

/** Shades a clump as one low mound, darker at its foot. */
function mound(b: MeshBuilder, from: number, h: number, r: number, inner = 0.45): void {
  b.crown(from, [0, -h * 0.15, 0], [r * 1.2, h * 0.9, r * 1.2], 0.75, inner);
}

/** `count` cards of leaves from around the foot, leaning out and bowing over. */
function tussock(
  b: MeshBuilder, rnd: Rng, h: number, r: number, detail: 0 | 1,
  o: { tile: number; color: number; dry?: number; count: number; droop: number; wide: number },
): void {
  const count = Math.max(3, Math.round(o.count / (detail ? 4 : 1)));
  const turn = rnd() * TAU;
  const color = tint(o.color);
  const from = b.mark();
  for (let i = 0; i < count; i++) {
    const a = turn + i * GOLDEN + between(rnd, -0.4, 0.4);
    const out = Math.sqrt((i + rnd()) / count);
    const foot: Vec3 = [Math.cos(a) * out * r * 0.4, -0.05 - out * r * 0.2, Math.sin(a) * out * r * 0.4];
    const length = h * between(rnd, 0.7, 1.05) + 0.06;
    const lean = out * between(rnd, 0.25, 0.75);
    const dir = unit([Math.cos(a) * lean, 1, Math.sin(a) * lean]);
    const side = heading(a + Math.PI / 2 + between(rnd, -0.6, 0.6), 0);
    const dry = o.dry !== undefined && rnd() < 0.25;
    b.card({
      tile: o.tile, base: foot, axis: scale(dir, length), side,
      width: Math.min(length * o.wide, r * 1.5) * (detail ? 1.6 : 1),
      color: vary(dry ? tint(o.dry!) : color, rnd, 0.18), sway: [0, 1], segments: detail ? 1 : 3,
      bend: [Math.cos(a) * length * o.droop * out, -length * o.droop * 0.5 * out, Math.sin(a) * length * o.droop * out],
    });
  }
  mound(b, from, h, r);
}

/** A thin upright stalk, as a narrow card. */
function stalk(b: MeshBuilder, foot: Vec3, top: Vec3, width: number, color: Vec3): void {
  const axis: Vec3 = [top[0] - foot[0], top[1] - foot[1], top[2] - foot[2]];
  b.card({ tile: T.STALK, base: foot, axis, side: unit([-axis[2] - 0.01, 0, axis[0] + 0.01]), width, color, sway: [0, 1] });
}

/** A grass or sedge: leaves, and stalks carrying seed heads above them. */
export function grass(o: {
  tile?: number;
  color: number;
  dry?: number;
  /** Leaf cards. */
  count?: number;
  droop?: number;
  /** Card width over length. */
  wide?: number;
  /** Leaf height as a share of the whole. */
  leaves?: number;
  head?: { tile: number; color: number; count: number; size: number; narrow?: number; nod?: number };
}): Grow {
  return (b, rnd, h, r, detail) => {
    const head = o.head;
    const leaves = h * (o.leaves ?? (head ? 0.6 : 1));
    tussock(b, rnd, leaves, r, detail, {
      tile: o.tile ?? T.BLADES, color: o.color, dry: o.dry, count: o.count ?? 11, droop: o.droop ?? 0.35, wide: o.wide ?? 0.65,
    });
    if (!head) return;
    const count = Math.max(2, Math.round(head.count / (detail ? 3 : 1)));
    const color = tint(head.color);
    const turn = rnd() * TAU;
    for (let i = 0; i < count; i++) {
      const a = turn + i * GOLDEN;
      const out = r * between(rnd, 0.15, 0.85);
      const top = h * between(rnd, 0.72, 1);
      // The card is stalk below and head above, so it reaches from the ground up.
      const lean = head.nod ?? 0.12;
      const tip: Vec3 = [Math.cos(a) * out, top, Math.sin(a) * out];
      const size = Math.min(head.size * (detail ? 1.3 : 1), top);
      const up = unit([Math.cos(a) * lean * 2 + rnd() * 0.1, 1, Math.sin(a) * lean * 2 + rnd() * 0.1]);
      const base = add(add(tip, up, -size), [0, 1, 0], size * lean);
      stalk(b, [tip[0] * 0.3, -0.05 - out * 0.15, tip[2] * 0.3], base, Math.max(0.008, h * 0.008), tint(o.color));
      b.card({
        tile: head.tile, base, axis: scale(up, size), side: heading(a + between(rnd, 0.9, 2.2), 0),
        width: size * (head.narrow ?? 0.7), color: vary(color, rnd, 0.15), sway: [0.7, 1],
        segments: detail ? 1 : 2, bend: [Math.cos(a) * size * lean, -size * lean, Math.sin(a) * size * lean],
      });
    }
  };
}

/** Tall canes in a stand: reed, cattail, papyrus, elephant grass, horsetail. */
export function reeds(o: {
  color: number;
  /** Leaf card tile and count per cane. */
  tile: number;
  canes: number;
  leaves: number;
  /** Leaf length as a share of the height. */
  leaf: number;
  head?: { tile: number; color: number; size: number; share: number; crossed?: boolean };
}): Grow {
  return (b, rnd, h, r, detail) => {
    const canes = Math.max(3, Math.round(o.canes / (detail ? 3 : 1)));
    const leaves = detail ? 1 : o.leaves;
    const color = tint(o.color);
    const from = b.mark();
    const turn = rnd() * TAU;
    const tops: Vec3[] = [];
    for (let i = 0; i < canes; i++) {
      const a = turn + i * GOLDEN;
      const out = Math.sqrt((i + rnd()) / canes) * r * 0.75;
      // Deeper the farther out, so that no foot shows on a slope.
      const foot: Vec3 = [Math.cos(a) * out, -0.06 - out * 0.5, Math.sin(a) * out];
      const top: Vec3 = [foot[0] * 1.3 + (rnd() - 0.5) * h * 0.1, h * between(rnd, 0.7, 0.98), foot[2] * 1.3 + (rnd() - 0.5) * h * 0.1];
      tops.push(top);
      stalk(b, foot, top, h * 0.012 + 0.006, vary(color, rnd, 0.15));
      for (let k = 0; k < leaves; k++) {
        const t = (k + rnd()) / leaves * 0.6;
        const base: Vec3 = [foot[0] + (top[0] - foot[0]) * t, foot[1] + (top[1] - foot[1]) * t, foot[2] + (top[2] - foot[2]) * t];
        const length = h * o.leaf * between(rnd, 0.75, 1.15) * (detail ? 1.25 : 1);
        const b2 = a + k * 2.5 + rnd();
        const dir = unit([Math.cos(b2) * 0.3, 1, Math.sin(b2) * 0.3]);
        b.card({
          tile: o.tile, base, axis: scale(dir, length), side: heading(b2 + Math.PI / 2, 0),
          width: length * (detail ? 0.8 : 0.5), color: vary(color, rnd, 0.18), sway: [t, 0.9],
          segments: detail ? 1 : 2, bend: [Math.cos(b2) * length * 0.18, -length * 0.08, Math.sin(b2) * length * 0.18],
        });
      }
    }
    mound(b, from, h, r, 0.55);
    const head = o.head;
    if (!head) return;
    const size = h * head.size;
    const count = Math.max(2, Math.round(canes * head.share));
    for (let i = 0; i < count; i++) {
      const top = tops[i];
      const card = { tile: head.tile, base: add(top, [0, 1, 0], -size * 0.4), axis: [0, size, 0] as Vec3, side: heading(rnd() * TAU, 0), width: size, color: vary(tint(head.color), rnd, 0.12), sway: [0.8, 1] as const };
      if (head.crossed && detail === 0) b.crossed(card, 3);
      else b.card(card);
    }
  };
}

/** Fronds arching from one crown. */
export function fern(o: { color: number; fronds: number; tile?: number; wide: number; rise: number }): Grow {
  return (b, rnd, h, r, detail) => {
    const count = Math.max(4, Math.round(o.fronds / (detail ? 2.5 : 1)));
    const color = tint(o.color);
    const turn = rnd() * TAU;
    for (let i = 0; i < count; i++) {
      const a = turn + i * GOLDEN + between(rnd, -0.2, 0.2);
      const t = (i + rnd()) / count;
      // A shuttlecock: young fronds stand in the middle, older ones lean out, all arch over at the tip.
      const elevation = o.rise - 0.45 * t + between(rnd, -0.08, 0.08);
      const length = Math.min(h * 2.1, r * 1.9) * between(rnd, 0.85, 1.05);
      const dir = heading(a, elevation);
      const out = heading(a, 0);
      const arch = length * (0.22 + 0.25 * t);
      const width = length * o.wide * (detail ? 1.3 : 1);
      b.card({
        tile: o.tile ?? T.FROND, base: [out[0] * 0.03, -0.05, out[2] * 0.03], axis: scale(dir, length),
        side: heading(a + Math.PI / 2 + between(rnd, -0.2, 0.2), 0), width,
        color: vary(color, rnd, 0.16), sway: [0, 0.8], segments: detail ? 2 : 4, fold: detail ? 0 : width * 0.14,
        bend: [out[0] * arch, -arch * 1.7, out[2] * arch],
      });
    }
    mound(b, 0, h, r, 0.4);
  };
}

/** Flowering herbs: a low tuft of leaves and heads on stalks. */
export function flowers(o: {
  leaf: number;
  /** Tile of the leaves, and their height as a share of the whole. */
  tile?: number;
  leaves?: number;
  head: number;
  color: number;
  count: number;
  /** Width of a head, metres. */
  size: number;
  /** Heads are upright spikes rather than faces turned up. */
  upright?: boolean;
}): Grow {
  return (b, rnd, h, r, detail) => {
    tussock(b, rnd, h * (o.leaves ?? 0.45), r, detail, {
      tile: o.tile ?? T.BLADES, color: o.leaf, count: 7, droop: 0.4, wide: 0.9,
    });
    const count = Math.max(2, Math.round(o.count / (detail ? 2.5 : 1)));
    const size = o.size * (detail ? 1.35 : 1);
    const color = tint(o.color);
    const turn = rnd() * TAU;
    for (let i = 0; i < count; i++) {
      const a = turn + i * GOLDEN;
      const out = Math.sqrt((i + rnd()) / count) * r * 0.85;
      const top: Vec3 = [Math.cos(a) * out, h * between(rnd, 0.65, 1) - (o.upright ? size : 0), Math.sin(a) * out];
      stalk(b, [top[0] * 0.3, -0.04 - out * 0.15, top[2] * 0.3], top, Math.max(0.006, h * 0.012), tint(o.leaf));
      const tone = vary(color, rnd, 0.1);
      if (o.upright) {
        const card = { tile: o.head, base: add(top, [0, 1, 0], -size * 0.25), axis: [0, size * 1.25, 0] as Vec3, side: heading(rnd() * TAU, 0), width: size * 0.62, color: tone, sway: [0.8, 1] as const };
        if (detail === 0) b.crossed(card);
        else b.card(card);
      } else {
        // Tipped a little to a side of its own, so that it shows from standing height.
        const card = { tile: o.head, color: tone, sway: [0.8, 0.8] as const };
        const a2 = rnd() * TAU;
        centred(b, top, heading(a2, between(rnd, 0.35, 0.9)), 0, size, size, card);
        if (detail === 0) centred(b, top, heading(a2 + 2, between(rnd, 0, 0.3)), 0, size, size, card);
      }
    }
  };
}

/** Horsetail: straight stems, each a stack of thin whorls. */
export function horsetail(o: { color: number; stems: number }): Grow {
  return (b, rnd, h, r, detail) => {
    const stems = Math.round(o.stems / (detail ? 4 : 1));
    const color = tint(o.color);
    const turn = rnd() * TAU;
    for (let i = 0; i < stems; i++) {
      const a = turn + i * GOLDEN;
      const out = Math.sqrt((i + rnd()) / stems) * r * 0.85;
      const tall = h * between(rnd, 0.6, 1.05);
      const card = {
        tile: T.HORSETAIL, base: [Math.cos(a) * out, -0.04 - out * 0.5, Math.sin(a) * out] as Vec3,
        axis: [(rnd() - 0.5) * tall * 0.15, tall + out * 0.5, (rnd() - 0.5) * tall * 0.15] as Vec3,
        side: heading(rnd() * TAU, 0), width: tall * (detail ? 0.6 : 0.42), color: vary(color, rnd, 0.16), sway: [0, 1] as const,
      };
      if (detail === 0) b.crossed(card);
      else b.card(card);
    }
    mound(b, 0, h, r, 0.55);
  };
}

/**
 * Moss, lichen and cushion plants: low uneven hummocks whose rims run well under
 * the ground, their outlines broken by short shoots.
 */
export function carpet(o: { tile: number; color: number; bloom?: { tile: number; color: number; count: number; size: number } }): Grow {
  return (b, rnd, h, r, detail) => {
    const sides = 8;
    const color = tint(o.color);
    const turn = rnd() * TAU;
    const mounds = [0, 1, 2].map((i) => {
      const a = turn + (i * TAU) / 3 + between(rnd, -0.5, 0.5);
      const radius = r * between(rnd, 0.42, 0.62);
      const out = (r - radius) * (i ? 1 : 0.4);
      return { x: Math.cos(a) * out, z: Math.sin(a) * out, radius, height: h * between(rnd, 0.3, 0.55) };
    });
    for (const m of detail ? [{ ...mounds[0], x: 0, z: 0, radius: r * 0.8 }] : mounds) {
      // Every point of the two outer rings strays on its own, so that no polygon shows.
      const ring = (wide: number, high: number): Vec3[] => {
        const points = Array.from({ length: sides }, (_, k): Vec3 => {
          const a = ((k + between(rnd, -0.3, 0.3)) / sides) * TAU;
          const d = m.radius * wide * between(rnd, 0.7, 1.25);
          const y = high < 0 ? -0.55 * m.radius : m.height * high * between(rnd, 0.55, 1.35);
          return [m.x + Math.cos(a) * d, y, m.z + Math.sin(a) * d];
        });
        return [...points, points[0]];
      };
      const tone = vary(color, rnd, 0.14);
      const top: Vec3 = [m.x, m.height, m.z];
      const from = b.mark();
      b.surface([ring(1.2, -1), ring(0.72, 0.7), Array<Vec3>(sides + 1).fill(top)], (p) => [p[0] * 4, p[2] * 4], o.tile,
        (row) => scale(tone, [0.6, 0.85, 1][row]));
      b.crown(from, [m.x, -m.radius, m.z], [m.radius, m.radius + m.height, m.radius], 0.85, 0.85);
    }
    const shoots = detail ? 0 : o.bloom ? 12 : 24;
    for (let i = 0; i < shoots; i++) {
      const m = mounds[i % mounds.length];
      const d = Math.sqrt((i + rnd()) / shoots) * 1.05, a = turn + i * GOLDEN;
      const size = r * between(rnd, 0.22, 0.34);
      const y = m.height * Math.max(1 - d * d, 0);
      centred(b, [m.x + Math.cos(a) * d * m.radius, y + size * 0.12, m.z + Math.sin(a) * d * m.radius],
        [(rnd() - 0.5) * 0.8, 1, (rnd() - 0.5) * 0.8], rnd() * TAU, size, Math.min(size * 0.55, h * 0.6), {
          tile: T.SHOOTS, color: vary(color, rnd, 0.25),
        });
    }
    const bloom = o.bloom;
    if (!bloom) return;
    for (let i = 0; i < Math.ceil(bloom.count / (detail ? 6 : 1)); i++) {
      const m = mounds[i % mounds.length];
      const d = Math.sqrt(rnd()) * 0.65, a = rnd() * TAU;
      const size = bloom.size * (detail ? 2 : 1);
      const p: Vec3 = [m.x + Math.cos(a) * d * m.radius, m.height * (1 - d * d * 0.8) + 0.01, m.z + Math.sin(a) * d * m.radius];
      centred(b, p, heading(rnd() * TAU, between(rnd, 0.1, 0.5)), 0, size, size, { tile: bloom.tile, color: tint(bloom.color) });
    }
  };
}
