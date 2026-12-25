/**
 * Every plant species, and the textures they are cut from. Building meshes and
 * painting the atlas need no GPU and may run in a worker; the thread that owns
 * the device takes only upload.ts, which pulls in none of the species.
 */
import { GRASSES } from "./grasses/index.ts";
import { SHRUBS } from "./shrubs/index.ts";
import { TREES } from "./trees/index.ts";
import type { Biome, PlantForm, PlantSpecies } from "./types.ts";

export { type Atlas, paintAtlas, TILE_SIZE } from "./atlas.ts";
export { BIOMES, type Biome, type PlantForm, type PlantMesh, type PlantSpecies, type TextureTile } from "./types.ts";

export const SPECIES: readonly PlantSpecies[] = [...TREES, ...SHRUBS, ...GRASSES];

/** The species of one form in a biome, with shares that add up to 1. */
export function speciesFor(biome: Biome, form: PlantForm): { species: PlantSpecies; share: number }[] {
  const found = SPECIES.filter((s) => s.form === form && s.biomes[biome]);
  const total = found.reduce((sum, s) => sum + s.biomes[biome]!, 0);
  return found.map((species) => ({ species, share: species.biomes[biome]! / total }));
}
