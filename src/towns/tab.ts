/** The Structures tab: drawing and selecting towns, and the settings of the selected or the next one. */
import { button, element, fold } from "../shell/dom.ts";
import { choiceRow, colourRow, numberRow, selectRow, sliderRow, switchRow, type Control } from "../studio/controls.ts";
import type { Tab } from "../studio/types.ts";
import { LAYOUTS, presetOf, specOf } from "./layouts/index.ts";
import type { LayoutSpec, Row } from "./layouts/layout.ts";
import type { LayoutId, Looks, Settings, TownDraft, Wall } from "./types.ts";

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
    /** What was made, in the layout's words. */
    summary: string; busy: boolean; problem: string | null; room: number | null; edited: boolean;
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

const WALLS: readonly { id: Wall; name: string }[] = [
  { id: "boards", name: "Boards" },
  { id: "plaster", name: "Plaster" },
  { id: "stone", name: "Stone" },
  { id: "timber", name: "Timber" },
];

const firstPreset = (spec: LayoutSpec) => Object.values(spec.presets)[0]!;

/** The control of a setting's row; values are taken and shown as they are stored. */
function settingRow(parent: HTMLElement, row: Row<Settings>, onValue: (value: Settings[string]) => void): Control<Settings[string]> {
  switch (row.type) {
    case "share": {
      const control = sliderRow(parent, row.label, 0, row.max ?? 1, 0.05, row.ends, onValue, (v) => v.toFixed(2));
      return { row: control.row, set: (value) => control.set(value as number) };
    }
    case "number": {
      const { unit, min, max, step, scale = 1 } = row;
      // A step of 1 as shown and stored is a count.
      const control = numberRow(parent, row.label, unit, min, max, step, (v) => onValue(step === 1 && scale === 1 ? Math.round(v) : v / scale));
      return { row: control.row, set: (value) => control.set((value as number) * scale) };
    }
    case "switch": {
      const control = switchRow(parent, row.label, onValue);
      return { row: control.row, set: (value) => control.set(value as boolean) };
    }
    case "choice": {
      const control = choiceRow<string>(parent, row.label, row.options, onValue);
      return { row: control.row, set: (value) => control.set(value as string) };
    }
  }
}

export class TownsTab implements Tab {
  readonly id = "towns";
  readonly title = "Structures";
  private show: ((state: TownState) => void) | null = null;
  /** As last shown; a change of one field is made from these. */
  private layout!: LayoutId;
  private settings!: Settings;
  private looks!: Looks;

  constructor(private readonly editor: TownControls) {}

  mount(body: HTMLElement): void {
    const { editor } = this;
    // Only the rows of the kind that is shown can be moved, so the key is one of its settings.
    const set = (key: string, value: Settings[string]): void => editor.setTown({ settings: { ...this.settings, [key]: value } });
    const look = (change: Partial<Looks>): void => editor.setTown({ looks: { ...this.looks, ...change } });
    const tools = choiceRow<TownTool>(body, "Tool", TOWN_TOOLS, (id) => editor.setTool(id));
    const kind = choiceRow<LayoutId>(body, "Kind", LAYOUTS, (layout) => {
      const next = specOf(layout);
      // Looks that came with a kind's presets do not follow it to the other kinds.
      editor.setTown({ layout, ...(firstPreset(specOf(this.layout)).looks && { looks: next.looks }), ...firstPreset(next) });
    });
    const type = element(body, "span", "h-label");
    const warning = element(body, "p", "",
      "Changing the layout makes the streets again and discards changes made to them by hand. Undo brings them back.");
    const presets = LAYOUTS.map((spec) =>
      selectRow(body, "Preset", [["", "Custom"], ...Object.keys(spec.presets).map((name) => [name, name] as const)], (name) => {
        if (name) editor.setTown(spec.presets[name]!);
      }));
    const seed = numberRow(body, "Seed", "", 0, 0xffffffff, 1, (v) => editor.setTown({ seed: Math.round(v) }));
    button(element(body, "div", "actions"), "New seed", () => editor.setTown({ seed: randomSeed() }));

    const groups = LAYOUTS.map((spec) => {
      const group = element(body, "div", "rows");
      const controls = spec.rows.map((row) => {
        const control = settingRow(group, row, (value) => set(row.key, value));
        if (row.note) element(group, "p", "", row.note);
        return control;
      });
      return { group, controls };
    });
    const trees = sliderRow(body, "Trees kept", 0, 1, 0.05, ["Cleared", "All"], (v) => editor.setTown({ trees: v }), (v) => v.toFixed(2));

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
    const variety = sliderRow(buildings, "Variety", 0, 1, 0.05, ["Alike", "Varied"], (v) => look({ variety: v }), (v) => v.toFixed(2));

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
      const spec = specOf(layout);
      LAYOUTS.forEach((each, i) => {
        presets[i]!.row.hidden = groups[i]!.group.hidden = each !== spec;
        if (each !== spec) return;
        presets[i]!.set(presetOf(state));
        each.rows.forEach((row, at) => {
          const control = groups[i]!.controls[at]!;
          control.row.hidden = row.under !== undefined && !settings[row.under];
          control.set(settings[row.key]!);
        });
      });
      seed.set(state.seed);
      trees.row.hidden = !spec.keepsTrees;
      trees.set(state.trees);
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
        status.textContent = made.busy ? "Growing…" : made.problem ?? `${made.summary}${room}`;
      }
      deletePoint.disabled = !state.canDeletePoint;
      deleteTown.disabled = !made;
      hint.textContent = state.tool === "select"
        ? `Drag points; Alt breaks smoothness. Double-click the outline to add a point. Del removes a point or ${spec.noun}, Shift+Del the ${spec.noun}. Right-drag looks.`
        : `Click to place points around the ${spec.noun}. Enter or double-click finishes, Backspace steps back, Esc cancels.`;
    };
  }

  refresh(): void {
    const state = this.editor.takeTownState();
    if (state) this.show!(state);
  }
}
