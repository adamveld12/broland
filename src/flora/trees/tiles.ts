/** Bark and foliage textures of the trees. Every foliage tile is one card's worth of many leaves. */
import type { Vec3 } from "../../contracts.ts";
import { registerTile } from "../atlas.ts";
import { random } from "../builder.ts";
import { type Canvas, disc, fill, leaf, mix, noise, type Rgb, shade, stroke } from "../paint.ts";

/** A foliage tile and the mean linear colour of its leaves. */
export interface Leaves {
  tile: number;
  mean: Vec3;
}

const TAU = 2 * Math.PI;
const UP = -Math.PI / 2;
export const CACTUS_RIBS = 11;
const TWIG: Rgb = [90, 82, 70];

function foliage(name: string, color: Rgb, paint: (c: Canvas, rand: () => number) => void): Leaves {
  return {
    tile: registerTile({
      name,
      kind: "foliage",
      paint: (rgba, size) => paint({ rgba, size }, random(name.length * 7919 + name.charCodeAt(0))),
    }),
    mean: [(color[0] / 255) ** 2.2, (color[1] / 255) ** 2.2, (color[2] / 255) ** 2.2],
  };
}

/** Darker behind, lighter and yellower in front. */
const vary = (color: Rgb, depth: number, rand: () => number): Rgb =>
  mix(shade(color, 0.55 + 0.42 * depth + 0.14 * rand()), [color[1] * 0.85, color[1] * 0.94, color[2]], rand() * 0.2);

/** A leafy twig: many small leaves, simple or lobed, strung along side shoots, with a ragged edge. */
function sprig(name: string, color: Rgb, length: number, width: number, count: number, lobed = false): Leaves {
  return foliage(name, color, (c, rand) => {
    const hub: [number, number] = [0.5, 0.72];
    const shoots = Array.from({ length: 38 }, (_, i) => {
      // Spread over a disc, each shoot pointing away from the hub.
      const a = i * 2.39996;
      const r = Math.sqrt((i + 0.5) / 38) * (0.45 - length);
      const x = 0.5 + Math.cos(a) * r;
      const y = 0.49 + Math.sin(a) * r;
      const to = Math.atan2(y - hub[1], x - hub[0]) + (rand() - 0.5) * 1.2;
      return { x, y, to, reach: 0.07 + 0.08 * rand() };
    });
    for (const [i, s] of shoots.entries()) {
      const x = s.x - Math.cos(s.to) * s.reach * 0.5;
      const y = s.y - Math.sin(s.to) * s.reach * 0.5;
      if (i % 4 === 0) stroke(c, hub[0], hub[1], x, y, 0.009, 0.005, TWIG);
      stroke(c, x, y, x + Math.cos(s.to) * s.reach, y + Math.sin(s.to) * s.reach, 0.005, 0.003, TWIG);
    }
    for (let i = 0; i < count; i++) {
      const s = shoots[i % shoots.length];
      const along = (rand() - 0.4) * s.reach;
      const x = s.x + Math.cos(s.to) * along + (rand() - 0.5) * length;
      const y = s.y + Math.sin(s.to) * along + (rand() - 0.5) * length;
      const to = s.to + (rand() < 0.5 ? -1 : 1) * (0.3 + rand());
      const tone = vary(color, i / count, rand);
      const size = length * (0.75 + 0.5 * rand());
      if (lobed) {
        for (const turn of [-1, 1, -0.45, 0.45, 0]) {
          leaf(c, x, y, to + turn * 1.05, size * (1 - Math.abs(turn) * 0.4), width * 0.6, tone);
        }
      } else leaf(c, x, y, to, size, width * (0.8 + 0.4 * rand()), tone);
    }
  });
}

