/**
 * What a layout of towns is made of. Each lives in a folder of its own: its
 * index.ts has the settings and a `LayoutSpec`, from which the panel, the store
 * and world files work; its make.ts has the `Layout`, which only the worker
 * loads. A new one is that folder, a line in layouts/index.ts and one in
 * layouts/make.ts.
 */
import type { Looks, Plan, Settings, Site, Town } from "../types.ts";

/** Lays out a town: the same site, seed, settings and looks always give the same plan. */
export type Layout<S extends Settings = Settings> = (site: Site, seed: number, settings: S, looks: Looks) => Plan;

/** A row of the panel for one setting. Values are shown times `scale`, as with a share in per cent. */
export type Row<S extends Settings> = {
  readonly key: keyof S & string;
  readonly label: string;
  /** A switch among the settings without which the row means nothing, and is hidden. */
  readonly under?: keyof S & string;
  /** A line of explanation under the row. */
  readonly note?: string;
} & (
  | { readonly type: "share"; readonly ends: readonly [string, string]; readonly max?: number }
  | { readonly type: "number"; readonly unit: string; readonly min: number; readonly max: number; readonly step: number; readonly scale?: number }
  | { readonly type: "switch" }
  | { readonly type: "choice"; readonly options: readonly { readonly id: string; readonly name: string }[] }
);

export interface Preset<S extends Settings> {
  readonly settings: S;
  /** Missing where a preset leaves the buildings as they are. */
  readonly looks?: Looks;
  /** Share of the trees kept. */
  readonly trees: number;
}

export interface LayoutSpec<S extends Settings = Settings> {
  /** Saved with a town, so it never changes. */
  readonly id: string;
  readonly name: string;
  /** What the panel calls one, as in "Drag points of the …". */
  readonly noun: string;
  /** Those a town starts with when this kind is chosen, unless its first preset has some. */
  readonly looks: Looks;
  /** The first is what a new town starts with. */
  readonly presets: Readonly<Record<string, Preset<S>>>;
  /** Every setting has its row, whose range a world file is checked against. */
  readonly rows: readonly Row<S>[];
  /** Settings that older files lack, as they then were. */
  readonly missing?: Partial<S>;
  /** Whether the share of trees kept means anything. */
  readonly keepsTrees: boolean;
  /** Whether it keeps off other towns' yards and fields, not only their buildings. */
  readonly avoidsPlots: boolean;
  /** Whether the walls' material changes the plan, not only how it looks. */
  readonly plansWalls?: boolean;
  /** What was made, for the panel: "82 buildings. 71 fields." */
  summary(town: Pick<Town, "lots" | "plots">): string;
  /** What to do about too many streets. */
  readonly tooFull: string;
}
