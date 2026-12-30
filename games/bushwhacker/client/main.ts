/**
 * The game. The engine's page runs first and leaves `window.broland`; this loads
 * the game's world into it, lets the kit fly a plane, draws the plane and the
 * airfields, and keeps score.
 */
import type { Vec3 } from "../../../src/contracts.ts";
import type { Driven, Sky } from "../../../src/world/index.ts";
import type { Broland } from "../../../examples/shared/broland.ts";
import { loadGlb, painter, type Model } from "../../../examples/shared/model.ts";
import { discs, type Disc } from "../../../examples/shared/spin.ts";
import airfieldList from "./airfields.json";
import { along, WORLD_NAME, type Airfield } from "./airfields-shared.ts";
import { Camera, VIEWS } from "./camera.ts";
import { cockpits, type Cockpit } from "./cockpit.ts";
import { isBush, modelFile, mount, onWater, otherGear, threshold, type Controls, type Flight, type Gear, type Place, type PlaneId, type PlaneState, type Pose } from "./flight.ts";
import { Floats } from "./floats.ts";
import { goalMark } from "./goal.ts";
import { flightTabs, keysCard, suits } from "./hud.ts";
import { lobby } from "./lobby.ts";
import { Markers } from "./markers.ts";
import { otherPlanes } from "./others.ts";
import { fitted, flip, Pilot, switches, type Channel } from "./pilot.ts";
import { rig, type Rig } from "./rig.ts";
import { settingsPanel } from "./settings.ts";

const AIRFIELDS = airfieldList as Airfield[];
const DEG = Math.PI / 180;
const clamp = (x: number, low: number, high: number): number => Math.min(high, Math.max(low, x));
const degrees = (radians: number): string => `${String(Math.round((radians / DEG + 360) % 360) % 360).padStart(3, "0")}°`;
const kilometres = (m: number): string => (m < 1000 ? `${m.toFixed(0)} m` : `${(m / 1000).toFixed(1)} km`);
const duration = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
/** The keys of the game, which the engine's own shortcuts must not see. */
const KEYS = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "KeyW", "KeyS", "KeyA", "KeyD", "KeyQ", "KeyE", "KeyF", "KeyT", "KeyY", "KeyU", "KeyI", "KeyL", "KeyN", "KeyB", "KeyX", "KeyC", "KeyR", "KeyG", "KeyK", "KeyO", "KeyP", "KeyZ", "Digit1", "Digit2", "Digit3", "Digit4"];
/** The keys that work one switch. */
const SWITCHED: Record<string, Channel> = { KeyG: "gear", KeyK: "skisDown", KeyO: "rampOpen", KeyP: "spoilersArmed", KeyZ: "autoThrottle", KeyI: "ignition" };
/** The keys that turn a trim while held. */
const TRIMS = [["KeyT", "trim"], ["KeyY", "rollTrim"], ["KeyU", "rudderTrim"]] as const;
/** Where the browser keeps whether the game helps to fly. */
const ASSIST = "bush-planes-assist";
/** Of the flaps, a press of the key. */
const NOTCH = 0.25;
/** Of the elevator, what a key gives the jet and the transports. */
const HEAVY_PITCH = 0.35;

/** Distance and compass bearing from a point of the surface to another, on a planet of `radius`. */
function course(radius: number, from: Vec3, to: Vec3): [number, number] {
  const length = Math.hypot(...from), up = from.map((c) => c / length);
  const flat = Math.hypot(up[0], up[1]);
  const east = [-up[1] / flat, up[0] / flat, 0];
  const north = [-up[2] * up[0] / flat, -up[2] * up[1] / flat, flat];
  const d = to.map((c, i) => c - up[i]);
  const e = d[0] * east[0] + d[1] * east[1], n = d[0] * north[0] + d[1] * north[1] + d[2] * north[2];
  return [radius * Math.hypot(...d), Math.atan2(e, n)];
}

