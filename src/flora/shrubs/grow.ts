/** The shrub growers. Each fills a height `h` and reach `r` with stems reaching below the ground. */
import type { Vec3 } from "../../contracts.ts";
import { add, along, curve, heading, type MeshBuilder, scale, sub, unit } from "../builder.ts";
import { between, centred, type Grow, type Rng, tint, vary } from "./common.ts";
import * as T from "./tiles.ts";

/** Flowers or berries set among the foliage. */
export interface Bloom {
  color: number;
  count: number;
  /** Width of one patch, metres. */
  size: number;
  tile?: number;
}

const TAU = 2 * Math.PI;
const GOLDEN = 2.39996;

/** Lays `bloom` patches on the points that `at` picks, facing outward and up. */
function blooms(b: MeshBuilder, rnd: Rng, bloom: Bloom, detail: 0 | 1, at: (i: number, n: number) => Vec3): void {
  // Scaled down, so that flowers stay accents.
  const n = Math.ceil((bloom.count * 0.6) / (detail ? 6 : 1));
  const size = bloom.size * (detail ? 2 : 1);
  for (let i = 0; i < n; i++) {
    const p = at(i, n);
    const card = { tile: bloom.tile ?? T.BLOSSOM, color: vary(tint(bloom.color), rnd, 0.12), sway: [0.3, 0.3] as const };
    // One upright and one lying, so that the patch shows from the side and from above.
    centred(b, p, [(rnd() - 0.5) * 0.6, 1, (rnd() - 0.5) * 0.6], rnd() * TAU, size, size, card);
    if (detail === 0) centred(b, p, heading(rnd() * TAU, between(rnd, -0.2, 0.3)), 0, size, size, card);
  }
}

/** A dense rounded bush made of a few lobes of leaf clusters on short stems. */
export function bush(o: {
  leaf: number;
  color: number;
  cards: number;
  /** Card width as a share of the reach. */
  size: number;
  /** Lobes that give the outline its bumps. */
  lobes?: number;
  /** Narrowing towards the top: 0 a dome, 1 a cone. */
  cone?: number;
  stem?: number;
  bloom?: Bloom;
}): Grow {
  return (b, rnd, tall, half, detail) => {
    // Cards reach past the lobes they surround.
    const h = tall * 0.85, r = half * 0.8;
    const size = o.size * r * (detail ? 1.9 : 1);
    const lobeCount = o.lobes ?? 6;
    const turn = rnd() * TAU;
    const lobes = Array.from({ length: lobeCount }, (_, i) => {
      // The first lobe tops the bush; the others ring it.
      const out = i === 0 ? 0 : between(rnd, 0.4, 0.62);
      const y = i === 0 ? 0.68 : between(rnd, 0.28, 0.55);
      const a = turn + (i * TAU) / (lobeCount - 1) + between(rnd, -0.4, 0.4);
      const narrow = 1 - (o.cone ?? 0) * y * 0.75;
      return {
        at: [Math.cos(a) * out * r * narrow, y * h, Math.sin(a) * out * r * narrow] as Vec3,
        r: r * (i === 0 ? 0.55 : between(rnd, 0.38, 0.52)) * narrow,
        h: h * (i === 0 ? 0.32 : between(rnd, 0.24, 0.34)),
      };
    });
    for (const lobe of detail ? lobes.slice(0, 3) : lobes) {
      const points = curve([0, -0.15, 0], lobe.at, detail ? 1 : 2, [lobe.at[0] * 0.15, h * 0.06, lobe.at[2] * 0.15]);
      const thick = 0.012 + r * 0.035;
      b.tube(points, points.map((_, k) => thick * (1 - 0.7 * (k / (points.length - 1)))), {
        tile: T.STEM, sides: detail ? 3 : 4, color: tint(o.stem ?? 0x5a4a3a), sway: [0, 0.2], repeat: 0.4,
      });
    }
    const from = b.mark();
    const color = tint(o.color);
    const n = Math.round(o.cards / (detail ? 5 : 1));
    const surface = (i: number, count: number, depth: number): [Vec3, Vec3] => {
      const lobe = lobes[i % lobes.length];
      const k = Math.floor(i / lobes.length);
      const of = Math.ceil(count / lobes.length);
      const y = 1 - (1.75 * (k + rnd())) / of;
      const a = k * GOLDEN + rnd() + i;
      const flat = Math.sqrt(Math.max(1 - y * y, 0));
      const dir: Vec3 = [Math.cos(a) * flat, y, Math.sin(a) * flat];
      const p = add(lobe.at, [dir[0] * lobe.r, dir[1] * lobe.h, dir[2] * lobe.r], depth);
      return [[p[0], Math.max(p[1], size * 0.2), p[2]], dir];
    };
    for (let i = 0; i < n; i++) {
      const [p, dir] = surface(i, n, between(rnd, 0.6, 1));
      const up = add([dir[0] * 0.4, 0.75, dir[2] * 0.4], [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5], 1.3);
      const s = size * between(rnd, 0.75, 1.2);
      centred(b, p, up, rnd() * TAU, s, s, { tile: o.leaf, color: vary(color, rnd), sway: [0.15, 0.45] });
    }
    b.crown(from, [0, h * 0.45, 0], [r, h * 0.55, r], 0.75, 0.4);
    // Outside the leaves, which reach half a card beyond their middles.
    if (o.bloom) {
      blooms(b, rnd, o.bloom, detail, (i, count) => {
        const [p, dir] = surface(i, count, 1.1);
        return add(p, [dir[0], Math.max(dir[1], 0.3), dir[2]], size * 0.3);
      });
    }
  };
}

