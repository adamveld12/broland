import { registerTile } from "../atlas.ts";
import { random } from "../builder.ts";
import { type Canvas, disc, fill, leaf, noise, stroke } from "../paint.ts";
import { between, grey, type Rng } from "../shrubs/common.ts";

const foliage = (name: string, seed: number, paint: (c: Canvas, rnd: Rng) => void): number =>
  registerTile({ name, kind: "foliage", paint: (rgba, size) => paint({ rgba, size }, random(seed)) });

/** Solid, for the thin cards that stand for stalks. */
export const STALK = registerTile({
  name: "grass-stalk",
  kind: "bark",
  paint(rgba, size) {
    fill({ rgba, size }, (x, y) => grey(140 + 70 * noise(x, y, 5, 3, 41)));
  },
});

/** A curved, tapering blade from the foot (x0, y0) to its tip, its midrib lighter. */
function blade(c: Canvas, x0: number, y0: number, x1: number, y1: number, width: number, value: number, rib = 25): void {
  const mx = x0 + (x1 - x0) * 0.3, my = y0 + (y1 - y0) * 0.66;
  const steps = 7;
  let px = x0, py = y0;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, s = 1 - t;
    const x = s * s * x0 + 2 * s * t * mx + t * t * x1;
    const y = s * s * y0 + 2 * s * t * my + t * t * y1;
    const w0 = width * (1 - ((i - 1) / steps) ** 2), w1 = width * (1 - t * t) + 0.003;
    stroke(c, px, py, x, y, w0, w1, grey(value * (0.7 + 0.3 * t)));
    stroke(c, px, py, x, y, w0 * 0.22, w1 * 0.22, grey(value * (0.7 + 0.3 * t) + rib));
    px = x;
    py = y;
  }
}

/** Blades fanning from the bottom middle; some bow over. */
function blades(c: Canvas, rnd: Rng, count: number, width: number, spread: number, foot = 0.34): void {
  for (let i = 0; i < count; i++) {
    const at = (i + rnd()) / count - 0.5;
    const order = at + between(rnd, -0.12, 0.12);
    const x = Math.min(Math.max(0.5 + order * spread, 0.05), 0.95);
    const y = 0.03 + rnd() ** 2 * 0.45 + Math.abs(at) * 0.25;
    blade(c, 0.5 + at * foot, 0.99, x, y, width * between(rnd, 0.7, 1.15), 135 + 75 * (i % 5) / 4 + between(rnd, -10, 10));
  }
}

/** A tuft of leaves of ordinary grass. */
export const BLADES = foliage("grass-blades", 21, (c, rnd) => blades(c, rnd, 24, 0.04, 0.95, 0.18));
/** Wiry, rolled leaves, as of fescue and feather grass. */
export const FINE = foliage("grass-fine", 22, (c, rnd) => blades(c, rnd, 60, 0.017, 1, 0.18));
/** Long flat leaves with a strong midrib, as of reeds, cattail and iris. */
export const STRAPS = foliage("grass-straps", 23, (c, rnd) => blades(c, rnd, 9, 0.095, 0.8, 0.08));

/** Leaves along a cane, as of elephant grass and bamboo grass. */
export const LEAFY = foliage("grass-leafy", 24, (c, rnd) => {
  stroke(c, 0.5, 0.99, 0.5, 0.06, 0.035, 0.012, grey(150));
  for (let i = 0; i < 12; i++) {
    const y = 0.93 - i * 0.07;
    const side = i % 2 ? 1 : -1;
    const angle = -Math.PI / 2 + side * between(rnd, 0.6, 1.15);
    const length = Math.min(between(rnd, 0.3, 0.45), 0.45 / Math.abs(Math.cos(angle)), (y - 0.04) / -Math.sin(angle));
    leaf(c, 0.5, y, angle, length, 0.085, grey(between(rnd, 140, 205)));
  }
});

/** Drooping pale plumes, as of feather grass and pampas. */
export const PLUME = foliage("grass-plume", 25, (c, rnd) => {
  stroke(c, 0.5, 0.99, 0.5, 0.45, 0.018, 0.012, grey(130));
  for (let i = 0; i < 90; i++) {
    const y = between(rnd, 0.12, 0.62);
    const side = rnd() < 0.5 ? -1 : 1;
    const x = 0.5 + side * between(rnd, 0.06, 0.36);
    const top = y - between(rnd, 0.02, 0.13);
    const value = between(rnd, 160, 225);
    stroke(c, 0.5, y + 0.1, (0.5 + x) / 2, top, 0.01, 0.009, grey(value - 20));
    stroke(c, (0.5 + x) / 2, top, x, top + between(rnd, 0, 0.14), 0.009, 0.004, grey(value));
  }
});

