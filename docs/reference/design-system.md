# Design system

The interface is built from Hermes UI: a style sheet, `public/hermes.css`, with the DM Mono font, and TypeScript builders that make its markup, `src/shell/dom.ts` and `src/studio/controls.ts`. `public/style.css` says where things go. The build puts `hermes.css` in front of `style.css` in one file (`scripts/build.ts`).

![The World editor panel with a tab of controls, showing labels, fields, sliders and buttons](../images/design-panel.webp)

*The editor panel, built entirely from the rows described here.*

This page is enough to add a panel section. For what the existing panel contains, see [Interface](interface.md).

## Which component to use when

| You want to | Use | Builder |
|---|---|---|
| Turn one setting on or off, at once | [Toggle switch](#switchrow) | `switchRow` |
| Tick several items of a list | [Tick boxes](#tick-boxes) | `checkRow` |
| Pick one of 2 to about 10, all worth seeing | [Round choices](#choicerow) | `choiceRow` |
| Pick one of many, or where space is short | [Select](#selectrow) | `selectRow` |
| Set a quantity by feel | [Slider](#sliderrow) | `sliderRow` |
| Set one of a few steps | Slider with a step, the steps named under it | `sliderRow` |
| Enter an exact quantity with a unit | [Number field](#numberrow) | `numberRow` |
| Enter a name | [Text field](#textrow) | `textRow` |
| Pick a colour | [Colour field](#colourrow) | `colourRow` |
| Do something now | [Button](#button) | `button` |
| Keep a mode on until pressed again | Button that stays down | `button` with [`press`](#press) |
| Switch between 2 to 4 views | [Tabs](#tabs) | `h-tabs` markup |
| Switch between 5 or more views | Tabs over several lines | `h-tabs h-tabs--multi`, as `Panel` does |
| Box things that belong together over the view | [Section card](#card) | `card` |
| Group rows in a long tab, so they can be put away | [Folding card](#fold) | `fold` |
| Show a few names with values | [Readout list](#element) | `element` |
| Compare several things by the same properties | [Table](#table) | `table` |
| Say whether something is all right | [Status label](#status-label) | `element`, then `dataset.status` |
| Show a known share of a whole or of work done | [Progress bar](#progress-bar) | markup |
| Name a thing | Label | `element(..., "h-label", text)` |
| Explain a thing | Plain `p` | `element(..., "p", "", text)` |

Pairs that are easily confused:

- A **switch** is a setting and acts at once. **Tick boxes** are for a set, or for something confirmed later. A **button that stays down** is a mode in a row of actions, such as pause.
- **Round choices** change the world or a tool. **Tabs** only change what is shown.
- A **slider** is for when the eye decides, a **number field** for when the number matters. Never both for one value.
- **Fold** when several groups may be needed at once. Use **tabs** when one is enough.
- One thing with many values is a **readout list**. Many things with the same values are a **table**.
- A **progress bar** only shows. If it can be dragged, it is a slider.

## Quick start: add a panel tab

A tab is an object with an `id`, a `title`, a `mount` method that builds the content once, and an optional `refresh` method that runs every frame while the tab shows (`Tab` in `src/studio/types.ts`).

```ts
// src/studio/harbour.ts
import { button, element, fold } from "../shell/dom.ts";
import { choiceRow, sliderRow, switchRow, type Control } from "./controls.ts";
import type { Tab } from "./types.ts";

export class HarbourTab implements Tab {
  readonly id = "harbour";
  readonly title = "Harbour";
  private tide!: Control<number>;
  private lights!: Control<boolean>;
  private shown: number | null = null;

  constructor(private readonly harbour: { tide: number; lights: boolean; kind: "quay" | "pier"; reset(): void }) {}

  mount(body: HTMLElement): void {
    const { harbour } = this;
    const kind = choiceRow<"quay" | "pier">(body, "Kind", [{ id: "quay", name: "Quay" }, { id: "pier", name: "Pier" }],
      (id) => (harbour.kind = id));
    kind.set(harbour.kind);

    const water = fold(body, "Water");
    this.tide = sliderRow(water, "Tide", -3, 3, 0.1, ["Low", "High"], (m) => (harbour.tide = m), (m) => `${m.toFixed(1)} m`);
    this.lights = switchRow(water, "Lights", (on) => (harbour.lights = on));
    element(water, "p", "", "The tide moves the water at the quay.");

    const actions = element(body, "div", "actions");
    button(actions, "Reset", () => harbour.reset());
    this.refresh();
  }

  refresh(): void {
    // Cost nothing when nothing changed.
    if (this.harbour.tide !== this.shown) {
      this.shown = this.harbour.tide;
      this.tide.set(this.shown);
    }
    this.lights.set(this.harbour.lights);
  }
}
```

Register it in `open` of the world it belongs to, in `src/globe.ts`. Tabs appear in the order added.

```ts
studio.add(new HarbourTab(harbour));
```

`studio.add(tab, tool)` also takes a `CanvasTool`, which gets the left mouse button on the view while the tab shows in edit mode.

Call `set` on every row once in `mount`. A slider draws its filled track and value only in `set` and on input, and a colour row writes its hex text only then.

## Colours

Variables are declared in `:root` of `public/hermes.css`.

| Variable | Value | Use |
|---|---|---|
| `--ink` | `#f5ede0` | Text, primary button fill, checked tick boxes and radios, slider fill and thumb, selected tab underline |
| `--muted` | `#c1b6a9` | Labels, explanations, button, tick box and switch borders, switch knob when off, unselected tabs, table head |
| `--line` | `#eee1cd38` | Borders, dividers, table rows, slider and progress tracks |
| `--active` | `#f0d9bc24` | Hover background, selected tab background, hovered table row |
| `--panel` | `#302922b8` | Card background, translucent over the view |
| `--signal` | `#96d6b6` | Keyboard focus outline, focused field border, status dot, switch that is on |

Values that are written directly in the style sheets, without a variable:

| Value | Use | File |
|---|---|---|
| `#110e0b59` | Field background | `hermes.css` |
| `#231f1b` | Text on a primary button | `hermes.css` |
| `#fff` | Primary button hover | `hermes.css` |
| `#302922` | Background of a select's option list | `hermes.css` |
| `#443c34` | Ring around the slider thumb | `hermes.css` |
| `#efbb83` | Warning: `.problem` text, standby status dot | both |
| `#1b1816` | Track of a switch that is off, knob of one that is on | `hermes.css` |
| `#ffffff0f` | Line between lines of tabs | `hermes.css` |
| `#fff1` | Divider between readout rows | `style.css` |
| `#1b1816` | Background of the panel in its own window | `style.css` |
| `#000` | Page, loading and fatal screens | `style.css` |

The interface is dark only (`color-scheme: dark`).

## Type

![A slider with its label, value and end texts, two switches and an explanation](../images/design-type.webp)

*The text styles in use.*

`--mono` is `"DM Mono", monospace`. Only weight 400 is loaded. `--body` is `Arial, sans-serif`.

| Role | Font | Size | Notes | How to get it |
|---|---|---|---|---|
| Body | body | 14 px / 1.5 | `--ink` | `.h-ui` on `<body>` |
| Name of a thing | mono | 11 px | Uppercase, spacing 0.09em, `--muted` | `.h-label` |
| Tab, card header, folding card title | mono | 11 px | Same as a label | `.h-tabs button`, `.h-card > header`, `.h-card > summary` |
| Second line of a tab | mono | 10 px | `--muted` | `span` in a `.h-tabs--multi` button |
| Table cell, table head | mono | 13 px, 11 px | Head uppercase, `--muted`; all 11 px in windows 480 px wide or less | `.h-table` |
| Push button | mono | 12 px | Uppercase, spacing 0.09em | `.h-button` |
| Field text | mono | 14 px | | `.h-field input`, `.h-select select` |
| Stepper sign | mono | 18 px | | `.h-field button` |
| Slider and progress value | mono | 16 px | | `.h-slider`, `.h-progress` |
| Slider end texts | mono | 11 px | `--muted` | `.h-scale` |
| Explanation | body | 13 px | `--muted` | a plain `<p>` |
| Readout value | mono | 15 px | Right-aligned | `<dd>` |
| Key cap | mono | 11 px | | `<kbd>` |

Use `h-label` for names, DM Mono for values and a plain `p` for explanations.

## Spacing, sizes and borders

All lengths in the style sheets are design pixels. The interface is drawn at `--scale` (CSS `zoom` in `style.css`): 0.75 times the UI scale setting (`--ui-scale`, set by `src/shell/video.ts`), so at 100 % 16 px appears as 12 px. `MarkLayer` in `src/shell/markers.ts` reads its own zoom, so marks follow.

| Item | Value |
|---|---|
| Card body padding | 16 px |
| Card header padding | 12 px 16 px |
| Gap between rows of a panel tab or folding card | 16 px (`.studio-page`, `.rows`) |
| Margin around the panel's tabs | 16 px at the top and sides |
| Gap between buttons in `.actions` | 8 px |
| Gap in the panel footer | 10 px, padding 16 px |
| Card distance from the window edge | 12 px |
| Field height | 42 px, 6 px below its label |
| Button height, side padding | 42 px, 18 px |
| Tick or radio row | at least 36 px high, 10 px between box and text |
| Tick box and radio | 15 px |
| Switch row | at least 46 px high, 16 px between text and switch |
| Switch | 38 × 22 px, 14 px knob, radius 12 px |
| Folding card title | at least 46 px high |
| Table cell padding | 10 px 8 px |
| Slider input | 40 px high, 3 px track, 16 px thumb |
| Corner radius | `--radius` 4 px; tick boxes, key caps, swatches 2 px |
| Border | 1 px solid `--line` |
| Card | `--panel`, `--line` border, shadow `0 4px 10px #0002`, `backdrop-filter: blur(10px)` |
| Focus | 2 px `--signal` outline, offset 3 px |
| Docked panel width | `--dock` 528 px (396 px on screen at a UI scale of 100 %) |

`--unit: 4px` is declared; no rule reads it.

## Classes of hermes.css

| Class | What it is | Made by |
|---|---|---|
| `h-ui` | Base text, colours, focus outline and button reset. On `<body>` | `public/index.html`, the panel's own window |
| `h-card` | Panel with a `header` and a `div` body | `card`, marker labels |
| `h-card` on `details` | Folding card with a `summary` and a `div` body; glides open and shut | `fold` |
| `h-tray`, `h-tray-body` | Pop-out tray on a `dialog`, sliding in from the edge in `data-edge`; `data-dismiss` marks its close button | `Panel`, not modal. The optional resize grip (`h-grip`) is not used |
| `h-label` | Small uppercase name | `element(..., "h-label", text)`, every row |
| `h-field` | Bordered box for one input, its unit and steppers | `textRow`, `numberRow`, `colourRow`, `selectRow` |
| `h-select` | Added to `h-field` around a `<select>`; draws the arrow | `selectRow` |
| `h-choice` | Label around a tick box or radio | `choiceRow`, `checkRow` |
| `h-switch` | Label around a toggle switch | `switchRow` |
| `h-button` | Push button | `button` |
| `primary` | Filled variant of `h-button` | `button(..., "h-button primary")`, `press` |
| `h-slider` | Label, value, range input and end texts | `sliderRow` |
| `h-scale` | The end texts with tick marks | `sliderRow` |
| `h-tabs` | Tab strip; the selected button has `aria-selected="true"` | `Panel` in `src/studio/panel.ts` |
| `h-tabs--multi` | Added to `h-tabs`: tabs in a grid, three to a line | `Panel` |
| `h-table`, `num` | Table; right-aligned number column | `table` |
| `h-progress` | Label, percentage and bar | `public/index.html` loading screen |

## Layout classes of style.css

| Class | Use |
|---|---|
| `actions` | A wrapping row of buttons |
| `choices` | Two-column grid for radio buttons; `choiceRow` sets it |
| `rows` | Rows 16 px apart, as in a tab body; `fold` sets it |
| `problem` | Warning colour for an error message |
| `studio`, `studio-page`, `studio-window` | The editor panel; do not create these yourself |
| `readout`, `debug`, `places`, `help` | Where each card of the view sits |
| `corner`, `time-control` | The two rows of buttons in the readout card |
| `crosshair`, `fatal`, `markers`, `markers-inset`, `pin`, `pin-label`, `arrow`, `dimmed` | Crosshair, failure screen and markers |
| `ui-hidden`, `docked`, `editing` | States on `#ui` |

`style.css` also styles plain elements the design system has no class for: `p`, `fieldset`, `legend`, `dl`, `dt`, `dd`, `kbd`, the colour input, the swatch `i` inside a choice, and `.h-button:disabled` (opacity 0.4). It also places the panel's tabs, three to a line with a last line of two widened to fill.

## Builders: `src/shell/dom.ts`

![Every control in one column: text, number, slider, colour, tick box, radio group, select and buttons](../images/design-controls.webp)

*The controls.*

### element

```ts
element<K>(parent: HTMLElement, tag: K, className = "", text = ""): HTMLElementTagNameMap[K]
```

Creates an element, appends it to `parent` and returns it. Use it for everything that has no builder.

```ts
element(body, "h3", "h-label", "Water");          // section heading
element(body, "p", "", "Drag to paint.");          // explanation
const error = element(body, "p", "problem");       // error message
error.setAttribute("role", "alert");
const actions = element(body, "div", "actions");   // row of buttons
```

A read-only value uses a definition list:

```ts
const list = element(body, "dl");
element(list, "dt", "h-label", "Flow");
const flow = element(list, "dd");
flow.textContent = "12 m³/s";
```

### card

```ts
card(parent: HTMLElement, className: string, title = ""): { root: HTMLElement; body: HTMLElement }
```

A `section.h-card` with an optional header. Use it for a new box over the view. `className` is for position: add a rule in `style.css`. Do not use it inside a panel tab; the panel is already a card.

```ts
const { body } = card(ui, "tide-box", "Tide");
```

A card lies on the view, never on another card. State or a count goes at the right of the header.

### fold

```ts
fold(parent: HTMLElement, title: string): HTMLElement
```

A folding card, open at first; returns its body, whose rows are 16 px apart. It makes this markup, and folding needs no script:

```html
<details class="h-card" open><summary>Gas</summary><div class="rows">…</div></details>
```

Use it to group rows in a long tab, as the Air tab does. The title says what is inside. Do not nest folding cards, and never put an error or an urgent control in one that may be closed.

```ts
const gas = fold(body, "Gas");
numberRow(gas, "Height", "km", 20, 200, 1, (km) => setHeight(km));
```

### button

```ts
button(parent: HTMLElement, label: string, onClick: () => void, className = "h-button"): HTMLButtonElement
```

A button that does not take focus on a mouse press, so that Space does not press it again while flying. It first commits any text or number being typed. Pass `"h-button primary"` for the one main action of a card, and `""` for buttons that are part of a field or tab strip.

```ts
button(actions, "Export", () => save());
button(body, "Got it", () => hide(), "h-button primary");
```

### press

```ts
press(node: HTMLButtonElement, on: boolean): void
```

For a button that stays down: sets `aria-pressed` and the `primary` class.

```ts
const pause = button(actions, "Pause weather", () => toggle());
press(pause, paused);
```

### Other helpers

| Function | Signature | Use |
|---|---|---|
| `clock` | `(hours: number): string` | Formats hours as `hh:mm` |
| `isTyping` | `(target: EventTarget \| null): boolean` | True for a text or number input, textarea or select |
| `onKey` | `(handler: (code: string) => void): void` | Page shortcut by `KeyboardEvent.code`; ignores repeats, Ctrl, ⌘, Alt and typing |

## Controls: `src/studio/controls.ts`

Each function appends one labelled row and returns a `Control<T>`:

```ts
interface Control<T> {
  readonly row: HTMLElement;   // set row.hidden to show or hide the row
  set(value: T): void;         // shows a value without calling the callback
}
```

| Control | Value | Callback fires | Use it for |
|---|---|---|---|
| `textRow` | `string` | on change (Enter or leaving the field) | A name |
| `numberRow` | `number` | on change and on each −/+ press | An exact quantity with a unit |
| `sliderRow` | `number` | on every input | A quantity set by feel |
| `colourRow` | linear `[r, g, b]`, 0 to 1 | on every input | A colour |
| `switchRow` | `boolean` | on change | On or off |
| `checkRow` | `boolean` | on change | One tick box of a set |
| `choiceRow` | one of `T` | on pick | A few options that should all be visible |
| `selectRow` | `string` | on change | Many options |

### textRow

```ts
textRow(parent: HTMLElement, label: string, onValue: (value: string) => void): Control<string>
```

`set` leaves a field that has focus alone.

```ts
const name = textRow(body, "Name", (value) => (world.name = value));
```

### numberRow

```ts
numberRow(parent: HTMLElement, label: string, unit: string, min: number, max: number, step: number,
  onValue: (value: number) => void): Control<number>
```

The callback gets the value clamped to `min` and `max`; nothing is reported for text that is not a number. `set` rounds to two decimals and writes only a value that differs from the last one shown.

```ts
const width = numberRow(body, "Width", "m", 1, 2000, 1, (m) => editor.resize({ width: m }));
```

### sliderRow

```ts
sliderRow(parent: HTMLElement, label: string, min: number, max: number, step: number,
  ends: readonly [string, string], onValue: (value: number) => void,
  format: (value: number) => string): Control<number>
```

`ends` are the short texts under the two ends of the track. `format` writes the value beside the label and into `aria-valuetext`. The slider gives up focus when the pointer is released, so the movement keys work again.

```ts
const softness = sliderRow(body, "Soft edge", 0, 1, 0.05, ["0%", "100%"],
  (v) => brush.setSoftness(v), (v) => `${Math.round(v * 100)}%`);
```

For a value that spans orders of magnitude, run the slider in another space and convert in the callbacks: the brush radius uses `Math.log10`, the Air tab uses a square law.

### colourRow

```ts
colourRow(parent: HTMLElement, label: string,
  onValue: (colour: readonly [number, number, number]) => void): Control<readonly [number, number, number]>
```

The browser picker works in sRGB; the row converts to and from linear.

```ts
const tint = colourRow(body, "Dust colour", (c) => air.set({ dustColour: c }));
```

### switchRow

```ts
switchRow(parent: HTMLElement, label: string, onValue: (on: boolean) => void): Control<boolean>
```

A toggle switch with its text on the left; the whole row is the target.

```html
<label class="h-switch">Clouds<input type="checkbox" role="switch"></label>
```

It acts at once, with no Apply button. The text says what is on: "Clouds", not "Hide clouds". It gives up focus after a change.

```ts
switchRow(body, "Clouds", (on) => air.set({ clouds: on })).set(true);
```

### choiceRow

```ts
choiceRow<T extends string>(parent: HTMLElement, label: string, options: readonly Option<T>[],
  onPick: (id: T) => void): Control<T>

interface Option<T extends string> {
  readonly id: T;
  readonly name: string;
  readonly title?: string;    // tooltip; the name if absent
  readonly colour?: string;   // CSS colour of a square beside the name
}
```

Radio buttons in two columns. `set` with a value that matches no option clears them all.

```ts
const tools = choiceRow(body, "Tool", [
  { id: "select", name: "Select", title: "Select (Esc)" },
  { id: "river", name: "River", title: "River (R)" },
], (id) => editor.setTool(id));
```

### selectRow

```ts
selectRow(parent: HTMLElement, label: string,
  options: readonly (readonly [value: string, label: string])[],
  onValue: (value: string) => void): Control<string>
```

```ts
const drive = selectRow(body, "Drive on the", [["right", "Right"], ["left", "Left"]], (v) => setDrive(v));
```

## Components without a builder

The style sheet has these; except for the table and the tick boxes, `src/shell/dom.ts` and `src/studio/controls.ts` have no function for them. When the first use comes, add the builder there with this markup.

### Tabs in a card

`tabs(parent, names)` in `src/shell/dom.ts` adds an `h-tabs` strip with a panel for each name, and returns the panels.

### Tick boxes

For several items of a set. A `fieldset` with an `h-label` legend, made by you, and in it a `checkRow(fieldset, label, onValue)` for each box, which is an `h-choice` label.

```html
<fieldset>
  <legend class="h-label">Layers</legend>
  <label class="h-choice"><input type="checkbox" checked>Rivers</label>
  <label class="h-choice"><input type="checkbox">Roads</label>
</fieldset>
```

Give the `fieldset` the class `choices` for two columns. Keep the order fixed.

### Table

For several things compared by the same properties. `table(parent, label, columns)` in `src/shell/dom.ts` returns a function that fills it with rows of texts, the first of which names the row. Columns with `num` are right-aligned: give them one unit and one number of decimals. At most about five columns in the panel.

```ts
const rivers = table(body, "Rivers", [{ name: "River" }, { name: "Width", num: true }]);
rivers([["North", "30 m"]]);
```

### Status label

An `h-label` with `data-status` gets a dot: amber for `standby`, green for any other value. The word states the condition too, so that colour is not the only sign.

```ts
const state = element(body, "span", "h-label", "Standby");
state.dataset.status = "standby";
```

### Progress bar

Only for a known share; otherwise say in words what is happening. The loading screen in `public/index.html` uses it.

```html
<label class="h-progress"><span class="h-label">Loading</span><output>40%</output>
  <progress value="40" max="100" aria-label="Loading"></progress></label>
```

### Tabs

Only the editor panel has tabs (`Panel`, `src/studio/panel.ts`), so a new tab there needs `studio.add` and no markup. Elsewhere: an `h-tabs` element with `role="tablist"` holds buttons with `role="tab"`, the chosen one with `aria-selected="true"` and `tabindex="0"`, the others `false` and `-1`. Each view is a `role="tabpanel"`. Arrow keys move, Home and End go to the ends.

For five or more, add `h-tabs--multi`. Tabs lie three to a line, two when the strip is 280 px wide or less, and Up and Down move by a line. A `span` inside a button is a second, smaller line: give it to all tabs or none.

## Layout rules

- A tab body is a one-column grid with 16 px gaps. Append rows in reading order and add no margins.
- Group rows with `fold(body, "Gas")`.
- Put an explanation as a `p` under the row or group it describes. An empty `p` takes no space inside the panel.
- The label of a button is a verb. Put buttons in an `actions` row. At most one per card is `primary`; a toggle button is `primary` while on.
- Hide a row that does not apply with `row.hidden = true`. Disable a button with `disabled`.
- The panel can move to its own window. Use `body.ownerDocument`, never `document`, for focus, events and downloads. Only the style sheet is carried over.
- `#ui` lets the pointer through. Only `button`, `label`, `input`, `select` and the docked panel take it, so a folding card or table outside the panel needs `pointer-events: auto`.
- Anything positioned must land on whole pixels, or its text blurs. Centre with margins, not `translate(-50%)`, and round computed positions.

## Undo

The studio's history records steps that are already applied: `history.record({ undo, redo, bytes? })` (`EditHistory`, `src/studio/types.ts`). Pass `studio.history` to the tab. For a slider, take the state on `pointerdown` and record once on the input's `change` event, so that one drag is one step; `SkyTab` in `src/studio/sky.ts` shows this.

## Never

- Never edit `public/hermes.css` or the font. They are exact copies of the design system: change the design system and copy it again.
- Never put colours, type, borders or control looks in `public/style.css`. It places things. Use the variables and classes of `hermes.css`.
- Never write control markup in a tab. Use the builders.
- Never leave focus on a new control that would keep the movement keys from the camera; call `blur()` as the rows do.

## Add a missing control

Add a row to `src/studio/controls.ts` and a container to `src/shell/dom.ts`, not to the place that needs it.

1. Export a function `somethingRow(parent, label, ..., onValue): Control<T>`.
2. Reuse the private helpers: `field` (label above an `h-field` box, with a unique id), `input`, `limit`.
3. Use `hermes.css` classes. Tie the label to the input with `htmlFor`, and give unlabelled buttons an `aria-label`.
4. Make `set` show the value without calling `onValue`, and leave text being typed alone.
5. `blur()` after a change if the control would swallow Space or the arrow keys.
6. If it needs only placement, add a rule to `style.css`. If it needs a new look, add it to the design system first.
7. Add it to the tables on this page.

```ts
export function dateRow(parent: HTMLElement, label: string, onValue: (value: string) => void): Control<string> {
  const { row, box, id } = field(parent, label);
  const node = input(box, "date", id);
  node.addEventListener("change", () => {
    onValue(node.value);
    node.blur();
  });
  return { row, set: (value) => (node.value = value) };
}
```
