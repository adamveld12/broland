/** Brushes. A stroke is any number of stamps and one undo step. */
import { PLANET, type Vec3 } from "../contracts.ts";
import type { PlantForm } from "../flora/index.ts";
import { BIOMES, smoothstep, type Biome } from "../planet/biomes.ts";
import type { Edit } from "../studio/types.ts";
import { BIOME, CALM, CHANNELS, DENSITY, HEIGHT, MOISTURE, NATURAL, TEMPERATURE } from "./channels.ts";
import { mountainShape } from "./mountain.ts";
import {
  COARSEST, cubeDirection, decode, encode, FINEST, makePlane, QUADS, SIDE, texelSize, tileId, tilesNear,
  tileSpan, type PaintRegion, type PaintStore, type PaintTile, type Plane,
} from "./store.ts";

/**
 * What a stamp does. `strength` is metres at the centre for raise (negative
 * lowers) and the peak for mountain, degrees for temperature, moisture added
 * for moisture, and 0 to 1 for the others.
 */
export type Brush =
  | { readonly kind: "raise" }
  | { readonly kind: "smooth" }
  /** Towards a height above sea level. */
  | { readonly kind: "flatten"; readonly height: number }
  | { readonly kind: "mountain"; readonly seed: number }
  /** Null brings the natural biomes back. */
  | { readonly kind: "biome"; readonly biome: Biome | null }
  | { readonly kind: "temperature" }
  | { readonly kind: "moisture" }
  /** Towards a density: 0 bare, 1 as dense as the form grows; null brings the natural one back. */
  | { readonly kind: "density"; readonly form: PlantForm; readonly value: number | null };

const FORM_AT: Record<PlantForm, number> = { tree: DENSITY, shrub: DENSITY + 3, grass: DENSITY + 6 };
/** One stroke's temperature and moisture per level, so that levels summed stay in range. */
const DEGREES = 40;
const MOIST = 1;
export const MIN_RADIUS = 2;
export const MAX_RADIUS = 200_000;
/** Samples per side of the grid that smoothing blurs. */
const BLUR = 33;

/** The level with at least `samples` samples along the radius. */
const levelFor = (radius: number, samples: number): number =>
  Math.min(FINEST, Math.max(COARSEST, 2 * Math.ceil(Math.log2((texelSize(0) * samples) / radius) / 2)));

/** The height that the soft ceiling of the terrain turns into `height`. */
const uncompressed = (height: number): number =>
  height <= 6000 ? height : 6000 + 3000 * Math.atanh(Math.min((height - 6000) / 3000, 0.999));

const clamp = (value: number, limit: number): number => Math.min(limit, Math.max(-limit, value));

interface Saved {
  readonly face: number;
  readonly level: number;
  readonly x: number;
  readonly y: number;
  readonly channel: number;
  readonly before: Plane | null;
  /** Taken when the stroke is first undone, once all its work is done. */
  after?: Plane | null;
}

export class Stroke {
  private readonly saved = new Map<number, Saved>();
  private readonly regions: PaintRegion[] = [];
  private climate = false;

  /** `ground` is the painted terrain's height without rivers and roads, for smoothing. */
  constructor(private readonly store: PaintStore, private readonly ground: (dir: Vec3) => number) {}