/** A narrow ear of spikelets with awns, as of wheatgrass and oat grass. */
export const SPIKE = foliage("grass-spike", 26, (c, rnd) => {
  stroke(c, 0.5, 0.99, 0.5, 0.2, 0.028, 0.018, grey(140));
  for (let i = 0; i < 17; i++) {
    const y = 0.62 - i * 0.03;
    const side = i % 2 ? 1 : -1;
    const value = between(rnd, 165, 225);
    leaf(c, 0.5, y, -Math.PI / 2 + side * 0.42, 0.14, 0.055, grey(value));
    stroke(c, 0.5 + side * 0.05, y - 0.11, 0.5 + side * between(rnd, 0.08, 0.17), Math.max(y - 0.27, 0.03), 0.008, 0.004, grey(value + 20));
  }
});

/** An airy head of tiny seeds, as of hair grass, lovegrass and ricegrass. */
export const PANICLE = foliage("grass-panicle", 27, (c, rnd) => {
  stroke(c, 0.5, 0.99, 0.5, 0.15, 0.022, 0.01, grey(150));
  for (let i = 0; i < 26; i++) {
    const y = 0.72 - i * 0.022;
    const side = i % 2 ? 1 : -1;
    const x = 0.5 + side * between(rnd, 0.08, 0.4) * (0.4 + (0.6 * i) / 26 < 0.8 ? 1 : 0.6);
    const top = Math.max(y - between(rnd, 0.06, 0.2), 0.05);
    stroke(c, 0.5, y, x, top, 0.009, 0.005, grey(165));
    for (let k = 0; k < 4; k++) {
      const t = between(rnd, 0.45, 1);
      disc(c, 0.5 + (x - 0.5) * t + between(rnd, -0.025, 0.025), y + (top - y) * t + between(rnd, -0.03, 0.02), 0.014, grey(between(rnd, 180, 245)));
    }
  }
});

/** A velvety brown cylinder with its bare spike, of cattail. */
export const CATTAIL = foliage("grass-cattail", 28, (c, rnd) => {
  stroke(c, 0.5, 0.99, 0.5, 0.05, 0.035, 0.012, grey(160));
  stroke(c, 0.5, 0.62, 0.5, 0.25, 0.17, 0.17, grey(150));
  for (let i = 0; i < 700; i++) {
    disc(c, 0.5 + between(rnd, -0.075, 0.075), between(rnd, 0.22, 0.65), 0.008, grey(between(rnd, 110, 200)));
  }
});

/** A mop of fine threads radiating from the middle, of papyrus. */
export const UMBEL = foliage("grass-umbel", 29, (c, rnd) => {
  for (let i = 0; i < 150; i++) {
    const a = -Math.PI / 2 + between(rnd, -2.3, 2.3);
    const r = between(rnd, 0.25, 0.46);
    const x = 0.5 + Math.cos(a) * r, y = 0.55 + Math.sin(a) * r;
    stroke(c, 0.5, 0.55, x, y, 0.012, 0.006, grey(between(rnd, 140, 215)));
    if (i % 3 === 0) disc(c, x, y, 0.014, grey(225));
  }
  stroke(c, 0.5, 0.99, 0.5, 0.55, 0.04, 0.035, grey(150));
});

/** A pinnate frond, broadest a third of the way up. */
export const FROND = foliage("grass-frond", 30, (c, rnd) => {
  for (let i = 0; i < 20; i++) {
    const t = i / 20;
    const y = 0.91 - t * 0.85;
    // Widest a third of the way up, narrowing steadily to the tip.
    const length = 0.47 * Math.min(0.55 + t * 1.5, 1.08 * (1 - t) ** 0.75);
    for (const side of [-1, 1]) {
      const angle = -Math.PI / 2 + side * (1.45 - t * 0.55);
      const value = between(rnd, 150, 200);
      leaf(c, 0.5, y, angle, length, 0.047 * (1 - t * 0.4), grey(value));
      // Teeth along both edges tell a fern from a palm.
      const dx = Math.cos(angle), dy = Math.sin(angle);
      for (let k = 1; k < 7; k++) {
        const along = (k / 7.5) * length;
        const half = 0.021 * (1 - t * 0.4) * (1 - (k / 8) ** 2);
        for (const edge of [-1, 1]) {
          disc(c, 0.5 + dx * along - dy * half * edge, y + dy * along + dx * half * edge, 0.009 * (1 - k / 10), grey(value + 10));
        }
      }
    }
  }
  leaf(c, 0.5, 0.1, -Math.PI / 2, 0.07, 0.035, grey(180));
  stroke(c, 0.5, 0.99, 0.5, 0.05, 0.022, 0.005, grey(120));
});