/** A rachis from (x0,y0) to (x1,y1) with paired leaflets, longest a third of the way up. */
function frond(
  c: Canvas, x0: number, y0: number, x1: number, y1: number,
  pairs: number, length: number, width: number, color: Rgb, rand: () => number,
): void {
  const to = Math.atan2(y1 - y0, x1 - x0);
  stroke(c, x0, y0, x1, y1, width * 0.7, width * 0.25, mix(TWIG, color, 0.6));
  for (let i = 0; i < pairs; i++) {
    const t = 0.08 + (0.9 * (i + 0.5)) / pairs;
    const size = length * Math.sin(Math.PI * (0.18 + 0.72 * t)) * (0.85 + 0.3 * rand());
    const x = x0 + (x1 - x0) * t;
    const y = y0 + (y1 - y0) * t;
    for (const side of [-1, 1]) {
      leaf(c, x, y, to + side * (1.0 - 0.45 * t + 0.15 * rand()), size, width, vary(color, side < 0 ? 0.45 : 0.75, rand));
    }
  }
  leaf(c, x1, y1, to, length * 0.4, width, color);
}

/** Leaves of many small leaflets: ash, acacia, mesquite. */
function compound(name: string, color: Rgb, stems: number, pairs: number, length: number, width: number): Leaves {
  return foliage(name, color, (c, rand) => {
    for (let i = 0; i < stems; i++) {
      const a = rand() * TAU;
      const r = Math.sqrt(rand()) * 0.24;
      const x = 0.5 + Math.cos(a) * r;
      const y = 0.52 + Math.sin(a) * r;
      const to = Math.atan2(y - 0.62, x - 0.5) + (rand() - 0.5) * 1.5;
      const reach = 0.16 + 0.07 * rand();
      stroke(c, 0.5, 0.72, x, y, 0.005, 0.004, TWIG);
      frond(c, x, y, x + Math.cos(to) * reach, y + Math.sin(to) * reach, pairs, length, width, vary(color, i / stems, rand), rand);
    }
  });
}

/** A flat conifer bough seen from above: side twigs thick with short needles. */
function bough(name: string, color: Rgb, needle: number, thick: number, twigs: number): Leaves {
  return foliage(name, color, (c, rand) => {
    const shoot = (x0: number, y0: number, x1: number, y1: number, tone: Rgb) => {
      const length = Math.hypot(x1 - x0, y1 - y0);
      const to = Math.atan2(y1 - y0, x1 - x0);
      stroke(c, x0, y0, x1, y1, 0.009, 0.004, TWIG);
      for (let s = 0; s <= length; s += 0.011) {
        const x = x0 + ((x1 - x0) * s) / length;
        const y = y0 + ((y1 - y0) * s) / length;
        for (const side of [-1, 1]) {
          const a = to + side * (0.75 + 0.5 * rand());
          const n = needle * (0.7 + 0.5 * rand());
          stroke(c, x, y, x + Math.cos(a) * n, y + Math.sin(a) * n, thick, thick * 0.6, vary(tone, rand(), rand));
        }
      }
    };
    for (let i = 0; i < twigs; i++) {
      const t = i / twigs;
      const y = 0.94 - 0.82 * t;
      for (const side of [-1, 1]) {
        // Uneven and here and there missing, for a ragged edge.
        if (rand() < 0.12) continue;
        const reach = (0.44 - needle * 0.6) * (1 - t * 0.75) * (0.5 + 0.65 * rand());
        shoot(0.5, y, 0.5 + side * reach, y - reach * (0.45 + 0.25 * rand()), shade(color, 0.85 + 0.3 * t));
      }
    }
    shoot(0.5, 0.98, 0.5, 0.05 + needle, color);
  });
}

