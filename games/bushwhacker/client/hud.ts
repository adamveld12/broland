/** What the game shows in flight, made with the design system's builders: the tabs on the engine's card and the card of keys. */
import { button, element, fold, table } from "../../../src/shell/dom.ts";
import { choiceRow, selectRow, switchRow } from "../../../src/studio/controls.ts";
import { LONG, type Airfield } from "./airfields-shared.ts";
import { isBush, type Gear, type PlaneId } from "./flight.ts";

export const GEARS: readonly { id: Gear; name: string; title: string }[] = [
  { id: "kestrel", name: "Wheels", title: "Big tires, for land" },
  { id: "lynx", name: "Skis", title: "Skis, for snow" },
  { id: "osprey", name: "Floats", title: "Floats, for water" },
];

/**
 * Floats need water and nothing else lands on it. The jet and the transports
 * need a long runway, and only the Polar has skis for one of snow.
 */
export function suits(plane: PlaneId, { surface, length }: Airfield): boolean {
  if (isBush(plane)) return (surface === "water") === (plane === "osprey");
  return surface !== "water" && length >= LONG && (plane === "torrenpolar" || surface !== "snow");
}

const BIOMES: Record<string, string> = { temperateForest: "temperate forest", boreal: "boreal forest" };
export const describe = (field: Airfield): string => `${field.name}, ${BIOMES[field.biome] ?? field.biome}`;

const KEYS = [
  ["← → A D", "Bank; with help, steer the bush plane on the ground"], ["↓ ↑", "Nose up, down"], ["Q E", "Rudder, nose wheel"], ["W S", "Power"],
  ["F", "Flaps down, up with Shift"], ["T Y U", "Trim pitch, roll, rudder; the other way with Shift"], ["B", "Brake; lets off the parking brake"], ["I", "Engines on, off"],
  ["1 2 3 4", "One engine of the jet or a transport on, off"], ["G", "Gear up, down"], ["K", "Skis, wheels (Polar)"],
  ["P", "Spoilers armed (jet, transports)"], ["Z", "Autothrottle (jet)"], ["O", "Cargo ramp (transports)"],
  ["L", "Taxi and landing lights"], ["N", "Navigation lights and strobe"],
  ["X", "Bush plane: gentle descent"], ["C", "Camera"], ["Drag", "Look around"], ["Wheel", "Zoom"], ["R", "Start over"],
  ["H", "Hide, show the interface"], ["Esc", "Close the settings"],
];

/** Returns what writes a text into `node`, only when it changes. */
const writer = (node: HTMLElement): ((text: string) => void) => (text) => {
  if (node.textContent !== text) node.textContent = text;
};

/** Readings under their names, side by side: each call adds one and returns what sets it; null hides it. */
function readouts(parent: HTMLElement, className: string): (name: string) => (text: string | null) => void {
  const list = element(parent, "dl", className);
  return (name) => {
    const cell = element(list, "div");
    element(cell, "dt", "h-label", name);
    const write = writer(element(cell, "dd"));
    return (text) => {
      if (cell.hidden !== (text === null)) cell.hidden = text === null;
      if (text !== null) write(text);
    };
  };
}

/** A table that is rebuilt only when what it shows changes: it is told every frame. */
function steady(parent: HTMLElement, label: string, columns: Parameters<typeof table>[2]): (rows: readonly (readonly string[])[]) => void {
  const fill = table(parent, label, columns);
  let shown = "";
  return (rows) => {
    const key = rows.join("\n");
    if (key !== shown) fill(rows);
    shown = key;
  };
}

/** The design system's tabs; returns their panels. */
function tabs<T extends string>(parent: HTMLElement, names: readonly T[]): Record<T, HTMLElement> {
  const list = element(parent, "div", "h-tabs");
  list.setAttribute("role", "tablist");
  const pages = names.map((name, i) => {
    const tab = button(list, name, () => show(i), "");
    const panel = element(parent, "div", "rows");
    tab.id = `tab-${name}`;
    tab.setAttribute("role", "tab");
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", tab.id);
    return { tab, panel };
  });
  const show = (chosen: number): void => pages.forEach(({ tab, panel }, i) => {
    tab.setAttribute("aria-selected", String(i === chosen));
    tab.tabIndex = i === chosen ? 0 : -1;
    panel.hidden = i !== chosen;
  });
  list.addEventListener("keydown", (event) => {
    const at = pages.findIndex(({ tab }) => tab === event.target), last = pages.length - 1;
    const to = { ArrowRight: at === last ? 0 : at + 1, ArrowLeft: at === 0 ? last : at - 1, Home: 0, End: last }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    show(to);
    pages[to].tab.focus();
  });
  show(0);
  return Object.fromEntries(names.map((name, i) => [name, pages[i].panel])) as unknown as Record<T, HTMLElement>;
}

