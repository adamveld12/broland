/** The editor's controls: the mode button, tools, the selected feature and key hints. */
import { button, element } from "../shell/dom.ts";

export const TOOLS = [
  { id: "select", name: "Select", key: "Escape", label: "Esc" },
  { id: "river", name: "River", key: "KeyR", label: "R" },
  { id: "road", name: "Road", key: "KeyT", label: "T" },
  { id: "lake", name: "Lake", key: "KeyL", label: "L" },
  { id: "island", name: "Island", key: "KeyI", label: "I" },
] as const;

export type Tool = (typeof TOOLS)[number]["id"];

export interface PanelState {
  tool: Tool;
  /** What the fields describe: the selected feature, or what the tool will draw. */
  type: string;
  /** Null where the field does not apply. */
  width: number | null;
  bankWidth: number | null;
  flow: number | null;
  canDelete: boolean;
  canDeletePoint: boolean;
  canUndo: boolean;
  canRedo: boolean;
}

export interface PanelActions {
  toggle(): void;
  tool(tool: Tool): void;
  width(metres: number): void;
  bankWidth(metres: number): void;
  remove(point: boolean): void;
  undo(): void;
  redo(): void;
}

interface Field {
  row: HTMLElement;
  input: HTMLInputElement;
}

function field(parent: HTMLElement, label: string, min: number, max: number, onValue: (metres: number) => void): Field {
  const row = element(parent, "label", "", label);
  const input = element(row, "input");
  input.type = "number";
  input.min = String(min);
  input.max = String(max);
  input.step = "1";
  input.addEventListener("change", () => {
    if (Number.isFinite(input.valueAsNumber)) onValue(Math.min(max, Math.max(min, input.valueAsNumber)));
  });
  return { row, input };
}

export class Panel {
  private readonly toggle: HTMLButtonElement;
  private readonly body: HTMLElement;
  private readonly tools: HTMLButtonElement[];
  private readonly type: HTMLElement;
  private readonly width: Field;
  private readonly bank: Field;
  private readonly flow: HTMLElement;
  private readonly flowValue: HTMLElement;
  private readonly deletePoint: HTMLButtonElement;
  private readonly deleteFeature: HTMLButtonElement;
  private readonly undo: HTMLButtonElement;
  private readonly redo: HTMLButtonElement;
  private readonly hint: HTMLElement;
  private shown = "";

  constructor(private readonly root: HTMLElement, actions: PanelActions) {
    const panel = element(root, "section", "panel editor");
    panel.setAttribute("aria-label", "Terrain editor");
    this.toggle = button(panel, "Edit terrain (V)", () => actions.toggle());
    this.body = element(panel, "div", "editor-body");

    const tools = element(this.body, "div", "editor-row");
    tools.setAttribute("role", "group");
    tools.setAttribute("aria-label", "Tool");
    this.tools = TOOLS.map(({ id, name, label }) => {
      const node = button(tools, name, () => actions.tool(id));
      node.title = `${name} (${label})`;
      return node;
    });

    this.type = element(this.body, "div", "editor-type");
    this.width = field(this.body, "Width (m)", 1, 2000, (v) => actions.width(v));
    this.bank = field(this.body, "Bank width (m)", 0, 1000, (v) => actions.bankWidth(v));
    this.flow = element(this.body, "div", "editor-flow", "Flow");
    this.flowValue = element(this.flow, "span");

    const edits = element(this.body, "div", "editor-row");
    this.undo = button(edits, "Undo", () => actions.undo());
    this.undo.title = "Undo (Ctrl or ⌘ Z)";
    this.redo = button(edits, "Redo", () => actions.redo());
    this.redo.title = "Redo (Shift Ctrl or ⌘ Z)";
    this.deletePoint = button(edits, "Delete point", () => actions.remove(true));
    this.deleteFeature = button(edits, "Delete feature", () => actions.remove(false));
    this.hint = element(this.body, "p", "editor-hint");
    this.setEditing(false);
  }

  setEditing(editing: boolean): void {
    this.body.hidden = !editing;
    this.toggle.setAttribute("aria-pressed", String(editing));
    this.root.classList.toggle("editing", editing);
  }

  show(state: PanelState): void {
    const key = JSON.stringify(state);
    if (key === this.shown) return;
    this.shown = key;
    TOOLS.forEach(({ id }, i) => this.tools[i]!.setAttribute("aria-pressed", String(id === state.tool)));
    this.type.textContent = state.type;
    for (const [{ row, input }, value] of [[this.width, state.width], [this.bank, state.bankWidth]] as const) {
      row.hidden = value === null;
      if (value !== null) input.value = String(Math.round(value * 10) / 10);
    }
    this.flow.hidden = state.flow === null;
    if (state.flow !== null) this.flowValue.textContent = `${state.flow < 10 ? state.flow.toFixed(2) : state.flow.toFixed(0)} m³/s`;
    this.deletePoint.disabled = !state.canDeletePoint;
    this.deleteFeature.disabled = !state.canDelete;
    this.undo.disabled = !state.canUndo;
    this.redo.disabled = !state.canRedo;
    this.hint.textContent = state.tool === "select"
      ? "Drag points; Alt breaks smoothness. Double-click a curve to add a point. Del removes a point or feature, Shift+Del the feature. Right-drag looks."
      : `Click to place points${state.tool === "river" ? ", upstream first" : ""}. Enter or double-click finishes, Backspace steps back, Esc cancels.`;
  }
}
