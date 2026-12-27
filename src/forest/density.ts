/**
 * The one rule for what grows where: per biome, how densely and which species.
 * density.wgsl mirrors groveAt, standAt, lowland and treeCover for the tile
 * producer; the two must change together.
 */
import type { Vec3 } from "../contracts.ts";
import { SPECIES, speciesFor, type PlantForm, type PlantSpecies } from "../flora/index.ts";
import { BIOMES, smoothstep, type Biome } from "../planet/biomes.ts";

/** Trees per square metre of the densest stand: one per 7 m. */
export const MAX_TREE_DENSITY = 0.02;

interface Growth {
  /** Share of the densest stand of each form: 1 is closed, 0 none; more crowds wide crowns together. */
  readonly tree: number;
  readonly shrub: number;
  readonly grass: number;
  /** How strongly the form breaks up into stands and clearings. */
  readonly clump: number;
  /** Share of plants that are of their patch's species rather than any of the biome's. */
  readonly grove: number;
  /** Density of shrubs and ground plants under a closed canopy, as a share of that in the open. */
  readonly under: number;
}

export const GROWTH: Record<Biome, Growth> = {
  rainforest: { tree: 2, shrub: 0.8, grass: 0.8, clump: 0.1, grove: 0.35, under: 0.8 },
  savanna: { tree: 0.25, shrub: 0.25, grass: 0.95, clump: 0.6, grove: 0.75, under: 0.6 },
  desert: { tree: 0.08, shrub: 0.25, grass: 0.07, clump: 0.5, grove: 0.6, under: 1 },
  shrubland: { tree: 0.2, shrub: 0.8, grass: 0.45, clump: 0.5, grove: 0.7, under: 0.5 },
  steppe: { tree: 0.025, shrub: 0.2, grass: 1, clump: 0.8, grove: 0.7, under: 0.6 },
  temperateForest: { tree: 0.95, shrub: 0.5, grass: 0.8, clump: 0.85, grove: 0.75, under: 0.5 },
  wetland: { tree: 0.25, shrub: 0.5, grass: 0.9, clump: 0.6, grove: 0.8, under: 0.7 },
  borealForest: { tree: 0.9, shrub: 0.5, grass: 0.85, clump: 0.6, grove: 0.85, under: 0.7 },
  // Tundra trees are all dwarfs, which grow as shrubs.
  tundra: { tree: 0, shrub: 1, grass: 0.85, clump: 0.3, grove: 0.75, under: 1 },
  // Thinned further by shelter: see ALPINE_SHELTER.
  alpine: { tree: 0.8, shrub: 0.8, grass: 0.8, clump: 0.8, grove: 0.8, under: 0.8 },
};

/** Mean share of the alpine density that shelter leaves, for the far forest. */
const ALPINE_SHELTER = 0.35;
/** Species in bright flower: a few among the rest, never in patches, or every biome looks alike. */
export const BLOOMS = [
  "Hot lips", "Heliconia", "Rhododendron", "Lapland rosebay", "Alpenrose", "Prickly rose", "Rockrose", "Elder", "Hawthorn",
  "Labrador tea", "Fireweed", "Fireball lily", "Red poppy", "Arctic poppy", "Wood anemone", "Bluebell", "Spring gentian",
  "Alpine aster", "Moss campion", "Mountain avens", "Desert marigold", "Mojave aster", "Steppe sage",
];
const BLOOM_SHARE = 0.3;

/** Cells of the patches of one species, and of the stands and clearings, metres. */
const GROVE: Record<PlantForm, number> = { tree: 90, shrub: 35, grass: 12 };
const STAND: Record<PlantForm, number> = { tree: 140, shrub: 45, grass: 18 };

/** Metres a species keeps between neighbours; wide crowns need more than their trunks. */
export const spacingOf = (id: number): number => Math.max(SPECIES[id].spacing, 0.8 * SPECIES[id].reach);

interface Mix {
  readonly ids: readonly number[];
  /** Running total of the shares. */
  readonly upTo: readonly number[];
  readonly shares: readonly number[];
}

/** Trees lower than this, metres, are placed and drawn as shrubs: they make no canopy. */
const DWARF = 3;

/** The form a species is placed and drawn as. */
export const formOf = ({ form, height }: PlantSpecies): PlantForm => (form === "tree" && height[0] + height[1] < 2 * DWARF ? "shrub" : form);