/** What the Controls tab shows. */
export interface Flying {
  /** Null in a plane that is not helped. */
  assist: boolean | null;
  taxi: boolean;
  nav: boolean;
  under: string;
  time: string;
}

interface Actions {
  menu(): void;
  goal(name: string): void;
  gear(id: Gear): void;
  assist(on: boolean): void;
  taxi(on: boolean): void;
  nav(on: boolean): void;
}

/** Puts the flight's tabs on the engine's card, over its Pause button. */
export function flightTabs(ui: HTMLElement, on: Actions, airfields: readonly Airfield[]) {
  const card = ui.querySelector<HTMLElement>(":scope > .readout > .rows")!;
  const root = element(card, "div", "rows flying");
  card.prepend(root);
  button(card.querySelector<HTMLElement>(".time-control")!, "Plane and airfield", on.menu);
  const { Flight, Nav, Players, Controls } = tabs(root, ["Flight", "Nav", "Players", "Controls"]);
  // What was clicked gives up focus, so that the keys go on flying the plane.
  const release = (): void => (document.activeElement as HTMLElement | null)?.blur();
  card.addEventListener("click", (event) => {
    // A list needs focus while it is open.
    // Later, as a click on a label focuses its control after this.
    if (event.detail && !(event.target instanceof HTMLSelectElement)) setTimeout(release);
  });
  card.addEventListener("change", release);
  const message = element(root, "p");
  message.setAttribute("role", "status");

  const big = readouts(Flight, "big");
  const speed = big("Speed km/h"), height = big("Above ground m"), vertical = big("Vertical m/s"), heading = big("Heading");
  const small = readouts(Flight, "small");
  const flight = {
    speed, height, vertical, heading,
    power: small("Power"), fuel: small("Fuel"), flaps: small("Flaps"), trim: small("Trim"), wind: small("Wind"), state: small("State"),
    // Only the jet and the transports have these.
    engines: small("Engines"), gear: small("Gear"), spoilers: small("Spoilers"), ramp: small("Cargo ramp"),
  };
  const gears = choiceRow<Gear>(Flight, "Change landing gear", GEARS, on.gear);
  gears.row.hidden = true;
  let offered = "", grounded: ReadonlySet<PlaneId> | undefined;

  const goal = selectRow(Nav, "Goal", [["", "None"], ...airfields.map((f) => [f.name, describe(f)] as const)], on.goal);
  const target = readouts(Nav, "small")("To goal");
  const nearest = steady(Nav, "Nearest airfields", [{ name: "Airfield" }, { name: "Distance", num: true }, { name: "Bearing", num: true }]);

  const count = writer(element(Players, "p"));
  const others = steady(Players, "Closest players", [{ name: "Name" }, { name: "Distance", num: true }]);

  const assist = switchRow(Controls, "Flight assistance", on.assist);
  const taxi = switchRow(Controls, "Taxi and landing lights", on.taxi);
  const nav = switchRow(Controls, "Navigation lights and strobe", on.nav);
  const reading = readouts(Controls, "small");
  const under = reading("Ground under you"), time = reading("Flight time");

  return {
    ...flight,
    controls(now: Flying): void {
      assist.row.hidden = now.assist === null;
      assist.set(now.assist === true);
      taxi.set(now.taxi);
      nav.set(now.nav);
      under(now.under);
      time(now.time);
    },
    /** Offers another gear while the bush plane stands on an airfield; null otherwise. */
    change(id: Gear | null, field: Airfield | null, disabled: ReadonlySet<PlaneId> | undefined): void {
      const key = id && field ? `${id} ${field.name}` : "";
      if (key === offered && disabled === grounded) return;
      offered = key;
      grounded = disabled;
      gears.row.hidden = !key;
      if (!id || !field) return;
      gears.set(id);
      gears.row.querySelectorAll("input").forEach((input, i) => (input.disabled = !suits(GEARS[i].id, field) || !!disabled?.has(GEARS[i].id)));
    },
    say: writer(message),
    /** Name, distance and bearing of the nearest airfields. */
    airfields: nearest,
    goal: (name: string): void => goal.set(name),
    target,
    /** How many are online, null when flying alone, and the nearest with their distance. */
    players(online: number | null, list: readonly (readonly [string, string])[]): void {
      count(online === null ? "Flying alone." : `${online} player${online === 1 ? "" : "s"} online`);
      others(list);
    },
  };
}

/** The keys, in a card at the bottom right that opens upward. */
export function keysCard(ui: HTMLElement): void {
  const body = fold(ui, "Keys", "keys");
  (body.parentElement as HTMLDetailsElement).open = false;
  const list = element(body, "ul");
  for (const [key, what] of KEYS) {
    const item = element(list, "li");
    element(item, "kbd", "", key);
    item.append(` ${what}`);
  }
}
