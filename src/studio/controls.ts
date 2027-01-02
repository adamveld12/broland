/**
 * The design system's controls (public/hermes.css), labelled and stacked in the
 * panel's tabs. `set` shows a value without reporting it back.
 */
import { button, element } from "../shell/dom.ts";

export interface Control<T> {
  readonly row: HTMLElement;
  set(value: T): void;
}

let controls = 0;
const nextId = (): string => `control-${++controls}`;

/** A label above a field, which holds the control with the id. */
function field(parent: HTMLElement, label: string): { row: HTMLElement; box: HTMLElement; id: string } {
  const id = nextId();
  const row = element(parent, "div");
  element(row, "label", "h-label", label).htmlFor = id;
  return { row, box: element(row, "div", "h-field"), id };
}

function input(parent: HTMLElement, type: string, id: string): HTMLInputElement {
  const node = element(parent, "input");
  node.type = type;
  node.id = id;
  return node;
}

function limit(node: HTMLInputElement, min: number, max: number, step: number): void {
  node.min = String(min);
  node.max = String(max);
  node.step = String(step);
}

export function textRow(parent: HTMLElement, label: string, onValue: (value: string) => void): Control<string> {
  const { row, box, id } = field(parent, label);
  const node = input(box, "text", id);
  node.addEventListener("change", () => onValue(node.value));
  return {
    row,
    set: (value) => {
      // Text being typed is left alone.
      if (node.ownerDocument.activeElement !== node) node.value = value;
    },
  };
}

export function numberRow(
  parent: HTMLElement,
  label: string,
  unit: string,
  min: number,
  max: number,
  step: number,
  onValue: (value: number) => void,
): Control<number> {
  const { row, box, id } = field(parent, label);
  const node = input(box, "number", id);
  limit(node, min, max, step);
  element(box, "span", "h-label", unit);
  for (const [sign, by, verb] of [["−", -1, "Decrease"], ["+", 1, "Increase"]] as const) {
    button(box, sign, () => {
      node.stepUp(by);
      node.dispatchEvent(new Event("change"));
    }, "").setAttribute("aria-label", `${verb} ${label.toLowerCase()}`);
  }
  // Only a new value is written, so that redrawing leaves a number being typed alone.
  let shown: string | null = null;
  node.addEventListener("change", () => {
    shown = null;
    if (Number.isFinite(node.valueAsNumber)) onValue(Math.min(max, Math.max(min, node.valueAsNumber)));
  });
  return {
    row,
    set: (value) => {
      const text = String(Math.round(value * 100) / 100);
      if (text !== shown) node.value = shown = text;
    },
  };
}

/** `ends` are the short texts under the two ends of the track. */
export function sliderRow(
  parent: HTMLElement,
  label: string,
  min: number,
  max: number,
  step: number,
  ends: readonly [string, string],
  onValue: (value: number) => void,
  format: (value: number) => string,
): Control<number> {
  const row = element(parent, "div", "h-slider");
  const id = nextId();
  element(row, "label", "h-label", label).htmlFor = id;
  const output = element(row, "output");
  const node = input(row, "range", id);
  limit(node, min, max, step);
  const scale = element(row, "div", "h-scale");
  scale.setAttribute("aria-hidden", "true");
  for (const end of ends) element(scale, "span", "", end);
  const show = (value: number): void => {
    const text = format(value);
    output.textContent = text;
    node.setAttribute("aria-valuetext", text);
    node.style.setProperty("--fill", `${(100 * (node.valueAsNumber - min)) / (max - min)}%`);
  };
  node.addEventListener("input", () => {
    show(node.valueAsNumber);
    onValue(node.valueAsNumber);
  });
  // A focused slider would keep the movement keys from the camera.
  node.addEventListener("pointerup", () => node.blur());
  return {
    row,
    set: (value) => {
      node.value = String(value);
      show(value);
    },
  };
}

const toByte = (x: number): number => Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055));
const toLinear = (byte: number): number => (byte <= 10 ? byte / 3294.6 : ((byte / 255 + 0.055) / 1.055) ** 2.4);

/** A colour as linear red, green and blue, 0 to 1. */
export function colourRow(
  parent: HTMLElement,
  label: string,
  onValue: (colour: readonly [number, number, number]) => void,
): Control<readonly [number, number, number]> {
  const { row, box, id } = field(parent, label);
  const node = input(box, "color", id);
  const text = element(box, "output", "h-label");
  const show = (): void => {
    text.textContent = node.value;
  };
  node.addEventListener("input", () => {
    show();
    const [r, g, b] = [1, 3, 5].map((at) => toLinear(parseInt(node.value.slice(at, at + 2), 16)));
    onValue([r, g, b]);
  });
  return {
    row,
    set: (colour) => {
      node.value = `#${colour.map((x) => toByte(x).toString(16).padStart(2, "0")).join("")}`;
      show();
    },
  };
}

export function switchRow(parent: HTMLElement, label: string, onValue: (on: boolean) => void): Control<boolean> {
  const row = element(parent, "label", "h-switch", label);
  const node = input(row, "checkbox", nextId());
  node.setAttribute("role", "switch");
  node.addEventListener("change", () => {
    onValue(node.checked);
    // A focused switch would keep Space from the camera.
    node.blur();
  });
  return { row, set: (value) => (node.checked = value) };
}

/** One tick box of a set, which stands in a `fieldset` with a legend. */
export function checkRow(parent: HTMLElement, label: string, onValue: (on: boolean) => void): Control<boolean> {
  const row = element(parent, "label", "h-choice");
  const node = input(row, "checkbox", nextId());
  row.append(label);
  node.addEventListener("change", () => {
    onValue(node.checked);
    // A focused box would keep Space from the camera.
    node.blur();
  });
  return { row, set: (value) => (node.checked = value) };
}

export interface Option<T extends string> {
  readonly id: T;
  readonly name: string;
  readonly title?: string;
  /** Shown as a square beside the name. */
  readonly colour?: string;
}

/** Pick one of a few, all in sight. */
export function choiceRow<T extends string>(
  parent: HTMLElement,
  label: string,
  options: readonly Option<T>[],
  onPick: (id: T) => void,
): Control<T> {
  const row = element(parent, "fieldset", "choices");
  element(row, "legend", "h-label", label);
  const group = nextId();
  const nodes = options.map(({ id, name, title, colour }) => {
    const option = element(row, "label", "h-choice");
    option.title = title ?? name;
    const node = input(option, "radio", nextId());
    node.name = group;
    if (colour) element(option, "i").style.background = colour;
    option.append(name);
    node.addEventListener("change", () => {
      onPick(id);
      // A focused option would keep the arrows from the camera.
      node.blur();
    });
    return node;
  });
  return { row, set: (value) => options.forEach(({ id }, i) => (nodes[i].checked = id === value)) };
}

export function selectRow(
  parent: HTMLElement,
  label: string,
  options: readonly (readonly [value: string, label: string])[],
  onValue: (value: string) => void,
): Control<string> {
  const { row, box, id } = field(parent, label);
  box.classList.add("h-select");
  const node = element(box, "select");
  node.id = id;
  for (const [value, text] of options) element(node, "option", "", text).value = value;
  node.addEventListener("change", () => {
    onValue(node.value);
    node.blur();
  });
  return { row, set: (value) => (node.value = value) };
}
