---
name: hermes-ui
description: "The design system of BROLAND (Hermes UI): every component, its rules, and which one to use when. Use before adding or changing anything in the interface: a panel tab, control, button, card, readout, table, message or new screen, or when copying in a new version of the design system."
---

# Hermes UI

Everything in the interface is made of these components. The look is in `public/hermes.css`. The builders in `src/shell/dom.ts` and `src/studio/controls.ts` make the markup. `public/style.css` only says where things go. Signatures and examples: `docs/reference/design-system.md`.

## Which component

| You want to | Use | Builder |
|---|---|---|
| Turn one setting on or off, at once | Toggle switch | `switchRow` |
| Tick several items of a list | Tick boxes (`h-choice`) | none yet |
| Pick one of 2 to about 10, all worth seeing | Round choices (`h-choice`) | `choiceRow` |
| Pick one of many, or where space is short | Select | `selectRow` |
| Set a quantity by feel, and see it change | Slider | `sliderRow` |
| Set one of a few steps | Slider with a step, the steps named under it | `sliderRow` |
| Enter an exact quantity with a unit | Number field | `numberRow` |
| Enter a name | Text field | `textRow` |
| Pick a colour | Colour field | `colourRow` |
| Do something now | Button | `button` |
| Keep a mode on until pressed again | Button that stays down | `button` with `press` |
| Switch between 2 to 4 views | Tabs | `h-tabs` |
| Switch between 5 or more views | Tabs over several lines | `h-tabs h-tabs--multi`, as in `Panel` |
| Box things that belong together over the view | Section card | `card` |
| Group rows in a long tab, so they can be put away | Folding card | `fold` |
| Hold a whole tool at the edge of the view | Pop-out tray (`dialog.h-tray`, not modal here) | `Panel` |
| Show a few names with values | Readout list (`dl`) | `element` |
| Compare several things by the same properties | Table | none yet |
| Say whether something is all right | Status label | `element` with `data-status` |
| Show how much of a whole there is, or how far work is | Progress bar | markup in `public/index.html` |
| Name a thing | Label | `element(..., "h-label", text)` |
| Explain a thing | Plain `p` | `element(..., "p", "", text)` |

Pairs that are easily confused:

- **Switch or tick box.** A switch acts at once and stands alone. Tick boxes are for a set, or for something confirmed later.
- **Switch or button that stays down.** A switch is a setting in a panel. A pressed button is a mode in a row of actions, such as pause.
- **Round choices or tabs.** Choices change the world or a tool. Tabs only change what is shown.
- **Slider or number field.** A slider where the eye decides, a number field where the number matters. Never both for one value.
- **Folding card or tabs.** Fold when several groups may be needed at once. Use tabs when one is enough.
- **Readout list or table.** One thing with many values is a list. Many things with the same values is a table.
- **Progress bar or slider.** A progress bar only shows. If it can be dragged, it is a slider.

## Components and their rules

### Label: `h-label`
Small, uppercase, muted. As few words as say it, no full stop. Every control has one, tied to its input with `for`. With `data-status` it has a dot: green for any value, amber for `standby`. The word says the state as well: never the colour alone.

### Button: `h-button`, `primary`
The label is a verb. At most one main action on a card is `primary`; a button that stays down is `primary` too while it is on. Buttons stand in a row with class `actions`. Disable one that cannot act now; do not hide it. A builder button takes no focus from the mouse, so that Space does not press it again while flying.

### Field: `h-field`
A label above a box with one input. The unit follows the number inside the box, then − and +. Give each of those an `aria-label`. Limits belong to the input and are also applied to what is reported.

### Select: `h-field h-select`
A field around a `select`. Options are names, not sentences. It gives up focus after a change.

### Choice: `h-choice`
A label around a round or tick box and its text. A group is a `fieldset` whose `legend` is an `h-label`. A colour square may stand before the text. The order is fixed; do not sort by use.

