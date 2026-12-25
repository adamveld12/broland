/** The Features tab: drawing tools, the selected feature and key hints. */
import { button, element } from "../shell/dom.ts";
import { buttonRow, numberRow, type Control } from "../studio/controls.ts";
import type { Tab } from "../studio/types.ts";

export const TOOLS = [
  { id: "select", name: "Select", key: "Escape", title: "Select (Esc)" },
  { id: "river", name: "River", key: "KeyR", title: "River (R)" },
  { id: "road", name: "Road", key: "KeyT", title: "Road (T)" },
  { id: "lake", name: "Lake", key: "KeyL", title: "Lake (L)" },
  { id: "island", name: "Island", key: "KeyI", title: "Island (I)" },
] as const;

export type Tool = (typeof TOOLS)[number]["id"];

export interface FeatureState {
  tool: Tool;
  /** What the fields describe: the selected feature, or what the tool will draw. */
  type: string;
  /** Null where the field does not apply. */
  width: number | null;
  bankWidth: number | null;
  height: number | null;
  flow: number | null;
  canDelete: boolean;
  canDeletePoint: boolean;
}

export interface FeatureControls {
  /** Null when nothing the tab shows has changed since the last call. */
  takeState(): FeatureState | null;
  setTool(tool: Tool): void;
  resize(change: { width?: number; bankWidth?: number; height?: number }): void;
  delete(pointOnly: boolean): void;
}

export class FeaturesTab implements Tab {
  readonly id = "features";
  readonly title = "Features";
  private show: ((state: FeatureState) => void) | null = null;

  constructor(private readonly editor: FeatureControls) {}

  mount(body: HTMLElement): void {
    const { editor } = this;
    const tools = buttonRow<Tool>(body, "Tool", TOOLS, (id) => editor.setTool(id));
    const type = element(body, "strong");
    const fields: [Control<number>, "width" | "bankWidth" | "height"][] = [
      [numberRow(body, "Width (m)", 1, 2000, 1, (width) => editor.resize({ width })), "width"],
      [numberRow(body, "Bank width (m)", 0, 1000, 1, (bankWidth) => editor.resize({ bankWidth })), "bankWidth"],
      [numberRow(body, "Height (m)", 0, 3000, 1, (height) => editor.resize({ height })), "height"],
    ];
    const flow = element(body, "div", "studio-row", "Flow");
    const flowValue = element(flow, "span");
    const actions = element(body, "div", "studio-buttons");
    const deletePoint = button(actions, "Delete point", () => editor.delete(true));
    const deleteFeature = button(actions, "Delete feature", () => editor.delete(false));
    const hint = element(body, "p", "studio-note");

    this.show = (state) => {
      tools.set(state.tool);
      type.textContent = state.type;
      for (const [control, key] of fields) {
        const value = state[key];
        control.row.hidden = value === null;
        if (value !== null) control.set(value);
      }
      flow.hidden = state.flow === null;
      if (state.flow !== null) flowValue.textContent = `${state.flow.toFixed(state.flow < 10 ? 2 : 0)} m³/s`;
      deletePoint.disabled = !state.canDeletePoint;
      deleteFeature.disabled = !state.canDelete;
      hint.textContent = state.tool === "select"
        ? "Drag points; Alt breaks smoothness. Double-click a curve to add a point. Del removes a point or feature, Shift+Del the feature. Right-drag looks."
        : `Click to place points${state.tool === "river" ? ", upstream first" : ""}. Enter or double-click finishes, Backspace steps back, Esc cancels.`;
    };
  }

  refresh(): void {
    const state = this.editor.takeState();
    if (state) this.show!(state);
  }
}
