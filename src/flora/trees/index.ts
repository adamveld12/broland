/** The tree species: which grower, its measures, and where each grows. */
import type { Vec3 } from "../../contracts.ts";
import { MeshBuilder, random } from "../builder.ts";
import type { PlantMesh, PlantSpecies } from "../types.ts";
import { conifer, type Conifer } from "./conifer.ts";
import { crownTree, type Crown } from "./crown.ts";
import { cactus, creeper, forked, palm, type Cactus, type Forked, type Palm } from "./exotic.ts";
import type { Grower } from "./grow.ts";
import * as T from "./tiles.ts";

/** `tint` is the leaves' mean colour seen from above, or the skin's where there are none. */
function tree(
  name: string,
  biomes: PlantSpecies["biomes"],
  height: readonly [number, number],
  spacing: number,
  tint: Vec3,
  grower: Grower,
  /** Radius of what stands at the foot, share of height. */
  foot = 0,
): PlantSpecies {
  const build = (seed: number, detail: 0 | 1): PlantMesh => {
    const b = new MeshBuilder();
    grower({ b, rand: random(seed * 977 + name.length * 131 + name.charCodeAt(0)), h: (height[0] + height[1]) / 2, far: detail === 1 });
    return b.build();
  };
  let reach: number | undefined;
  return {
    name, form: "tree", biomes, height, spacing, tint, build,
    trunk: foot * (height[0] + height[1]) / 2,
    get reach() {
      if (reach === undefined) {
        const { positions } = build(1, 1);
        reach = 0;
        for (let i = 0; i < positions.length; i += 3) reach = Math.max(reach, Math.hypot(positions[i], positions[i + 2]));
      }
      return reach;
    },
  };
}

/** Leaf colour as seen from far off: self-shading takes about a third. */
const seen = (leaves: T.Leaves, tint: Vec3 = [1, 1, 1]): Vec3 =>
  [leaves.mean[0] * tint[0] * 0.7, leaves.mean[1] * tint[1] * 0.7, leaves.mean[2] * tint[2] * 0.7];

function crowned(
  name: string, biomes: PlantSpecies["biomes"], height: readonly [number, number], spacing: number, spec: Crown,
): PlantSpecies {
  // Several stems stand 1.5 radii out from the middle.
  const foot = spec.trunk * ((spec.stems ?? 1) > 1 ? 2.5 : 1);
  return tree(name, biomes, height, spacing, seen(spec.leaves, spec.tint), crownTree(spec), foot);
}

function needled(
  name: string, biomes: PlantSpecies["biomes"], height: readonly [number, number], spacing: number, spec: Conifer,
): PlantSpecies {
  return tree(name, biomes, height, spacing, seen(spec.leaves, spec.tint), conifer(spec), spec.trunk);
}

function palmed(
  name: string, biomes: PlantSpecies["biomes"], height: readonly [number, number], spacing: number, spec: Palm,
): PlantSpecies {
  return tree(name, biomes, height, spacing, seen(spec.leaves, spec.tint), palm(spec), spec.trunk);
}

function forking(
  name: string, biomes: PlantSpecies["biomes"], height: readonly [number, number], spacing: number, spec: Forked,
): PlantSpecies {
  // The foot flares a little past the trunk.
  return tree(name, biomes, height, spacing, seen(spec.leaves, spec.tint), forked(spec), spec.trunk * 1.15);
}

function columnar(
  name: string, biomes: PlantSpecies["biomes"], height: readonly [number, number], spacing: number, tint: Vec3, spec: Cactus,
): PlantSpecies {
  return tree(name, biomes, height, spacing, tint, cactus(spec), spec.trunk * (spec.stems ? 2.5 : 1));
}

