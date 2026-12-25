import { registerTile } from "../atlas.ts";
import { random } from "../builder.ts";
import { type Canvas, disc, fill, leaf, noise, stroke } from "../paint.ts";
import { between, grey, type Rng } from "./common.ts";

const foliage = (name: string, seed: number, paint: (c: Canvas, rnd: Rng) => void): number =>
  registerTile({ name, kind: "foliage", paint: (rgba, size) => paint({ rgba, size }, random(seed)) });

/**
 * Leaves on twigs that fan out from the bottom middle into a ragged round
 * cluster, the earlier ones darker, as they lie deeper.
 */
function cluster(c: Canvas, rnd: Rng, twigs: number, leaves: number, length: number, width: number): void {
  const tips = Array.from({ length: twigs }, (_, i) => {
    const angle = -Math.PI / 2 + ((i + between(rnd, 0.2, 0.8)) / twigs - 0.5) * 4.2;
    const reach = between(rnd, 0.6, 1) * (0.46 - length * 0.55);
    return [0.5 + Math.cos(angle) * reach, 0.52 + Math.sin(angle) * reach] as const;
  });
  for (const [x, y] of tips) stroke(c, 0.5, 0.97, x, y, 0.022, 0.008, grey(95));
  for (let i = 0; i < leaves; i++) {
    const [tx, ty] = tips[i % twigs];
    const t = between(rnd, 0.35, 1.05);
    const x = 0.5 + (tx - 0.5) * t + between(rnd, -0.07, 0.07);
    const y = 0.97 + (ty - 0.97) * t + between(rnd, -0.07, 0.07);
    const angle = Math.atan2(ty - 0.8, tx - 0.5) + between(rnd, -1.3, 1.3);
    const size = length * between(rnd, 0.75, 1.15);
    // Kept inside the clear margin.
    const ex = Math.min(Math.max(x + Math.cos(angle) * size, 0.03), 0.97);
    const ey = Math.min(Math.max(y + Math.sin(angle) * size, 0.03), 0.97);
    const value = 120 + 70 * (i / leaves) + between(rnd, -18, 25);
    leaf(c, ex - Math.cos(angle) * size, ey - Math.sin(angle) * size, angle, size, width * between(rnd, 0.8, 1.15), grey(value));
  }
}

/** Oval leaves, as of hazel or bushwillow. */
export const BROAD = foliage("shrub-broad", 1, (c, rnd) => cluster(c, rnd, 9, 85, 0.17, 0.095));
/** Many small leaves, as of mastic or blueberry. */
export const SMALL = foliage("shrub-small", 2, (c, rnd) => cluster(c, rnd, 13, 230, 0.085, 0.048));
/** Short needles along twigs, as of juniper, rosemary or crowberry. */
export const NEEDLES = foliage("shrub-needles", 3, (c, rnd) => cluster(c, rnd, 15, 420, 0.085, 0.017));

/** A few large, round, toothed leaves, as of hazel. */
export const ROUND = foliage("shrub-round", 11, (c, rnd) => {
  stroke(c, 0.5, 0.97, 0.5, 0.45, 0.026, 0.012, grey(95));
  const spots = [[0.27, 0.74], [0.73, 0.7], [0.3, 0.45], [0.71, 0.4], [0.5, 0.22], [0.5, 0.58]];
  spots.forEach(([x, y], i) => {
    const value = 130 + 12 * i + between(rnd, -10, 10);
    const radius = between(rnd, 0.125, 0.15);
    // The drawn-out tip of the hazel leaf.
    leaf(c, x, y - radius * 0.7, -Math.PI / 2, radius * 0.75, radius * 0.55, grey(value));
    stroke(c, 0.5, y + 0.1, x, y, 0.014, 0.01, grey(100));
    disc(c, x, y, radius, grey(value));
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * 2 * Math.PI;
      leaf(c, x + Math.cos(a) * radius * 0.8, y + Math.sin(a) * radius * 0.8, a, radius * 0.42, radius * 0.3, grey(value));
    }
    stroke(c, x, y + radius, x, y - radius, 0.012, 0.004, grey(value + 40));
    for (const side of [-1, 1]) {
      for (const at of [-0.3, 0.3]) stroke(c, x, y + radius * at, x + side * radius * 0.7, y + radius * (at - 0.4), 0.008, 0.003, grey(value + 30));
    }
  });
});

/** Compound leaves of paired leaflets, as of elder. */
export const PINNATE = foliage("shrub-pinnate", 12, (c, rnd) => {
  for (const [x, y] of [[0.14, 0.5], [0.86, 0.46], [0.5, 0.08], [0.24, 0.2], [0.76, 0.17]]) {
    stroke(c, 0.5, 0.95, x, y, 0.016, 0.007, grey(115));
    const angle = Math.atan2(y - 0.95, x - 0.5);
    const value = between(rnd, 135, 205);
    for (const t of [0.45, 0.66, 0.86]) {
      for (const turn of [-1.05, 1.05]) {
        leaf(c, 0.5 + (x - 0.5) * t, 0.95 + (y - 0.95) * t, angle + turn, 0.13, 0.055, grey(value + between(rnd, -12, 12)));
      }
    }
    leaf(c, x - Math.cos(angle) * 0.05, y - Math.sin(angle) * 0.05, angle, 0.09, 0.05, grey(value + 15));
  }
});

