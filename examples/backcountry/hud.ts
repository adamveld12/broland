/** The cards over the view, made with the design system's builders. */
import { button, card, element, fold } from "../../src/shell/dom.ts";
import { choiceRow, selectRow } from "../../src/studio/controls.ts";
import { FLEET, type Spec } from "./fleet.ts";
import type { Location } from "./locations.ts";
import type { Powertrain } from "./powertrain.ts";

const KEYS = [
  ["W S", "Drive; brake, then reverse"], ["A D", "Steer"], ["Space", "Brake"], ["Q E", "Gear down, up"],
  ["L", "Lights"], ["C", "Camera"], ["Drag", "Look around"], ["Wheel", "Zoom"], ["R", "Recover"], ["V", "Edit the world"],
];

/** A readout list: each call adds a line and returns what sets it. */
function readouts(parent: HTMLElement): (name: string) => (text: string) => void {
  const list = element(parent, "dl");
  return (name) => {
    element(list, "dt", "h-label", name);
    const value = element(list, "dd");
    return (text) => {
      if (value.textContent !== text) value.textContent = text;
    };
  };
}

export function startCard(ui: HTMLElement, locations: readonly Location[], on: {
  choose(vehicle: Spec, location: Location): void;
  drive(): void;
  restore(): void;
}) {
  const { root, body } = card(ui, "start", "Backcountry");
  element(body, "p", "", "Choose a vehicle and where to start. Drive over anything you like; trees, fences, hedges and houses do not give way.");
  const home = (vehicle: Spec): Location =>
    (vehicle.id === "dune" ? locations.find((l) => l.biome === "desert") : undefined)
    ?? locations.find((l) => l.vehicle === vehicle.id)
    ?? locations[0];
  let vehicle = FLEET.find((v) => v.id === "dune")!;
  let location = home(vehicle);
  const vehicles = selectRow(body, "Vehicle", FLEET.map((v) => [v.id, v.name] as const), (id) => {
    vehicle = FLEET.find((v) => v.id === id)!;
    location = home(vehicle);
    places.set(location.id);
    on.choose(vehicle, location);
  });
  const places = selectRow(body, "Location", locations.map((l) => [l.id, l.name] as const), (id) => {
    location = locations.find((l) => l.id === id)!;
    on.choose(vehicle, location);
  });
  vehicles.set(vehicle.id);
  places.set(location.id);
  const note = element(body, "p");
  note.setAttribute("role", "status");
  const actions = element(body, "div", "actions");
  const go = button(actions, "Drive", () => {
    root.hidden = true;
    on.drive();
  }, "h-button primary");
  const restore = button(actions, "Restore the world", () => on.restore());
  restore.title = "Loads the game's world again, undoing your edits";
  go.disabled = restore.disabled = true;
  return {
    root,
    say: (text: string): void => void (note.textContent = text),
    /** Once the world is loaded. */
    ready(): void {
      note.textContent = "";
      go.disabled = restore.disabled = false;
      on.choose(vehicle, location);
    },
  };
}

export function driveCards(ui: HTMLElement, on: {
  menu(): void;
  recover(): void;
  restart(): void;
  lights(): void;
  gearbox(mode: Powertrain["mode"]): void;
}) {
  const root = element(ui, "div", "cards");
  const { body } = card(element(root, "div", "dash"), "", "Drive");
  const row = readouts(body);
  const lines = {
    speed: row("Speed"), gear: row("Gear"), rpm: row("Engine"), fuel: row("Fuel"), under: row("Under you"), state: row("State"),
  };
  const gearbox = choiceRow<Powertrain["mode"]>(body, "Gearbox", [{ id: "auto", name: "Automatic" }, { id: "manual", name: "Manual" }], on.gearbox);
  const actions = element(body, "div", "actions");
  button(actions, "Recover", on.recover);
  button(actions, "Back to start", on.restart);
  button(actions, "Lights", on.lights);
  button(actions, "Vehicle and place", on.menu);

  const help = fold(element(root, "div", "keys"), "Keys");
  const list = element(help, "ul");
  for (const [key, what] of KEYS) {
    const item = element(list, "li");
    element(item, "kbd", "", key);
    item.append(` ${what}`);
  }
  (help.parentElement as HTMLDetailsElement).open = false;

  return { ...lines, root, mode: gearbox.set };
}
