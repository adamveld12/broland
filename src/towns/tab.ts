/** The Towns tab: drawing and selecting towns, and the settings of the selected or the next one. */
import { button, element, fold } from "../shell/dom.ts";
import { choiceRow, colourRow, numberRow, selectRow, sliderRow, switchRow } from "../studio/controls.ts";
import type { Tab } from "../studio/types.ts";
import {
  GROWTH_PRESETS, GROWTH_TREES, type Borders, type GrowthSettings, type Looks, type Middle, type TownDraft, type Wall,
} from "./types.ts";

export const TOWN_TOOLS = [
  { id: "select", name: "Select", key: "Escape", title: "Select (Esc)" },
  { id: "town", name: "Town", key: "KeyT", title: "Town (T)" },
] as const;

export type TownTool = (typeof TOWN_TOOLS)[number]["id"];

/** What the panel chooses of a town; its outline is drawn. */
export type TownChoices = Pick<TownDraft, "seed" | "settings" | "looks" | "trees">;

export interface TownState extends TownChoices {
  tool: TownTool;
  /** How the selected town came out; null where the fields describe the next one. */
  made: { buildings: number; fields: number; busy: boolean; problem: string | null; room: number | null; edited: boolean } | null;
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
];

type Preset = keyof typeof GROWTH_PRESETS;

const presetOf = ({ settings, trees }: TownChoices): Preset | "" =>
  (Object.keys(GROWTH_PRESETS) as Preset[]).find((name) =>
    GROWTH_TREES[name] === trees
    && Object.entries(GROWTH_PRESETS[name]).every(([key, value]) => settings[key as keyof GrowthSettings] === value)) ?? "";

export class TownsTab implements Tab {
  readonly id = "towns";
  readonly title = "Towns";
  private show: ((state: TownState) => void) | null = null;
  /** As last shown; a change of one field is made from these. */
  private settings: GrowthSettings = GROWTH_PRESETS.Village;
  private looks!: Looks;

  constructor(private readonly editor: TownControls) {}

  mount(body: HTMLElement): void {
    const { editor } = this;
    const set = (change: Partial<GrowthSettings>): void => editor.setTown({ settings: { ...this.settings, ...change } });
    const look = (change: Partial<Looks>): void => editor.setTown({ looks: { ...this.looks, ...change } });
    const share = (parent: HTMLElement, label: string, ends: readonly [string, string], onValue: (value: number) => void) =>
      sliderRow(parent, label, 0, 1, 0.05, ends, onValue, (v) => v.toFixed(2));

    const tools = choiceRow<TownTool>(body, "Tool", TOWN_TOOLS, (id) => editor.setTool(id));
    const type = element(body, "span", "h-label");
    const warning = element(body, "p", "",
      "Changing the layout makes the streets again and discards changes made to them by hand. Undo brings them back.");
    const preset = selectRow(body, "Preset", [["", "Custom"], ...Object.keys(GROWTH_PRESETS).map((name) => [name, name] as const)], (name) => {
      if (name) editor.setTown({ settings: GROWTH_PRESETS[name as Preset], trees: GROWTH_TREES[name as Preset] });
    });
    const seed = numberRow(body, "Seed", "", 0, 0xffffffff, 1, (v) => editor.setTown({ seed: Math.round(v) }));
    button(element(body, "div", "actions"), "New seed", () => editor.setTown({ seed: randomSeed() }));
    const houses = numberRow(body, "Houses", "", 3, 400, 1, (v) => set({ houses: Math.round(v) }));
    const closeness = share(body, "Closeness", ["Scattered", "Close"], (v) => set({ closeness: v }));
    const farms = share(body, "Farms", ["None", "Many"], (v) => set({ farms: v }));
    const water = share(body, "Pull of water", ["None", "Strong"], (v) => set({ water: v }));
    const high = share(body, "Pull of high ground", ["None", "Strong"], (v) => set({ high: v }));
    const trees = share(body, "Trees kept", ["Cleared", "All"], (v) => editor.setTown({ trees: v }));
    const steepest = numberRow(body, "Steepest ground", "%", 5, 40, 1, (v) => set({ steepest: v / 100 }));
    const middle = choiceRow<Middle>(body, "Middle", MIDDLES, (id) => set({ middle: id }));
    const yards = share(body, "Yards", ["None", "All"], (v) => set({ yards: v }));
    const fields = share(body, "Fields", ["None", "Many"], (v) => set({ fields: v }));
    const borders = choiceRow<Borders>(body, "Borders", BORDERS, (id) => set({ borders: id }));

    const buildings = fold(body, "Buildings");
    const from = numberRow(buildings, "Storeys from", "", 1, 4, 1, (v) => {
      const storeysFrom = Math.round(v);
      look({ storeysFrom, storeysTo: Math.max(storeysFrom, this.looks.storeysTo) });
    });
    const to = numberRow(buildings, "Storeys to", "", 1, 4, 1, (v) => {
      const storeysTo = Math.round(v);
      look({ storeysTo, storeysFrom: Math.min(storeysTo, this.looks.storeysFrom) });
    });
    const storeyHeight = numberRow(buildings, "Storey height", "m", 2.2, 4, 0.1, (v) => look({ storeyHeight: v }));
    const pitch = numberRow(buildings, "Roof pitch", "°", 15, 60, 1, (v) => look({ pitch: v }));
    const chimneys = switchRow(buildings, "Chimneys", (on) => look({ chimneys: on }));
    const wall = choiceRow<Wall>(buildings, "Walls", WALLS, (id) => look({ wall: id }));
    const wallColour = colourRow(buildings, "Wall colour", (v) => look({ wallColour: v }));
    const roofColour = colourRow(buildings, "Roof colour", (v) => look({ roofColour: v }));
    const variety = share(buildings, "Variety", ["Alike", "Varied"], (v) => look({ variety: v }));

    const status = element(body, "p");
    const actions = element(body, "div", "actions");
    const deletePoint = button(actions, "Delete point", () => editor.delete(true));
    const deleteTown = button(actions, "Delete town", () => editor.delete(false));
    const hint = element(body, "p");

    this.show = (state) => {
      const { settings, looks, made } = state;
      this.settings = settings;
      this.looks = looks;
      tools.set(state.tool);
      type.textContent = made ? "Selected town" : "New town";
      warning.hidden = !made?.edited;
      preset.set(presetOf(state));
      seed.set(state.seed);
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
        const farmed = made.fields > 0 ? ` ${made.fields} fields.` : "";
        status.textContent = made.busy ? "Growing…" : made.problem ?? `${made.buildings} buildings.${farmed}${room}`;
      }
      deletePoint.disabled = !state.canDeletePoint;
      deleteTown.disabled = !made;
      hint.textContent = state.tool === "select"
        ? "Drag points; Alt breaks smoothness. Double-click the outline to add a point. Del removes a point or town, Shift+Del the town. Right-drag looks."
        : "Click to place points around the town. Enter or double-click finishes, Backspace steps back, Esc cancels.";
    };
  }

  refresh(): void {
    const state = this.editor.takeTownState();
    if (state) this.show!(state);
  }
}