const SPRUCE: Conifer = {
  bark: T.DARK_BARK, leaves: T.SPRUCE, trunk: 0.014, bottom: 0.08, radius: 0.18, profile: 0.9,
  pitch: [-0.45, 0.35], upturn: 0.22, boughs: 190, width: 0.62,
};
const FIR: Conifer = {
  bark: T.SMOOTH_BARK, leaves: T.FIR, barkTint: [0.55, 0.52, 0.5], trunk: 0.015, bottom: 0.07, radius: 0.15,
  profile: 0.8, pitch: [-0.25, 0.45], upturn: 0.1, boughs: 200, width: 0.68,
};
const LARCH: Conifer = {
  bark: T.PLATE_BARK, leaves: T.LARCH, barkTint: [0.75, 0.75, 0.75], trunk: 0.015, bottom: 0.15, radius: 0.2, profile: 0.85,
  pitch: [-0.25, 0.4], upturn: 0.25, boughs: 130, width: 0.55, core: 0.7,
};
const OAK: Crown = {
  bark: T.ROUGH_BARK, leaves: T.OAK, trunk: 0.033, fork: 0.22, limbs: 6, bottom: 0.22, radius: 0.48,
  clumps: 130, clump: 0.11, gnarl: 0.55,
};
const WILLOW: Crown = {
  bark: T.ROUGH_BARK, leaves: T.WILLOW, trunk: 0.035, fork: 0.22, limbs: 7, bottom: 0.38, radius: 0.42,
  clumps: 70, clump: 0.1, cards: 2, hang: 0.4, gnarl: 0.45,
};
const PINE: Crown = {
  bark: T.PLATE_BARK, leaves: T.PINE, barkTint: [0.85, 0.85, 0.85], trunk: 0.018, fork: 0.45, leader: true, limbs: 10,
  bottom: 0.55, radius: 0.3, flat: 0.35, clumps: 100, clump: 0.1, lie: 0.4, gnarl: 0.6, flare: 0.25, needles: true,
};