/** Many stems from one foot: hazel, creosote, ocotillo, broom, bramble. */
export function canes(o: {
  leaf: number;
  color: number;
  stems: number;
  /** Cards along each stem. */
  cards: number;
  /** Card height, metres. */
  size: number;
  /** Where the foliage begins along the stem. */
  from?: number;
  /** How far the tips fall back down, as a share of the height. */
  arch?: number;
  /** Stem thickness at the foot, metres. */
  thick: number;
  stem: number;
  /** Card width over height. */
  narrow?: number;
  bloom?: Bloom;
}): Grow {
  return (b, rnd, h, r, detail) => {
    const stems = detail ? Math.ceil(o.stems * 0.5) : o.stems;
    const cards = Math.max(1, Math.round(o.cards / (detail ? 2.5 : 1)));
    const size = o.size * (detail ? 1.6 : 1);
    const arch = (o.arch ?? 0) * h;
    const turn = rnd() * TAU;
    const paths: Vec3[][] = [];
    for (let i = 0; i < stems; i++) {
      const a = turn + i * GOLDEN + between(rnd, -0.3, 0.3);
      const out = Math.sqrt((i + 0.6) / stems) * r * 0.85;
      // Short of the height by what the cards at the tip add.
      const top = (h - o.size * 0.5) * (1 - 0.3 * (out / r) ** 2) * between(rnd, 0.85, 1) + arch;
      const foot: Vec3 = [Math.cos(a) * r * 0.06, -0.15, Math.sin(a) * r * 0.06];
      const tip: Vec3 = [Math.cos(a) * out, top, Math.sin(a) * out];
      const path = curve(foot, tip, detail ? 2 : 4,
        [-tip[0] * 0.18 + between(rnd, -0.06, 0.06) * h, h * 0.04, -tip[2] * 0.18 + between(rnd, -0.06, 0.06) * h],
        [0, -arch, 0]);
      paths.push(path);
      const thick = o.thick * between(rnd, 0.7, 1.15);
      b.tube(path, path.map((_, k) => thick * (1 - 0.75 * (k / (path.length - 1)))), {
        tile: T.STEM, sides: detail ? 3 : 4, color: vary(tint(o.stem), rnd, 0.1), sway: [0, 0.5], repeat: 0.35,
      });
    }
    const from = b.mark();
    const color = tint(o.color);
    const start = o.from ?? 0.35;
    for (const path of paths) {
      for (let k = 0; k < cards; k++) {
        const t = start + (1 - start) * ((k + between(rnd, 0.5, 1)) / cards);
        const p = along(path, t);
        const run = unit(sub(along(path, t + 0.1), along(path, t - 0.1)));
        const a = rnd() * TAU;
        const up = unit(add(run, [Math.cos(a), between(rnd, -0.2, 0.8), Math.sin(a)], 0.7));
        const s = size * between(rnd, 0.75, 1.2);
        const width = s * (o.narrow ?? 1);
        centred(b, add(p, up, s * 0.25), up, rnd() * TAU, width, s, {
          tile: o.leaf, color: vary(color, rnd), sway: [0.2 + 0.3 * t, 0.3 + 0.5 * t],
        });
      }
    }
    b.crown(from, [0, h * 0.45, 0], [r, h * 0.6, r], 0.65, 0.5);
    if (o.bloom) {
      blooms(b, rnd, o.bloom, detail, (i) => {
        const path = paths[i % paths.length];
        const p = along(path, i < paths.length ? 1 : between(rnd, 0.6, 0.95));
        return add(p, heading(rnd() * TAU, 0.6), size * (i < paths.length ? 0.4 : 0.55));
      });
    }
  };
}