/** A twig with side shoots, each bristling with long needles, the gaps between left open. */
function tuft(name: string, color: Rgb, shoots: number, length: number): Leaves {
  return foliage(name, color, (c, rand) => {
    for (let i = 0; i < shoots; i++) {
      const t = (i + 0.5) / shoots;
      const side = i % 2 === 0 ? -1 : 1;
      const y = 0.9 - 0.55 * t;
      const to = UP + side * (1.25 - t) * (0.6 + 0.7 * rand());
      const reach = (0.34 - length * 0.5) * (1 - 0.4 * t) * (0.7 + 0.6 * rand());
      const x1 = 0.5 + Math.cos(to) * reach;
      const y1 = y + Math.sin(to) * reach;
      stroke(c, 0.5, Math.min(y + 0.1, 0.98), 0.5, y, 0.014, 0.012, TWIG);
      stroke(c, 0.5, y, x1, y1, 0.009, 0.006, TWIG);
      const tone = vary(color, t, rand);
      for (let j = 0; j < 62; j++) {
        const s = 0.25 + 0.75 * Math.min(1, rand() * 1.3);
        const x = 0.5 + (x1 - 0.5) * s;
        const py = y + (y1 - y) * s;
        const b = to + (rand() - 0.5) * (s === 1 ? 4 : 2.8);
        const n = length * (0.6 + 0.45 * rand());
        const end = [x + Math.cos(b) * n, py + Math.sin(b) * n].map((v) => Math.min(Math.max(v, 0.02), 0.98));
        stroke(c, x, py, end[0], end[1], 0.008, 0.003, shade(tone, 0.75 + 0.5 * rand()));
      }
    }
  });
}

/** One whole frond along the tile, for palms and tree ferns. */
function palmFrond(name: string, color: Rgb, pairs: number, width: number): Leaves {
  return foliage(name, color, (c, rand) => frond(c, 0.5, 1, 0.5, 0.06, pairs, 0.5, width, color, rand));
}

export const OAK = sprig("oak leaves", [72, 92, 40], 0.05, 0.032, 750);
export const BEECH = sprig("beech leaves", [78, 100, 42], 0.047, 0.03, 750);
export const BIRCH = sprig("birch leaves", [94, 114, 54], 0.043, 0.032, 650);
export const ASPEN = sprig("aspen leaves", [102, 118, 62], 0.045, 0.043, 520);
export const MAPLE = sprig("maple leaves", [76, 98, 36], 0.07, 0.05, 320, true);
export const ALDER = sprig("alder leaves", [50, 74, 40], 0.05, 0.04, 560);
export const OLIVE = sprig("olive leaves", [106, 120, 96], 0.06, 0.014, 1000);
export const HOLM = sprig("holm oak leaves", [52, 70, 44], 0.043, 0.027, 800);
export const FIG = sprig("fig leaves", [46, 82, 38], 0.075, 0.042, 340);
export const BROAD = sprig("tropical leaves", [60, 98, 40], 0.09, 0.048, 240);
export const HUGE = sprig("cecropia leaves", [94, 120, 70], 0.17, 0.075, 38, true);
export const SMALL = sprig("dwarf leaves", [86, 104, 46], 0.032, 0.028, 1100);

export const ASH = compound("ash leaves", [78, 102, 46], 40, 6, 0.048, 0.018);
export const ACACIA = compound("acacia leaves", [90, 108, 58], 60, 7, 0.035, 0.013);
export const FEATHERY = compound("cypress leaves", [94, 114, 54], 52, 9, 0.04, 0.011);
export const MARULA = compound("marula leaves", [86, 106, 58], 40, 5, 0.055, 0.03);

export const SPRUCE = bough("spruce bough", [46, 70, 56], 0.035, 0.012, 14);
export const FIR = bough("fir bough", [42, 74, 60], 0.045, 0.014, 12);
export const LARCH = bough("larch bough", [96, 120, 68], 0.042, 0.009, 10);
export const JUNIPER = bough("juniper spray", [70, 96, 88], 0.028, 0.018, 12);
export const SCALE = bough("scale spray", [34, 54, 44], 0.026, 0.022, 15);

export const PINE = tuft("pine needles", [54, 80, 60], 9, 0.17);
export const PALE_PINE = tuft("pale pine needles", [92, 112, 78], 8, 0.17);
export const STONE_PINE = tuft("stone pine needles", [66, 92, 44], 12, 0.13);