/** A horsetail stem with tiers of thin branches arching up from its joints. */
export const HORSETAIL = foliage("grass-horsetail", 39, (c, rnd) => {
  stroke(c, 0.5, 0.99, 0.5, 0.05, 0.045, 0.018, grey(150));
  for (let i = 0; i < 8; i++) {
    const y = 0.86 - i * 0.1;
    const reach = 0.42 * (1 - (i / 9) ** 1.5);
    for (let k = 0; k < 8; k++) {
      const x = ((k + between(rnd, 0.2, 0.8)) / 8 - 0.5) * 2 * reach;
      const value = between(rnd, 150, 215);
      const rise = between(rnd, 0.02, 0.08);
      stroke(c, 0.5, y, 0.5 + x * 0.6, y - rise * 0.3, 0.014, 0.011, grey(value - 15));
      stroke(c, 0.5 + x * 0.6, y - rise * 0.3, 0.5 + x, y - rise, 0.011, 0.005, grey(value));
    }
    disc(c, 0.5, y, 0.028, grey(100));
  }
});

/** A ragged fringe of short forked shoots, to break the outline of a hummock. */
export const SHOOTS = foliage("grass-shoots", 40, (c, rnd) => {
  for (let i = 0; i < 110; i++) {
    const x = between(rnd, 0.06, 0.94);
    const tall = between(rnd, 0.3, 0.85) * Math.sin(Math.PI * x) ** 0.4;
    const tx = x + between(rnd, -0.1, 0.1), ty = 0.98 - tall;
    const value = between(rnd, 130, 230);
    stroke(c, x, 0.98, tx, ty, 0.04, 0.012, grey(value));
    for (const side of [-1, 1]) {
      stroke(c, (x + tx) / 2, 0.98 - tall / 2, (x + tx) / 2 + side * 0.06, 0.98 - tall * 0.75, 0.024, 0.01, grey(value - 15));
    }
  }
});

/** Crowded shoots of moss, for the skin of a hummock. */
export const MOSS_SKIN = registerTile({
  name: "grass-moss-skin",
  kind: "bark",
  paint(rgba, size) {
    const c = { rgba, size };
    const rnd = random(42);
    fill(c, (x, y) => grey(115 + 60 * noise(x, y, 6, 6, 42)));
    for (let i = 0; i < 700; i++) {
      const x = rnd(), y = rnd(), turn = rnd() * 6, value = between(rnd, 115, 230);
      for (const [dx, dy] of wraps(x, y)) {
        for (let k = 0; k < 4; k++) leaf(c, x + dx, y + dy, turn + (k * Math.PI) / 2, 0.035, 0.014, grey(value));
      }
    }
  },
});

/** Short forking branches of reindeer lichen over their own shade. */
export const LICHEN_SKIN = registerTile({
  name: "grass-lichen-skin",
  kind: "bark",
  paint(rgba, size) {
    const c = { rgba, size };
    const rnd = random(43);
    fill(c, (x, y) => grey(95 + 40 * noise(x, y, 8, 8, 43)));
    for (let i = 0; i < 420; i++) {
      const x = rnd(), y = rnd(), turn = rnd() * 6, value = between(rnd, 140, 235);
      for (const [dx, dy] of wraps(x, y)) {
        for (const fork of [-0.8, 0.8]) {
          stroke(c, x + dx, y + dy, x + dx + Math.cos(turn + fork) * 0.045, y + dy + Math.sin(turn + fork) * 0.045, 0.018, 0.01, grey(value));
        }
        stroke(c, x + dx - Math.cos(turn) * 0.04, y + dy - Math.sin(turn) * 0.04, x + dx, y + dy, 0.022, 0.018, grey(value - 25));
      }
    }
  },
});