/** A low, creeping cushion that follows the ground: its rim dips below the root. */
export function mat(o: { leaf: number; color: number; cards: number; size: number; bloom?: Bloom }): Grow {
  return (b, rnd, tall, r, detail) => {
    const h = tall * 0.5;
    const n = Math.round(o.cards / (detail ? 4.5 : 1));
    const size = o.size * r * (detail ? 1.8 : 1);
    const color = tint(o.color);
    const turn = rnd() * TAU;
    const wobble = [rnd() * TAU, rnd() * TAU];
    /** A point of the cushion's top, `d` (0 to 1) out along azimuth `a`. */
    const top = (d: number, a: number, level: number): Vec3 => {
      const edge = 0.82 + 0.12 * Math.sin(3 * a + wobble[0]) + 0.08 * Math.sin(5 * a + wobble[1]);
      const out = d * edge * (r - size * 0.4);
      // The rim goes down with the reach, to stay on a slope.
      const y = h * (1 - d * d) * level * (0.75 + 0.35 * Math.sin(out * 17 / r + a * 2 + wobble[0])) - 0.45 * d * d * out;
      return [Math.cos(a) * out, y, Math.sin(a) * out];
    };
    for (let i = 0; i < n; i++) {
      const d = Math.sqrt((i + 0.5) / n);
      const a = turn + i * GOLDEN;
      const p = top(d, a, between(rnd, 0.45, 1));
      // Alternately lying flat and standing, so that it reads from above and from the side.
      const flat = i % 3 !== 0;
      const up = flat
        ? unit([Math.cos(a) + rnd() - 0.5, between(rnd, -0.15, 0.55), Math.sin(a) + rnd() - 0.5])
        : unit([(rnd() - 0.5) * 0.8, 1, (rnd() - 0.5) * 0.8]);
      const s = size * between(rnd, 0.8, 1.2);
      centred(b, p, up, flat ? between(rnd, -0.4, 0.4) : rnd() * TAU, s, flat ? s : Math.min(s, tall), {
        tile: o.leaf, color: vary(color, rnd, 0.28), sway: [0, 0.1],
      });
    }
    b.crown(0, [0, -h * 0.6, 0], [r, h * 1.6, r], 0.75, 0.55);
    if (o.bloom) {
      blooms(b, rnd, o.bloom, detail, (i, count) =>
        add(top(Math.sqrt((i + rnd()) / count) * 0.9, turn + i * GOLDEN * 1.7, 1), [0, 0.02 + h * 0.15, 0]));
    }
  };
}