export const TREES: readonly PlantSpecies[] = [
  // Rainforest
  crowned("Kapok", { rainforest: 0.1 }, [35, 55], 14, {
    bark: T.SMOOTH_BARK, leaves: T.MARULA, trunk: 0.022, fork: 0.66, limbs: 7, bottom: 0.68, radius: 0.4, flat: 0.7,
    clumps: 130, clump: 0.085, lie: 0.5, gnarl: 0.25, flare: 0.3, roots: "planks", barkTint: [0.75, 0.72, 0.64],
  }),
  crowned("Brazil nut", { rainforest: 0.1 }, [30, 48], 12, {
    bark: T.PALE_BARK, leaves: T.BROAD, tint: [0.75, 0.8, 0.8], trunk: 0.02, fork: 0.6, limbs: 7, bottom: 0.6, radius: 0.27,
    clumps: 130, clump: 0.085, gnarl: 0.25, roots: "buttress",
  }),
  crowned("Strangler fig", { rainforest: 0.12 }, [18, 30], 12, {
    bark: T.PALE_BARK, leaves: T.FIG, trunk: 0.035, fork: 0.45, limbs: 8, bottom: 0.45, radius: 0.45,
    clumps: 140, clump: 0.11, gnarl: 0.8, flare: 0.2, roots: "lattice",
  }),
  crowned("Cecropia", { rainforest: 0.12 }, [10, 20], 6, {
    bark: T.SMOOTH_BARK, leaves: T.HUGE, trunk: 0.013, fork: 0.62, limbs: 6, bottom: 0.68, radius: 0.28, flat: 0.5,
    clumps: 26, clump: 0.16, cards: 4, lie: 0.75, gnarl: 0.2,
  }),
  palmed("Açaí palm", { rainforest: 0.2 }, [12, 22], 3, {
    bark: T.RING_BARK, leaves: T.PALM, trunk: 0.006, fronds: 13, length: 0.2, width: 0.55, droop: 0.55, lean: 0.07, stems: 4,
  }),
  palmed("Coconut palm", { rainforest: 0.1 }, [15, 25], 6, {
    bark: T.RING_BARK, leaves: T.PALM, tint: [1.15, 1.1, 0.8], trunk: 0.01, fronds: 32, length: 0.27, width: 0.42,
    droop: 0.55, lean: 0.14, dead: 3,
  }),
  palmed("Tree fern", { rainforest: 0.26 }, [3, 8], 3, {
    bark: T.FIBRE_BARK, leaves: T.FERN, barkTint: [0.55, 0.55, 0.55], trunk: 0.026, fronds: 28, length: 0.55, width: 0.5,
    droop: 0.6, lean: 0.03, dead: 5, rise: [-0.05, 0.85],
  }),

  // Savanna
  crowned("Umbrella thorn", { savanna: 0.3 }, [6, 12], 14, {
    bark: T.DARK_BARK, leaves: T.ACACIA, trunk: 0.028, fork: 0.28, limbs: 7, bottom: 0.72, radius: 0.78, flat: 0.9,
    clumps: 120, clump: 0.14, lie: 0.85, gnarl: 0.55, stems: 2,
  }),
  crowned("Baobab", { savanna: 0.1 }, [12, 22], 25, {
    bark: T.SMOOTH_BARK, leaves: T.MARULA, barkTint: [1.1, 0.88, 0.76], trunk: 0.19, fork: 0.6, limbs: 9, bottom: 0.66,
    radius: 0.45, flat: 0.35, clumps: 55, clump: 0.1, gnarl: 0.8, flare: 0.25,
  }),
  crowned("Marula", { savanna: 0.2 }, [8, 15], 12, {
    bark: T.PALE_BARK, leaves: T.MARULA, trunk: 0.03, fork: 0.28, limbs: 6, bottom: 0.36, radius: 0.5, flat: 0.35,
    clumps: 110, clump: 0.12, gnarl: 0.4,
  }),
  crowned("Mopane", { savanna: 0.2 }, [7, 14], 7, {
    bark: T.DARK_BARK, leaves: T.BROAD, tint: [1.2, 1, 0.75], trunk: 0.022, fork: 0.25, limbs: 8, bottom: 0.38, radius: 0.3,
    clumps: 85, clump: 0.11, gnarl: 0.45, stems: 3,
  }),
  crowned("Sausage tree", { savanna: 0.1 }, [9, 16], 12, {
    bark: T.PALE_BARK, leaves: T.FIG, tint: [0.9, 0.95, 0.9], trunk: 0.038, fork: 0.25, limbs: 6, bottom: 0.3, radius: 0.46,
    clumps: 130, clump: 0.12, gnarl: 0.35,
  }),
  forking("Doum palm", { savanna: 0.1, desert: 0.03 }, [8, 14], 8, {
    bark: T.RING_BARK, leaves: T.FAN, barkTint: [0.7, 0.66, 0.6], trunk: 0.018, fork: 0.32, depth: 3, spread: 0.45,
    rosette: 0.28,
  }),

  // Desert
  columnar("Saguaro", { desert: 0.16 }, [6, 13], 9, [0.09, 0.12, 0.08],
    { skin: T.CACTUS_SKIN, trunk: 0.036, arms: 4 }),
  columnar("Organ pipe cactus", { desert: 0.1 }, [3, 6], 7, [0.07, 0.1, 0.06],
    { skin: T.CACTUS_SKIN, tint: [0.75, 0.85, 0.75], trunk: 0.022, arms: 0, stems: 14 }),
  forking("Joshua tree", { desert: 0.14 }, [4, 10], 9, {
    bark: T.SHAG_BARK, leaves: T.YUCCA, trunk: 0.055, fork: 0.26, depth: 4, spread: 0.75, rosette: 0.17,
  }),
  forking("Quiver tree", { desert: 0.07 }, [3, 7], 10, {
    bark: T.PLATE_BARK, leaves: T.ALOE, barkTint: [1.5, 1.6, 1.2], trunk: 0.075, fork: 0.42, depth: 4, spread: 0.55,
    rosette: 0.17,
  }),
  palmed("Date palm", { desert: 0.15 }, [10, 20], 8, {
    bark: T.SHAG_BARK, leaves: T.DATE_FROND, trunk: 0.02, fronds: 46, length: 0.28, width: 0.34, droop: 0.45, lean: 0.03,
    dead: 7,
  }),
  crowned("Mesquite", { desert: 0.18, savanna: 0.03 }, [4, 9], 9, {
    bark: T.DARK_BARK, leaves: T.ACACIA, tint: [0.95, 1.05, 0.9], trunk: 0.032, fork: 0.14, limbs: 8, bottom: 0.25,
    radius: 0.65, flat: 0.3, clumps: 100, clump: 0.19, gnarl: 0.8, stems: 3,
  }),
  crowned("Desert ironwood", { desert: 0.1 }, [5, 10], 9, {
    bark: T.PALE_BARK, leaves: T.ACACIA, tint: [0.85, 0.8, 1.15], trunk: 0.036, fork: 0.18, limbs: 7, bottom: 0.24,
    radius: 0.48, clumps: 110, clump: 0.17, gnarl: 0.7, stems: 2,
  }),
  crowned("Palo verde", { desert: 0.1 }, [4, 8], 7, {
    bark: T.SMOOTH_BARK, leaves: T.TWIGS, barkTint: [0.75, 1.1, 0.4], trunk: 0.03, fork: 0.18, limbs: 8, bottom: 0.3,
    radius: 0.55, clumps: 80, clump: 0.19, gnarl: 0.6, stems: 3,
  }),

  // Mediterranean shrubland
  crowned("Olive", { shrubland: 0.22 }, [4, 9], 7, {
    bark: T.PALE_BARK, leaves: T.OLIVE, barkTint: [0.75, 0.72, 0.68], trunk: 0.075, fork: 0.26, limbs: 6, bottom: 0.3,
    radius: 0.48, clumps: 110, clump: 0.15, gnarl: 1, flare: 0.8,
  }),
  crowned("Cork oak", { shrubland: 0.18 }, [8, 15], 10, {
    bark: T.CORK_BARK, leaves: T.HOLM, tint: [1.1, 1.1, 1], trunk: 0.045, fork: 0.28, limbs: 5, bottom: 0.32, radius: 0.5,
    clumps: 115, clump: 0.12, gnarl: 0.65,
  }),
  crowned("Holm oak", { shrubland: 0.2, temperateForest: 0.03 }, [8, 16], 8, {
    ...OAK, bark: T.DARK_BARK, leaves: T.HOLM, fork: 0.2, bottom: 0.2, radius: 0.42, clumps: 150, clump: 0.11, gnarl: 0.35,
  }),
  crowned("Stone pine", { shrubland: 0.15 }, [12, 22], 11, {
    bark: T.PLATE_BARK, leaves: T.STONE_PINE, needles: true, trunk: 0.026, fork: 0.6, limbs: 9, bottom: 0.7, radius: 0.46, flat: 0.8,
    clumps: 115, clump: 0.11, gnarl: 0.35, flare: 0.25,
  }),
  crowned("Aleppo pine", { shrubland: 0.14 }, [9, 17], 7, {
    ...PINE, leaves: T.PALE_PINE, barkTint: [0.8, 0.85, 0.9], fork: 0.35, bottom: 0.4, radius: 0.3, clumps: 80, gnarl: 0.7,
  }),
  needled("Italian cypress", { shrubland: 0.11 }, [10, 22], 3, {
    bark: T.FIBRE_BARK, leaves: T.SCALE, barkTint: [0.7, 0.7, 0.7], trunk: 0.014, bottom: 0.03, radius: 0.13, profile: 0.4,
    pitch: [1.15, 1.35], upturn: 0.12, boughs: 210, width: 0.55,
  }),

  // Steppe: along water and in gullies
  crowned("Siberian elm", { steppe: 0.25 }, [8, 16], 8, {
    ...OAK, leaves: T.SMALL, tint: [0.85, 0.9, 0.85], trunk: 0.028, limbs: 7, radius: 0.4, clumps: 120, clump: 0.11,
  }),
  crowned("Russian olive", { steppe: 0.2 }, [4, 9], 6, {
    bark: T.DARK_BARK, leaves: T.OLIVE, tint: [1.05, 1.08, 1.2], trunk: 0.035, fork: 0.15, limbs: 8, bottom: 0.2,
    radius: 0.5, clumps: 95, clump: 0.16, gnarl: 0.75, stems: 3,
  }),
  crowned("Black poplar", { steppe: 0.2, wetland: 0.05 }, [18, 30], 8, {
    bark: T.ROUGH_BARK, leaves: T.ASPEN, tint: [0.8, 0.85, 0.75], trunk: 0.025, fork: 0.2, leader: true, limbs: 11,
    bottom: 0.2, radius: 0.24, clumps: 150, clump: 0.075, gnarl: 0.4,
  }),
  crowned("Saxaul", { steppe: 0.15, desert: 0.05 }, [2.5, 6], 5, {
    bark: T.PALE_BARK, leaves: T.TWIGS, tint: [0.9, 0.95, 1], trunk: 0.05, fork: 0.15, limbs: 8, bottom: 0.3, radius: 0.55,
    clumps: 80, clump: 0.23, gnarl: 1, stems: 3,
  }),
  crowned("Wild apple", { steppe: 0.2, temperateForest: 0.03 }, [5, 10], 7, {
    ...OAK, leaves: T.ALDER, tint: [1.3, 1.15, 1], trunk: 0.035, limbs: 6, bottom: 0.25, radius: 0.5, clumps: 100,
    clump: 0.14, gnarl: 0.7,
  }),

  // Temperate forest
  crowned("Pedunculate oak", { temperateForest: 0.18, steppe: 0.05 }, [18, 30], 12, OAK),
  crowned("Beech", { temperateForest: 0.2 }, [22, 35], 8, {
    bark: T.SMOOTH_BARK, leaves: T.BEECH, trunk: 0.022, fork: 0.28, leader: true, limbs: 11, bottom: 0.27, radius: 0.33,
    clumps: 160, clump: 0.085, lie: 0.4, gnarl: 0.3,
  }),
  crowned("Silver birch", { temperateForest: 0.1, borealForest: 0.08 }, [14, 24], 5, {
    bark: T.BIRCH_BARK, leaves: T.BIRCH, trunk: 0.014, fork: 0.35, leader: true, limbs: 9, bottom: 0.36, radius: 0.19,
    clumps: 100, clump: 0.075, cards: 3, gnarl: 0.3, hang: 0.07, flare: 0.3,
  }),
  crowned("Sugar maple", { temperateForest: 0.14 }, [18, 30], 9, {
    bark: T.ROUGH_BARK, leaves: T.MAPLE, barkTint: [1, 0.95, 0.9], trunk: 0.025, fork: 0.28, leader: true, limbs: 9,
    bottom: 0.3, radius: 0.32, clumps: 140, clump: 0.1, gnarl: 0.3,
  }),
  crowned("Ash", { temperateForest: 0.1 }, [20, 32], 8, {
    bark: T.PALE_BARK, leaves: T.ASH, trunk: 0.022, fork: 0.36, limbs: 7, bottom: 0.38, radius: 0.3, clumps: 100,
    clump: 0.11, gnarl: 0.3,
  }),
  crowned("Small-leaved lime", { temperateForest: 0.1 }, [20, 30], 9, {
    bark: T.DARK_BARK, leaves: T.ASPEN, tint: [0.65, 0.75, 0.6], trunk: 0.027, fork: 0.2, leader: true, limbs: 11,
    bottom: 0.2, radius: 0.32, taper: 0.45, clumps: 170, clump: 0.09, gnarl: 0.25,
  }),
  crowned("Scots pine", { temperateForest: 0.12, borealForest: 0.18, alpine: 0.05 }, [16, 30], 6, PINE),

  // Wetland
  crowned("Bald cypress", { wetland: 0.25 }, [20, 35], 9, {
    bark: T.FIBRE_BARK, leaves: T.FEATHERY, trunk: 0.032, fork: 0.35, leader: true, limbs: 13, bottom: 0.38, radius: 0.24,
    taper: 0.3, clumps: 135, clump: 0.09, lie: 0.65, flare: 1.8, roots: "knees",
  }),
  crowned("White willow", { wetland: 0.2, steppe: 0.15 }, [12, 22], 10, WILLOW),
  crowned("Black alder", { wetland: 0.2, temperateForest: 0.03 }, [14, 24], 6, {
    bark: T.DARK_BARK, leaves: T.ALDER, trunk: 0.018, fork: 0.2, leader: true, limbs: 11, bottom: 0.24, radius: 0.24,
    taper: 0.5, clumps: 120, clump: 0.09, gnarl: 0.3,
  }),
  crowned("Red mangrove", { wetland: 0.15 }, [5, 12], 4, {
    bark: T.DARK_BARK, leaves: T.FIG, barkTint: [1.3, 1, 0.85], trunk: 0.022, fork: 0.34, limbs: 8, bottom: 0.4,
    radius: 0.48, clumps: 100, clump: 0.14, gnarl: 0.6, flare: 0, roots: "stilts",
  }),
  crowned("Water tupelo", { wetland: 0.15 }, [15, 28], 6, {
    bark: T.ROUGH_BARK, leaves: T.BROAD, tint: [0.85, 0.85, 0.9], trunk: 0.022, fork: 0.48, leader: true, limbs: 9,
    bottom: 0.5, radius: 0.24, clumps: 100, clump: 0.095, flare: 2.2,
  }),

  // Boreal forest
  needled("Norway spruce", { borealForest: 0.22, temperateForest: 0.05, alpine: 0.1 }, [20, 35], 4, SPRUCE),
  needled("Black spruce", { borealForest: 0.18, wetland: 0.04 }, [8, 18], 3, {
    ...SPRUCE, tint: [0.75, 0.8, 0.85], radius: 0.085, profile: 0.45, pitch: [-0.6, 0.25], boughs: 190, width: 0.75,
  }),
  needled("Balsam fir", { borealForest: 0.14 }, [12, 22], 3, FIR),
  needled("Siberian larch", { borealForest: 0.14 }, [18, 30], 5, LARCH),
  crowned("Jack pine", { borealForest: 0.1 }, [9, 18], 4, {
    ...PINE, barkTint: [0.6, 0.6, 0.65], tint: [1.05, 1, 0.75], fork: 0.3, bottom: 0.35, radius: 0.22, clumps: 65,
    clump: 0.12, gnarl: 0.9, lie: 0.3,
  }),
  crowned("Quaking aspen", { borealForest: 0.12, temperateForest: 0.04, alpine: 0.03 }, [12, 22], 4, {
    bark: T.BIRCH_BARK, leaves: T.ASPEN, barkTint: [0.85, 0.92, 0.72], trunk: 0.012, fork: 0.55, leader: true, limbs: 7,
    bottom: 0.55, radius: 0.16, clumps: 80, clump: 0.085, gnarl: 0.15, flare: 0.3,
  }),

  // Tundra: dwarf and prostrate only
  tree("Arctic willow", { tundra: 0.3 }, [0.15, 0.4], 0.8, seen(T.SMALL), creeper({
    bark: T.DARK_BARK, leaves: T.SMALL, radius: 3.2, stems: 16, clump: 0.75,
  })),
  crowned("Dwarf birch", { tundra: 0.25, borealForest: 0.02 }, [0.5, 1.2], 1.2, {
    bark: T.DARK_BARK, leaves: T.SMALL, tint: [0.85, 0.9, 0.8], trunk: 0.028, fork: 0.18, limbs: 14, bottom: 0.18,
    radius: 0.75, clumps: 80, clump: 0.24, cards: 4, gnarl: 0.8, stems: 7,
  }),
  tree("Creeping juniper", { tundra: 0.2, alpine: 0.08 }, [0.2, 0.5], 1.5, seen(T.JUNIPER), creeper({
    bark: T.FIBRE_BARK, leaves: T.JUNIPER, radius: 3.5, stems: 18, clump: 0.85,
  })),
  tree("Krummholz spruce", { tundra: 0.15, alpine: 0.08 }, [0.6, 1.4], 2, seen(T.SPRUCE), creeper({
    bark: T.DARK_BARK, leaves: T.SPRUCE, radius: 2.6, stems: 22, clump: 0.7, wind: true,
  })),
  crowned("Siberian dwarf pine", { tundra: 0.1, alpine: 0.05, borealForest: 0.02 }, [1, 3], 3, {
    bark: T.DARK_BARK, leaves: T.PINE, needles: true, trunk: 0.035, fork: 0.3, limbs: 12, bottom: 0.2, radius: 0.85, clumps: 90,
    clump: 0.24, cards: 3, gnarl: 0.8, stems: 6,
  }),

  // Alpine
  crowned("Mountain pine", { alpine: 0.2 }, [2, 5], 3, {
    bark: T.DARK_BARK, leaves: T.PINE, needles: true, tint: [0.75, 0.8, 0.8], trunk: 0.03, fork: 0.22, limbs: 12, bottom: 0.16,
    radius: 0.6, clumps: 100, clump: 0.19, cards: 4, gnarl: 0.7, stems: 5,
  }),
  crowned("Swiss stone pine", { alpine: 0.18 }, [10, 20], 6, {
    ...PINE, tint: [0.75, 0.82, 0.85], trunk: 0.032, fork: 0.18, bottom: 0.14, radius: 0.24, taper: 0.35, limbs: 13,
    clumps: 130, clump: 0.11, lie: 0.2, gnarl: 0.35,
  }),
  needled("Subalpine fir", { alpine: 0.13 }, [5, 14], 3, {
    ...FIR, tint: [0.9, 1, 1.15], radius: 0.12, profile: 0.55, bottom: 0.03, boughs: 180, width: 0.75,
  }),
  needled("European larch", { alpine: 0.14, temperateForest: 0.02 }, [15, 28], 5, {
    ...LARCH, tint: [1.1, 1.05, 0.8], radius: 0.18,
  }),
  crowned("Bristlecone pine", { alpine: 0.04 }, [4, 9], 9, {
    bark: T.PALE_BARK, leaves: T.PINE, needles: true, barkTint: [0.48, 0.46, 0.46], tint: [0.8, 0.85, 0.8], trunk: 0.085,
    fork: 0.28, limbs: 6, bottom: 0.38, radius: 0.34, clumps: 34, clump: 0.14, gnarl: 1, flare: 0.9, snags: 5,
    twist: 1.3, halfDead: true,
  }),
];
