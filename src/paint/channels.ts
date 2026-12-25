/**
 * What one paint sample holds. Offsets add up across resolutions; calm, biomes
 * and densities are premultiplied layers, the finer over the coarser. A layer's
 * natural share is paint that shows the natural planet again.
 */
export const HEIGHT = 0; // metres added to the ground
export const CALM = 1; // share of the natural relief taken out
export const TEMPERATURE = 2; // degrees added
export const MOISTURE = 3; // added to the moisture in [0, 1]
export const BIOME = 4; // share of each of the ten biomes, in the order of BIOMES
export const NATURAL = 14; // share painted back to the natural biomes
/** Trees, shrubs, grass: share painted, that share times the density, share painted back. */
export const DENSITY = 15;
export const CHANNELS = 24;

/** Channels from here on are stored as bytes, 255 for 1; those below as f32. */
export const FIRST_BYTE = BIOME;