/** Stiff blades from one centre: agave, aloe, yucca. */
export function rosette(o: {
  color: number;
  blades: number;
  /** Blade width over length. */
  wide: number;
  /** Height of a skirted trunk as a share of the whole. */
  trunk?: number;
  /** A flower stalk, its top as a share of the height. */
  stalk?: { color: number; top: number; size: number };
}): Grow {
  return (b, rnd, h, r, detail) => {
    const n = Math.round(o.blades / (detail ? 3 : 1));
    const trunk = (o.trunk ?? 0) * h;
    const color = tint(o.color);
    const turn = rnd() * TAU;
    if (trunk > 0) {
      b.tube([[0, -0.2, 0], [0, trunk * 0.5, 0], [0, trunk, 0]], [r * 0.14, r * 0.12, r * 0.1], {
        tile: T.STEM, sides: detail ? 4 : 7, color: tint(0x6b5a40), repeat: 0.5,
      });
    }
    const length = Math.min(r * 1.05, (h - trunk) * (o.stalk ? o.stalk.top * 0.75 : 1));
    const from = b.mark();
    for (let i = 0; i < n; i++) {
      const t = (i + rnd() * 0.6) / n;
      // Young blades stand in the middle, old ones lie outermost; a trunk carries dead ones hanging.
      const elevation = trunk > 0 ? 1.4 - 2.3 * t : 1.45 - 1.3 * t + between(rnd, -0.12, 0.12);
      const dir = heading(turn + i * GOLDEN, elevation);
      const l = length * between(rnd, 0.75, 1.05) * (0.6 + 0.4 * Math.min(1, t * 2.2));
      const dead = trunk > 0 && t > 0.75;
      const base: Vec3 = [dir[0] * r * 0.05, trunk + (trunk > 0 ? -t * trunk * 0.3 : 0.02 - 0.05 * t), dir[2] * r * 0.05];
      b.card({
        tile: T.BLADE, base, axis: scale(dir, l), side: unit([-dir[2], 0, dir[0]]),
        width: l * o.wide * (detail ? 1.8 : 1), color: vary(dead ? tint(0x9a8560) : color, rnd, 0.12),
        sway: [0, 0.15], segments: detail ? 1 : 3, fold: detail ? 0 : l * o.wide * 0.22,
        bend: [0, trunk > 0 ? -l * 0.05 : l * 0.13 * (0.4 + t), 0],
      });
    }
    b.crown(from, [0, trunk, 0], [r, Math.max(h - trunk, r * 0.6), r], 0.45, 0.5);
    if (o.stalk) {
      const top = h * o.stalk.top;
      b.tube([[0, trunk, 0], [r * 0.03, (trunk + top) / 2, 0], [r * 0.02, top, r * 0.03]], [0.025, 0.02, 0.008], {
        tile: T.STEM, sides: 3, color: tint(0x8a8a50), sway: [0, 0.5],
      });
      for (let i = 0; i < (detail ? 2 : 9); i++) {
        const y = top - (i / (detail ? 2 : 9)) * (top - trunk) * 0.35;
        const s = o.stalk.size * (detail ? 2 : 1) * (0.6 + 0.6 * (i / 9));
        centred(b, [r * 0.02 + (rnd() - 0.5) * s, y, (rnd() - 0.5) * s], [0, 1, 0], rnd() * TAU, s, s * 1.2, {
          tile: T.BERRIES, color: vary(tint(o.stalk.color), rnd, 0.15), sway: [0.5, 0.5],
        });
      }
    }
  };
}

/** A lens profile from a stalk to a rounded end, `half` wide, as shares along a joint. */
const PAD = [0.3, 0.72, 0.96, 1, 0.82, 0.42];

/** Prickly pear: flat pads budding from the rims of others. */
export function pads(o: { color: number; fruit: number }): Grow {
  return (b, rnd, h, r, detail) => {
    const long = h * 0.4;
    const color = tint(o.color);
    const limit = detail ? 8 : 12;
    const queue: [Vec3, Vec3, number][] = [];
    const roots = 4;
    for (let i = 0; i < roots; i++) {
      const a = (i / roots) * TAU + rnd();
      const out = between(rnd, 0.15, 0.55);
      queue.push([[Math.cos(a) * out * r, -0.08 - out * r * 0.5, Math.sin(a) * out * r], unit([Math.cos(a) * out, 1, Math.sin(a) * out]), 1]);
    }
    for (let i = 0; i < queue.length && i < limit; i++) {
      const [base, dir, level] = queue[i];
      const l = long * between(rnd, 0.8, 1.15) * (1 - 0.1 * (level - 1));
      const profile = detail ? [0.35, 1, 0.55] : PAD;
      const points = curve(base, add(base, dir, l), profile.length - 1);
      const flat = 0.28;
      b.tube(points, profile.map((w) => w * l * 0.43), {
        tile: T.CACTUS_SKIN, sides: detail ? 4 : 8, color: vary(color, rnd, 0.15), repeat: l * 0.9,
        sway: [0, 0], cap: l * 0.05,
        shape: (angle) => flat / Math.hypot(flat * Math.cos(angle), Math.sin(angle)),
      });
      const rim = unit([-dir[2] + (rnd() - 0.5), 0, dir[0] + (rnd() - 0.5)]);
      for (const s of [-1, 1]) {
        if (rnd() < 0.2) continue;
        const next = unit(add(add(scale(dir, 0.8), rim, s * between(rnd, 0.35, 0.9)), [0, 0.5, 0]));
        const at = add(add(base, dir, l * 0.82), rim, s * l * 0.22);
        if (at[1] + next[1] * long < h * 1.05 && Math.hypot(at[0], at[2]) < r * 0.85) queue.push([at, next, level + 1]);
        else if (detail === 0) {
          centred(b, add(at, next, l * 0.12), next, rnd() * TAU, l * 0.3, l * 0.3, { tile: T.BERRIES, color: tint(o.fruit) });
        }
      }
    }
  };
}

