/**
 * The game. The engine's page runs first and leaves `window.broland`; this loads
 * the game's world into it, drives a vehicle over it and draws it.
 */
import type { Broland } from "../shared/broland.ts";
import { editing } from "../shared/editing.ts";
import { loadGlb, painter, type Model, type Part } from "../shared/model.ts";
import { Camera } from "./camera.ts";
import { FLEET, type Spec, type Vec3 } from "./fleet.ts";
import { driveCards, startCard } from "./hud.ts";
import { LOCATIONS, WORLD_NAME, type Location } from "./locations.ts";
import { heading, place, placed, rolledOver, speed, step, type Vehicle, type World } from "./physics.ts";
import { pose } from "./pose.ts";
import { shiftBy } from "./powertrain.ts";

const DEG = Math.PI / 180;
/** The keys of the game, which the engine's own shortcuts must not see. */
const KEYS = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "KeyW", "KeyS", "KeyA", "KeyD", "KeyQ", "KeyE", "KeyL", "KeyC", "KeyR", "Space"];

async function start(broland: Broland): Promise<void> {
  const { sim, scene } = broland;
  const ui = document.querySelector<HTMLElement>("#ui")!;
  const canvas = document.querySelector<HTMLCanvasElement>("#view")!;
  const paint = painter(scene);
  const models = new Map<string, { parts: Part[]; model: Model }>();
  const camera = new Camera(sim);
  const world: World = {
    probe: sim.probe(),
    trees: (at, radius) => sim.trees(at, radius),
    rails: (at, radius) => sim.rails(at, radius),
    borders: (at, radius) => sim.collision.borders(at, radius),
    buildings: (at, radius) => sim.collision.buildings(at, radius),
    press: (from, to, width, load) => sim.press(from, to, width, load),
  };

  let spec: Spec = FLEET[0];
  let home: Location = LOCATIONS[0];
  let vehicle: Vehicle | null = null;
  let shown: { parts: Part[]; model: Model } | null = null;
  let driving = false;
  let lights = false;
  const held = new Set<string>();

  const edit = editing(broland, {
    subject: () => vehicle?.position ?? sim.frame({ lat: home.lat, lon: home.lon }).origin as Vec3,
    opened: () => held.clear(),
  });

  const menu = startCard(ui, LOCATIONS, {
    choose: (chosen, location) => void choose(chosen, location),
    drive() {
      driving = true;
      cards.root.hidden = false;
    },
    restore: () => void load(),
  });
  const cards = driveCards(ui, {
    menu() {
      driving = false;
      held.clear();
      menu.root.hidden = false;
      cards.root.hidden = true;
    },
    recover,
    restart,
    lights: () => void (lights = !lights),
    gearbox(mode) {
      if (vehicle) vehicle.powertrain.mode = mode;
    },
  });
  cards.root.hidden = true;
  cards.mode("auto");
  /** Upright again where it is, with the fuel and gearbox it has. */
  function recover(): void {
    if (!vehicle) return;
    vehicle = place(spec, world, vehicle.position, heading(vehicle), vehicle.powertrain);
    camera.jump();
  }

  /** At the chosen place, with a full tank. */
  function restart(): void {
    const at = sim.frame({ lat: home.lat, lon: home.lon }).origin as Vec3;
    const mode = vehicle?.powertrain.mode;
    vehicle = place(spec, world, at, home.heading * DEG);
    if (mode) vehicle.powertrain.mode = mode;
    camera.jump();
  }

  async function choose(chosen: Spec, location: Location): Promise<void> {
    spec = chosen;
    home = location;
    let next = models.get(chosen.id);
    if (!next) {
      const parts = await loadGlb(`${chosen.id}.glb`, ["lamp", "stopLens"]);
      next = { parts, model: paint(parts) };
      next.model.ridesCamera = true;
      models.set(chosen.id, next);
    }
    if (chosen !== spec || location !== home) return;
    shown = next;
    vehicle = null;
    restart();
  }

  /** Puts the game's world in place of the one in the browser. */
  async function load(): Promise<void> {
    menu.say("Loading the backcountry…");
    await broland.world!.load(await (await fetch("world.planet")).blob());
    menu.say("");
    restart();
  }

  // Input
  const axis = (more: string[], less: string[]): number =>
    Number(more.some((k) => held.has(k))) - Number(less.some((k) => held.has(k)));
  // Ahead of the engine's listeners. The editor gets every key.
  window.addEventListener("keydown", (event) => {
    if (edit.away || !driving || event.ctrlKey || event.metaKey || event.altKey || !KEYS.includes(event.code)) return;
    event.preventDefault();
    event.stopPropagation();
    held.add(event.code);
    if (event.repeat || !vehicle) return;
    if (event.code === "KeyC") camera.next();
    else if (event.code === "KeyR") recover();
    else if (event.code === "KeyL") lights = !lights;
    else if (event.code === "KeyQ" || event.code === "KeyE") {
      shiftBy(spec, vehicle.powertrain, event.code === "KeyE" ? 1 : -1, speed(vehicle));
      cards.mode(vehicle.powertrain.mode);
    }
  }, true);
  window.addEventListener("keyup", (event) => held.delete(event.code));
  window.addEventListener("blur", () => held.clear());
  canvas.addEventListener("pointermove", (event) => {
    if (!edit.away && event.buttons & 1) camera.drag(event.movementX, event.movementY);
  });
  camera.zoom.listen(canvas, () => !edit.away);
  // A click would make the engine capture the mouse, which the game has no use for.
  window.addEventListener("click", (event) => {
    if (event.target === canvas && !broland.editing) event.stopPropagation();
  }, true);

  function hud(v: Vehicle, paused: boolean): void {
    const { mode, gear, rpm, fuelL } = v.powertrain;
    const name = gear === -1 ? "R" : gear === 0 ? "N" : String(gear);
    cards.speed(`${Math.abs(speed(v) * 3.6).toFixed(0)} km/h`);
    cards.gear(mode === "auto" && gear > 0 ? `A${name}` : name);
    cards.rpm(`${rpm.toFixed(0)} rpm`);
    cards.fuel(`${fuelL.toFixed(1)} L of ${v.spec.tankL}`);
    cards.under(v.surface);
    cards.state(
      paused ? "Paused"
        : rolledOver(v) ? "Rolled over"
        : v.flooded ? "Flooded"
        : fuelL <= 0 ? "Empty tank"
        : v.blow.age < 2 ? `${v.blow.from}, ${(v.blow.speed * 3.6).toFixed(0)} km/h`
        : "Driving",
    );
  }

  sim.onStep((frame) => {
    if (!vehicle || !shown || edit.away) return;
    // After a jump of the clock or the camera the ground may be another: settle on it again.
    if (frame.jumped && driving) recover();
    step(vehicle, world, {
      power: driving ? axis(["KeyW", "ArrowUp"], ["KeyS", "ArrowDown"]) : 0,
      steer: driving ? axis(["KeyD", "ArrowRight"], ["KeyA", "ArrowLeft"]) : 0,
      brake: !driving || held.has("Space"),
    }, frame.dt);
    pose(shown.model, shown.parts, vehicle, lights);
    camera.follow(vehicle, frame.dt);
    hud(vehicle, frame.paused);
  });

  scene.add((pass, view) => {
    if (!vehicle || !shown) return;
    shown.model.draw(pass, view, placed(vehicle, [0, 0, 0]), [vehicle.right, vehicle.up, vehicle.back]);
  });

  // The engine says when the saved world is in; load the game's only if it is another.
  menu.say("Waiting for the world…");
  while (!broland.world) {
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, 100);
    await promise;
  }
  if (broland.world.name !== WORLD_NAME) await load();
  menu.ready();
}

/** The engine sets `window.broland` once it has a graphics device. */
function wait(): void {
  if (window.broland) void start(window.broland);
  else requestAnimationFrame(wait);
}
wait();
