/** The cards over the view, made with the design system's builders. */
import { button, card, element, fold } from "../../../src/shell/dom.ts";
import { choiceRow, selectRow } from "../../../src/studio/controls.ts";
import { LONG, type Airfield } from "./airfields-shared.ts";
import { isBush, type Gear, type PlaneId } from "./flight.ts";

type Aircraft = "bush" | Exclude<PlaneId, Gear>;

const AIRCRAFT: readonly { id: Aircraft; name: string; title: string }[] = [
  { id: "bush", name: "Bush plane", title: "Two seats, one propeller: for short strips, snow and water" },
  { id: "veyra", name: "Veyra S2", title: "Twin jet: long runways only" },
  { id: "torren", name: "Torren T4", title: "Four-engine transport: long runways only" },
  { id: "torrenpolar", name: "Torren T4 Polar", title: "With skis: long runways and the long snow field" },
];

const GEARS: readonly { id: Gear; name: string; title: string }[] = [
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
  ["H", "Bush plane: assistance on, off: stall, brake and ground handling help"],
  ["L", "Taxi and landing lights"], ["N", "Navigation lights and strobe"],
  ["X", "Bush plane: gentle descent"], ["C", "Camera"], ["Drag", "Look around"], ["Wheel", "Zoom"], ["R", "Start over"], ["V", "Edit the world"],
];

/** A readout list: each call adds a line, of `kind` if given, and returns what sets it; null hides it. */
function readouts(parent: HTMLElement): (name: string, kind?: string) => (text: string | null) => void {
  const list = element(parent, "dl");
  return (name, kind = "") => {
    const label = element(list, "dt", `h-label ${kind}`, name);
    const value = element(list, "dd", kind);
    return (text) => {
      if (value.hidden !== (text === null)) label.hidden = value.hidden = text === null;
      if (text !== null && value.textContent !== text) value.textContent = text;
    };
  };
}

export function startCard(ui: HTMLElement, airfields: readonly Airfield[], on: {
  choose(plane: PlaneId, field: Airfield, air: boolean): void;
  fly(): void;
  restore(): void;
}) {
  const { root, body } = card(ui, "start", "Bush planes");
  element(body, "p", "", "Choose a plane and where to start. Take off, find another airfield and come to rest on it.");
  let aircraft: Aircraft = "bush", gear: Gear = "kestrel", air = false;
  const plane = (): PlaneId => (aircraft === "bush" ? gear : aircraft);
  const planes = choiceRow<Aircraft>(body, "Aircraft", AIRCRAFT, (id) => {
    aircraft = id;
    fill();
  });
  planes.set(aircraft);
  const gears = choiceRow<Gear>(body, "Landing gear", GEARS, (id) => {
    gear = id;
    fill();
  });
  gears.set(gear);
  const about = element(body, "p");
  let field = airfields[0];
  const fields = selectRow(body, "Airfield", airfields.map((f) => [f.name, describe(f)] as const), (name) => {
    field = airfields.find((f) => f.name === name)!;
    on.choose(plane(), field, air);
  });
  const starts = choiceRow<"ground" | "air">(body, "Start", [{ id: "ground", name: "On the runway" }, { id: "air", name: "In the air" }], (id) => {
    air = id === "air";
    on.choose(plane(), field, air);
  });
  starts.set("ground");
  const select = fields.row.querySelector("select")!;
  /** Offers the airfields the plane can use. */
  const fill = (): void => {
    const id = plane();
    gears.row.hidden = aircraft !== "bush";
    about.textContent = (aircraft === "bush" ? GEARS.find((g) => g.id === gear)! : AIRCRAFT.find((a) => a.id === aircraft)!).title;
    for (const option of select.options) option.hidden = option.disabled = !suits(id, airfields.find((f) => f.name === option.value)!);
    // Skis start on snow and tires off it, unless told otherwise.
    const likes = (f: Airfield): boolean => suits(id, f) && (!isBush(id) || (id === "lynx") === (f.surface === "snow"));
    if (!likes(field)) field = airfields.find(likes) ?? field;
    fields.set(field.name);
    on.choose(id, field, air);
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
    /** Shows what is being flown, after a change of gear on an airfield. */
    show(id: Gear, at: Airfield): void {
      gear = id;
      field = at;
      gears.set(id);
      about.textContent = GEARS.find((g) => g.id === id)!.title;
      for (const option of select.options) option.hidden = option.disabled = !suits(id, airfields.find((f) => f.name === option.value)!);
      fields.set(at.name);
    },
    /** Once the world is loaded. */
    ready(): void {
      note.textContent = "";
      go.disabled = restore.disabled = false;
      fill();
    },
  };
}

export function flightCards(ui: HTMLElement, on: { menu(): void; goal(name: string): void; gear(id: Gear): void }, airfields: readonly Airfield[]) {
  const root = element(ui, "div", "cards");
  const { body } = card(element(root, "div", "flight"), "", "Flight");
  const side = element(root, "div", "navigation");
  const row = readouts(body);
  // Those marked "gauged" are on the plane's own panel too.
  const flight = {
    speed: row("Airspeed", "gauged"), height: row("Above ground"), vertical: row("Vertical", "gauged"), heading: row("Heading", "gauged"),
    power: row("Power", "gauged"), fuel: row("Fuel", "gauged"),
    flaps: row("Flaps"), trim: row("Trim"), engines: row("Engines"), gear: row("Gear"), spoilers: row("Spoilers"), ramp: row("Cargo ramp"),
    lamps: row("Lights"), assist: row("Assistance"), wind: row("Wind"), under: row("Under you"), state: row("State"), time: row("Flight time"),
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
  const gears = choiceRow<Gear>(near, "Change landing gear", GEARS, on.gear);
  gears.row.hidden = true;
  let offered = "";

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
    /** Offers another gear while the bush plane stands on an airfield; null otherwise. */
    change(id: Gear | null, field: Airfield | null): void {
      const key = id && field ? `${id} ${field.name}` : "";
      if (key === offered) return;
      offered = key;
      gears.row.hidden = !key;
      if (!id || !field) return;
      gears.set(id);
      gears.row.querySelectorAll("input").forEach((input, i) => (input.disabled = !suits(GEARS[i].id, field)));
    },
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