/** Long pointed leaves in threes up a shoot, as of buttonbush. */
export const LONG = foliage("shrub-long", 13, (c, rnd) => {
  stroke(c, 0.5, 0.97, 0.5, 0.25, 0.024, 0.01, grey(100));
  for (let i = 0; i < 5; i++) {
    const y = 0.82 - i * 0.14;
    for (const turn of [-1.15, 1.15, i % 2 ? -0.35 : 0.35]) {
      const angle = -Math.PI / 2 + turn + between(rnd, -0.15, 0.15);
      leaf(c, 0.5, y, angle, Math.min(between(rnd, 0.3, 0.4), 0.46 / Math.abs(Math.cos(angle))), 0.11, grey(125 + i * 14 + between(rnd, -12, 16)));
    }
  }
});

/**
 * One rib of a barrel cactus, its crest at the tile's sides where the spines
 * grow and the furrow down the middle; in its own colours.
 */
export const BARREL_SKIN = registerTile({
  name: "shrub-barrel-skin",
  kind: "bark",
  paint(rgba, size) {
    const c = { rgba, size };
    fill(c, (x, y) => {
      const crest = (0.5 + 0.5 * Math.cos(x * 2 * Math.PI)) ** 0.8;
      const light = 0.85 + 0.3 * noise(x, y, 12, 12, 14);
      return [(34 + 96 * crest) * light, (56 + 104 * crest) * light, (26 + 44 * crest) * light];
    });
    for (const x of [0, 1]) {
      for (const [dx, dy] of [[-1, -0.3], [1, -0.3], [-0.8, 0.45], [0.8, 0.45], [-0.25, -1], [0.3, 0.9]]) {
        stroke(c, x, 0.5, x + dx * 0.26, 0.5 + dy * 0.26, 0.035, 0.008, [232, 190, 92]);
      }
      disc(c, x, 0.5, 0.07, [222, 206, 160]);
    }
  },
});

/** A cholla joint: pale green all but hidden by its spines; in its own colours. */
export const CHOLLA_SKIN = registerTile({
  name: "shrub-cholla-skin",
  kind: "bark",
  paint(rgba, size) {
    const c = { rgba, size };
    const rnd = random(15);
    fill(c, (x, y) => {
      const light = 0.7 + 0.6 * noise(x, y, 6, 6, 15);
      return [128 * light, 138 * light, 82 * light];
    });
    for (let i = 0; i < 260; i++) {
      const x = rnd(), y = rnd(), a = rnd() * 2 * Math.PI, value = between(rnd, 0.8, 1.05);
      for (const dx of [-1, 0, 1]) {
        for (const dy of [-1, 0, 1]) {
          stroke(c, x + dx, y + dy, x + dx + Math.cos(a) * 0.09, y + dy + Math.sin(a) * 0.09, 0.016, 0.005, [238 * value, 228 * value, 180 * value]);
        }
      }
    }
  },
});

/** Bare green or grey twigs, as of broom and ephedra. */
export const TWIGS = foliage("shrub-twigs", 4, (c, rnd) => {
  for (let i = 0; i < 42; i++) {
    const x = 0.5 + between(rnd, -0.4, 0.4), y = between(rnd, 0.04, 0.5);
    const bx = 0.5 + between(rnd, -0.08, 0.08);
    const mx = bx + (x - bx) * 0.5 + between(rnd, -0.06, 0.06), my = 0.97 + (y - 0.97) * 0.55;
    const value = between(rnd, 135, 205);
    stroke(c, bx, 0.97, mx, my, 0.018, 0.012, grey(value));
    stroke(c, mx, my, x, y, 0.012, 0.007, grey(value + 15));
  }
});

/** Five-petalled blossoms, tinted per species; also berries' stalks are left bare. */
export const BLOSSOM = foliage("shrub-blossom", 5, (c, rnd) => {
  for (let i = 0; i < 17; i++) {
    const a = rnd() * 2 * Math.PI, d = Math.sqrt(rnd()) * 0.36;
    const x = 0.5 + Math.cos(a) * d, y = 0.5 + Math.sin(a) * d;
    const size = between(rnd, 0.075, 0.1), turn = rnd() * 6;
    for (let p = 0; p < 5; p++) leaf(c, x, y, turn + (p * 2 * Math.PI) / 5, size, size * 0.8, grey(between(rnd, 205, 255)));
    disc(c, x, y, 0.022, grey(150));
  }
});

export const BERRIES = foliage("shrub-berries", 6, (c, rnd) => {
  for (let i = 0; i < 34; i++) {
    const a = rnd() * 2 * Math.PI, d = Math.sqrt(rnd()) * 0.4;
    const x = 0.5 + Math.cos(a) * d, y = 0.5 + Math.sin(a) * d, r = between(rnd, 0.026, 0.042);
    disc(c, x, y, r, grey(between(rnd, 150, 200)));
    disc(c, x - r * 0.3, y - r * 0.3, r * 0.35, grey(250));
  }
});

