/**
 * The towns for a game, `window.broland.towns`: making towns as the editor does,
 * and standing single buildings, fences and hedges. Lengths are metres and
 * headings degrees clockwise from north; a `Point` is that of `broland.sim`.
 */
import { through } from "../editor/spline.ts";
import { normalize } from "../nav/math.ts";
import type { Point, Simulators } from "../sim/index.ts";
import type { Vec3 } from "../contracts.ts";
import { STOREYS } from "./geometry.ts";
import type { Towns } from "./index.ts";
import { LAYOUTS, presetOf } from "./layouts/index.ts";
import type { Row } from "./layouts/layout.ts";
import { Plane } from "./plane.ts";
import { randomSeed } from "./tab.ts";
import { BUILDINGS, RURAL, type Border, type BuildingKind, type Looks, type Lot, type Settings, type TownId, type Wall } from "./types.ts";

/** What a setting of a layout may be: `min` to `max` for a share or number, one of `options` for a choice. */
export interface TownSetting {
  readonly type: Row<Settings>["type"];
  readonly min?: number;
  readonly max?: number;
  readonly options?: readonly string[];
}

export interface TownKind {
  readonly id: string;
  readonly name: string;
  /** The first is what a town is made with if none is named. */
  readonly presets: readonly string[];
  readonly settings: Readonly<Record<string, TownSetting>>;
}

/** A town to make: a circle around `at`, or the closed curve through three or more corners. */
export type TownRequest = {
  readonly kind: string;
  readonly preset?: string;
  readonly seed?: number;
  /** In place of the preset's. */
  readonly settings?: Settings;
  readonly looks?: Partial<Looks>;
  /** Share of the trees that stay, 0 to 1. */
  readonly trees?: number;
} & ({ readonly at: Point; readonly radius: number } | { readonly outline: readonly Point[] });

/** A town that was made. `problem` says why there is nothing in it, or null. */
export interface MadeTown {
  readonly id: TownId;
  readonly buildings: number;
  readonly plots: number;
  readonly problem: string | null;
}

export interface TownSummary {
  readonly id: TownId;
  readonly kind: string;
  /** The preset it matches, or null if its settings were changed. */
  readonly preset: string | null;
  readonly lat: number;
  readonly lon: number;
  readonly buildings: number;
  readonly problem: string | null;
}

export interface TownBuilding {
  readonly kind: BuildingKind;
  readonly lat: number;
  readonly lon: number;
  /** Of the way its front looks. */
  readonly heading: number;
  /** Along the front, and square to it. */
  readonly width: number;
  readonly depth: number;
  readonly storeys: number;
}

/** Buildings and borders to stand, by metres east and north of `at`. */
export interface Placing {
  readonly at: Point;
  readonly buildings: readonly {
    readonly kind: BuildingKind;
    readonly east?: number;
    readonly north?: number;
    /** Of the way its front looks; north if left out. */
    readonly heading?: number;
    readonly width?: number;
    readonly depth?: number;
    readonly storeys?: number;
    /** For everything about it that is random. */
    readonly seed?: number;
  }[];
  readonly borders?: readonly Border[];
  readonly looks?: Partial<Looks>;
}

export interface TownsApi {
  readonly kinds: readonly TownKind[];
  /**
   * Makes a town as the editor does, and resolves when it is made. It is part
   * of the world like a drawn one: it is saved, and can be edited and undone.
   */
  make(request: TownRequest): Promise<MadeTown>;
  remove(id: TownId): void;
  /** The towns that are made. */
  list(): TownSummary[];
  buildings(id: TownId): TownBuilding[];
  /**
   * Stands buildings, fences and hedges without a town. Plants keep off the
   * buildings, and one that would stand on a road is not shown. They are not
   * saved and not undone, and go on `remove` or on leaving Terra; a world loaded
   * meanwhile leaves them.
   */
  place(placing: Placing): { remove(): void };
}

const DEG = Math.PI / 180;
/** Radii of a town made as a circle, metres. */
const RADIUS = [20, 3000] as const;
/** How far a corner may be from the middle of an outline, and anything placed from `at`, metres. */
const SPAN = 5000;
/** Joints of the curve that stands for a circle. */
const ROUND = 8;
const MAX_SEED = 0xffffffff;
const WALLS: readonly Wall[] = ["boards", "plaster", "stone", "timber"];
const BORDER_KINDS: readonly Border["kind"][] = ["fence", "hedge"];
const LEFT = "the planet was left: take broland.towns again";
/** Width, depth and storeys of a placed building that does not say. */
const SIZES: Readonly<Record<BuildingKind, readonly [width: number, depth: number, storeys: number]>> = {
  house: [9, 8, 2], large: [13, 9, 2], barn: [12, 18, 1], shed: [5, 4, 1], church: [12, 24, 1],
  row: [7, 10, 3], back: [5, 7, 1], inn: [15, 11, 3],
};