function mixOf(biome: Biome, form: PlantForm): Mix {
  // Dwarf trees join the shrubs, in proportion to their share among the trees.
  const found = [...speciesFor(biome, form), ...(form === "shrub" ? speciesFor(biome, "tree") : [])]
    .filter(({ species }) => formOf(species) === form);
  const weights = found.map(({ species, share }) => (BLOOMS.includes(species.name) ? BLOOM_SHARE * share : share));
  const all = weights.reduce((sum, weight) => sum + weight, 0);
  const shares = weights.map((weight) => weight / all);
  let total = 0;
  return {
    ids: found.map(({ species }) => SPECIES.indexOf(species)),
    upTo: shares.map((share) => (total += share)),
    shares,
  };
}

/** Per biome, in the order of BIOMES. */
export const MIXES: Record<PlantForm, readonly Mix[]> = {
  tree: BIOMES.map((biome) => mixOf(biome, "tree")),
  shrub: BIOMES.map((biome) => mixOf(biome, "shrub")),
  grass: BIOMES.map((biome) => mixOf(biome, "grass")),
};

/** The species at `u` in [0, 1) of a biome's shares; -1 if the biome has none of the form. */
export function pickSpecies(biome: number, form: PlantForm, u: number): number {
  const { ids, upTo } = MIXES[form][biome];
  let i = 0;
  while (i < ids.length - 1 && u >= upTo[i]) i++;
  return ids.length > 0 ? ids[i] : -1;
}

