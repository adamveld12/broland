/** The Towns tab: drawing and selecting towns, and the settings of the selected or the next one. */
import { button, element, fold } from "../shell/dom.ts";
import { choiceRow, colourRow, numberRow, selectRow, sliderRow, switchRow } from "../studio/controls.ts";
import type { Tab } from "../studio/types.ts";
import {
  CELL_LOOKS, CELL_PRESETS, FARM_PRESETS, GROWTH_PRESETS, GROWTH_TREES, isCells, isFarmland, RURAL, type Borders,
  type CellSettings, type FarmSettings, type GrowthSettings, type LayoutId, type Looks, type Middle, type Settings, type TownDraft,
  type Wall,
} from "./types.ts";

export const TOWN_TOOLS = [
  { id: "select", name: "Select", key: "Escape", title: "Select (Esc)" },
  { id: "town", name: "Town", key: "KeyT", title: "Town (T)" },
] as const;

export type TownTool = (typeof TOWN_TOOLS)[number]["id"];

/** What the panel chooses of a town; its outline is drawn. */
export type TownChoices = Pick<TownDraft, "layout" | "seed" | "settings" | "looks" | "trees">;

export interface TownState extends TownChoices {
  tool: TownTool;
  /** How the selected town came out; null where the fields describe the next one. */
  made: {
    buildings: number; houses: number; fields: number; busy: boolean; problem: string | null; room: number | null; edited: boolean;
  } | null;
  canDeletePoint: boolean;
}

export interface TownControls {
  /** Null when nothing the tab shows has changed since the last call. */
  takeTownState(): TownState | null;
  setTool(tool: TownTool): void;
  /** Applies to the selected town, or else to the towns drawn from now on. */
  setTown(change: Partial<TownChoices>): void;
  delete(pointOnly: boolean): void;
}

/** Small enough to read out and type in again. */
export const randomSeed = (): number => Math.floor(Math.random() * 1_000_000);

const MIDDLES: readonly { id: Middle; name: string }[] = [
  { id: "none", name: "None" },
  { id: "green", name: "Green" },
  { id: "church", name: "Church" },
];

const BORDERS: readonly { id: Borders; name: string }[] = [
  { id: "none", name: "None" },
  { id: "fences", name: "Fences" },
  { id: "hedges", name: "Hedges" },
  { id: "both", name: "Both" },
];

const WALLS: readonly { id: Wall; name: string }[] = [
  { id: "boards", name: "Boards" },
  { id: "plaster", name: "Plaster" },
  { id: "stone", name: "Stone" },
  { id: "timber", name: "Timber" },
];

const KINDS: readonly { id: LayoutId; name: string }[] = [
  { id: "growth", name: "Village" },
  { id: "farmland", name: "Farmland" },
  { id: "cells", name: "Old town" },
];

/** Only an old town's presets say how its buildings look. */
type Preset = Pick<TownDraft, "settings" | "trees"> & { readonly looks?: Looks };

/** The presets of each kind; the first is what choosing the kind gives. */
const PRESETS: Readonly<Record<LayoutId, Readonly<Record<string, Preset>>>> = {
  growth: Object.fromEntries(Object.entries(GROWTH_PRESETS).map(([name, settings]) =>
    [name, { settings, trees: GROWTH_TREES[name as keyof typeof GROWTH_PRESETS] }])),
  // Farmland clears nothing, so all its trees stay.
  farmland: Object.fromEntries(Object.entries(FARM_PRESETS).map(([name, settings]) => [name, { settings, trees: 1 }])),
  cells: Object.fromEntries(Object.entries(CELL_PRESETS).map(([name, settings]) =>
    [name, { settings, trees: 0.1, looks: CELL_LOOKS[name as keyof typeof CELL_PRESETS] }])),
};

const presetOf = ({ layout, settings, looks, trees }: TownChoices): string => {
  const own = settings as unknown as Record<string, unknown>;
  return Object.entries(PRESETS[layout]).find(([, preset]) =>
    preset.trees === trees && (!preset.looks || preset.looks.wall === looks.wall)
    && Object.entries(preset.settings).every(([key, value]) => own[key] === value))?.[0] ?? "";
};