  /**
   * `softness` is the share of the radius over which the brush fades out.
   * Returns what changed, or null if there is no room for more paint. Erasing
   * then still clears what is there, but adds nothing over coarser paint.
   */
  stamp(brush: Brush, centre: Vec3, radius: number, strength: number, softness = 0.6): PaintRegion | null {
    const erasing = (brush.kind === "biome" && brush.biome === null) || (brush.kind === "density" && brush.value === null);
    this.store.flush();
    const capped = this.store.full;
    if (!erasing && capped) return null;
    /** Full memory kept an eraser from adding an array. */
    let refused = false;
    const r = Math.min(MAX_RADIUS, Math.max(MIN_RADIUS, radius));
    // Ridges need closer samples than a soft brush does.
    const level = levelFor(r, brush.kind === "mountain" ? 32 : 12);
    const angle = r / PLANET.radius;
    const fade = Math.max(0.01, Math.min(1, softness));
    const full = Math.min(1, Math.max(0, strength));
    const target = brush.kind === "smooth" ? this.blurred(centre, r) : null;
    const flat = brush.kind === "flatten" ? uncompressed(brush.height) : 0;
    const shape = brush.kind === "mountain" ? mountainShape(brush.seed, r, 2 * texelSize(level)) : null;
    const ground = brush.kind === "smooth" || brush.kind === "flatten";
    // Layers that hide what lies below must also reach what finer brushes left there.
    const covers = ground || brush.kind === "biome" || brush.kind === "density";
    let channels: number[];
    switch (brush.kind) {
      case "raise":
      case "mountain": channels = [HEIGHT]; break;
      case "smooth":
      case "flatten": channels = [HEIGHT, CALM]; break;
      case "temperature": channels = [TEMPERATURE]; break;
      case "moisture": channels = [MOISTURE]; break;
      case "biome": channels = Array.from({ length: NATURAL - BIOME + 1 }, (_, i) => BIOME + i); break;
      case "density": channels = [0, 1, 2].map((i) => FORM_AT[brush.form] + i); break;
    }
    const values = new Float64Array(channels.length);
    const planes: (Plane | null)[] = new Array(CHANNELS).fill(null);
    const point: [number, number, number] = [0, 0, 0];

    /** Stamps the tile at an address, making it only if something is painted there. */
    const apply = (face: number, at_: number, x: number, y: number): void => {
      const native = at_ === level;
      const n = 2 ** at_;
      let tile: PaintTile | undefined = this.store.tile(face, at_, x, y);
      let i0 = SIDE, j0 = SIDE, i1 = -1, j1 = -1;
      for (const c of channels) planes[c] = tile?.own[c] ?? null;
      const before = shape ? (this.saved.get(this.key(face, at_, x, y, HEIGHT))?.before ?? planes[HEIGHT]?.slice()) : null;
      for (let j = 0; j < SIDE; j++) {
        for (let i = 0; i < SIDE; i++) {
          cubeDirection(face, ((x * QUADS + i) * 2) / (n * QUADS) - 1, ((y * QUADS + j) * 2) / (n * QUADS) - 1, point);
          const distance = Math.hypot(point[0] - centre[0], point[1] - centre[1], point[2] - centre[2]) * PLANET.radius;
          if (distance >= r) continue;
          const at = j * SIDE + i;
          for (let k = 0; k < channels.length; k++) values[k] = decode(channels[k], planes[channels[k]]?.[at] ?? 0);
          const falloff = 1 - smoothstep(1 - fade, 1, distance / r);
          const k = full * falloff;
          switch (brush.kind) {
            case "raise":
              values[0] += strength * falloff;
              break;
            case "mountain": {
              const raised = (before ? before[at] : 0) + strength * shape!(point, distance);
              values[0] = strength < 0 ? Math.min(values[0], raised) : Math.max(values[0], raised);
              break;
            }
            case "smooth":
            case "flatten":
              values[0] *= 1 - k;
              // Coarser levels stay, so the brush's own takes up their share.
              if (native) {
                values[0] += k * ((target ? uncompressed(target(point)) : flat) - this.store.below(point, at_)[HEIGHT]);
                values[1] = 1 - (1 - values[1]) * (1 - k);
              }
              break;
            case "temperature":
              values[0] = clamp(values[0] + strength * falloff, DEGREES);
              break;
            case "moisture":
              values[0] = clamp(values[0] + strength * falloff, MOIST);
              break;
            case "biome":
            case "density": {
              // Finer levels hand on only as much of the paint as they cover.
              let cover = 1;
              if (!native) {
                if (brush.kind === "density") cover = values[0] + values[2];
                else {
                  cover = 0;
                  for (let c = 0; c < values.length; c++) cover += values[c];
                }
              }
              // Erasing need only hide what coarser levels hold.
              if (erasing) {
                const under = this.store.below(point, level);
                let coarser = 0;
                if (brush.kind === "density") coarser = under[channels[0]] + under[channels[2]];
                else for (const c of channels) coarser += under[c];
                if (coarser === 0) cover = 0;
              }
              for (let c = 0; c < values.length; c++) values[c] *= 1 - k;
              const add = k * cover;
              if (brush.kind === "biome") {
                values[(brush.biome === null ? NATURAL : BIOME + BIOMES.indexOf(brush.biome)) - BIOME] += add;
              } else if (brush.value === null) {
                values[2] += add;
              } else {
                values[0] += add;
                values[1] += add * brush.value;
              }
              break;
            }
          }
          for (let c = 0; c < channels.length; c++) {
            const channel = channels[c], value = encode(channel, values[c]);
            let plane = planes[channel];
            if (value === (plane ? plane[at] : 0)) continue;
            if (capped && !plane) {
              refused = true;
              continue;
            }
            tile ??= this.store.claim(face, at_, x, y);
            this.save(tile, channel);
            plane ??= planes[channel] = makePlane(channel);
            plane[at] = value;
            i0 = Math.min(i0, i);
            j0 = Math.min(j0, j);
            i1 = Math.max(i1, i);
            j1 = Math.max(j1, j);
          }
        }
      }
      if (!tile || i1 < 0) return;
      for (const c of channels) {
        const plane = planes[c];
        this.store.write(tile, c, plane?.some((value) => value !== 0) ? plane : null);
      }
      this.store.note(face, at_, x * QUADS + i0, y * QUADS + j0, x * QUADS + i1, y * QUADS + j1);
    };

    tilesNear(level, centre, angle, (face, x, y) => apply(face, level, x, y));
    if (covers) {
      // Tiles wholly under the full brush, with a margin for what their sums average.
      const covered = (face: number, l: number, x: number, y: number): boolean =>
        full === 1 && tileSpan(face, l, x, y, centre).far + 0.2 / 2 ** l <= angle * (1 - fade);
      for (const tile of [...this.store.all]) {
        const { face, x, y } = tile;
        const l = tile.level;
        if (l <= level || !channels.some((c) => tile.own[c] || tile.sum[c])) continue;
        if (tileSpan(face, l, x, y, centre).near >= angle) continue;
        if (covered(face, l, x, y)) {
          // The brush's own level holds the result, and all below is covered too.
          for (const c of channels) {
            if (c === CALM) continue;
            if (tile.own[c]) this.save(tile, c);
            this.store.drop(tile, c);
          }
          // A parent that stays must forget what it averaged from here.
          if (l - 2 > level && !covered(face, l - 2, x >> 2, y >> 2)) {
            const i = x * 8, j = y * 8;
            this.store.note(face, l - 2, i - 1, j - 1, i + 9, j + 9);
          }
        } else if (channels.some((c) => tile.own[c])) {
          this.store.defer(() => apply(face, l, x, y));
        }
      }
    }

    const region: PaintRegion = {
      centre: [centre[0], centre[1], centre[2]],
      // Coarse averages spread a change over a sample.
      radius: r + texelSize(level),
      width: Infinity,
      reshapes: covers ? brush.kind !== "density" : brush.kind === "raise" || brush.kind === "mountain",
    };
    this.regions.push(region);
    this.climate ||= brush.kind === "biome" || brush.kind === "temperature" || brush.kind === "moisture";
    this.store.settle([region], this.climate);
    return refused ? null : region;
  }