export const PALM = palmFrond("palm frond", [76, 108, 42], 34, 0.035);
export const DATE_FROND = palmFrond("date frond", [112, 128, 94], 44, 0.02);
export const FERN = foliage("fern frond", [66, 106, 38], (c, rand) => {
  stroke(c, 0.5, 1, 0.5, 0.05, 0.022, 0.006, [92, 86, 40]);
  const green: Rgb = [66, 106, 38];
  for (let i = 0; i < 17; i++) {
    const t = i / 17;
    const y = 0.93 - 0.86 * t;
    const length = 0.46 * Math.sin(Math.PI * (0.2 + 0.75 * t));
    for (const side of [-1, 1]) {
      frond(c, 0.5, y, 0.5 + side * length, y - length * 0.3, 11, 0.045, 0.019, vary(green, 0.4 + 0.5 * t, rand), rand);
    }
  }
});

export const FAN = foliage("fan frond", [110, 134, 80], (c, rand) => {
  stroke(c, 0.5, 1, 0.5, 0.6, 0.03, 0.025, [120, 116, 60]);
  for (let i = 0; i < 44; i++) {
    const a = UP + (i / 43 - 0.5) * 4.4;
    const n = 0.34 + 0.12 * rand() + 0.05 * Math.cos(a - UP);
    leaf(c, 0.5, 0.58, a, Math.min(n, 0.48), 0.05, vary([110, 134, 80], rand(), rand));
  }
});

/** A ball of stiff blades, centred in the tile, for yuccas and aloes. */
function rosette(name: string, color: Rgb, blades: number, width: number): Leaves {
  return foliage(name, color, (c, rand) => {
    for (let i = 0; i < blades; i++) {
      const a = rand() * TAU;
      const n = 0.3 + 0.17 * rand();
      const tone = vary(color, i / blades, rand);
      stroke(c, 0.5, 0.5, 0.5 + Math.cos(a) * n, 0.5 + Math.sin(a) * n, width, 0.004, tone);
    }
    disc(c, 0.5, 0.5, 0.07, shade(color, 0.55));
  });
}

export const YUCCA = rosette("yucca rosette", [104, 116, 70], 85, 0.024);
export const ALOE = rosette("aloe rosette", [130, 150, 122], 55, 0.07);

/** Hanging shoots of narrow leaves; the card is turned upside down, stems at the bottom. */
export const WILLOW = foliage("willow strands", [110, 128, 78], (c, rand) => {
  const green: Rgb = [110, 128, 78];
  for (let i = 0; i < 11; i++) {
    let x = 0.08 + 0.084 * i;
    let y = 1;
    const end = 0.04 + 0.35 * rand();
    while (y > end) {
      const nx = x + (rand() - 0.5) * 0.03;
      stroke(c, x, y, nx, y - 0.05, 0.006, 0.005, TWIG);
      for (const side of [-1, 1]) {
        leaf(c, nx, y - 0.05 * rand(), UP + side * (0.35 + 0.3 * rand()), 0.08, 0.018, vary(green, rand(), rand));
      }
      x = nx;
      y -= 0.05;
    }
  }
});

/** Leafless green twigs, for saxaul and palo verde. */
export const TWIGS = foliage("green twigs", [122, 138, 70], (c, rand) => {
  const grow = (x: number, y: number, a: number, length: number, width: number, depth: number) => {
    const x1 = Math.min(Math.max(x + Math.cos(a) * length, 0.03), 0.97);
    const y1 = Math.min(Math.max(y + Math.sin(a) * length, 0.03), 0.97);
    stroke(c, x, y, x1, y1, width, width * 0.8, vary([122, 138, 70], depth / 4, rand));
    if (depth > 0) for (let i = 0; i < 4; i++) grow(x1, y1, a + (rand() - 0.5) * 2.4, length * 0.75, width * 0.75, depth - 1);
  };
  for (let i = 0; i < 5; i++) grow(0.5, 0.97, UP + (i - 2) * 0.45, 0.24, 0.02, 4);
});