/** Cholla: a short trunk and arms of cylindrical joints set end to end, furred with pale spines. */
export function cholla(o: { spine: number }): Grow {
  return (b, rnd, h, r, detail) => {
    const trunk: Vec3[] = curve([0, -0.15, 0], [r * 0.06, h * 0.62, 0], 2, [r * 0.08, 0, r * 0.05]);
    b.tube(trunk, [r * 0.17, r * 0.14, r * 0.13], { tile: T.STEM, sides: detail ? 3 : 7, color: tint(0x3c3028), repeat: 0.3 });
    // Laid out first, the same at both details, so that the outline holds.
    const joints: [Vec3, Vec3, number][] = [];
    const arms = 7;
    for (let i = 0; i < arms && joints.length < 18; i++) {
      const a = i * GOLDEN + rnd();
      const top = i < 2;
      let at = along(trunk, top ? 1 : between(rnd, 0.45, 0.95));
      let dir = unit([Math.cos(a), top ? 2.5 : between(rnd, 0, 0.6), Math.sin(a)]);
      const count = top || rnd() < 0.5 ? 3 : 2;
      for (let k = 0; k < count && joints.length < 18; k++) {
        const l = h * between(rnd, 0.13, 0.18);
        if (Math.hypot(at[0] + dir[0] * l, at[2] + dir[2] * l) > r * 1.05) dir = unit([dir[0] * 0.2, 1, dir[2] * 0.2]);
        joints.push([at, dir, l]);
        at = add(at, dir, l * 0.9);
        dir = unit([dir[0] + (rnd() - 0.5) * 0.7, dir[1] + between(rnd, 0.2, 0.8), dir[2] + (rnd() - 0.5) * 0.7]);
      }
    }
    const spine = tint(o.spine);
    for (const [base, dir, l] of joints) {
      const w = r * 0.17;
      const tip = add(base, dir, l);
      const tube = { tile: T.CHOLLA_SKIN, repeat: 0.25 };
      if (detail) b.tube([base, tip], [w, w * 0.8], { ...tube, sides: 3 });
      else b.tube([base, add(base, dir, l * 0.2), add(base, dir, l * 0.8), tip], [w * 0.6, w, w, w * 0.6], { ...tube, sides: 7, cap: w * 0.5 });
      b.crossed({ tile: T.SPINES, base: add(base, dir, -l * 0.08), axis: scale(dir, l * 1.25), side: unit([-dir[2], 0, dir[0] + 0.001]), width: w * 4.4, color: spine });
    }
  };
}