export class TownsTab implements Tab {
  readonly id = "towns";
  readonly title = "Towns";
  private show: ((state: TownState) => void) | null = null;
  /** As last shown; a change of one field is made from these. */
  private layout: LayoutId = "growth";
  private settings: Settings = GROWTH_PRESETS.Village;
  private looks!: Looks;

  constructor(private readonly editor: TownControls) {}

  mount(body: HTMLElement): void {
    const { editor } = this;
    // Only the rows of the kind that is shown can be moved, so the settings are of that kind.
    const set = (change: Partial<GrowthSettings>): void => editor.setTown({ settings: { ...(this.settings as GrowthSettings), ...change } });
    const farm = (change: Partial<FarmSettings>): void => editor.setTown({ settings: { ...(this.settings as FarmSettings), ...change } });
    const cell = (change: Partial<CellSettings>): void => editor.setTown({ settings: { ...(this.settings as CellSettings), ...change } });
    const look = (change: Partial<Looks>): void => editor.setTown({ looks: { ...this.looks, ...change } });
    const share = (parent: HTMLElement, label: string, ends: readonly [string, string], onValue: (value: number) => void) =>
      sliderRow(parent, label, 0, 1, 0.05, ends, onValue, (v) => v.toFixed(2));

    const tools = choiceRow<TownTool>(body, "Tool", TOWN_TOOLS, (id) => editor.setTool(id));
    const kind = choiceRow<LayoutId>(body, "Kind", KINDS, (layout) =>
      // An old town's looks do not follow it to the other kinds.
      editor.setTown({ layout, ...(this.layout === "cells" && { looks: RURAL }), ...Object.values(PRESETS[layout])[0]! }));
    const type = element(body, "span", "h-label");
    const warning = element(body, "p", "",
      "Changing the layout makes the streets again and discards changes made to them by hand. Undo brings them back.");
    const presetRow = (layout: LayoutId) =>
      selectRow(body, "Preset", [["", "Custom"], ...Object.keys(PRESETS[layout]).map((name) => [name, name] as const)], (name) => {
        if (name) editor.setTown(PRESETS[layout][name]!);
      });
    const presets = { growth: presetRow("growth"), farmland: presetRow("farmland"), cells: presetRow("cells") };
    const seed = numberRow(body, "Seed", "", 0, 0xffffffff, 1, (v) => editor.setTown({ seed: Math.round(v) }));
    button(element(body, "div", "actions"), "New seed", () => editor.setTown({ seed: randomSeed() }));

    const village = element(body, "div", "rows");
    const houses = numberRow(village, "Houses", "", 3, 400, 1, (v) => set({ houses: Math.round(v) }));
    const closeness = share(village, "Closeness", ["Loose", "Close"], (v) => set({ closeness: v }));
    const farms = share(village, "Farms", ["None", "Many"], (v) => set({ farms: v }));
    const water = share(village, "Pull of water", ["None", "Strong"], (v) => set({ water: v }));
    const high = share(village, "Pull of high ground", ["None", "Strong"], (v) => set({ high: v }));
    const trees = share(village, "Trees kept", ["Cleared", "All"], (v) => editor.setTown({ trees: v }));
    const steepest = numberRow(village, "Steepest ground", "%", 5, 40, 1, (v) => set({ steepest: v / 100 }));
    const middle = choiceRow<Middle>(village, "Middle", MIDDLES, (id) => set({ middle: id }));
    const yards = share(village, "Yards", ["None", "All"], (v) => set({ yards: v }));
    const fields = share(village, "Fields", ["None", "Many"], (v) => set({ fields: v }));
    const borders = choiceRow<Borders>(village, "Borders", BORDERS, (id) => set({ borders: id }));

    const farmland = element(body, "div", "rows");
    const fieldSize = numberRow(farmland, "Field size", "m", 30, 250, 5, (v) => farm({ fieldSize: v }));
    const farmed = share(farmland, "Farmed", ["None", "All"], (v) => farm({ farmed: v }));
    const pasture = share(farmland, "Pasture", ["Crops", "Pasture"], (v) => farm({ pasture: v }));
    const farmSteepest = numberRow(farmland, "Steepest ground", "%", 5, 40, 1, (v) => farm({ steepest: v / 100 }));
    const farmBorders = choiceRow<Borders>(farmland, "Borders", BORDERS, (id) => farm({ borders: id }));
    const bordered = share(farmland, "Bordered sides", ["None", "All"], (v) => farm({ bordered: v }));
    const farmsteads = switchRow(farmland, "Farms", (on) => farm({ farmsteads: on }));
    const farmsteadRows = element(farmland, "div", "rows");
    const farmDensity = numberRow(farmsteadRows, "Farms per km²", "", 0.5, 10, 0.5, (v) => farm({ farmDensity: v }));
    const farmsByRoads = share(farmsteadRows, "Near roads", ["Anywhere", "By roads"], (v) => farm({ farmsByRoads: v }));
    const tracks = switchRow(farmland, "Tracks", (on) => farm({ tracks: on }));
    const trackRows = element(farmland, "div", "rows");
    const tracked = share(trackRows, "Farms with a track", ["None", "All"], (v) => farm({ tracked: v }));
    const woods = switchRow(farmland, "Woods", (on) => farm({ woods: on }));
    const woodRows = element(farmland, "div", "rows");
    const wooded = sliderRow(woodRows, "Share", 0, 0.6, 0.05, ["None", "Many"], (v) => farm({ wooded: v }), (v) => v.toFixed(2));
    const woodSize = numberRow(woodRows, "Size", "m", 50, 600, 10, (v) => farm({ woodSize: v }));

    const oldTown = element(body, "div", "rows");
    const cellSize = numberRow(oldTown, "Block size", "m", 50, 120, 5, (v) => cell({ cellSize: v }));
    const disorder = share(oldTown, "Disorder", ["Even", "Wild"], (v) => cell({ disorder: v }));
    const square = switchRow(oldTown, "Square", (on) => cell({ square: on }));
    const gates = numberRow(oldTown, "Gates", "", 0, 6, 1, (v) => cell({ gates: Math.round(v) }));
    element(oldTown, "p", "", "At 0 gates, the main streets follow the roads that are there.");
    const plotWidth = numberRow(oldTown, "House width", "m", 4, 14, 0.1, (v) => cell({ plotWidth: v }));
    const filledMiddle = share(oldTown, "Filled in the middle", ["None", "All"], (v) => cell({ filledMiddle: v }));
    const filledEdge = share(oldTown, "Filled at the edge", ["None", "All"], (v) => cell({ filledEdge: v }));
    const gardens = share(oldTown, "Gardens", ["None", "All"], (v) => cell({ gardens: v }));
    const cellFields = share(oldTown, "Fields", ["None", "Many"], (v) => cell({ fields: v }));
    const cellBorders = choiceRow<Borders>(oldTown, "Borders", BORDERS, (id) => cell({ borders: id }));
    const cellSteepest = numberRow(oldTown, "Steepest ground", "%", 5, 30, 1, (v) => cell({ steepest: v / 100 }));
    const cellTrees = share(oldTown, "Trees kept", ["Cleared", "All"], (v) => editor.setTown({ trees: v }));

    const buildings = fold(body, "Buildings");
    const from = numberRow(buildings, "Storeys from", "", 1, 5, 1, (v) => {
      const storeysFrom = Math.round(v);
      look({ storeysFrom, storeysTo: Math.max(storeysFrom, this.looks.storeysTo) });
    });
    const to = numberRow(buildings, "Storeys to", "", 1, 5, 1, (v) => {
      const storeysTo = Math.round(v);
      look({ storeysTo, storeysFrom: Math.min(storeysTo, this.looks.storeysFrom) });
    });
    const storeyHeight = numberRow(buildings, "Storey height", "m", 2.2, 4, 0.1, (v) => look({ storeyHeight: v }));
    const pitch = numberRow(buildings, "Roof pitch", "°", 15, 60, 1, (v) => look({ pitch: v }));
    const chimneys = switchRow(buildings, "Chimneys", (on) => look({ chimneys: on }));
    // A palette is of the wall it came with.
    const wall = choiceRow<Wall>(buildings, "Walls", WALLS, (id) =>
      look({ wall: id, palette: id === this.looks.wall ? this.looks.palette : undefined }));
    const wallColour = colourRow(buildings, "Wall colour", (v) => look({ wallColour: v }));
    const roofColour = colourRow(buildings, "Roof colour", (v) => look({ roofColour: v }));
    const variety = share(buildings, "Variety", ["Alike", "Varied"], (v) => look({ variety: v }));

    const status = element(body, "p");
    const actions = element(body, "div", "actions");
    const deletePoint = button(actions, "Delete point", () => editor.delete(true));
    const deleteTown = button(actions, "Delete town", () => editor.delete(false));
    const hint = element(body, "p");

    this.show = (state) => {
      const { layout, settings, looks, made } = state;
      this.layout = layout;
      this.settings = settings;
      this.looks = looks;
      tools.set(state.tool);
      kind.set(layout);
      type.textContent = made ? "Selected town" : "New town";
      warning.hidden = !made?.edited;
      presets.growth.row.hidden = layout !== "growth";
      presets.farmland.row.hidden = layout !== "farmland";
      presets.cells.row.hidden = layout !== "cells";
      presets[layout].set(presetOf(state));
      seed.set(state.seed);
      village.hidden = layout !== "growth";
      farmland.hidden = !isFarmland(settings);
      oldTown.hidden = !isCells(settings);
      if (isCells(settings)) {
        cellSize.set(settings.cellSize);
        disorder.set(settings.disorder);
        square.set(settings.square);
        gates.set(settings.gates);
        plotWidth.set(settings.plotWidth);
        filledMiddle.set(settings.filledMiddle);
        filledEdge.set(settings.filledEdge);
        gardens.set(settings.gardens);
        cellFields.set(settings.fields);
        cellBorders.set(settings.borders);
        cellSteepest.set(settings.steepest * 100);
        cellTrees.set(state.trees);
      } else if (isFarmland(settings)) {
        fieldSize.set(settings.fieldSize);
        farmed.set(settings.farmed);
        pasture.set(settings.pasture);
        farmSteepest.set(settings.steepest * 100);
        farmBorders.set(settings.borders);
        bordered.set(settings.bordered);
        farmsteads.set(settings.farmsteads);
        farmsteadRows.hidden = !settings.farmsteads;
        farmDensity.set(settings.farmDensity);
        farmsByRoads.set(settings.farmsByRoads);
        tracks.set(settings.tracks);
        trackRows.hidden = !settings.tracks;
        tracked.set(settings.tracked);
        woods.set(settings.woods);
        woodRows.hidden = !settings.woods;
        wooded.set(settings.wooded);
        woodSize.set(settings.woodSize);
      } else {
        houses.set(settings.houses);
        closeness.set(settings.closeness);
        farms.set(settings.farms);
        water.set(settings.water);
        high.set(settings.high);
        trees.set(state.trees);
        steepest.set(settings.steepest * 100);
        middle.set(settings.middle);
        yards.set(settings.yards);
        fields.set(settings.fields);
        borders.set(settings.borders);
      }
      from.set(looks.storeysFrom);
      to.set(looks.storeysTo);
      storeyHeight.set(looks.storeyHeight);
      pitch.set(looks.pitch);
      chimneys.set(looks.chimneys);
      wall.set(looks.wall);
      wallColour.set(looks.wallColour);
      roofColour.set(looks.roofColour);
      variety.set(looks.variety);
      status.hidden = !made;
      if (made) {
        const room = made.room === null ? "" : ` Uses ${Math.round(made.room * 100)}% of the room for streets here.`;
        const fieldCount = made.fields > 0 ? ` ${made.fields} fields.` : "";
        status.textContent = made.busy ? "Growing…" : made.problem ?? (layout === "farmland"
          ? `${made.fields} fields. ${made.houses} farms.${room}`
          : layout === "cells"
            ? `${made.houses} houses.${fieldCount}${room}`
            : `${made.buildings} buildings.${fieldCount}${room}`);
      }
      deletePoint.disabled = !state.canDeletePoint;
      deleteTown.disabled = !made;
      const what = layout === "farmland" ? "area" : "town";
      hint.textContent = state.tool === "select"
        ? `Drag points; Alt breaks smoothness. Double-click the outline to add a point. Del removes a point or ${what}, Shift+Del the ${what}. Right-drag looks.`
        : `Click to place points around the ${what}. Enter or double-click finishes, Backspace steps back, Esc cancels.`;
    };
  }

  refresh(): void {
    const state = this.editor.takeTownState();
    if (state) this.show!(state);
  }
}
