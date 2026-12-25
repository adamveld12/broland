/**
 * The plants' textures as one array texture, a tile per layer. Species register
 * their tiles when their module loads, so the indices are the same in every
 * thread that imports the species.
 */
import type { TextureTile } from "./types.ts";

export const TILE_SIZE = 256;
const MAX_TILES = 128;
/** Alpha at which cutout tiles are cut. */
const CUT = 127.5;

export const TILES: TextureTile[] = [];

/** The tile's index; a name registered before keeps its index. */
export function registerTile(tile: TextureTile): number {
  const found = TILES.findIndex((t) => t.name === tile.name);
  if (found >= 0) return found;
  if (TILES.length === MAX_TILES) throw new Error(`more than ${MAX_TILES} tiles`);
  return TILES.push(tile) - 1;
}

/** The painted atlas as plain arrays, so that a worker can paint it and hand it over. */
export interface Atlas {
  /** Per mip level, the sRGB texels of all layers in turn. */
  levels: Uint8Array<ArrayBuffer>[];
  /** Per layer: 1 for foliage, 0 for bark. */
  foliage: Uint8Array<ArrayBuffer>;
}

export function paintAtlas(): Atlas {
  const levels = Array.from(
    { length: Math.log2(TILE_SIZE) + 1 },
    (_, i) => new Uint8Array((TILE_SIZE >> i) ** 2 * 4 * TILES.length),
  );
  const rgba = new Uint8ClampedArray(TILE_SIZE * TILE_SIZE * 4);
  TILES.forEach((tile, layer) => {
    rgba.fill(0);
    tile.paint(rgba, TILE_SIZE);
    if (tile.kind === "foliage") fillClear(rgba);
    levels[0].set(rgba, layer * rgba.length);
    let above = levels[0].subarray(layer * rgba.length, (layer + 1) * rgba.length);
    const coverage = covered(above, CUT);
    // Each level halves the unscaled one above, so that the scaling does not build up.
    let plain: Uint8Array = above;
    for (let level = 1; level < levels.length; level++) {
      plain = halve(plain, TILE_SIZE >> (level - 1));
      const out = levels[level].subarray(layer * plain.length, (layer + 1) * plain.length);
      out.set(plain);
      if (tile.kind === "foliage") keepCoverage(out, coverage);
    }
  });
  return { levels, foliage: new Uint8Array(TILES.map((t) => (t.kind === "foliage" ? 1 : 0))) };
}

/** Gives clear texels the tile's mean colour, spread a few texels out from the edges first. */
function fillClear(rgba: Uint8ClampedArray): void {
  const size = TILE_SIZE;
  const sum = [0, 0, 0];
  let weight = 0;
  for (let at = 0; at < rgba.length; at += 4) {
    const a = rgba[at + 3];
    weight += a;
    for (let c = 0; c < 3; c++) sum[c] += rgba[at + c] * a;
  }
  const filled = new Uint8Array(size * size);
  for (let i = 0; i < filled.length; i++) filled[i] = rgba[i * 4 + 3] > 0 ? 1 : 0;
  let edge: number[] = [];
  for (let i = 0; i < filled.length; i++) if (filled[i]) edge.push(i);
  for (let ring = 0; ring < 6; ring++) {
    const next: number[] = [];
    for (const i of edge) {
      for (const j of [i - 1, i + 1, i - size, i + size]) {
        if (j < 0 || j >= filled.length || filled[j]) continue;
        filled[j] = 1;
        rgba.copyWithin(j * 4, i * 4, i * 4 + 3);
        next.push(j);
      }
    }
    edge = next;
  }
  for (let i = 0; i < filled.length; i++) {
    if (!filled[i]) for (let c = 0; c < 3; c++) rgba[i * 4 + c] = sum[c] / (weight || 1);
  }
}

/** Box filter, colours weighted by opacity. */
function halve(source: Uint8Array, size: number): Uint8Array {
  const half = size >> 1;
  const out = new Uint8Array(half * half * 4);
  for (let y = 0; y < half; y++) {
    for (let x = 0; x < half; x++) {
      const a = (2 * y * size + 2 * x) * 4;
      const b = a + 4, c = a + size * 4, d = c + 4;
      const at = (y * half + x) * 4;
      const wa = source[a + 3] + 1, wb = source[b + 3] + 1, wc = source[c + 3] + 1, wd = source[d + 3] + 1;
      const total = wa + wb + wc + wd;
      for (let k = 0; k < 3; k++) {
        out[at + k] = (source[a + k] * wa + source[b + k] * wb + source[c + k] * wc + source[d + k] * wd) / total + 0.5;
      }
      out[at + 3] = (total - 4) / 4 + 0.5;
    }
  }
  return out;
}

function covered(rgba: Uint8Array, cut: number): number {
  let count = 0;
  for (let at = 3; at < rgba.length; at += 4) if (rgba[at] > cut) count++;
  return count / (rgba.length / 4);
}

/** Scales alpha so that the same share of texels passes the cut as at full size. */
function keepCoverage(rgba: Uint8Array, coverage: number): void {
  const counts = new Uint32Array(256);
  for (let at = 3; at < rgba.length; at += 4) counts[rgba[at]]++;
  let wanted = coverage * (rgba.length / 4);
  let threshold = 255;
  while (threshold > 1 && wanted > counts[threshold] / 2) wanted -= counts[threshold--];
  const scale = (CUT + 0.5) / threshold;
  for (let at = 3; at < rgba.length; at += 4) rgba[at] = Math.min(255, rgba[at] * scale);
}

