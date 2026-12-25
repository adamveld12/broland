/** Labelled rows for the panel's tabs. `set` shows a value without reporting it back. */
import { button, element } from "../shell/dom.ts";

export interface Control<T> {
  readonly row: HTMLElement;
  set(value: T): void;
}

function labelled(parent: HTMLElement, label: string): HTMLLabelElement {
  const row = element(parent, "label", "studio-row");
  element(row, "span", "", label);
  return row;
}

function input(row: HTMLElement, type: string): HTMLInputElement {
  const node = element(row, "input");
  node.type = type;
  return node;
}

export function numberRow(
  parent: HTMLElement,
  label: string,
  min: number,
  max: number,
  step: number,
  onValue: (value: number) => void,
): Control<number> {
  const row = labelled(parent, label);
  const node = input(row, "number");
  node.min = String(min);
  node.max = String(max);
  node.step = String(step);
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

export function sliderRow(
  parent: HTMLElement,
  label: string,
  min: number,
  max: number,
  step: number,
  onValue: (value: number) => void,
  format: (value: number) => string,
): Control<number> {
  const row = labelled(parent, label);
  row.classList.add("studio-slider");
  const output = element(row, "output");
  const node = input(row, "range");
  node.min = String(min);
  node.max = String(max);
  node.step = String(step);
  node.addEventListener("input", () => {
    output.textContent = format(node.valueAsNumber);
    onValue(node.valueAsNumber);
  });
  // A focused slider would keep the movement keys from the camera.
  node.addEventListener("pointerup", () => node.blur());
  return {
    row,
    set: (value) => {
      node.value = String(value);
      output.textContent = format(value);
    },
  };
}

export function switchRow(parent: HTMLElement, label: string, onValue: (on: boolean) => void): Control<boolean> {
  const row = labelled(parent, label);
  const node = input(row, "checkbox");
  node.addEventListener("change", () => {
    onValue(node.checked);
    // A focused checkbox would keep Space from the camera.
    node.blur();
  });
  return { row, set: (value) => (node.checked = value) };
}

export function selectRow(
  parent: HTMLElement,
  label: string,
  options: readonly (readonly [value: string, label: string])[],
  onValue: (value: string) => void,
): Control<string> {
  const row = labelled(parent, label);
  const node = element(row, "select");
  for (const [value, text] of options) element(node, "option", "", text).value = value;
  node.addEventListener("change", () => onValue(node.value));
  return { row, set: (value) => (node.value = value) };
}

/** Colours are `#rrggbb`. */
export function colourRow(parent: HTMLElement, label: string, onValue: (value: string) => void): Control<string> {
  const row = labelled(parent, label);
  const node = input(row, "color");
  node.addEventListener("input", () => onValue(node.value));
  return { row, set: (value) => (node.value = value) };
}

/** Buttons of which the chosen one shows pressed. */
export function buttonRow<T extends string>(
  parent: HTMLElement,
  label: string,
  options: readonly { readonly id: T; readonly name: string; readonly title?: string }[],
  onPick: (id: T) => void,
): Control<T> {
  const row = element(parent, "div", "studio-buttons");
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", label);
  const buttons = options.map(({ id, name, title }) => {
    const node = button(row, name, () => onPick(id));
    node.title = title ?? name;
    return node;
  });
  return {
    row,
    set: (value) => options.forEach(({ id }, i) => buttons[i]!.setAttribute("aria-pressed", String(id === value))),
  };
}