function number(name: string, value: unknown, min: number, max: number, whole = false): number {
  if (typeof value !== "number" || !(value >= min && value <= max) || (whole && !Number.isInteger(value))) {
    throw new Error(`${name} must be ${whole ? "a whole number" : "a number"} from ${min} to ${max}, not ${String(value)}`);
  }
  return value;
}

function oneOf<T>(name: string, value: unknown, allowed: readonly T[]): T {
  if (!allowed.includes(value as T)) throw new Error(`${name} must be one of ${allowed.join(", ")}, not ${String(value)}`);
  return value as T;
}

function colour(name: string, value: unknown): void {
  if (!Array.isArray(value) || value.length !== 3) throw new Error(`${name} must be three numbers from 0 to 1`);
  for (const share of value) number(name, share, 0, 1);
}

const LOOKS: Readonly<Record<keyof Looks, (name: string, value: unknown) => void>> = {
  storeysFrom: (name, v) => number(name, v, 1, 5, true),
  storeysTo: (name, v) => number(name, v, 1, 5, true),
  storeyHeight: (name, v) => number(name, v, 2.2, 4),
  pitch: (name, v) => number(name, v, 15, 60),
  chimneys: (name, v) => oneOf(name, v, [true, false]),
  wall: (name, v) => oneOf(name, v, WALLS),
  wallColour: colour,
  roofColour: colour,
  palette: (name, v) => {
    if (v === undefined) return;
    if (!Array.isArray(v) || v.length > 12) throw new Error(`${name} must be at most 12 colours`);
    for (const one of v) colour(name, one);
  },
  variety: (name, v) => number(name, v, 0, 1),
};

function looksOf(base: Looks, given: Partial<Looks> = {}): Looks {
  for (const [key, value] of Object.entries(given)) {
    if (!Object.hasOwn(LOOKS, key)) throw new Error(`looks have no "${key}"; they have ${Object.keys(LOOKS).join(", ")}`);
    LOOKS[key as keyof Looks](`looks.${key}`, value);
  }
  const merged: Looks = { ...base, ...structuredClone(given) };
  // A palette is of the wall it came with.
  const looks = merged.wall !== base.wall && !given.palette ? { ...merged, palette: undefined } : merged;
  if (looks.storeysFrom <= looks.storeysTo) return looks;
  if (given.storeysFrom !== undefined && given.storeysTo !== undefined) throw new Error("looks.storeysFrom must not be above looks.storeysTo");
  // The one that was given moves the other.
  return given.storeysFrom === undefined ? { ...looks, storeysFrom: looks.storeysTo } : { ...looks, storeysTo: looks.storeysFrom };
}

function rangeOf(row: Row<Settings>): TownSetting {
  switch (row.type) {
    case "share": return { type: row.type, min: 0, max: row.max ?? 1 };
    // Rows show values times their scale; settings hold them without it.
    case "number": return { type: row.type, min: row.min / (row.scale ?? 1), max: row.max / (row.scale ?? 1) };
    case "choice": return { type: row.type, options: row.options.map(({ id }) => id) };
    case "switch": return { type: row.type };
  }
}

function checkSetting(row: Row<Settings>, value: unknown): void {
  const name = `settings.${row.key}`;
  const { min, max, options } = rangeOf(row);
  if (row.type === "switch") oneOf(name, value, [true, false]);
  else if (options) oneOf(name, value, options);
  // Counts, such as of houses, are whole.
  else number(name, value, min!, max!, row.type === "number" && row.step === 1 && !row.scale);
}

const latLon = (dir: Vec3): { lat: number; lon: number } =>
  ({ lat: Math.asin(dir[2]) / DEG, lon: Math.atan2(dir[1], dir[0]) / DEG });