function bark(name: string, color: (x: number, y: number) => Rgb): number {
  return registerTile({ name, kind: "bark", paint: (rgba, size) => fill({ rgba, size }, color) });
}

/** Speckle that breaks up flat colour. */
const grain = (x: number, y: number) => 0.82 + 0.36 * noise(x, y, 64, 64, 9);

/** Vertical ridges split by dark furrows. */
function furrowed(name: string, ridge: Rgb, groove: Rgb, cells: number): number {
  return bark(name, (x, y) => {
    const warp = x + 0.025 * noise(x, y, 6, 6, 1);
    const n = noise(warp, y, cells, 4, 2);
    const depth = Math.min(Math.abs(n - 0.5) * 5, 1);
    return shade(mix(groove, ridge, depth), grain(x, y) * (0.85 + 0.3 * noise(x, y, 8, 16, 3)));
  });
}

export const ROUGH_BARK = furrowed("rough bark", [100, 86, 70], [40, 33, 26], 14);
export const DARK_BARK = furrowed("dark bark", [92, 80, 68], [36, 30, 26], 20);
export const PALE_BARK = furrowed("pale bark", [160, 150, 132], [92, 84, 72], 18);
export const CORK_BARK = furrowed("cork bark", [150, 128, 104], [52, 36, 26], 10);
export const FIBRE_BARK = furrowed("fibrous bark", [128, 84, 56], [58, 36, 24], 34);

export const SMOOTH_BARK = bark("smooth bark", (x, y) =>
  shade(mix([136, 134, 122], [172, 170, 156], noise(x, y, 5, 3, 4)), grain(x, y) * (0.93 + 0.14 * noise(x, y, 4, 40, 5))));

export const BIRCH_BARK = bark("birch bark", (x, y) => {
  const dash = noise(x + 0.02 * noise(x, y, 8, 8), y, 10, 44, 6);
  const patch = noise(x + 0.05 * noise(x, y, 16, 16), y, 7, 9, 7);
  if (dash > 0.74 || patch > 0.86) return [52, 46, 40];
  return shade([222, 218, 206], grain(x, y));
});

export const PLATE_BARK = bark("plated bark", (x, y) => {
  const u = x + 0.09 * noise(x, y, 7, 7, 8);
  const v = y + 0.12 * noise(x, y, 6, 6, 10);
  const crack = Math.min(Math.abs(noise(u, v, 9, 5, 11) - 0.5), Math.abs(noise(u, v, 6, 9, 12) - 0.5));
  if (crack < 0.024) return [86, 54, 36];
  return shade(mix([118, 80, 60], [152, 112, 86], noise(x, y, 12, 8, 13)), grain(x, y));
});

export const RING_BARK = bark("ringed bark", (x, y) => {
  const ring = (y * 9 + 0.25 * noise(x, y, 9, 9, 14)) % 1;
  return shade(mix([134, 118, 96], [164, 150, 124], noise(x, y, 24, 4, 15)), grain(x, y) * (ring < 0.18 ? 0.55 : 1));
});

/** Old leaf bases in a diamond lattice, for date palms and Joshua trees. */
export const SHAG_BARK = bark("shag bark", (x, y) => {
  const a = (x * 8 + y * 8) % 1;
  const b = (((x * 8 - y * 8) % 1) + 1) % 1;
  return shade(mix([72, 54, 34], [164, 136, 96], a * b), grain(x, y) * (0.8 + 0.4 * noise(x, y, 40, 10, 16)));
});

/** Ribs of a cactus column, the tile going once around: ridges with rows of areoles, shaded grooves. */
export const CACTUS_SKIN = bark("cactus skin", (x, y) => {
  const ridge = Math.cos(x * CACTUS_RIBS * TAU);
  if (ridge > 0.9 && (y * 12) % 1 < 0.3) return [168, 162, 136];
  return shade(mix([52, 68, 52], [112, 126, 100], 0.5 + 0.5 * ridge), grain(x, y) * (0.9 + 0.2 * noise(x, y, 6, 8, 18)));
});
