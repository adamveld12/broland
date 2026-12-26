/** The Roads tab: drawing and selecting roads, and the profile of the selected or the next one. */
import { button, element } from "../shell/dom.ts";
import { choiceRow, numberRow, selectRow, type Control } from "../studio/controls.ts";
import type { Tab } from "../studio/types.ts";
import { PAINT_COLOUR, PATTERNS, PRESETS, SURFACES, type Line, type RoadProfile } from "./profile.ts";

export const ROAD_TOOLS = [
  { id: "select", name: "Select", key: "Escape", title: "Select (Esc)" },
  { id: "road", name: "Road", key: "KeyT", title: "Road (T)" },
] as const;

export type RoadTool = (typeof ROAD_TOOLS)[number]["id"];

export interface RoadState {
  tool: RoadTool;
  /** What the fields describe. */
  type: string;
  profile: RoadProfile;
  /** Null without a road or a tool that draws one. */
  bankWidth: number | null;
  canDelete: boolean;
  canDeletePoint: boolean;
}

export interface RoadControls {
  /** Null when nothing the tab shows has changed since the last call. */
  takeRoadState(): RoadState | null;
  setTool(tool: RoadTool): void;
  /** Applies to the selected road, or else to the roads drawn from now on. */
  setProfile(profile: RoadProfile): void;
  resize(change: { bankWidth: number }): void;
  delete(pointOnly: boolean): void;
}

/** Without `values` it is a length in metres. */
type Field = readonly [label: string, path: string, values: readonly (string | number)[] | null];

const LINE_FIELDS = (name: string, key: string): Field[] => [
  [`${name} line`, `${key}.pattern`, PATTERNS],
  [`${name} colour`, `${key}.colour`, Object.keys(PAINT_COLOUR)],
  [`${name} line width`, `${key}.width`, null],
];

const FIELDS: readonly Field[] = [
  ["Surface", "surface", SURFACES],
  ["Lanes forward", "forward", [0, 1, 2, 3, 4]],
  ["Lanes back", "backward", [0, 1, 2, 3, 4]],
  ["Lane width", "laneWidth", null],
  ["Shoulder", "shoulder", null],
  ["Shoulder surface", "shoulderSurface", SURFACES],
  ["Median", "median", null],
  ...LINE_FIELDS("Centre", "centre"),
  ...LINE_FIELDS("Lane", "lane"),
  ...LINE_FIELDS("Edge", "edge"),
  ["Drive on the", "drive", ["right", "left"]],
  ["Guardrails", "rails", ["none", "auto", "both"]],
  ["Bridges", "bridges", ["auto", "always", "never"]],
];

const LABELS: Readonly<Record<string, string>> = { auto: "At drops", both: "Both sides", "bridges.auto": "Automatic" };
/** What a missing field means. */
const MISSING: Readonly<Record<string, string>> = { rails: "none", bridges: "auto" };
const capital = (text: string): string => text.slice(0, 1).toUpperCase() + text.slice(1);

const read = (p: RoadProfile, path: string): string | number => {
  const [a, b] = path.split(".");
  const value = p[a as keyof RoadProfile] ?? MISSING[a];
  return b ? (value as Line)[b as keyof Line] : (value as string | number);
};

const write = (p: RoadProfile, path: string, v: string | number): RoadProfile => {
  const [a, b] = path.split(".");
  return { ...p, [a]: b ? { ...(p[a as keyof RoadProfile] as Line), [b]: v } : v };
};

export class RoadsTab implements Tab {
  readonly id = "roads";
  readonly title = "Roads";
  private show: ((state: RoadState) => void) | null = null;
  private profile: RoadProfile = PRESETS["Two-lane"];

  constructor(private readonly editor: RoadControls) {}

  mount(body: HTMLElement): void {
    const { editor } = this;
    const tools = choiceRow<RoadTool>(body, "Tool", ROAD_TOOLS, (id) => editor.setTool(id));
    const type = element(body, "span", "h-label");
    const apply = (wanted: RoadProfile): void => {
      // A road keeps at least one lane.
      editor.setProfile(wanted.forward + wanted.backward > 0 ? wanted : { ...wanted, forward: 1 });
    };
    const preset = selectRow(body, "Preset", [["", "Custom"], ...Object.keys(PRESETS).map((name) => [name, name] as const)], (name) => {
      // Where bridges go is a choice about the place, not the kind of road.
      if (name) apply({ ...PRESETS[name as keyof typeof PRESETS], bridges: this.profile.bridges });
    });
    const fields = FIELDS.map(([name, path, values]): [Control<string> | Control<number>, string] => {
      if (values) {
        const control = selectRow(body, name, values.map((v) => [String(v), LABELS[`${path}.${v}`] ?? LABELS[v] ?? capital(String(v))] as const),
          (v) => apply(write(this.profile, path, typeof values[0] === "number" ? Number(v) : v)));
        return [control, path];
      }
      const line = path.endsWith(".width");
      return [numberRow(body, name, "m", line ? 0.05 : path === "laneWidth" ? 2 : 0, line ? 1 : 20, line ? 0.01 : 0.25,
        (v) => apply(write(this.profile, path, v))), path];
    });
    const bank = numberRow(body, "Bank width", "m", 0, 1000, 1, (bankWidth) => editor.resize({ bankWidth }));
    const actions = element(body, "div", "actions");
    const deletePoint = button(actions, "Delete point", () => editor.delete(true));
    const deleteFeature = button(actions, "Delete road", () => editor.delete(false));
    const hint = element(body, "p");

    this.show = (state) => {
      this.profile = state.profile;
      tools.set(state.tool);
      type.textContent = state.type;
      // Rails are a choice apart from the kind of road.
      const kind = (p: RoadProfile): string => JSON.stringify({ ...p, rails: undefined, bridges: undefined });
      const shown = kind(state.profile);
      preset.set(Object.entries(PRESETS).find(([, v]) => kind(v) === shown)?.[0] ?? "");
      for (const [control, path] of fields) (control as Control<string | number>).set(read(state.profile, path));
      bank.row.hidden = state.bankWidth === null;
      if (state.bankWidth !== null) bank.set(state.bankWidth);
      deletePoint.disabled = !state.canDeletePoint;
      deleteFeature.disabled = !state.canDelete;
      hint.textContent = state.tool === "select"
        ? "Drag points; Alt breaks smoothness. Double-click a road to add a point. Del removes a point or road. Right-drag looks."
        : "Click to place points. Roads join where they cross or end on one another. Enter or double-click finishes, Backspace steps back, Esc cancels.";
    };
  }

  refresh(): void {
    const state = this.editor.takeRoadState();
    if (state) this.show!(state);
  }
}