  /** Ends the stroke; null if it changed nothing. */
  end(): Edit | null {
    if (this.saved.size === 0) return null;
    // The map itself: queued tiles of the last stamp still add to it.
    const saved = this.saved;
    const { store, climate } = this;
    const regions = [...this.regions];
    const restore = (key: "before" | "after"): void => {
      store.flush();
      for (const s of saved.values()) {
        if (s.after === undefined) s.after = store.tile(s.face, s.level, s.x, s.y)?.own[s.channel]?.slice() ?? null;
        store.write(store.claim(s.face, s.level, s.x, s.y), s.channel, s[key]?.slice() ?? null);
        const i = s.x * QUADS, j = s.y * QUADS;
        store.note(s.face, s.level, i, j, i + QUADS, j + QUADS);
      }
      store.settle(regions, climate);
    };
    return {
      undo: () => restore("before"),
      redo: () => restore("after"),
      get bytes() {
        let bytes = 0;
        for (const s of saved.values()) bytes += 2 * ((s.before ?? s.after)?.byteLength ?? 0);
        return bytes;
      },
    };
  }

  private key(face: number, level: number, x: number, y: number, channel: number): number {
    return tileId(face, level, x, y) * CHANNELS + channel;
  }

  /** Keeps a channel as it was before the stroke; call before changing it. */
  private save(tile: PaintTile, channel: number): void {
    const { face, level, x, y } = tile;
    const key = this.key(face, level, x, y, channel);
    if (this.saved.has(key)) return;
    this.saved.set(key, { face, level, x, y, channel, before: tile.own[channel]?.slice() ?? null });
  }

