/**
 * The towns as a part of the world file. The buildings, plots and borders are
 * stored, and not only the settings that made them, so that a later change to a
 * layout moves no house in an old world. The streets are saved with the other roads.
 */
import type { Vec3 } from "../contracts.ts";
import type { Json, Section, SectionData } from "../studio/types.ts";
import type { PlacedCurve, VectorCurve } from "../vector/types.ts";
import type { Towns } from "./index.ts";
import {
  BUILDINGS, isCells, isFarmland, PLOTS, type Border, type GrowthSettings, type Lot, type Plot, type Point, type Settings,
  type Town,
} from "./types.ts";

type SavedCut = { readonly curve: Omit<VectorCurve, "controls"> & { readonly controls: number[] }; readonly start: Vec3; readonly end: Vec3 };
type SavedTown = Omit<Town, "outline" | "lots" | "plots" | "borders" | "clearing" | "cuts"> & {
  readonly outline: number[];
  readonly clearing: number[];
  readonly cuts: SavedCut[];
  /** How many of the lots, plots and borders are this town's. */
  readonly lots: number;
  readonly plots: number;
  readonly borders: number;
};

/** x, y, yaw, width, depth, storeys, kind as its index in BUILDINGS, seed. */
const LOT = 8;
/** x, y, yaw, width, depth, kind as its index in PLOTS, seed. */
const PLOT = 7;
/** From x, y, to x, y, kind as its index in BORDER_KINDS. */
const BORDER = 5;
const BORDER_KINDS: readonly Border["kind"][] = ["fence", "hedge"];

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

/** The records of all towns, one after another, `size` numbers each. */
function pack<T>(records: readonly (readonly T[])[], size: number, numbers: (record: T) => number[]): Uint8Array<ArrayBuffer> {
  const flat = new Float64Array(size * records.reduce((sum, own) => sum + own.length, 0));
  let at = 0;
  for (const own of records) {
    for (const record of own) {
      flat.set(numbers(record), at);
      at += size;
    }
  }
  return new Uint8Array(flat.buffer);
}

/** Hands out a part's records, town by town. A file may lack the part, and then no town has any. */
function unpack<T>(bytes: Uint8Array | undefined, size: number, record: (numbers: Float64Array) => T) {
  const flat = bytes ? new Float64Array(bytes.slice().buffer) : new Float64Array();
  if (!flat.every(Number.isFinite)) throw new Error("bad number");
  let at = 0;
  return {
    take(count: number): T[] {
      if (!bytes) return [];
      finite(count);
      return Array.from({ length: count }, () => {
        if (at + size > flat.length) throw new Error("missing records");
        const numbers = flat.subarray(at, at + size);
        at += size;
        return record(numbers);
      });
    },
    end(): void {
      if (at !== flat.length) throw new Error("records without a town");
    },
  };
}

function save(towns: readonly Town[]): SectionData {
  const json: SavedTown[] = towns.map((town) => ({
    ...town,
    outline: town.outline.flat(),
    clearing: town.clearing.flat(),
    cuts: town.cuts.map(({ curve, start, end }) => ({ curve: { ...curve, controls: curve.controls.flat() }, start, end })),
    lots: town.lots.length,
    plots: town.plots.length,
    borders: town.borders.length,
  }));
  return {
    json: json as unknown as Json,
    binary: {
      lots: pack(towns.map((t) => t.lots), LOT, ({ x, y, yaw, width, depth, storeys, kind, seed }) =>
        [x, y, yaw, width, depth, storeys, BUILDINGS.indexOf(kind), seed]),
      plots: pack(towns.map((t) => t.plots), PLOT, ({ x, y, yaw, width, depth, kind, seed }) =>
        [x, y, yaw, width, depth, PLOTS.indexOf(kind), seed]),
      borders: pack(towns.map((t) => t.borders), BORDER, ({ from, to, kind }) => [...from, ...to, BORDER_KINDS.indexOf(kind)]),
    },
  };
}