export function townsApi(towns: Towns, sim: Pick<Simulators, "frame">, radius: number): TownsApi {
  const dirOf = (name: string, at: Point): Vec3 => {
    if ("lat" in at) {
      number(`${name}.lat`, at.lat, -90, 90);
      number(`${name}.lon`, at.lon, -360, 360);
    }
    const { origin } = sim.frame(at);
    const length = Math.hypot(...origin);
    if (!(length > 0 && length < Infinity)) throw new Error(`${name} must be a place, in finite numbers and away from the planet's centre`);
    return normalize(origin);
  };
  /** East and north at a direction as `broland.sim` has them, which near the poles a town's plane has not. */
  const compass = (dir: Vec3) => sim.frame([dir[0] * radius, dir[1] * radius, dir[2] * radius]);
  const here = (): void => {
    if (towns.destroyed) throw new Error(LEFT);
  };

  const outlineOf = (request: TownRequest): Vec3[] => {
    if (!("outline" in request)) {
      const plane = new Plane(radius, dirOf("at", request.at));
      const reach = number("radius", request.radius, ...RADIUS);
      return through(Array.from({ length: ROUND }, (_, i) => {
        const angle = (i / ROUND) * 2 * Math.PI;
        return plane.from(reach * Math.cos(angle), reach * Math.sin(angle));
      }), true);
    }
    if (request.outline.length < 3) throw new Error("outline must have three or more corners");
    const corners = request.outline.map((corner, i) => dirOf(`outline[${i}]`, corner));
    const middle = normalize([0, 1, 2].map((c) => corners.reduce((sum, p) => sum + p[c], 0)) as [number, number, number]);
    for (const p of corners) {
      if (Math.hypot(p[0] - middle[0], p[1] - middle[1], p[2] - middle[2]) * radius > SPAN) {
        throw new Error(`outline must lie within ${SPAN} m of its middle`);
      }
    }
    return through(corners, true);
  };

  const townOf = (id: TownId) => {
    const town = towns.get(id);
    if (!town) throw new Error(`there is no town ${id}`);
    return town;
  };

  return {
    kinds: LAYOUTS.map(({ id, name, presets, rows }) => ({
      id, name, presets: Object.keys(presets), settings: Object.fromEntries(rows.map((row) => [row.key, rangeOf(row)])),
    })),

    async make(request) {
      here();
      const spec = LAYOUTS.find(({ id }) => id === request.kind);
      if (!spec) throw new Error(`kind must be one of ${LAYOUTS.map(({ id }) => id).join(", ")}, not ${request.kind}`);
      const names = Object.keys(spec.presets);
      const preset = spec.presets[oneOf("preset", request.preset ?? names[0], names)];
      for (const [key, value] of Object.entries(request.settings ?? {})) {
        const row = spec.rows.find((r) => r.key === key);
        if (!row) throw new Error(`${spec.id} has no setting "${key}"; it has ${spec.rows.map((r) => r.key).join(", ")}`);
        checkSetting(row, value);
      }
      const id = towns.create({
        outline: outlineOf(request),
        layout: spec.id,
        seed: number("seed", request.seed ?? randomSeed(), 0, MAX_SEED, true),
        settings: { ...preset.settings, ...request.settings },
        looks: looksOf(preset.looks ?? spec.looks, request.looks),
        trees: number("trees", request.trees ?? preset.trees, 0, 1),
      });
      const town = await towns.whenMade(id);
      if (!town) throw new Error(towns.destroyed ? LEFT : towns.status(id).problem ?? "the town was removed before it was made");
      return { id, buildings: town.lots.length, plots: town.plots.length, problem: town.problem };
    },

    remove(id) {
      here();
      townOf(id);
      towns.remove(id);
    },

    list() {
      here();
      return towns.all().map((town) => ({
        id: town.id, kind: town.layout, preset: presetOf(town) || null, ...latLon(town.origin),
        buildings: town.lots.length, problem: town.problem,
      }));
    },

    buildings(id) {
      here();
      const { origin, lots } = townOf(id);
      const plane = new Plane(radius, origin);
      return lots.map(({ kind, x, y, yaw, width, depth, storeys }) => {
        const dir = plane.from(x, y), ahead = plane.from(x + Math.cos(yaw), y + Math.sin(yaw));
        // Away from the town's origin, its north is not quite the north of the place.
        const [east, north] = compass(dir).local(ahead);
        return { kind, ...latLon(dir), heading: (Math.atan2(east, north) / DEG + 360) % 360, width, depth, storeys };
      });
    },

    place({ at, buildings, borders = [], looks }) {
      here();
      const origin = dirOf("at", at);
      // The town's plane, on which all is kept, may be turned from east and north here.
      const [ex, ey] = new Plane(radius, origin).to(compass(origin).east);
      const turn = Math.atan2(ey, ex), cos = Math.cos(turn), sin = Math.sin(turn);
      const onPlane = (name: string, east: number, north: number): [number, number] => {
        number(`${name}east`, east, -SPAN, SPAN);
        number(`${name}north`, north, -SPAN, SPAN);
        return [east * cos - north * sin, east * sin + north * cos];
      };
      const lots = buildings.map((building): Lot => {
        const kind = oneOf("kind", building.kind, BUILDINGS);
        const [width, depth, storeys] = SIZES[kind];
        const [x, y] = onPlane("", building.east ?? 0, building.north ?? 0);
        return {
          kind, x, y,
          yaw: (90 - number("heading", building.heading ?? 0, -360, 360)) * DEG + turn,
          width: number("width", building.width ?? width, 1, 100),
          depth: number("depth", building.depth ?? depth, 1, 100),
          storeys: number(`storeys of kind ${kind}`, building.storeys ?? storeys, ...STOREYS[kind], true),
          seed: number("seed", building.seed ?? Math.floor(Math.random() * MAX_SEED), 0, MAX_SEED, true),
        };
      });
      return {
        remove: towns.stand({
          origin,
          lots,
          borders: borders.map(({ from, to, kind }) => ({
            from: onPlane("from ", ...from), to: onPlane("to ", ...to), kind: oneOf("kind", kind, BORDER_KINDS),
          })),
          looks: looksOf(RURAL, looks),
        }),
      };
    },
  };
}