  /** The ground around a brush, averaged over a quarter of its radius. */
  private blurred(centre: Vec3, radius: number): (dir: Vec3) => number {
    const [cx, cy, cz] = centre;
    let ux = -cy, uy = cx, uz = 0;
    if (Math.abs(cz) > 0.9) [ux, uy, uz] = [0, -cz, cy];
    const l = Math.hypot(ux, uy, uz);
    ux /= l; uy /= l; uz /= l;
    const vx = cy * uz - cz * uy, vy = cz * ux - cx * uz, vz = cx * uy - cy * ux;
    const reach = 1.35 * radius;
    const step = (2 * reach) / (BLUR - 1);
    const raw = new Float64Array(BLUR * BLUR);
    for (let j = 0; j < BLUR; j++) {
      for (let i = 0; i < BLUR; i++) {
        const a = (i * step - reach) / PLANET.radius, b = (j * step - reach) / PLANET.radius;
        const x = cx + a * ux + b * vx, y = cy + a * uy + b * vy, z = cz + a * uz + b * vz;
        const k = 1 / Math.hypot(x, y, z);
        raw[j * BLUR + i] = this.ground([x * k, y * k, z * k]);
      }
    }
    const span = Math.max(1, Math.round(radius / 4 / step));
    const blur = (from: Float64Array, stride: number, across: number): Float64Array => {
      const out = new Float64Array(BLUR * BLUR);
      for (let line = 0; line < BLUR; line++) {
        for (let i = 0; i < BLUR; i++) {
          let sum = 0, count = 0;
          for (let o = Math.max(0, i - span); o <= Math.min(BLUR - 1, i + span); o++, count++) sum += from[line * across + o * stride];
          out[line * across + i * stride] = sum / count;
        }
      }
      return out;
    };
    const smooth = blur(blur(raw, 1, BLUR), BLUR, 1);
    return (dir) => {
      const dx = (dir[0] - cx) * PLANET.radius, dy = (dir[1] - cy) * PLANET.radius, dz = (dir[2] - cz) * PLANET.radius;
      const x = Math.min(BLUR - 1.001, Math.max(0, (dx * ux + dy * uy + dz * uz + reach) / step));
      const y = Math.min(BLUR - 1.001, Math.max(0, (dx * vx + dy * vy + dz * vz + reach) / step));
      const i = x | 0, j = y | 0, fx = x - i, fy = y - j, at = j * BLUR + i;
      return (smooth[at] * (1 - fx) + smooth[at + 1] * fx) * (1 - fy)
        + (smooth[at + BLUR] * (1 - fx) + smooth[at + BLUR + 1] * fx) * fy;
    };
  }
}