/** A town's settings as filed, checked against its layout. */
function settingsOf({ layout, settings: filed }: SavedTown): Settings {
  if (layout === "farmland" && isFarmland(filed)) {
    const s = filed;
    finite(
      s.fieldSize, s.farmed, s.pasture, s.steepest, s.bordered,
      s.farmDensity, s.farmsByRoads, s.tracked, s.wooded, s.woodSize,
    );
    if (![s.farmsteads, s.tracks, s.woods].every((on) => typeof on === "boolean")) throw new Error("bad switch");
    return s;
  }
  if (layout === "cells" && isCells(filed)) {
    const s = filed;
    finite(
      s.cellSize, s.disorder, s.gates, s.plotWidth, s.filledMiddle, s.filledEdge, s.steepest, s.gardens, s.fields,
    );
    if (typeof s.square !== "boolean") throw new Error("bad switch");
    return s;
  }
  if (layout !== "growth") throw new Error("unknown kind of town");
  const old = filed as GrowthSettings;
  // A file may be from before towns had yards, fields and borders.
  const s = { ...old, yards: old.yards ?? 0, fields: old.fields ?? 0, borders: old.borders ?? "none" };
  finite(s.houses, s.closeness, s.farms, s.steepest, s.water, s.high, s.yards, s.fields);
  if (!["none", "green", "church"].includes(s.middle)) throw new Error("unknown kind of town");
  return s;
}

function read(data: SectionData): Town[] {
  const saved = data.json as unknown as SavedTown[];
  if (!Array.isArray(saved) || !data.binary?.lots) throw new Error("missing towns");
  const lots = unpack(data.binary.lots, LOT, ([x, y, yaw, width, depth, storeys, index, seed]): Lot => {
    const kind = BUILDINGS[index];
    if (!kind) throw new Error("unknown building");
    return { x, y, yaw, width, depth, storeys, kind, seed };
  });
  const plots = unpack(data.binary.plots, PLOT, ([x, y, yaw, width, depth, index, seed]): Plot => {
    const kind = PLOTS[index];
    if (!kind) throw new Error("unknown plot");
    return { x, y, yaw, width, depth, kind, seed };
  });
  const borders = unpack(data.binary.borders, BORDER, ([fromX, fromY, toX, toY, index]): Border => {
    const kind = BORDER_KINDS[index];
    if (!kind) throw new Error("unknown border");
    return { from: [fromX, fromY], to: [toX, toY], kind };
  });
  const towns = saved.map((town): Town => {
    const { id, seed, trees, looks } = town;
    const settings = settingsOf(town);
    finite(
      id, seed, trees,
      looks.storeysFrom, looks.storeysTo, looks.storeyHeight, looks.pitch, looks.variety, ...looks.wallColour, ...looks.roofColour,
    );
    if (!["none", "fences", "hedges", "both"].includes(settings.borders)
      || !["boards", "plaster", "stone", "timber"].includes(looks.wall)) {
      throw new Error("unknown kind of town");
    }
    const { palette } = looks;
    if (palette !== undefined) {
      if (!Array.isArray(palette) || palette.length > 12 || !palette.every((c) => c.length === 3)) throw new Error("bad palette");
      finite(...palette.flat());
    }
    const cuts = town.cuts.map(({ curve, start, end }): PlacedCurve => {
      finite(curve.id, curve.from, curve.to, curve.width, curve.footprintWidth);
      if (curve.kind !== "road" && curve.kind !== "river") throw new Error("unknown kind of curve");
      return { curve: { ...curve, controls: points(curve.controls) }, start: point(start), end: point(end) };
    });
    return {
      ...town,
      settings,
      origin: point(town.origin),
      outline: points(town.outline),
      clearing: tuples(town.clearing, 2) as unknown as Point[],
      cuts,
      lots: lots.take(town.lots),
      plots: plots.take(town.plots),
      borders: borders.take(town.borders),
    };
  });
  for (const part of [lots, plots, borders]) part.end();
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