/** Barrel cactus: a drum of deep ribs with spines along their crests, crowned with flowers. */
export function barrel(o: { spine: number; flower: number }): Grow {
  return (b, rnd, h, r, detail) => {
    const profile = detail ? [0.75, 1, 0.45] : [0.55, 0.82, 0.96, 1, 0.99, 0.9, 0.7, 0.35];
    const lean: Vec3 = [(rnd() - 0.5) * h * 0.15, 0, (rnd() - 0.5) * h * 0.15];
    const points = profile.map((_, i) => {
      const t = i / (profile.length - 1);
      return [lean[0] * t, -0.08 + (h * 0.9 + 0.08) * t, lean[2] * t] as Vec3;
    });
    const ribs = 11;
    const radius = r * 0.85;
    b.tube(points, profile.map((w) => w * radius), {
      // One repeat of the tile to each rib, crests out and furrows in.
      tile: T.BARREL_SKIN, sides: ribs * 2, repeat: (TAU * profile[0] * radius) / ribs,
      shape: (angle) => 1 + 0.17 * Math.cos(angle * ribs),
    });
    const spine = tint(o.spine);
    // Fins of spines standing out from the crests; the tube starts its angles level.
    for (let row = 0; row < (detail ? 0 : 3); row++) {
      for (let i = 0; i < ribs; i++) {
        const t = (row + 0.8) / 3.6;
        const a = (i / ribs) * TAU;
        const w = along(profile.map((p) => [p, 0, 0] as Vec3), t)[0] * radius * 1.17;
        const out: Vec3 = [Math.sin(a), 0, -Math.cos(a)];
        const s = radius * 0.34;
        b.card({ tile: T.SPINES, base: add(add(along(points, t), out, w), [0, 1, 0], -s / 2), axis: [0, s, 0], side: out, width: s * 0.8, color: spine });
      }
    }
    for (let i = 0; i < (detail ? 1 : 6); i++) {
      const a = (i / 6) * TAU + rnd();
      const d = detail ? 0 : radius * 0.3;
      centred(b, add(lean, [Math.cos(a) * d, h * 0.94, Math.sin(a) * d]), [1, 0, 0], rnd() * TAU,
        radius * (detail ? 0.9 : 0.35), radius * (detail ? 0.9 : 0.35), { tile: T.BLOSSOM, color: tint(o.flower) });
    }
  };
}

/** Large leaves on their own stalks: heliconia, taro, fan palms. */
export function broad(o: {
  color: number;
  leaves: number;
  /** Leaf length, metres. */
  length: number;
  /** Width over length. */
  wide: number;
  fan?: boolean;
  /** How steeply the blade is held, radians above level. */
  hold: number;
  bloom?: Bloom;
}): Grow {
  return (b, rnd, h, r, detail) => {
    const n = Math.round(o.leaves / (detail ? 2 : 1));
    const color = tint(o.color);
    const turn = rnd() * TAU;
    const stalk = tint(0x4f6b2a);
    const tops: Vec3[] = [];
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const a = turn + i * GOLDEN;
      const l = o.length * between(rnd, 0.75, 1.15) * (detail ? 1.25 : 1);
      // The first leaves are tall and near the middle, the later ones low and far out.
      const out = r * between(rnd, 0.15, 0.3) + t * r * 0.3;
      const y = Math.max(h - l * 0.6 - t * h * 0.55, h * 0.12) * between(rnd, 0.85, 1.05);
      const top: Vec3 = [Math.cos(a) * out, y, Math.sin(a) * out];
      tops.push(top);
      const path = curve([Math.cos(a) * r * 0.05, -0.12, Math.sin(a) * r * 0.05], top, detail ? 1 : 3,
        [-top[0] * 0.3, 0, -top[2] * 0.3]);
      b.tube(path, path.map((_, k) => 0.018 * h * (1 - 0.6 * (k / (path.length - 1))) + 0.004), {
        tile: T.STEM, sides: 3, color: stalk, sway: [0, 0.4], repeat: 0.4,
      });
      // Without the arch of a segmented blade, distant leaves are held up, or they are seen edge-on.
      const elevation = o.hold + (1 - t) * 0.5 + between(rnd, -0.25, 0.25) + (detail ? 0.35 : 0);
      const dir = heading(a + between(rnd, -0.3, 0.3), elevation);
      const start = b.mark();
      b.card({
        tile: o.fan ? T.FAN : T.BIG_LEAF, base: add(top, dir, o.fan ? -l * 0.25 : -l * 0.05), axis: scale(dir, l),
        side: unit([-dir[2], 0, dir[0]]), width: l * o.wide, color: vary(color, rnd, 0.18), sway: [0.35, 0.75],
        segments: detail ? 1 : 3, fold: detail || o.fan ? 0 : l * 0.05, bend: [0, -l * 0.35, 0],
      });
      // Shaded as one open head, so that lower leaves lie in the dark.
      b.crown(start, [0, h * 0.35, 0], [r, h * 0.65, r], 0.35, 0.55);
    }
    if (o.bloom) blooms(b, rnd, o.bloom, detail, (i) => add(tops[i % n], [0, o.bloom!.size * 0.3, 0]));
  };
}