function mix(a: number, b: number): number {
  let h = Math.imul(a ^ Math.imul(b, 0x9e3779b1), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * A number in [0, 1) that is the same throughout one irregular patch: that of
 * the nearest of the jittered lattice points around `dir`.
 */
export function groveAt(radius: number, dir: Vec3, form: PlantForm): number {
  const k = radius / GROVE[form];
  const x = dir[0] * k, y = dir[1] * k, z = dir[2] * k;
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  let best = Infinity, id = 0;
  for (let c = 0; c < 8; c++) {
    const cx = ix + (c & 1), cy = iy + ((c >> 1) & 1), cz = iz + (c >> 2);
    const h = mix(mix(mix(17, cx), cy), cz);
    const dx = cx + (h & 1023) / 1023 - 0.5 - x;
    const dy = cy + ((h >>> 10) & 1023) / 1023 - 0.5 - y;
    const dz = cz + ((h >>> 20) & 1023) / 1023 - 0.5 - z;
    const d = dx * dx + dy * dy + dz * dz;
    if (d < best) {
      best = d;
      id = h;
    }
  }
  return (mix(id, 23) >>> 8) / 16777216;
}

/** 0 in a clearing to 1 in a stand, from value noise. */
export function standAt(radius: number, dir: Vec3, form: PlantForm): number {
  const k = radius / STAND[form];
  const x = dir[0] * k, y = dir[1] * k, z = dir[2] * k;
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  let sum = 0;
  for (let c = 0; c < 8; c++) {
    const dx = c & 1, dy = (c >> 1) & 1, dz = c >> 2;
    const weight = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy) * (dz ? fz : 1 - fz);
    sum += weight * (mix(mix(mix(3, ix + dx), iy + dy), iz + dz) / 4294967296);
  }
  return smoothstep(0.25, 0.45, sum);
}

/** The share of a form's density left by the clearings, given standAt. */
export const clearings = (clump: number, stand: number): number => 1 - clump + clump * (0.12 + 0.88 * stand);

/** None under water or on beaches; wetland flats lie about a metre above the sea. */
export const lowland = (height: number, wetland: number): number =>
  smoothstep(2.5 - 2.3 * wetland, 5 - 4.3 * wetland, height);

/** Crown cover of each biome's species, as a share of what MAX_TREE_DENSITY crowns of 40 m2 cover. */
function crowns(biome: number, id: number): number {
  const spacing = spacingOf(id);
  const area = Math.min(spacing * spacing, 0.6 * Math.PI * SPECIES[id].reach ** 2);
  const density = MAX_TREE_DENSITY * Math.min(1, GROWTH[BIOMES[biome]].tree * Math.min(1, 1 / (spacing * spacing * MAX_TREE_DENSITY)));
  const shelter = BIOMES[biome] === "alpine" ? ALPINE_SHELTER : 1;
  return (shelter * density * area) / (40 * MAX_TREE_DENSITY);
}

/** Crown cover per biome and species id, then averaged over each biome's mix. */
const COVER = BIOMES.map((_, b) => new Map(MIXES.tree[b].ids.map((id) => [id, crowns(b, id)])));
const MEAN_COVER = BIOMES.map((_, b) => MIXES.tree[b].ids.reduce((sum, id, i) => sum + MIXES.tree[b].shares[i] * COVER[b].get(id)!, 0));

const ALPINE = BIOMES.indexOf("alpine");
/** Cover of a stand painted at full density. */
const CLOSED = 0.8;

/**
 * How much of the ground trees cover, 0 to 1. `weights` as from biomeAt, `slope`
 * rise over run, `temperature` in Celsius; `painted` and `share` are the painted
 * share of the trees' density and that share times the density.
 */
export function treeCover(
  radius: number,
  dir: Vec3, weights: Float32Array, height: number, slope: number, temperature: number, painted = 0, share = 0,
): number {
  const stand = standAt(radius, dir, "tree");
  const grove = groveAt(radius, dir, "tree");
  let sum = 0;
  for (let b = 0; b < BIOMES.length; b++) {
    if (weights[b] <= 0) continue;
    const growth = GROWTH[BIOMES[b]];
    const id = pickSpecies(b, "tree", grove);
    if (id < 0) continue;
    let cover = MEAN_COVER[b] + (COVER[b].get(id)! - MEAN_COVER[b]) * growth.grove;
    if (b === ALPINE) cover *= smoothstep(-2, 5, temperature);
    sum += weights[b] * cover * clearings(growth.clump, stand);
  }
  return (Math.min(sum, 1) * (1 - painted) + CLOSED * share) * treeLimits(weights, height, slope, temperature);
}

/** None under water, on beaches, steep rock, frozen ground or open tundra. */
export function treeLimits(weights: Float32Array, height: number, slope: number, temperature: number): number {
  return lowland(height, weights[BIOMES.indexOf("wetland")]) * (1 - smoothstep(0.55, 0.95, slope)) * smoothstep(-7, -2, temperature)
    * (1 - smoothstep(0.1, 0.6, weights[BIOMES.indexOf("tundra")]));
}

const list = (type: string, values: readonly string[]): string => `array<${type}, ${values.length}>(${values.join(", ")})`;
export const float = (x: number): string => x.toFixed(6);

/** The cover here is relative to the densest stand, whose crowns take this share of the ground. */
export const GEOMETRIC_SHARE = 0.8;

/** The tables density.wgsl reads. */
export function densityTables(): string {
  // rgb: crown tint times cover; a: cover.
  const entry = (tint: readonly number[], cover: number): string =>
    `vec4f(${[tint[0] * cover, tint[1] * cover, tint[2] * cover, cover].map(float).join(", ")})`;
  const first = [0];
  const upTo: string[] = [];
  const species: string[] = [];
  const means: string[] = [];
  MIXES.tree.forEach((biomeMix, b) => {
    const mean = [0, 0, 0, 0];
    biomeMix.ids.forEach((id, i) => {
      const cover = COVER[b].get(id)!;
      const tint = SPECIES[id].tint;
      upTo.push(float(i === biomeMix.ids.length - 1 ? 1 : biomeMix.upTo[i]));
      species.push(entry(tint, cover));
      for (let c = 0; c < 3; c++) mean[c] += biomeMix.shares[i] * tint[c] * cover;
      mean[3] += biomeMix.shares[i] * cover;
    });
    means.push(`vec4f(${mean.map(float).join(", ")})`);
    first.push(upTo.length);
  });
  const growth = BIOMES.map((biome) => `vec2f(${float(GROWTH[biome].clump)}, ${float(GROWTH[biome].grove)})`);
  return [
    `const forest_GEOMETRIC_SHARE = ${float(GEOMETRIC_SHARE)};`,
    `const forest_STAND = ${float(STAND.tree)};`,
    `const forest_GROVE = ${float(GROVE.tree)};`,
    `const forest_growth = ${list("vec2f", growth)};`,
    `const forest_means = ${list("vec4f", means)};`,
    `const forest_first = ${list("u32", first.map((n) => `${n}u`))};`,
    `const forest_upTo = ${list("f32", upTo)};`,
    `const forest_species = ${list("vec4f", species)};`,
  ].join("\n");
}
