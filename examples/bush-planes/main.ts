/**
 * The game. The engine's page runs first and leaves `window.broland`; this loads
 * the game's world into it, lets the kit fly a plane, draws the plane and the
 * airfields, and keeps score.
 */
import type { Vec3 } from "../../src/contracts.ts";
import type { Broland } from "../shared/broland.ts";
import { editing } from "../shared/editing.ts";
import { loadGlb, painter, type Model, type Part } from "../shared/model.ts";
import { discs, type Disc } from "../shared/spin.ts";
import airfieldList from "./airfields.json";
import { along, WORLD_NAME, type Airfield } from "./airfields-shared.ts";
import { Camera, VIEWS } from "./camera.ts";
import { cockpits, type Cockpit } from "./cockpit.ts";
import { mount, type Controls, type PlaneId, type PlaneState, type Pose } from "./flight.ts";
import { describe, flightCards, startCard, suits } from "./hud.ts";
import { Markers } from "./markers.ts";

const AIRFIELDS = airfieldList as Airfield[];
const R = 6_360_000;
const DEG = Math.PI / 180;
const clamp = (x: number, low: number, high: number): number => Math.min(high, Math.max(low, x));
const degrees = (radians: number): string => `${String(Math.round((radians / DEG + 360) % 360) % 360).padStart(3, "0")}°`;
const kilometres = (m: number): string => (m < 1000 ? `${m.toFixed(0)} m` : `${(m / 1000).toFixed(1)} km`);
const duration = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
/** The keys of the game, which the engine's own shortcuts must not see. */
const KEYS = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "KeyW", "KeyS", "KeyA", "KeyD", "KeyB", "KeyG", "KeyC", "KeyR"];

/** Distance and compass bearing from a point of the surface to another. */
function course(from: Vec3, to: Vec3): [number, number] {
  const length = Math.hypot(...from), up = from.map((c) => c / length);
  const flat = Math.hypot(up[0], up[1]);
  const east = [-up[1] / flat, up[0] / flat, 0];
  const north = [-up[2] * up[0] / flat, -up[2] * up[1] / flat, flat];
  const d = to.map((c, i) => c - up[i]);
  const e = d[0] * east[0] + d[1] * east[1], n = d[0] * north[0] + d[1] * north[1] + d[2] * north[2];
  return [R * Math.hypot(...d), Math.atan2(e, n)];
}