/** The offsets at which a shape near the edge of a repeating tile shows again. */
function wraps(x: number, y: number): [number, number][] {
  const near = (v: number) => (v < 0.06 ? [0, 1] : v > 0.94 ? [0, -1] : [0]);
  return near(x).flatMap((dx) => near(y).map((dy): [number, number] => [dx, dy]));
}

/** The undivided, wavy frond of a bird's-nest fern. */
export const TONGUE = foliage("grass-tongue", 31, (c, rnd) => {
  for (let i = 0; i < 90; i++) {
    const t = i / 89;
    const w = 0.34 * Math.sin(Math.PI * (0.1 + 0.88 * t)) * (1 + 0.1 * Math.sin(t * 40));
    const y = 0.97 - t * 0.92;
    stroke(c, 0.5 - w, y + 0.02, 0.5, y, 0.02, 0.02, grey(160 + 20 * (i % 6 < 3 ? 1 : 0)));
    stroke(c, 0.5, y, 0.5 + w, y + 0.02, 0.02, 0.02, grey(190 + 20 * (i % 6 < 3 ? 1 : 0) + rnd() * 8));
  }
  stroke(c, 0.5, 0.99, 0.5, 0.07, 0.035, 0.008, grey(85));
});

/** A daisy seen face on, its petals tinted per species. */
export const DAISY = foliage("grass-daisy", 32, (c, rnd) => {
  for (let i = 0; i < 17; i++) {
    const a = (i / 17) * 2 * Math.PI + between(rnd, -0.1, 0.1);
    leaf(c, 0.5, 0.5, a, between(rnd, 0.4, 0.46), 0.14, grey(between(rnd, 205, 255)));
  }
  disc(c, 0.5, 0.5, 0.13, grey(150));
  for (let i = 0; i < 40; i++) disc(c, 0.5 + between(rnd, -0.09, 0.09), 0.5 + between(rnd, -0.09, 0.09), 0.018, grey(between(rnd, 100, 200)));
});

/** A cup of broad petals, as of poppy and gentian. */
export const CUP = foliage("grass-cup", 33, (c, rnd) => {
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * 2 * Math.PI + 0.3;
    leaf(c, 0.5, 0.5, a, 0.45, 0.4, grey(between(rnd, 200, 250)));
  }
  disc(c, 0.5, 0.5, 0.09, grey(60));
});

/** Many small flowers up a stem, as of lupin, fireweed and sage. */
export const RACEME = foliage("grass-raceme", 34, (c, rnd) => {
  stroke(c, 0.5, 0.99, 0.5, 0.1, 0.022, 0.012, grey(110));
  for (let i = 0; i < 70; i++) {
    const t = i / 70;
    const y = 0.7 - t * 0.64 + between(rnd, -0.02, 0.02);
    const x = 0.5 + between(rnd, -1, 1) * 0.2 * (1 - t * 0.85);
    disc(c, x, y, 0.035 * (1 - t * 0.5), grey(between(rnd, 180, 255)));
  }
});

/** The white woolly stars of edelweiss: hairy bracts around yellow buttons. */
export const WOOL_STAR = foliage("grass-wool-star", 35, (c, rnd) => {
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * 2 * Math.PI + between(rnd, -0.2, 0.2);
    leaf(c, 0.5, 0.5, a, between(rnd, 0.3, 0.46), 0.13, grey(between(rnd, 215, 250)));
  }
  for (const [x, y] of [[0.5, 0.5], [0.41, 0.46], [0.58, 0.45], [0.47, 0.59], [0.58, 0.56]]) {
    disc(c, x, y, 0.055, grey(175));
    disc(c, x, y, 0.025, grey(130));
  }
});

/** A tousled white tuft of cotton grass. */
export const COTTON = foliage("grass-cotton", 36, (c, rnd) => {
  for (let i = 0; i < 260; i++) {
    const a = rnd() * 2 * Math.PI, r = Math.sqrt(rnd()) * 0.36;
    const x = 0.5 + Math.cos(a) * r, y = 0.46 + Math.sin(a) * r * 0.85;
    stroke(c, 0.5, 0.66, x, y, 0.012, 0.004, grey(between(rnd, 205, 255)));
    if (r < 0.24) disc(c, x, y, 0.035, grey(between(rnd, 225, 255)));
  }
  stroke(c, 0.5, 0.99, 0.5, 0.62, 0.03, 0.025, grey(95));
});