async function start(broland: Broland): Promise<void> {
  const { sim, scene } = broland;
  const R = sim.body.radius;
  const ui = document.querySelector<HTMLElement>("#ui")!;
  const canvas = document.querySelector<HTMLCanvasElement>("#view")!;
  const paint = painter(scene);
  const disc = discs(scene);
  const cockpit = cockpits(scene);
  /** A plane's model, its cockpit and the discs of its propellers, each with how far it has taken over from the blades. */
  interface Look { model: Model; seat: Cockpit; spinners: { name: string; engine: number; disc: Disc; fade: number }[] }
  const looks = new Map<string, Promise<Look>>();
  const camera = new Camera(sim);
  const floats = new Floats(sim);
  const markers = new Markers(sim, scene, AIRFIELDS);
  const others = otherPlanes(scene, ui, R);

  let id: PlaneId = "kestrel";
  /** Where "start over" goes: the runway last chosen or landed on. */
  let home = AIRFIELDS[0];
  let goal: Airfield | null = null;
  let plane: Flight | null = null;
  let look: Look | null = null;
  let pose: Pose | null = null;
  let pilot = new Pilot();
  const set = switches();
  let assist = localStorage.getItem(ASSIST) !== "off";
  let animate: Rig | null = null;
  let flying = false;
  /** Whether there was a flight yet: before it the other players are told of no position. */
  let flown = false;
  /** Whether "start over" puts the plane in the air, and whether it has not been flown since it was chosen. */
  let inAir = false, fresh = true;
  /** Counts the choices, so that a model that loads late is not put over a newer one. */
  let choosing = 0;
  /** The gentle descent, until the nose is moved by hand or the plane is at rest. */
  let descending = false;
  /** Seconds since takeoff, 0 on the ground; the sink of the last moment in the air and at touchdown. */
  let airborne = 0, sink = 0, touchdown = 0;
  let message = "";
  let last = performance.now();
  const probe = sim.probe();
  /** The sky the lobby has asked for: the relay's, a solo flight's choice, or null for the world's own. */
  let shown: Sky | Driven | null = null;
  const apply = async (): Promise<void> => {
    if (typeof shown === "function") await broland.world?.drive(shown);
    else await broland.world?.sky(shown);
  };
  const menu = lobby(ui, AIRFIELDS, {
    choose: (chosen, field, air) => void choose(chosen, field, air),
    sky(sky) {
      if (sky === shown) return;
      shown = sky;
      void apply();
    },
    fly() {
      flying = flown = true;
      // A plane in the air has flown on by itself under the card.
      if (fresh) startOver();
      fresh = false;
    },
    restore: () => void restore(),
    lost: (reason) => void (message = `${reason} You are flying alone.`),
    place(field) {
      const up = along(R, field, 0);
      const [sample] = probe.sample([up.map((c) => c * R) as unknown as [number, number, number]]);
      const height = R + Math.max(sample.ground, sample.water?.height ?? -Infinity);
      return up.map((c) => c * height) as unknown as Vec3;
    },
  });
  const cards = flightTabs(ui, {
    menu() {
      flying = false;
      menu.open();
    },
    goal: (name) => void (goal = AIRFIELDS.find((f) => f.name === name) ?? null),
    gear: changeGear,
    assist(on) {
      assist = on;
      localStorage.setItem(ASSIST, on ? "on" : "off");
    },
    taxi: (on) => void (set.taxi = set.landing = on),
    nav: (on) => void (set.nav = set.strobe = on),
  }, AIRFIELDS);
  keysCard(ui);
  const destination = goalMark(sim, ui);
  const settings = settingsPanel(ui, broland, () => held.clear());

  /** Puts the plane at a place, in place of the one that was flying. */
  function put(place: Place, air: boolean): void {
    plane?.close();
    floats.close();
    pose = animate = null;
    pilot = new Pilot();
    airborne = sink = touchdown = 0;
    descending = false;
    message = "";
    plane = mount(sim, id, place, air, { away: () => settings.open, controls, render });
    // The kit starts with the skis down.
    plane.state.skisDown = set.skisDown;
    plane.state.skiLift = set.skisDown ? 0 : 0.38;
    camera.jump();
  }

  function startOver(): void {
    if (!look) return;
    const { nav, strobe, taxi, landing } = set;
    // Nothing holds the jet or a transport on a slope, so it stands with its parking brake on.
    // They also stand with takeoff flaps: without, the Torrens need longer runways than these.
    Object.assign(set, switches(), { nav, strobe, taxi, landing, gear: !inAir, brake: !inAir && !isBush(id), skisDown: home.surface === "snow" });
    if (!inAir && !isBush(id)) set.flaps = 0.5;
    put(threshold(R, home), inAir);
  }

  function load(chosen: PlaneId): Promise<Look> {
    const file = modelFile(chosen);
    let loading = looks.get(file);
    if (!loading) {
      looks.set(file, (loading = (async () => {
        // The panel is not painted like the rest: the cockpit draws it, with its gauges.
        const [meshes, seat] = await Promise.all([loadGlb(`${file}.glb`), cockpit(chosen)]);
        const model = paint(meshes.filter((part) => part.name !== "InstrumentPanel"));
        model.ridesCamera = true;
        const blades = chosen === "torren" ? 6 : chosen === "torrenpolar" ? 8 : 2;
        const spinners = meshes.filter((part) => /^Prop(eller|\d)$/.test(part.name))
          // -1 is the bush plane's one propeller.
          .map((part) => ({ name: part.name, engine: part.name === "Propeller" ? -1 : Number(part.name.slice(4)) - 1, disc: disc(part, "z", blades), fade: 0 }));
        return { model, seat, spinners };
      })()));
    }
    return loading;
  }

  /** Shows the gear the bush plane is on, and no other. */
  function dress({ model }: Look): void {
    model.hidden.clear();
    if (isBush(id)) for (const name of otherGear(id)) model.hidden.add(name);
  }

  async function choose(chosen: PlaneId, field: Airfield, air: boolean): Promise<void> {
    const turn = ++choosing;
    const loaded = await load(chosen);
    if (turn !== choosing) return;
    id = chosen;
    home = field;
    inAir = air;
    fresh = true;
    look = loaded;
    dress(look);
    camera.fit(look.seat);
    startOver();
  }

  /** Puts the bush plane on other gear where it stands, on an airfield. */
  function changeGear(gear: Gear): void {
    const field = pose && fieldAt(direction(pose.position));
    if (!pose || !field || !still(pose) || !suits(gear, field)) return;
    const { position, state } = pose;
    const point = direction(position).map((c) => c * R) as unknown as Vec3;
    id = gear;
    home = field;
    set.skisDown = field.surface === "snow";
    dress(look!);
    put({ point, heading: state.yaw, water: onWater(field) }, false);
    plane!.setFuel(state.fuelL);
    menu.show(gear, field);
  }

  /** A click on a switch, or its key. */
  function work(channel: Channel, reverse = false): void {
    if (plane) message = flip(set, channel, reverse, plane.state);
  }

  /** Puts the game's world in place of the one in the browser. */
  async function restore(): Promise<void> {
    menu.say("Loading the airfields…");
    await broland.world!.load(await (await fetch("airfields.planet")).blob());
    // The world's own sky came with it.
    if (shown) await apply();
    menu.say("");
    startOver();
  }

  // Input
  const held = new Set<string>();
  /** Which way a trim key turns: up or right, or the other way with Shift. */
  let trimming = 1;
  const axis = (more: string[], less: string[]): number =>
    Number(more.some((k) => held.has(k))) - Number(less.some((k) => held.has(k)));
  // Ahead of the engine's listeners.
  window.addEventListener("keydown", (event) => {
    // The lobby gets its keys from the browser; the engine gets none.
    if (!menu.root.hidden) return event.stopPropagation();
    // H hides the settings with the rest, so it closes them and goes on to the engine.
    if (event.code === "KeyH" || event.code === "Escape") return settings.close();
    // Under the settings, the keys work their controls and nothing else.
    if (settings.open) return event.stopPropagation();
    // The tabs have the arrows while one has focus.
    if ((event.target as Element).closest?.('[role="tablist"]') && !event.code.startsWith("Key")) return;
    if (!flying || event.ctrlKey || event.metaKey || event.altKey || !KEYS.includes(event.code)) return;
    event.preventDefault();
    event.stopPropagation();
    held.add(event.code);
    if (TRIMS.some(([code]) => code === event.code)) trimming = event.shiftKey ? -1 : 1;
    if (event.repeat) return;
    if (event.code === "KeyB") set.brake = false;
    if (event.code === "KeyC") camera.next();
    else if (event.code === "KeyR") startOver();
    else if (event.code === "KeyX") descending = isBush(id) && !descending;
    else if (event.code === "KeyF") set.flaps = clamp(set.flaps + (event.shiftKey ? -NOTCH : NOTCH), 0, 1);
    else if (event.code === "KeyL") set.taxi = set.landing = !set.landing;
    else if (event.code === "KeyN") set.nav = set.strobe = !set.nav;
    else if (event.code.startsWith("Digit") && plane) {
      // Of the jet's two engines, 1 and 2; of a transport's four, 1 to 4.
      const n = Number(event.code.slice(5));
      if (plane.state.p.physics.transport) work(`ignition${n}` as Channel);
      else if (n <= 2) work(n === 1 ? "ignitionL" : "ignitionR");
    } else if (event.code in SWITCHED) work(SWITCHED[event.code]);
  }, true);
  window.addEventListener("keyup", (event) => held.delete(event.code));
  window.addEventListener("blur", () => held.clear());
  /** Whether the held button went down on a switch, so that it turns no view. */
  let pressed = false;
  canvas.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    const channel = flying && VIEWS[camera.view] === "Pilot"
      ? look?.seat.pick(event.offsetX, event.offsetY, canvas.clientWidth, canvas.clientHeight)
      : null;
    pressed = !!channel;
    if (channel) work(channel, event.shiftKey);
  });
  canvas.addEventListener("pointermove", (event) => {
    if (pressed || !(event.buttons & 1)) return;
    camera.drag(event.movementX, event.movementY);
  });
  camera.zoom.listen(canvas, () => true);
  // A click would make the engine capture the mouse, which the game has no use for.
  window.addEventListener("click", (event) => {
    if (event.target === canvas) event.stopPropagation();
  }, true);

  function controls(state: PlaneState): Controls {
    const keys = {
      roll: axis(["ArrowRight", "KeyD"], ["ArrowLeft", "KeyA"]),
      pitch: axis(["ArrowDown"], ["ArrowUp"]),
      yaw: axis(["KeyE"], ["KeyQ"]),
      throttle: axis(["KeyW"], ["KeyS"]),
      brake: held.has("KeyB"),
    };
    if (keys.pitch) descending = false;
    // A key is the whole elevator, which puts the tail of the jet or a transport into the ground, or stalls it.
    if (!isBush(id)) keys.pitch *= HEAVY_PITCH;
    // Once the descent has touched, it stays down through any bounce.
    const landed = state.contact || (descending && touchdown > 0 && pose !== null && above(pose) < 3) || (pose !== null && down(pose));
    // Only the bush plane is helped: the others get the keys as they are.
    const flown = pilot.fly(state, keys, { flaps: set.flaps, trim: set.trim, ignition: set.ignition, assist: assist && isBush(id) }, pose ? above(pose) : 0, pose ? slope(pose) : 0, landed, descending);
    const { rollTrim, rudderTrim, ignitionL, ignitionR, ignition1, ignition2, ignition3, ignition4, skisDown, rampOpen, autoThrottle, targetMps } = set;
    return Object.assign(flown, {
      brake: flown.brake || set.brake,
      rollTrim, rudderTrim, ignitionL, ignitionR, ignition1, ignition2, ignition3, ignition4, skisDown, rampOpen, autoThrottle, targetMps,
      gearDown: set.gear,
      spoilers: set.spoilersArmed,
    });
  }

  /** Metres from the lowest point of the gear to the ground or water below the plane. */
  function above({ state, samples }: Pose): number {
    const gear = -Math.min(...state.p.points.map((p) => p.fru[2]));
    return state.h - (samples[0].water?.height ?? samples[0].ground) - gear;
  }

  /** How steeply the ground rises from the tail to the wheels or skis in front, radians. */
  function slope({ state, samples }: Pose): number {
    const gear = state.p.points.map(({ role, fru }, i) => ({ role, ahead: fru[0], ground: samples[i].ground })).filter(({ role }) => role === "wheel" || role === "ski");
    // The floats have water under them.
    if (!gear.length) return 0;
    const tail = gear.reduce((last, point) => (point.ahead < last.ahead ? point : last));
    const front = gear.filter((point) => point !== tail);
    const mean = (key: "ahead" | "ground"): number => front.reduce((sum, point) => sum + point[key], 0) / front.length;
    return Math.atan2(mean("ground") - tail.ground, mean("ahead") - tail.ahead);
  }

  /** Where the plane is, as a unit direction. */
  const direction = (position: Vec3): Vec3 => position.map((c) => c / Math.hypot(...position)) as unknown as Vec3;

  /** The airfield on whose runway or water lane a place lies. */
  function fieldAt(place: Vec3): Airfield | null {
    for (const field of AIRFIELDS) {
      const [distance, bearing] = course(R, along(R, field, 0), place);
      const angle = bearing - field.heading * DEG;
      if (Math.abs(distance * Math.cos(angle)) < field.length / 2 + 20 && Math.abs(distance * Math.sin(angle)) < field.width / 2 + 25) return field;
    }
    return null;
  }

  /** On the ground or water: the kit's `contact` flickers while rolling over uneven ground. */
  const down = (now: Pose): boolean => now.state.contact || above(now) < 0.3;

  /** Over the ground: the airspeed of a plane at rest is the wind. */
  const still = ({ state }: Pose): boolean => Math.hypot(...state.velocity) < 0.5;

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
      const runway = fieldAt(direction(position))?.surface;
      // A snow runway is snow, also where the land under it shows through.
      const snowy = kind === "snow" || kind === "ice" || runway === "snow";
      const skis = id === "lynx" || (!!state.p.physics.skiGear && state.skiLift <= 0.16);
      // An ice strip takes tires and skis alike.
      if (skis && !snowy) message = `Wrong surface: skis on ${kind}, not snow.`;
      else if (!skis && snowy && runway !== "ice" && id !== "osprey") message = `Wrong surface: tires on ${kind}.`;
    }
    if (!still(now)) return;
    descending = false;
    const field = fieldAt(direction(position));
    const soft = touchdown < 0.8 ? "very gentle" : touchdown < 1.8 ? "gentle" : "firm";
    const how = `${duration(airborne)}, ${soft} touchdown at ${touchdown.toFixed(1)} m/s`;
    if (!field) message = `Down and stopped off the airfields after ${how}.`;
    else {
      const wrong = message.startsWith("Wrong") ? ` ${message}` : "";
      message = `${field === home ? "Back at" : "Hop delivered to"} ${field.name}: ${how}.${wrong} Tank filled.`;
      plane?.setFuel(state.p.physics.tankL);
      // Start over puts the plane where it started, not here, if this is no place for it.
      if (suits(id, field)) home = field;
      if (field === goal) {
        goal = null;
        cards.goal("");
      }
    }
    airborne = 0;
  }

  /** When the players were last listed. */
  let listed = 0;

  function hud(now: Pose): void {
    const { state, position } = now;
    const here = direction(position);
    cards.speed((state.v * 3.6).toFixed(0));
    cards.height(Math.max(0, above(now)).toFixed(0));
    cards.vertical(Math.abs(state.vz) < 0.05 ? "0.0" : `${state.vz > 0 ? "+" : ""}${state.vz.toFixed(1)}`);
    cards.heading(degrees(state.yaw));
    const percent = (x: number): string => `${Math.abs(x * 100).toFixed(0)}%`;
    const { jet, transport, skiGear } = state.p.physics;
    const holding = state.autoThrottle ? `, holding ${(set.targetMps * 3.6).toFixed(0)} km/h` : set.autoThrottle ? ", autothrottle armed" : "";
    cards.power(set.ignition ? `${(state.power * 100).toFixed(0)}%${holding}` : "Off");
    cards.fuel(`${state.fuelL.toFixed(0)} of ${state.p.physics.tankL.toFixed(0)} L`);
    cards.flaps(`${(state.stick.flaps * 40).toFixed(0)}°`);
    cards.trim([
      set.trim && `${percent(set.trim)} nose ${set.trim > 0 ? "up" : "down"}`,
      set.rollTrim && `${percent(set.rollTrim)} roll ${set.rollTrim > 0 ? "right" : "left"}`,
      set.rudderTrim && `${percent(set.rudderTrim)} rudder ${set.rudderTrim > 0 ? "right" : "left"}`,
    ].filter(Boolean).join(", ") || "Neutral");
    const engines = transport ? [set.ignition1 && set.ignitionL, set.ignition2 && set.ignitionL, set.ignition3 && set.ignitionR, set.ignition4 && set.ignitionR] : [set.ignitionL, set.ignitionR];
    const stopped = engines.flatMap((on, i) => (on ? [] : [transport ? i + 1 : i ? "right" : "left"]));
    cards.engines(jet || transport ? (stopped.length ? `Off: ${stopped.join(", ")}` : "All on") : null);
    cards.gear(jet || transport ? `${state.gear > 0.99 ? "Down" : state.gear < 0.01 ? "Up" : "Moving"}${skiGear ? (state.skiLift > 0.16 ? ", wheels" : ", skis") : ""}` : null);
    cards.spoilers(fitted("spoilersArmed", state) ? (state.spoilers > 0.05 ? "Out" : set.spoilersArmed ? "Armed" : "Off") : null);
    cards.ramp(fitted("rampOpen", state) ? (state.ramp === 1 ? "Open" : state.door === 0 ? "Closed" : "Moving") : null);
    cards.change(isBush(id) && !state.crashed && still(now) ? id : null, still(now) ? fieldAt(here) : null, menu.link?.disabled);
    const [e, n] = state.wind;
    cards.wind(`${Math.hypot(e, n).toFixed(0)} m/s from ${degrees(Math.atan2(-e, -n))}`);
    const status = now.step.paused ? "Paused" : state.crashed ? "Crashed: R" : down(now) ? (still(now) ? "Landed" : "Rolling") : state.status;
    cards.state(`${status}${set.brake ? ", parking brake" : ""} · ${descending ? "descending" : VIEWS[camera.view]}`);
    cards.say(message);
    const fields = AIRFIELDS.filter((f) => suits(id, f)).map((field) => ({ field, to: course(R, here, along(R, field, 0)) })).sort((a, b) => a.to[0] - b.to[0]);
    cards.airfields(fields.slice(0, 4).map(({ field, to: [distance, bearing] }) => [field.name, kilometres(distance), degrees(bearing)]));
    cards.target(goal ? course(R, here, along(R, goal, 0)).map((x, i) => (i ? degrees(x) : kilometres(x))).join(" ") : "–");
    cards.controls({ assist: isBush(id) ? assist : null, taxi: set.taxi, nav: set.nav, under: now.samples[0].surface.kind, time: duration(airborne) });
    // Listing the players allocates.
    if (performance.now() - listed < 500) return;
    listed = performance.now();
    cards.players(menu.link?.players ?? null, others.nearest(position).map((other) => [other.name, kilometres(other.distance)]));
  }

  function render(now: Pose): void {
    const time = performance.now();
    const elapsed = Math.min((time - last) / 1000, 0.1);
    last = time;
    pose = now;
    if (flown) menu.link?.state(now, set);
    const { model, spinners } = look!;
    animate ??= rig(model, now.state.p);
    animate.step(now.state, set, now.step.dt);
    for (const spinner of spinners) {
      // From an idle on, the blades would seem to stand or turn backwards.
      spinner.fade = clamp(((spinner.engine < 0 ? now.state.rpm : now.state.propRPM[spinner.engine]) - 250) / 300, 0, 1);
      model.hidden[spinner.fade > 0.5 ? "add" : "delete"](spinner.name);
    }
    for (const [code, trim] of TRIMS) if (held.has(code)) set[trim] = clamp(set[trim] + 0.4 * trimming * now.step.dt, -1, 1);
    floats.follow(now);
    score(now);
    camera.follow(now, elapsed);
    hud(now);
  }

  let drawn = performance.now();
  scene.add((pass, view) => {
    const time = performance.now();
    markers.update(view.surfacePos, Math.min((time - drawn) / 1000, 0.1));
    drawn = time;
    others.draw(pass, view, menu.link?.others);
    destination.draw(view, goal);
    // The others are still told where a plane that stands for the settings is.
    if (settings.open && flown && pose) menu.link?.state(pose, set);
    if (!pose || !look) return;
    const axes = [pose.right, pose.up, pose.forward.map((c) => -c)];
    look.model.draw(pass, view, pose.position, axes);
    look.seat.draw(pass, view, pose.position, axes, pose.state, VIEWS[camera.view] === "Pilot");
  }, {
    transparent(pass, view) {
      if (!pose || !look || !animate) return;
      const axes = [pose.right, pose.up, pose.forward.map((c) => -c)];
      for (const { name, disc, fade } of look.spinners) disc.draw(pass, view, pose.position, axes, animate.placed.get(name)!, fade);
    },
  });

  // The engine says when the saved world is in; load the game's only if it is another.
  menu.say("Waiting for the world…");
  while (!broland.world) await new Promise((done) => setTimeout(done, 100));
  if (broland.world.name !== WORLD_NAME) await restore();
  // A sky may have been asked for while the world was loading.
  else if (shown) await apply();
  menu.ready();
}

/** The engine sets `window.broland` once it has a graphics device. */
function wait(): void {
  if (window.broland) void start(window.broland);
  else requestAnimationFrame(wait);
}
wait();
