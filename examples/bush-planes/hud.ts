/** The cards over the view, made with the design system's builders. */
import { button, card, element, fold } from "../../src/shell/dom.ts";
import { choiceRow, selectRow } from "../../src/studio/controls.ts";
import type { Airfield } from "./airfields-shared.ts";
import type { PlaneId } from "./flight.ts";

export const PLANES: readonly { id: PlaneId; name: string; title: string }[] = [
  { id: "kestrel", name: "Kestrel", title: "Big tires, for land" },
  { id: "osprey", name: "Osprey", title: "Floats, for water" },
  { id: "lynx", name: "Lynx", title: "Skis, for snow" },
];

/** The osprey needs water, the others cannot land on it. */
export const suits = (plane: PlaneId, field: Airfield): boolean => (field.surface === "water") === (plane === "osprey");

const BIOMES: Record<string, string> = { temperateForest: "temperate forest", boreal: "boreal forest" };
export const describe = (field: Airfield): string => `${field.name}, ${BIOMES[field.biome] ?? field.biome}`;

const KEYS = [
  ["← → A D", "Bank, steer on the ground"], ["↓ ↑", "Nose up, down"], ["Q E", "Rudder"], ["W S", "Power"],
  ["F", "Flaps down, up with Shift"], ["T", "Trim nose up, down with Shift"], ["B", "Brake"], ["I", "Engine on, off"],
  ["H", "Assistance on, off: stall, brake and ground handling help"],
  ["L", "Taxi and landing lights"], ["N", "Navigation lights and strobe"],
  ["X", "Gentle descent"], ["C", "Camera"], ["Drag", "Look around"], ["Wheel", "Zoom"], ["R", "Start over"], ["V", "Edit the world"],
];

/** A readout list: each call adds a line, of `kind` if given, and returns what sets it. */
function readouts(parent: HTMLElement): (name: string, kind?: string) => (text: string) => void {
  const list = element(parent, "dl");
  return (name, kind = "") => {
    element(list, "dt", `h-label ${kind}`, name);
    const value = element(list, "dd", kind);
    return (text) => {
      if (value.textContent !== text) value.textContent = text;
    };
  };
}

export function startCard(ui: HTMLElement, airfields: readonly Airfield[], on: {
  choose(plane: PlaneId, field: Airfield): void;
  fly(): void;
  restore(): void;
}) {
  const { root, body } = card(ui, "start", "Bush planes");
  element(body, "p", "", "Choose a plane and where to start. Take off, find another airfield and come to rest on it.");
  let plane: PlaneId = "kestrel";
  const planes = choiceRow<PlaneId>(body, "Plane", PLANES, (id) => {
    plane = id;
    fill();
  });
  planes.set(plane);
  const gear = element(body, "p");
  let field = airfields[0];
  const fields = selectRow(body, "Airfield", airfields.map((f) => [f.name, describe(f)] as const), (name) => {
    field = airfields.find((f) => f.name === name)!;
    on.choose(plane, field);
  });
  const select = fields.row.querySelector("select")!;
  /** Offers the airfields the plane can use. */
  const fill = (): void => {
    gear.textContent = PLANES.find((p) => p.id === plane)!.title;
    for (const option of select.options) option.hidden = option.disabled = !suits(plane, airfields.find((f) => f.name === option.value)!);
    // Skis start on snow unless told otherwise.
    if (!suits(plane, field) || (plane === "lynx") !== (field.surface === "snow")) {
      field = airfields.find((f) => suits(plane, f) && (plane !== "lynx" || f.surface === "snow"))!;
    }
    fields.set(field.name);
    on.choose(plane, field);
  };
  const note = element(body, "p");
  note.setAttribute("role", "status");
  const actions = element(body, "div", "actions");
  const go = button(actions, "Fly", () => {
    root.hidden = true;
    on.fly();
  }, "h-button primary");
  const restore = button(actions, "Restore airfields", () => on.restore());
  restore.title = "Loads the game's world again, undoing your edits";
  go.disabled = restore.disabled = true;
  return {
    root,
    say: (text: string): void => void (note.textContent = text),
    /** Once the world is loaded. */
    ready(): void {
      note.textContent = "";
      go.disabled = restore.disabled = false;
      fill();
    },
  };
}

export function flightCards(ui: HTMLElement, on: { menu(): void; goal(name: string): void }, airfields: readonly Airfield[]) {
  const root = element(ui, "div", "cards");
  const { body } = card(element(root, "div", "flight"), "", "Flight");
  const side = element(root, "div", "navigation");
  const row = readouts(body);
  // Those marked "gauged" are on the plane's own panel too.
  const flight = {
    speed: row("Airspeed", "gauged"), height: row("Above ground"), vertical: row("Vertical", "gauged"), heading: row("Heading", "gauged"),
    power: row("Power", "gauged"), fuel: row("Fuel", "gauged"),
    flaps: row("Flaps"), trim: row("Trim"), lamps: row("Lights"), assist: row("Assistance"), wind: row("Wind"), under: row("Under you"), state: row("State"), time: row("Flight time"),
  };
  const message = element(body, "p");
  message.setAttribute("role", "status");
  const actions = element(body, "div", "actions");
  button(actions, "Plane and airfield", on.menu);

  const near = card(side, "", "Airfields").body;
  const goal = selectRow(near, "Goal", [["", "None"], ...airfields.map((f) => [f.name, describe(f)] as const)], on.goal);
  const nearest = readouts(element(near, "div"));
  const lines = Array.from({ length: 4 }, () => nearest(""));
  const target = readouts(element(near, "div"))("To goal");

  const help = fold(side, "Keys");
  const list = element(help, "ul");
  for (const [key, what] of KEYS) {
    const item = element(list, "li");
    element(item, "kbd", "", key);
    item.append(` ${what}`);
  }
  (help.parentElement as HTMLDetailsElement).open = false;

  return {
    ...flight,
    root,
    /** In the pilot's view the gauges show some of the readings. */
    pilot: (on: boolean): void => void root.classList.toggle("pilot", on),
    say(text: string): void {
      if (message.textContent !== text) message.textContent = text;
    },
    /** Name, distance and bearing of the nearest airfields. */
    airfields(entries: [string, string][]): void {
      lines.forEach((set, i) => {
        const value = entries[i]?.[1] ?? "";
        set(value);
        const label = (near.querySelectorAll("dt")[i]);
        if (label.textContent !== (entries[i]?.[0] ?? "")) label.textContent = entries[i]?.[0] ?? "";
      });
    },
    goal: (name: string): void => goal.set(name),
    target,
  };
}
