/**
 * The towns as a part of the world file. The buildings are stored, and not only
 * the settings that made them, so that a later change to a layout moves no house
 * in an old world. The streets are saved with the other roads.
 */
import type { Vec3 } from "../contracts.ts";
import type { Json, Section, SectionData } from "../studio/types.ts";
import type { PlacedCurve, VectorCurve } from "../vector/types.ts";
import type { Towns } from "./index.ts";
import { BUILDINGS, type Lot, type Point, type Town } from "./types.ts";

type SavedCut = { readonly curve: Omit<VectorCurve, "controls"> & { readonly controls: number[] }; readonly start: Vec3; readonly end: Vec3 };
type SavedTown = Omit<Town, "outline" | "lots" | "clearing" | "cuts"> & {
  readonly outline: number[];
  readonly clearing: number[];
  readonly cuts: SavedCut[];
  /** How many of the lots are this town's. */
  readonly lots: number;
};

/** x, y, yaw, width, depth, storeys, kind as its index in BUILDINGS, seed. */
const LOT = 8;

const finite = (...values: unknown[]): void => {
  if (!values.every(Number.isFinite)) throw new Error("bad number");
};
/** A flat list of finite numbers as tuples of `size`. */
const tuples = (flat: number[], size: number): number[][] => {
  if (!Array.isArray(flat) || flat.length % size !== 0 || !flat.every(Number.isFinite)) throw new Error("bad points");
  return Array.from({ length: flat.length / size }, (_, i) => flat.slice(size * i, size * (i + 1)));
};
const points = (flat: number[]): Vec3[] => tuples(flat, 3) as unknown as Vec3[];
const point = (p: Vec3): Vec3 => {
  const [only, ...rest] = points(p as unknown as number[]);
  if (!only || rest.length > 0) throw new Error("bad point");
  return only;
};

function save(towns: readonly Town[]): SectionData {
  const lots = new Float64Array(LOT * towns.reduce((sum, t) => sum + t.lots.length, 0));
  let at = 0;
  for (const town of towns) {
    for (const { x, y, yaw, width, depth, storeys, kind, seed } of town.lots) {
      lots.set([x, y, yaw, width, depth, storeys, BUILDINGS.indexOf(kind), seed], at);
      at += LOT;
    }
  }
  const json: SavedTown[] = towns.map((town) => ({
    ...town,
    outline: town.outline.flat(),
    clearing: town.clearing.flat(),
    cuts: town.cuts.map(({ curve, start, end }) => ({ curve: { ...curve, controls: curve.controls.flat() }, start, end })),
    lots: town.lots.length,
  }));
  return { json: json as unknown as Json, binary: { lots: new Uint8Array(lots.buffer) } };
}

function read(data: SectionData): Town[] {
  const saved = data.json as unknown as SavedTown[];
  const bytes = data.binary?.lots;
  if (!Array.isArray(saved) || !bytes) throw new Error("missing towns");
  const lots = new Float64Array(bytes.slice().buffer);
  if (!lots.every(Number.isFinite)) throw new Error("bad lot");
  let at = 0;
  const towns = saved.map((town): Town => {
    const { id, seed, trees, settings, looks, layout } = town;
    finite(
      id, seed, trees, town.lots,
      settings.houses, settings.closeness, settings.farms, settings.steepest, settings.water, settings.high,
      looks.storeysFrom, looks.storeysTo, looks.storeyHeight, looks.pitch, looks.variety, ...looks.wallColour, ...looks.roofColour,
    );
    if (layout !== "growth" || !["none", "green", "church"].includes(settings.middle) || !["boards", "plaster", "stone"].includes(looks.wall)) {
      throw new Error("unknown kind of town");
    }
    const own = Array.from({ length: town.lots }, (): Lot => {
      if (at + LOT > lots.length) throw new Error("missing lots");
      const [x, y, yaw, width, depth, storeys, index, lotSeed] = lots.subarray(at, at + LOT);
      at += LOT;
      const kind = BUILDINGS[index];
      if (!kind) throw new Error("unknown building");
      return { x, y, yaw, width, depth, storeys, kind, seed: lotSeed };
    });
    const cuts = town.cuts.map(({ curve, start, end }): PlacedCurve => {
      finite(curve.id, curve.from, curve.to, curve.width, curve.footprintWidth);
      if (curve.kind !== "road" && curve.kind !== "river") throw new Error("unknown kind of curve");
      return { curve: { ...curve, controls: points(curve.controls) }, start: point(start), end: point(end) };
    });
    return {
      ...town,
      origin: point(town.origin),
      outline: points(town.outline),
      clearing: tuples(town.clearing, 2) as unknown as Point[],
      cuts,
      lots: own,
    };
  });
  if (at !== lots.length) throw new Error("lots without a town");
  return towns;
}

export function townSection(towns: Towns): Section {
  return {
    key: "towns",
    save: () => save(towns.all()),
    load: (data) => towns.restore(data ? read(data) : []),
    onChange: (listener) => towns.onEdit(listener),
  };
}