async function start(broland: Broland): Promise<void> {
  const { sim, scene } = broland;
  const ui = document.querySelector<HTMLElement>("#ui")!;
  const canvas = document.querySelector<HTMLCanvasElement>("#view")!;
  const paint = painter(scene);
  const disc = discs(scene);
  /** The propeller's disc, and how far it has taken over from the blades. */
  let spun: Disc | null = null, spin = 0;
  const parts = new Map<PlaneId, Part[]>();
  const cockpit = cockpits(scene);
  const camera = new Camera(sim);
  const markers = new Markers(sim, scene, AIRFIELDS);

  let id: PlaneId = "kestrel";
  /** Where "start over" goes: the runway last chosen or landed on. */
  let home = AIRFIELDS[0];
  let goal: Airfield | null = null;
  let plane: ReturnType<typeof mount> | null = null;
  let model: Model | null = null;
  let seat: Cockpit | null = null;
  let pose: Pose | null = null;
  let flying = false;
  /** Gentle descent with the engine managed, until the nose is moved by hand or the plane is at rest. */
  let gliding = false;
  /** Seconds since takeoff, 0 on the ground; the sink of the last moment in the air and at touchdown. */
  let airborne = 0, sink = 0, touchdown = 0;
  let message = "";
  let last = performance.now();
  const propeller = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  // Before the plane's own step listener: the editor gets the camera and the game stands still.
  const edit = editing(broland, {
    subject: () => pose?.position ?? (along(home, 0).map((c) => c * R) as unknown as Vec3),
    opened: () => held.clear(),
  });

  const menu = startCard(ui, AIRFIELDS, {
    choose: (chosen, field) => void choose(chosen, field),
    fly() {
      flying = true;
      cards.root.hidden = false;
    },
    restore: () => void load(),
  });
  const cards = flightCards(ui, {
    menu() {
      flying = false;
      menu.root.hidden = false;
      cards.root.hidden = true;
    },
    goal: (name) => void (goal = AIRFIELDS.find((f) => f.name === name) ?? null),
  }, AIRFIELDS);
  cards.root.hidden = true;

  function startOver(): void {
    plane?.restart(home);
    airborne = sink = 0;
    gliding = false;
    message = "";
    camera.jump();
  }

  async function choose(chosen: PlaneId, field: Airfield): Promise<void> {
    id = chosen;
    home = field;
    let meshes = parts.get(chosen);
    // The panel is not painted like the rest: the cockpit draws it, with its gauges.
    if (!meshes) parts.set(chosen, (meshes = (await loadGlb(`${chosen}.glb`)).filter((part) => part.name !== "InstrumentPanel")));
    const loaded = await cockpit(chosen);
    if (chosen !== id || field !== home) return;
    plane?.close();
    model = paint(meshes);
    model.ridesCamera = true;
    spun = disc(meshes.find((part) => part.name === "Propeller")!, "z", 2);
    seat = loaded;
    camera.eye = loaded.eye;
    pose = null;
    plane = mount(sim, id, home, { away: () => edit.away, controls, render });
    startOver();
  }

  /** Puts the game's world in place of the one in the browser. */
  async function load(): Promise<void> {
    menu.say("Loading the airfields…");
    await broland.world!.load(await (await fetch("airfields.planet")).blob());
    menu.say("");
    startOver();
  }

  // Input
  const held = new Set<string>();
  const axis = (more: string[], less: string[]): number =>
    Number(more.some((k) => held.has(k))) - Number(less.some((k) => held.has(k)));
  // Ahead of the engine's listeners. The editor gets every key.
  window.addEventListener("keydown", (event) => {
    if (edit.away || !flying || event.ctrlKey || event.metaKey || event.altKey || !KEYS.includes(event.code)) return;
    event.preventDefault();
    event.stopPropagation();
    held.add(event.code);
    if (event.repeat) return;
    if (event.code === "KeyC") camera.next();
    else if (event.code === "KeyR") startOver();
    else if (event.code === "KeyG") gliding = !gliding;
  }, true);
  window.addEventListener("keyup", (event) => held.delete(event.code));
  window.addEventListener("blur", () => held.clear());
  canvas.addEventListener("pointermove", (event) => {
    if (edit.away || !(event.buttons & 1)) return;
    camera.drag(event.movementX, event.movementY);
  });
  // A click would make the engine capture the mouse, which the game has no use for.
  window.addEventListener("click", (event) => {
    if (event.target === canvas && !broland.editing) event.stopPropagation();
  }, true);

  function controls(state: PlaneState): Controls {
    const input = {
      bank: axis(["ArrowRight", "KeyD"], ["ArrowLeft", "KeyA"]),
      pitch: axis(["ArrowDown"], ["ArrowUp"]),
      throttle: axis(["KeyW"], ["KeyS"]),
      brake: Number(held.has("KeyB")),
    };
    if (input.pitch) gliding = false;
    if (!gliding) return input;
    // The kit's pitch asks for a vertical speed of ten times its value, m/s.
    const low = pose !== null && above(pose) < 8;
    // Once it has touched, the engine stays idle through any bounce.
    const idle = state.contact || (airborne > 0 && touchdown > 0) || (pose !== null && down(pose));
    return { ...input, pitch: low ? -0.07 : -0.2, throttle: idle ? -1 : clamp((27 - state.v) * 0.3, -1, 1) };
  }

  /** Metres from the lowest point of the gear to the ground or water below the plane. */
  function above({ state, samples }: Pose): number {
    const gear = -Math.min(...state.p.points.map((p) => p.fru[2]));
    return state.h - (samples[0].water?.height ?? samples[0].ground) - gear;
  }

  /** Where the plane is, as a unit direction. */
  const direction = (position: Vec3): Vec3 => position.map((c) => c / Math.hypot(...position)) as unknown as Vec3;

  /** The airfield on whose runway or water lane a place lies. */
  function fieldAt(place: Vec3): Airfield | null {
    for (const field of AIRFIELDS) {
      const [distance, bearing] = course(along(field, 0), place);
      const angle = bearing - field.heading * DEG;
      if (Math.abs(distance * Math.cos(angle)) < field.length / 2 + 20 && Math.abs(distance * Math.sin(angle)) < field.width / 2 + 25) return field;
    }
    return null;
  }

  /** On the ground or water: the kit's `contact` flickers while rolling over uneven ground. */
  const down = (now: Pose): boolean => now.state.contact || above(now) < 0.3;

  function score(now: Pose): void {
    const { position, state, samples, step } = now;
    if (state.crashed) {
      message = `Crashed: ${state.status.toLowerCase()}. Press R to start over.`;
      return;
    }
    // A flight begins well clear of the ground, so that a hop does not count.
    if (!airborne) {
      if (above(now) < 3) return;
      message = "";
      touchdown = 0;
    }
    airborne += step.dt;
    if (!down(now)) {
      sink = -state.vz;
      return;
    }
    if (sink > 0) {
      touchdown = sink;
      sink = 0;
      const { kind } = samples[0].surface;
      const snowy = kind === "snow" || kind === "ice";
      if (id === "lynx" && !snowy) message = `Wrong surface: skis on ${kind}, not snow.`;
      else if (id === "kestrel" && snowy) message = `Wrong surface: tires on ${kind}.`;
    }
    if (state.v > 0.5) return;
    gliding = false;
    const field = fieldAt(direction(position));
    const soft = touchdown < 0.8 ? "very gentle" : touchdown < 1.8 ? "gentle" : "firm";
    const how = `${duration(airborne)}, ${soft} touchdown at ${touchdown.toFixed(1)} m/s`;
    if (!field) message = `Down and stopped off the airfields after ${how}.`;
    else {
      const wrong = message.startsWith("Wrong") ? ` ${message}` : "";
      message = `${field === home ? "Back at" : "Hop delivered to"} ${field.name}: ${how}.${wrong}`;
      // Start over puts the plane where it started, not here, if this is no place for it.
      if (suits(id, field)) home = field;
      if (field === goal) {
        goal = null;
        cards.goal("");
      }
    }
    airborne = 0;
  }

  function hud(now: Pose): void {
    const { state, samples, position } = now;
    const here = direction(position);
    cards.pilot(VIEWS[camera.view] === "Pilot");
    cards.speed(`${(state.v * 3.6).toFixed(0)} km/h`);
    cards.height(`${Math.max(0, above(now)).toFixed(0)} m`);
    cards.vertical(`${state.vz > 0.05 ? "+" : ""}${state.vz.toFixed(1)} m/s`);
    cards.heading(degrees(state.yaw));
    cards.power(`${(state.power * 100).toFixed(0)}%`);
    const [e, n] = state.wind;
    cards.wind(`${Math.hypot(e, n).toFixed(0)} m/s from ${degrees(Math.atan2(-e, -n))}`);
    cards.under(samples[0].surface.kind);
    const status = now.step.paused ? "Paused" : state.crashed ? "Crashed: R" : down(now) ? (state.v < 0.5 ? "Landed" : "Rolling") : state.status;
    cards.state(`${status} · ${gliding ? "gliding" : VIEWS[camera.view]}`);
    cards.time(duration(airborne));
    cards.say(message);
    const fields = AIRFIELDS.filter((f) => suits(id, f)).map((field) => ({ field, to: course(here, along(field, 0)) })).sort((a, b) => a.to[0] - b.to[0]);
    const text = ([distance, bearing]: [number, number]): string => `${kilometres(distance)} ${degrees(bearing)}`;
    cards.airfields(fields.slice(0, 4).map(({ field, to }) => [field.name, text(to)]));
    cards.target(goal ? `${text(course(here, along(goal, 0)))}, ${describe(goal).split(", ")[1]}` : "–");
  }

  function render(now: Pose): void {
    const time = performance.now();
    const elapsed = Math.min((time - last) / 1000, 0.1);
    last = time;
    pose = now;
    // Turns about the model's z.
    const c = Math.cos(now.state.prop), s = Math.sin(now.state.prop);
    propeller.set([c, s, 0, 0, -s, c]);
    model?.move("Propeller", propeller);
    // As fast as the kit turns it, radians a second.
    spin = clamp((8 + 30 * now.state.power - 10) / 12, 0, 1);
    model?.hidden[spin > 0.5 ? "add" : "delete"]("Propeller");
    score(now);
    camera.follow(now, elapsed);
    hud(now);
  }

  let drawn = performance.now();
  scene.add((pass, view) => {
    // Markers follow the camera, the editor's too.
    const time = performance.now();
    markers.update(view.surfacePos, Math.min((time - drawn) / 1000, 0.1));
    drawn = time;
    if (!pose || !model) return;
    const axes = [pose.right, pose.up, pose.forward.map((c) => -c)];
    model.draw(pass, view, pose.position, axes);
    seat?.draw(pass, view, pose.position, axes, pose.state, VIEWS[camera.view] === "Pilot");
  }, {
    transparent(pass, view) {
      if (pose) spun?.draw(pass, view, pose.position, [pose.right, pose.up, pose.forward.map((c) => -c)], propeller, spin);
    },
  });

  // The engine says when the saved world is in; load the game's only if it is another.
  menu.say("Waiting for the world…");
  while (!broland.world) await new Promise((done) => setTimeout(done, 100));
  if (broland.world.name !== WORLD_NAME) await load();
  menu.ready();
}

/** The engine sets `window.broland` once it has a graphics device. */
function wait(): void {
  if (window.broland) void start(window.broland);
  else requestAnimationFrame(wait);
}
wait();