/** One large leaf with a midrib and slanting veins, its stalk at the bottom. */
export const BIG_LEAF = foliage("shrub-big-leaf", 7, (c, rnd) => {
  leaf(c, 0.5, 0.98, -Math.PI / 2, 0.95, 0.9, grey(172));
  for (let i = 0; i < 12; i++) {
    const y = 0.86 - i * 0.063;
    const u = 1 - 2 * ((0.98 - y) / 0.95);
    const reach = 0.4 * (1 - u * u);
    for (const side of [-1, 1]) {
      stroke(c, 0.5, y, 0.5 + side * reach, y - 0.09 - rnd() * 0.02, 0.012, 0.003, grey(i % 2 ? 200 : 135));
    }
  }
  stroke(c, 0.5, 0.98, 0.5, 0.08, 0.035, 0.008, grey(225));
});
/** A palmate fan of narrow segments from the bottom middle. */
export const FAN = foliage("shrub-fan", 8, (c, rnd) => {
  for (let i = 0; i < 13; i++) {
    const angle = -Math.PI / 2 + (i / 12 - 0.5) * 3.4;
    const length = between(rnd, 0.42, 0.48);
    leaf(c, 0.5, 0.7, angle, Math.min(length, angle > -0.1 || angle < -3.04 ? 0.44 : length + 0.18), 0.085, grey(between(rnd, 145, 200)));
  }
  stroke(c, 0.5, 0.97, 0.5, 0.7, 0.03, 0.025, grey(130));
});

/** A thick pointed blade with toothed edges and a dark end spine, as of agave and aloe. */
export const BLADE = foliage("shrub-blade", 9, (c, rnd) => {
  const half = (t: number) => 0.44 * Math.min(1, 0.55 + t * 1.6) * (1 - t ** 2.2);
  for (let y = 0; y < c.size; y++) {
    const v = (y + 0.5) / c.size;
    const t = (0.98 - v) / 0.93;
    if (t < 0 || t > 1) continue;
    const w = half(t) + 0.012;
    for (let x = Math.floor((0.5 - w) * c.size); x <= (0.5 + w) * c.size; x++) {
      const u = (x + 0.5) / c.size;
      const edge = Math.abs(u - 0.5) / w;
      const value = 150 + 50 * noise(u, v, 24, 3, 9) + (edge > 0.86 ? 45 : 0) - (edge < 0.08 ? 25 : 0);
      c.rgba.set([value, value, value, 255], (y * c.size + x) * 4);
    }
  }
  for (let i = 1; i < 13; i++) {
    const t = i / 14 + rnd() * 0.02;
    for (const s of [-1, 1]) stroke(c, 0.5 + s * half(t), 0.98 - t * 0.93, 0.5 + s * (half(t) + 0.04), 0.96 - t * 0.93, 0.018, 0.003, grey(90));
  }
  stroke(c, 0.5, 0.12, 0.5, 0.02, 0.025, 0.004, grey(55));
});

/** Spines radiating from small pale pads, to stand proud of a cactus. */
export const SPINES = foliage("shrub-spines", 10, (c, rnd) => {
  for (let i = 0; i < 24; i++) {
    const x = 0.5 + between(rnd, -0.26, 0.26), y = 0.5 + between(rnd, -0.26, 0.26);
    for (let s = 0; s < 9; s++) {
      const a = rnd() * 2 * Math.PI, r = between(rnd, 0.1, 0.2);
      stroke(c, x, y, x + Math.cos(a) * r, y + Math.sin(a) * r, 0.014, 0.004, grey(between(rnd, 190, 255)));
    }
    disc(c, x, y, 0.025, grey(230));
  }
});

/** Waxy skin with rows of areoles, for pads and barrels. */
export const CACTUS_SKIN = registerTile({
  name: "shrub-cactus-skin",
  kind: "bark",
  paint(rgba, size) {
    const c = { rgba, size };
    fill(c, (x, y) => grey(155 + 40 * noise(x, y, 9, 9, 3) + 18 * noise(x, y, 40, 40, 4)));
    for (let row = 0; row < 6; row++) {
      for (let col = 0; col < 5; col++) {
        const x = (col + (row % 2) / 2 + 0.25) / 5, y = (row + 0.5) / 6;
        disc(c, x, y, 0.022, grey(215));
        for (const [dx, dy] of [[-1, -0.6], [1, -0.4], [0.2, -1], [-0.5, 0.8]]) {
          stroke(c, x, y, x + dx * 0.05, y + dy * 0.05, 0.008, 0.003, grey(235));
        }
      }
    }
  },
});

/** Furrowed bark of woody stems. */
export const STEM = registerTile({
  name: "shrub-stem",
  kind: "bark",
  paint(rgba, size) {
    fill({ rgba, size }, (x, y) =>
      grey(100 + 110 * noise(x, y, 18, 4, 11) + 40 * noise(x, y, 48, 24, 12) - (noise(x, y, 12, 2, 13) > 0.7 ? 30 : 0)));
  },
});
