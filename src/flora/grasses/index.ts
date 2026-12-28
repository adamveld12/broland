import { type Grow, type Row, species } from "../shrubs/common.ts";
import type { PlantSpecies } from "../types.ts";
import { carpet, fern, flowers, grass, horsetail, reeds } from "./grow.ts";
import * as T from "./tiles.ts";

function herb(
  name: string, biomes: Row["biomes"], height: Row["height"], reach: number, spacing: number, look: number, grow: Grow,
): PlantSpecies {
  return species("grass", { name, biomes, height, reach, spacing, look, grow });
}

export const GRASSES: readonly PlantSpecies[] = [
  // Rainforest floor.
  herb("Bird's-nest fern", { rainforest: 2 }, [0.6, 1.2], 0.7, 1.2, 0x4c8c28,
    fern({ color: 0x54942c, fronds: 9, tile: T.TONGUE, wide: 0.26, rise: 1.25 })),
  herb("Sword fern", { rainforest: 3, temperateForest: 0.5 }, [0.5, 1.1], 0.6, 0.9, 0x35701e,
    fern({ color: 0x3a7a20, fronds: 9, wide: 0.24, rise: 1.3 })),
  herb("Spikemoss", { rainforest: 2 }, [0.05, 0.15], 0.4, 0.5, 0x245428,
    carpet({ tile: T.MOSS_SKIN, color: 0x265c2e })),
  herb("Forest bamboo grass", { rainforest: 2 }, [0.6, 1.4], 0.6, 0.8, 0x548428,
    reeds({ color: 0x5a8c2c, tile: T.LEAFY, canes: 8, leaves: 3, leaf: 0.6 })),
  herb("Peace lily", { rainforest: 0.3 }, [0.4, 0.8], 0.45, 0.7, 0x2c6424,
    flowers({ leaf: 0x2c6424, tile: T.STRAPS, leaves: 0.85, head: T.CUP, color: 0xf4f2e4, count: 5, size: 0.12, upright: true })),

  // Savanna.
  herb("Red oat grass", { savanna: 4 }, [0.6, 1.4], 0.5, 0.45, 0xb08c48,
    grass({ color: 0xa89448, dry: 0xc0a058, head: { tile: T.SPIKE, color: 0xb46c38, count: 9, size: 0.5, narrow: 0.55, nod: 0.25 } })),
  herb("Elephant grass", { savanna: 1, wetland: 0.5 }, [1.5, 2.5], 0.75, 1.6, 0x7a9438,
    reeds({ color: 0x849c3c, tile: T.LEAFY, canes: 9, leaves: 3, leaf: 0.45, head: { tile: T.SPIKE, color: 0xc0a070, size: 0.16, share: 0.5 } })),
  herb("Guinea grass", { savanna: 2 }, [1, 2], 0.8, 0.9, 0x8c9c40,
    grass({ color: 0x8a9e3c, count: 13, droop: 0.5, head: { tile: T.PANICLE, color: 0xc0a468, count: 7, size: 0.6 } })),
  herb("Lehmann lovegrass", { savanna: 2, desert: 0.5 }, [0.35, 0.8], 0.45, 0.45, 0xb4a460,
    grass({ tile: T.FINE, color: 0xaca45c, dry: 0xccb474, droop: 0.55, head: { tile: T.PANICLE, color: 0xac9a6c, count: 7, size: 0.3, nod: 0.3 } })),
  herb("Wiregrass", { savanna: 2 }, [0.3, 0.7], 0.4, 0.45, 0xbca468,
    grass({ tile: T.FINE, color: 0xc0a864, droop: 0.2 })),
  herb("Fireball lily", { savanna: 0.1 }, [0.3, 0.6], 0.35, 1.5, 0xc04820,
    flowers({ leaf: 0x5c8430, head: T.UMBEL, color: 0xe4341c, count: 3, size: 0.2 })),

  // Desert.
  herb("Indian ricegrass", { desert: 3, steppe: 1 }, [0.3, 0.7], 0.4, 0.8, 0xc4b478,
    grass({ tile: T.FINE, color: 0xb0a868, dry: 0xc8b478, head: { tile: T.PANICLE, color: 0xb4a680, count: 9, size: 0.34, nod: 0.25 } })),
  herb("Big galleta", { desert: 3 }, [0.4, 0.9], 0.55, 1, 0xa4a074,
    grass({ color: 0xa0a078, dry: 0xc4ac78, count: 14, droop: 0.15, wide: 0.55 })),
  herb("Fluffgrass", { desert: 2 }, [0.08, 0.18], 0.18, 0.5, 0xbcb498,
    grass({ tile: T.FINE, color: 0xb4ac8c, count: 9, droop: 0.4, wide: 1.2, head: { tile: T.COTTON, color: 0xd8d0b8, count: 6, size: 0.07 } })),
  herb("Desert marigold", { desert: 0.4 }, [0.2, 0.45], 0.3, 0.7, 0xd0b430,
    flowers({ leaf: 0x9aa484, head: T.DAISY, color: 0xf8c808, count: 11, size: 0.08 })),
  herb("Mojave aster", { desert: 0.3 }, [0.3, 0.6], 0.35, 0.8, 0x8878a8,
    flowers({ leaf: 0x8a9878, head: T.DAISY, color: 0xa88ce0, count: 9, size: 0.09 })),

  // Mediterranean shrubland.
  herb("Esparto grass", { shrubland: 3 }, [0.6, 1.2], 0.6, 0.9, 0x989c60,
    grass({ tile: T.FINE, color: 0x8c985c, dry: 0xbcac70, count: 14, droop: 0.25, leaves: 0.7, head: { tile: T.SPIKE, color: 0xaca070, count: 7, size: 0.4, narrow: 0.4 } })),
  herb("Wild oat", { shrubland: 2, steppe: 0.5 }, [0.6, 1.2], 0.4, 0.4, 0xc8ac68,
    grass({ color: 0x9ca050, dry: 0xccac64, count: 8, head: { tile: T.PANICLE, color: 0xb49c68, count: 9, size: 0.45, nod: 0.3 } })),
  herb("False brome", { shrubland: 2 }, [0.25, 0.6], 0.4, 0.45, 0x6c8434,
    grass({ color: 0x6e8a34, dry: 0xb09c54, count: 13, droop: 0.5 })),
  herb("Red poppy", { shrubland: 0.3, steppe: 0.15 }, [0.25, 0.6], 0.3, 0.6, 0xa84820,
    flowers({ leaf: 0x66803c, head: T.CUP, color: 0xe02410, count: 7, size: 0.09 })),
  herb("Asphodel", { shrubland: 0.3 }, [0.6, 1.2], 0.35, 1, 0x9a9c84,
    flowers({ leaf: 0x6a8450, tile: T.STRAPS, leaves: 0.5, head: T.RACEME, color: 0xf0e4e0, count: 5, size: 0.38, upright: true })),

  // Steppe.
  herb("Feather grass", { steppe: 4 }, [0.5, 1], 0.55, 0.5, 0xc8c090,
    grass({ tile: T.FINE, color: 0x9c9c60, dry: 0xc4b070, droop: 0.4, head: { tile: T.PLUME, color: 0xaaa288, count: 8, size: 0.38, narrow: 0.55, nod: 0.22 } })),
  herb("Sheep fescue", { steppe: 3, alpine: 2, tundra: 0.5 }, [0.15, 0.4], 0.25, 0.35, 0x849478,
    grass({ tile: T.FINE, color: 0x84987c, dry: 0xb8a870, count: 13, droop: 0.3, wide: 0.9, head: { tile: T.SPIKE, color: 0xbcac7c, count: 5, size: 0.18, narrow: 0.4 } })),
  herb("Bluebunch wheatgrass", { steppe: 3 }, [0.5, 1], 0.45, 0.55, 0x98a074,
    grass({ color: 0x8c9c78, dry: 0xbca86c, count: 12, droop: 0.25, head: { tile: T.SPIKE, color: 0xa49060, count: 9, size: 0.45, narrow: 0.4 } })),
  herb("June grass", { steppe: 2 }, [0.25, 0.55], 0.3, 0.4, 0xa0ac60,
    grass({ color: 0x849c48, count: 9, head: { tile: T.SPIKE, color: 0xa89c6c, count: 8, size: 0.2, narrow: 0.6 } })),
  herb("Steppe sage", { steppe: 0.3 }, [0.3, 0.7], 0.35, 0.8, 0x6c5c84,
    flowers({ leaf: 0x6c8448, head: T.RACEME, color: 0x6c44b0, count: 9, size: 0.25, upright: true })),

  // Temperate forest.
  herb("Male fern", { temperateForest: 2, borealForest: 0.5 }, [0.5, 1.1], 0.55, 0.9, 0x3c6420,
    fern({ color: 0x3c6822, fronds: 9, wide: 0.34, rise: 1.35 })),
  herb("Bracken", { temperateForest: 1 }, [0.6, 1.6], 0.8, 1.2, 0x4a6c1e,
    fern({ color: 0x4c701e, fronds: 8, wide: 0.55, rise: 1.2 })),
  herb("Wood meadow grass", { temperateForest: 3, borealForest: 0.5 }, [0.2, 0.55], 0.35, 0.35, 0x548028,
    grass({ color: 0x54842a, count: 12, droop: 0.55, head: { tile: T.PANICLE, color: 0x9cac60, count: 5, size: 0.22 } })),
  herb("Bluebell", { temperateForest: 0.4 }, [0.2, 0.45], 0.25, 0.3, 0x4c60a0,
    flowers({ leaf: 0x3c7024, tile: T.STRAPS, leaves: 0.6, head: T.RACEME, color: 0x4458d0, count: 7, size: 0.17, upright: true })),
  herb("Wood anemone", { temperateForest: 0.3 }, [0.1, 0.25], 0.25, 0.3, 0xb0bc98,
    flowers({ leaf: 0x3c6c24, leaves: 0.6, head: T.DAISY, color: 0xf8f4ee, count: 10, size: 0.07 })),
  herb("Haircap moss", { temperateForest: 2, borealForest: 0.5 }, [0.04, 0.12], 0.35, 0.45, 0x364c14,
    carpet({ tile: T.MOSS_SKIN, color: 0x3e5816 })),

  // Wetland.
  herb("Common reed", { wetland: 4 }, [1.6, 3.2], 0.8, 0.9, 0x8c9854,
    reeds({ color: 0x849850, tile: T.STRAPS, canes: 9, leaves: 3, leaf: 0.36, head: { tile: T.PLUME, color: 0x8c6c60, size: 0.2, share: 0.7 } })),
  herb("Cattail", { wetland: 2 }, [1.2, 2.4], 0.6, 0.8, 0x587c30,
    reeds({ color: 0x5c8434, tile: T.STRAPS, canes: 10, leaves: 2, leaf: 0.75, head: { tile: T.CATTAIL, color: 0x6c3c1c, size: 0.26, share: 0.6 } })),
  herb("Tussock sedge", { wetland: 3, borealForest: 0.5 }, [0.4, 1], 0.6, 0.8, 0x6c9030,
    grass({ color: 0x709430, dry: 0xb0a050, count: 16, droop: 0.6, wide: 0.6, head: { tile: T.SPIKE, color: 0x6a4c28, count: 5, size: 0.3, narrow: 0.4 } })),
  herb("Papyrus", { wetland: 1.5 }, [1.8, 3.5], 1, 1.4, 0x6c9438,
    reeds({ color: 0x5c8c34, tile: T.STRAPS, canes: 9, leaves: 0, leaf: 0.2, head: { tile: T.UMBEL, color: 0x84a844, size: 0.3, share: 1, crossed: true } })),
  herb("Soft rush", { wetland: 2 }, [0.5, 1.1], 0.4, 0.6, 0x4c7830,
    grass({ tile: T.FINE, color: 0x4c7c30, count: 14, droop: 0.08, wide: 0.5 })),
  herb("Yellow flag iris", { wetland: 0.3 }, [0.6, 1.2], 0.45, 0.8, 0x6c8c34,
    flowers({ leaf: 0x5c8438, tile: T.STRAPS, leaves: 0.95, head: T.CUP, color: 0xf4cc10, count: 5, size: 0.13 })),
  herb("Sphagnum", { wetland: 2, tundra: 1, borealForest: 0.5 }, [0.06, 0.18], 0.45, 0.55, 0x6c6028,
    carpet({ tile: T.MOSS_SKIN, color: 0x74602c })),

  // Boreal forest and tundra.
  herb("Wavy hair grass", { borealForest: 3 }, [0.3, 0.7], 0.35, 0.4, 0x8c9450,
    grass({ tile: T.FINE, color: 0x648c34, droop: 0.45, head: { tile: T.PANICLE, color: 0xbc9c84, count: 8, size: 0.32, nod: 0.3 } })),
  herb("Wood horsetail", { borealForest: 1.5, wetland: 0.5 }, [0.3, 0.7], 0.4, 0.4, 0x649440,
    horsetail({ color: 0x5c8c3c, stems: 18 })),
  herb("Oak fern", { borealForest: 2 }, [0.15, 0.35], 0.35, 0.4, 0x6a9c2c,
    fern({ color: 0x5c8c28, fronds: 8, wide: 0.6, rise: 1.05 })),
  herb("Fireweed", { borealForest: 0.3, tundra: 0.1 }, [0.6, 1.5], 0.4, 0.7, 0x944c74,
    flowers({ leaf: 0x4c7830, tile: T.LEAFY, leaves: 0.65, head: T.RACEME, color: 0xd83c98, count: 7, size: 0.45, upright: true })),
  herb("Feather moss", { borealForest: 3, tundra: 1 }, [0.05, 0.14], 0.45, 0.5, 0x4c5a1a,
    carpet({ tile: T.MOSS_SKIN, color: 0x54641c })),
  herb("Reindeer lichen", { tundra: 3, borealForest: 2, alpine: 0.5 }, [0.05, 0.14], 0.35, 0.5, 0x949880,
    carpet({ tile: T.LICHEN_SKIN, color: 0x8a907a })),
  herb("Cotton grass", { tundra: 3, wetland: 0.5 }, [0.25, 0.6], 0.3, 0.45, 0xb8bc98,
    grass({ tile: T.FINE, color: 0x7c8c40, dry: 0xa87838, droop: 0.3, head: { tile: T.COTTON, color: 0xe8e6dc, count: 11, size: 0.11, narrow: 0.85 } })),
  herb("Bigelow sedge", { tundra: 3 }, [0.15, 0.4], 0.3, 0.4, 0x8c8440,
    grass({ color: 0x848c3c, dry: 0xb88c48, count: 14, droop: 0.55, head: { tile: T.SPIKE, color: 0x4c3420, count: 6, size: 0.15, narrow: 0.45 } })),
  herb("Arctic poppy", { tundra: 0.3, alpine: 0.1 }, [0.1, 0.25], 0.18, 0.5, 0xc8bc50,
    flowers({ leaf: 0x788454, head: T.CUP, color: 0xf8e050, count: 7, size: 0.06 })),
  herb("Mountain avens", { tundra: 2, alpine: 1 }, [0.05, 0.14], 0.3, 0.55, 0x68784c,
    carpet({ tile: T.MOSS_SKIN, color: 0x3c5c28, bloom: { tile: T.DAISY, color: 0xf8f6ea, count: 12, size: 0.05 } })),

  // Alpine.
  herb("Edelweiss", { alpine: 0.3 }, [0.08, 0.2], 0.2, 0.45, 0xb4bca8,
    flowers({ leaf: 0x98a890, leaves: 0.55, head: T.WOOL_STAR, color: 0xf0f2e4, count: 8, size: 0.07 })),
  herb("Blue moor grass", { alpine: 3 }, [0.12, 0.35], 0.25, 0.35, 0x7c9074,
    grass({ color: 0x78947c, dry: 0xb0a060, count: 12, droop: 0.45, head: { tile: T.SPIKE, color: 0x687090, count: 6, size: 0.14, narrow: 0.55 } })),
  herb("Curved sedge", { alpine: 3 }, [0.08, 0.2], 0.2, 0.3, 0xa89c54,
    grass({ tile: T.FINE, color: 0x8c9040, dry: 0xc09c54, count: 13, droop: 0.7, wide: 1.1 })),
  herb("Spring gentian", { alpine: 0.3 }, [0.05, 0.12], 0.15, 0.4, 0x3450a0,
    flowers({ leaf: 0x3c6c30, leaves: 0.5, head: T.CUP, color: 0x1c3cd8, count: 9, size: 0.04 })),
  herb("Alpine aster", { alpine: 0.3 }, [0.1, 0.25], 0.2, 0.5, 0x8c74b0,
    flowers({ leaf: 0x5c7c38, head: T.DAISY, color: 0x9c70e0, count: 7, size: 0.07 })),
  herb("Moss campion", { alpine: 2, tundra: 1 }, [0.05, 0.14], 0.25, 0.6, 0x7c7c44,
    carpet({ tile: T.MOSS_SKIN, color: 0x386020, bloom: { tile: T.DAISY, color: 0xe4549c, count: 12, size: 0.04 } })),
];