### Toggle switch: `h-switch`
```html
<label class="h-switch">Clouds<input type="checkbox" role="switch"></label>
```
The text is on the left and says what is on: "Clouds", not "Hide clouds" or "Clouds on/off". The whole row is the target. It acts at once, without an Apply button. In a tab it is a row like any other, with the same gap.

### Slider: `h-slider`, `h-scale`
Label at the left, the value with its unit at the right, the track, and the two ends named below. The value is always shown. Report while it moves; one drag is one undo step. If the range covers orders of magnitude, run the slider on a square or a logarithm. It gives up focus when released.

### Tabs: `h-tabs`, `h-tabs--multi`
Names of one word. The chosen tab has `aria-selected="true"` and `tabindex="0"`, the others `false` and `-1`. Arrow keys move, Home and End go to the ends; in several lines Up and Down move by a line. Each panel is a `role="tabpanel"`. A `span` in a tab of the multi-line kind is a second, smaller line: give it to all of them or none. A last line that is not full is widened to fill in `style.css`.

### Section card: `h-card`
A `header` with the name, then one `div` with the content. Leave the header out where the content says what it is, as for the time buttons. The background is translucent, so a card always lies on the view or a page, never on another card. The exception is the folding card in the panel. State or a count goes at the right of the header.

### Folding card: `details.h-card`
```html
<details class="h-card" open><summary>Gas</summary><div>…</div></details>
```
Open at first, unless what it holds is rarely needed. The title says what is inside. Never put an error, or the only control for something urgent, in a closed card. Do not nest them. It needs no script to fold.

### Table: `h-table`
A real `table` with an `aria-label`, `th scope="col"` in the head and `th scope="row"` for the name of each line. Numbers have the class `num`, on the head cell too, and one unit and one number of decimals for a column. At most about five columns in the panel. A status in a cell is a status label.

### Progress bar: `h-progress`
A label around the name, the percentage as text and a `progress` with an `aria-label`. Only for a known share. When the share is not known, say what is happening in words.

### Readout list
`dl` with `dt.h-label` and `dd`. Values in DM Mono at the right, always with their unit. Hide a line that does not apply.

## Type, colour and space

- DM Mono (`--mono`), weight 400 only, for labels, values and buttons. `--body` for explanations and choices.
- Colours only through the variables: `--ink` text, `--muted` names and explanations, `--line` borders, `--active` hover and chosen, `--panel` cards, `--signal` focus and things that are on. Dark only.
- 16 px inside cards and between rows, 8 px between buttons, 4 px corners.
- Sizes are the design's own. The page shows them at three quarters (`--scale`). Anything positioned lands on whole pixels, or its text blurs.
- Everything can be reached by keyboard and shows the focus outline. Never remove it.

## Never

- Edit `public/hermes.css` or the font here.
- Put colours, type, borders or the look of a control in `public/style.css`.
- Write a control's markup in a tab.
- Leave focus on a control that would keep Space or the arrow keys from the camera.
- Use `document` in a panel tab for focus or events: the panel may be in its own window. Use `ownerDocument`.

## Add a component we do not build yet

Tick boxes and the table are in the style sheet, but have no builder because nothing uses them. Add the builder to `src/studio/controls.ts` (rows) or `src/shell/dom.ts` (containers) when the first use comes, with the markup above. If the look itself is missing, it goes into the design system first.

## Copy in a new version

1. Copy `hermes.css`, `DMMono-Regular.woff2` and `OFL.txt` over those in `public/`, unchanged. The design system's own `hermes.js` is not used: the builders do its work.
2. Read the difference of `hermes.css` and the example page of the design system. For each new component, look for places in the interface that need it.
3. Change the builders, so that every use follows at once.
4. Look at every tab of the panel, docked and in its own window, and try mouse and keyboard. See `broland-test-in-browser`.
5. Bring this skill and `docs/reference/design-system.md` up to date.
