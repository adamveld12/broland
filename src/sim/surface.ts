/**
 * What a wheel or foot touches: the CPU's reading of the colours that
 * surface() of src/planet/terrain.wgsl mixes. It leaves out that shader's
 * patches of a few metres, and its crests and scree.
 */
import type { Vec3 } from "../contracts.ts";
import type { Land as Ground } from "../planet/bare.ts";
import { BIOMES, biomeAt, climateAt, lastBreakup, smoothstep } from "../planet/biomes.ts";
import { iceCarries } from "../rivers/ice.ts";
import { DIRT, GRASS, material, MAX_SINK, SAND, SNOW } from "../tracks/tiles.ts";

/** What can lie under something else. */
export type GroundKind = "ice" | "road" | "grass" | "dirt" | "sand" | "rock";
export type SurfaceKind = GroundKind | "water" | "snow";

export interface Surface {
  /** What is on top, and so what a wheel or foot touches. */
  kind: SurfaceKind;
  /** What lies under snow or water; under ice and on bare ground, the same as `kind`, the bed for water. */
  under: GroundKind;
  /** Depth of snow, metres: what has fallen, over a nominal depth on lasting snow fields. */
  snow: number;
  /** 0 dry to 1 soaked or under water. */
  wetness: number;
}

/** The land of a place, apart from roads, water and weather. */
export interface Land {
  kind: "grass" | "dirt" | "sand" | "rock";
  /** Cosine of the slope. */
  flat: number;
  /** Snow that the climate keeps there all year. */
  snowfield: boolean;
  /** How far the soil stays soft without rain, 0 to 1: wetland, rainforest and boreal ground. */
  soil: number;
  /** 0 frozen to 1 thawed. */
  thaw: number;
}

/** Metres from a river or lake that its bank of sand and stones reaches. */
const BANK = 2;
/** Metres above the sea that a warm coast is beach. */
const BEACH = 4;
/** One less the cosine of the slope past which ground shows rock, and how much more of it rainforest covers. */
const STEEP = 0.135;
const COVERED = 0.12;
/** Centimetres of fresh snow that hide half of level ground: sky_snowCover. */
const HIDDEN = 2.5;
/** Metres of snow that a wheel finds on a lasting snow field. */
const FIELD_DEPTH = 0.3;
const [RAINFOREST, DESERT, SHRUBLAND, TEMPERATE, WETLAND, BOREAL, TUNDRA, ALPINE] =
  (["rainforest", "desert", "shrubland", "temperateForest", "wetland", "borealForest", "tundra", "alpine"] as const)
    .map((b) => BIOMES.indexOf(b));
/** Metres of the rut in dry grass or dirt, and in sand. */
const DRY_SINK = 0.03;
const SAND_SINK = 0.12;
const shares = new Float32Array(BIOMES.length);

/**
 * The land at a unit direction of a world of `radius`. `height` is metres above the sea, `rise` the
 * slope as rise over run, `loose` the share of dune sand or dry wash there.
 */
export function landAt(radius: number, dir: Vec3, height: number, rise: number, loose: number, paint: Float32Array | null, out: Land): Land {
  const flat = 1 / Math.hypot(1, rise), steep = 1 - flat;
  const { temperature, moisture } = climateAt(radius, dir, height, paint);
  const breakup = lastBreakup();
  biomeAt(radius, dir, height, rise, shares, paint);
  const alpine = shares[ALPINE], wet = shares[WETLAND] > 0.5;
  let biome = 0;
  for (let i = 1; i < shares.length; i++) if (shares[i] > shares[biome]) biome = i;
  out.flat = flat;
  out.kind = height < 0 ? (height > -100 && !wet ? "sand" : "dirt")
    : alpine > 0.5 || steep > STEEP + COVERED * shares[RAINFOREST] ? "rock"
    : height < BEACH && temperature > 2 && !wet ? "sand"
    : biome === DESERT ? (loose > 0.5 ? "sand" : "dirt")
    : biome === SHRUBLAND || (biome === TEMPERATE && moisture < 0.31) ? "dirt"
    : "grass";
  out.soil = Math.min(1, shares[WETLAND] + 0.6 * shares[RAINFOREST] + 0.3 * shares[BOREAL]);
  out.thaw = smoothstep(-3, 1, temperature);
  const cold = temperature + 4 * breakup + 7 * shares[TUNDRA];
  out.snowfield = height >= 0
    && (1 - smoothstep(-12 + alpine, -5 + 3 * alpine, cold)) * (1 - smoothstep(0.08, 0.3 - 0.11 * alpine, steep)) > 0.5;
  return out;
}

/** `landAt` for bare ground, whose height has just been asked for there: dust, dunes and ice, and bare rock where it is steep. */
export const dustOn = (land: Pick<Ground, "icy" | "sandy">): typeof landAt => (_radius, _dir, _height, rise, _loose, _paint, out) => {
  out.flat = 1 / Math.hypot(1, rise);
  const steep = 1 - out.flat > STEEP;
  out.kind = steep ? "rock" : land.sandy > 0.5 ? "sand" : "dirt";
  out.soil = 0;
  out.thaw = 1;
  out.snowfield = !steep && land.icy > 0.5;
  return out;
};

/** What is at a point besides its land. */
export interface Cover {
  /** Signed metres to the nearest roadway and river or lake, negative inside. */
  readonly road: number;
  readonly water: number;
  /** Still water stands over the ground: the sea, a river or lake, or a thaw pond. */
  readonly flooded: boolean;
  /** `Rivers.iceAt`, -Infinity where no ice can be. */
  readonly ice: number;
  /** Fresh snow, cm, and wetness of level ground here. */
  readonly snow: number;
  readonly wetness: number;
}

/** The deepest rut that a surface takes, metres, and the byte that a rut in it is kept as. */
export function rutIn(land: Land, { kind, snow, wetness }: Surface): { sink: number; material: number } {
  if (kind === "snow") return { sink: Math.min(snow, MAX_SINK), material: material(SNOW, 0) };
  if (kind === "sand") return { sink: SAND_SINK, material: material(SAND, 0) };
  if (kind !== "grass" && kind !== "dirt") return { sink: 0, material: 0 };
  const mud = (1 - (1 - land.soil) * (1 - smoothstep(0.15, 0.8, wetness))) * land.thaw;
  return { sink: DRY_SINK + (MAX_SINK - DRY_SINK) * mud, material: material(kind === "grass" ? GRASS : DIRT, mud) };
}

export function surfaceAt(land: Land, { road, water, flooded, ice, snow, wetness }: Cover, out: Surface): Surface {
  const ground = road <= 0 ? "road" : water < BANK && land.kind !== "rock" ? "sand" : land.kind;
  const frozen = flooded && iceCarries(ice);
  if (flooded && !frozen) {
    out.kind = "water";
    out.under = ground;
    out.snow = 0;
    out.wetness = 1;
    return out;
  }
  const top = frozen ? "ice" : ground;
  const lying = snow * (frozen ? 1 : smoothstep(0.55, 0.85, land.flat));
  const field = land.snowfield && top !== "road" && !frozen;
  out.kind = lying >= HIDDEN || field ? "snow" : top;
  out.under = top;
  out.snow = lying / 100 + (field ? FIELD_DEPTH : 0);
  out.wetness = wetness;
  return out;
}
