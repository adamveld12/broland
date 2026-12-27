/**
 * The game. The engine's page runs first and leaves `window.broland`; the
 * boat's physics is the kit's `Boreal`, this draws, steers and keeps score.
 */
import type { Vec3 } from "../../src/contracts.ts";
import type { Scene } from "../../src/scene.ts";
import type { Point, Pose, Simulators } from "../../src/sim/index.ts";
import { card, element, onKey } from "../../src/shell/dom.ts";
import { editing } from "../shared/editing.ts";
import { painter } from "../shared/model.ts";
import { discs } from "../shared/spin.ts";
import { Zoom } from "../shared/zoom.ts";
import "../shared/broland.ts";
import { CLOSE, HELM, HULL, loadBoat, type Motion } from "./boat.ts";
import { buoyParts, flagParts } from "./buoys.ts";

/** What boreal.js, loaded after motion.js and before this script, offers; see assets/INTEGRATION.md. */
interface Controls { rudder: number; power: number; trim: number; genTrim: number; main: boolean; genoa: boolean }
interface BoatState {
  east: number; north: number; height: number; speed: number;
  heading: number; awa: number; windFrom: number; windSpeed: number;
  depth: number | null; status: string; clock: number; heights: (number | null)[];
  position: Vec3; worldAxes: number[][]; motion: Motion;
}
declare const Boreal: {
  attach(sim: Pick<Simulators, "frame" | "probe" | "onStep">, options: {
    heading: number; controls: Controls; onPose(state: BoatState): void; onError(error: unknown): void;
  }): { controls: Controls; reset(): void };
};

/** Open water off a coast, spread round the planet so that some are always in daylight. */
const SPOTS = [
  [38.5885, -172.6809], [-24.0864, -143.5754], [-12.485, -84.5319], [17.5031, -81.0573],
  [31.4695, -39.9291], [13.7209, -3.536], [-5.7685, 18.3825], [-35.2872, 63.4178],
  [-28.3501, 89.8867], [4.6221, 92.1674], [-19.1631, 144.8431], [21.9535, 172.8963],
].map(([lat, lon]) => ({ lat, lon }));
/** The course as metres [upwind, across] from the start. */
const COURSE = [[200, 0], [60, 180], [-160, 40], [-20, -90]];
/** A buoy counts as rounded from this near, m. */
const ROUNDED = 15;
const VIEWS = ["Chase", "Helm", "Side", ...Object.keys(CLOSE)];
const START: Controls = { rudder: 0, power: 0, trim: 50, genTrim: 50, main: true, genoa: true };
const DEG = Math.PI / 180;
const clamp = (x: number, low: number, high: number): number => Math.min(high, Math.max(low, x));
const degrees = (radians: number): string => `${String(Math.round((radians / DEG + 360) % 360) % 360).padStart(3, "0")}°`;

async function start(sim: Simulators, scene: Scene): Promise<void> {
  const ui = document.querySelector<HTMLElement>("#ui")!;
  const canvas = document.querySelector<HTMLCanvasElement>("#view")!;
  const paint = painter(scene);
  const boat = await loadBoat(paint);
  const turbine = discs(scene)(boat.turbine.part, "x", 3);
  const buoys = COURSE.map(() => paint(buoyParts()));
  const flag = paint(flagParts());

  // Where the sun is, which the first frame tells, decides where to sail: by day, in about 8 m/s of wind.
  const sun = await new Promise<Vec3>((resolve) => {
    const remove = scene.add((_, view) => {
      remove();
      resolve(view.sunOffset);
    });
  });
  // The buoys rock when a wake passes; the boat's own probe (boreal.js) feels none.
  const probe = sim.probe({ wakes: true });
  const elevations = SPOTS.map((spot) => {
    const { up } = sim.frame(spot);
    return (up[0] * sun[0] + up[1] * sun[1] + up[2] * sun[2]) / Math.hypot(...sun);
  });
  // Wind is taken at the point's height: 10 m, as weather reports give it.
  const aloft = SPOTS.map((spot) => ({ ...spot, height: 10 }));
  const winds = probe.sample(aloft).map((s) => Math.hypot(...s.wind));
  const score = (i: number): number => Math.abs(winds[i] - 8) + 40 * Math.max(0, 0.4 - elevations[i]);
  const best = SPOTS.map((_, i) => i).sort((a, b) => score(a) - score(b))[0];
  const spot = SPOTS[best];

  const home = sim.frame(spot);
  const seaRadius = Math.hypot(...home.origin);
  const wind = home.local(probe.sample([aloft[best]])[0].wind);
  const windFrom = Math.atan2(-wind[0], -wind[1]);
  // On a beam reach, so the boat gets under way at once.
  const heading = windFrom + 100 * DEG;
  const marks = COURSE.map(([up, across]) => ({
    east: up * Math.sin(windFrom) + across * Math.sin(windFrom + 90 * DEG),
    north: up * Math.cos(windFrom) + across * Math.cos(windFrom + 90 * DEG),
  }));
  const markPoints: Point[] = marks.map((m) => home.point(m.east, m.north));
  const floating = marks.map(() => ({ position: [0, 0, 0] as [number, number, number], axes: [home.east, home.up, home.north] as Vec3[] }));

  /** Metres east, north and up of the home frame to surface axes. */
  const vector = (east: number, north: number, up: number): [number, number, number] =>
    [0, 1, 2].map((c) => home.east[c] * east + home.north[c] * north + home.up[c] * up) as [number, number, number];
  /** East, north and up of a direction of the compass, `elevation` above level. */
  const bearing = (azimuth: number, elevation: number, length = 1): [number, number, number] =>
    [Math.sin(azimuth) * Math.cos(elevation) * length, Math.cos(azimuth) * Math.cos(elevation) * length, Math.sin(elevation) * length];

  let state: BoatState | null = null;
  let next = 0;
  let finished = 0;
  let view = 0;
  /** How far the drag has turned the view. */
  let yaw = 0, pitch = 0;
  /** The camera's eye and what it looks at, [east, north, up] from the boat; null to jump there. */
  let eye: number[] | null = null, aim: number[] = [];
  let level = 0;
  let cameraPoint: Point = home.point(0, 0, 10);
  let pose: Pose = { position: cameraPoint, forward: vector(...bearing(heading, -0.2)) };
  let last = performance.now();
  sim.look(pose);
  // Makes the wake and keeps the sea out of the boat.
  let hull = sim.hull(HULL);

  // HUD
  const { body } = card(ui, "sailing", "Boréal 47.2");
  const list = element(body, "dl");
  const row = (name: string): ((text: string) => void) => {
    element(list, "dt", "h-label", name);
    const value = element(list, "dd");
    return (text) => {
      if (value.textContent !== text) value.textContent = text;
    };
  };
  const show = {
    speed: row("Speed"), heading: row("Heading"), wind: row("True wind"), apparent: row("Apparent"),
    sheets: row("Main, genoa"), engine: row("Engine"), propeller: row("Propeller"), turbine: row("Turbine"),
    rudder: row("Rudder"), depth: row("Depth"), status: row("Status"), mark: row("Next mark"), time: row("Course time"),
  };
  const keys = element(body, "ul");
  for (const [key, what] of [
    ["A D ← →", "Rudder"], ["W S", "Engine"], ["Q E ↑ ↓", "Both sheets in, out"], ["Z X", "Mainsheet in, out"],
    [", .", "Genoa sheet in, out"], ["1 2", "Mainsail, genoa"], ["C ⇧C", "Next, last camera"], ["Drag", "Look around"], ["Wheel", "Zoom"],
    ["R P", "Start over, pause"],
  ]) {
    const item = element(keys, "li");
    element(item, "kbd", "", key);
    item.append(what);
  }

  // Input
  const held = new Set<string>();
  const axis = (more: string[], less: string[]): number =>
    Number(more.some((k) => held.has(k))) - Number(less.some((k) => held.has(k)));
  window.addEventListener("keydown", (event) => {
    if (!event.ctrlKey && !event.metaKey && !event.altKey) held.add(event.code);
  });
  window.addEventListener("keyup", (event) => held.delete(event.code));
  window.addEventListener("blur", () => held.clear());
  canvas.addEventListener("pointermove", (event) => {
    if (!(event.buttons & 1) || edit.away) return;
    yaw += event.movementX * 0.005;
    pitch = clamp(pitch + event.movementY * 0.004, -0.2, 1.1);
  });
  const zoom = new Zoom();
  zoom.listen(canvas, () => !edit.away);
  // A click would make the engine capture the mouse, which the game has no use for.
  window.addEventListener("click", (event) => {
    if (event.target === canvas && !window.broland!.editing) event.stopPropagation();
  }, true);

  // Before the driver, whose step listener has to know whether to stand still.
  const edit = editing(window.broland!, {
    subject: () => state?.position ?? home.origin,
    opened: () => held.clear(),
  });
  const driver = Boreal.attach(
    {
      // The boat starts, and starts over, at the chosen spot instead of under the camera.
      frame: () => sim.frame(spot),
      probe: () => sim.probe(),
      onStep: (listener) => sim.onStep((step) => {
        // A jump, as the camera's return from the editor is, must not put the boat back at the start.
        if (!edit.away) listener({ ...step, jumped: false });
      }),
    },
    {
      heading: heading / DEG,
      controls: { ...START },
      onPose: step,
      onError: (error) => {
        console.error(error);
        show.status("Stopped by an error: reload");
      },
    },
  );
  const { controls } = driver;

  onKey((code) => {
    if (edit.away) return;
    if (code === "Digit1") controls.main = !controls.main;
    else if (code === "Digit2") controls.genoa = !controls.genoa;
    else if (code === "KeyC") {
      const back = held.has("ShiftLeft") || held.has("ShiftRight");
      view = (view + (back ? VIEWS.length - 1 : 1)) % VIEWS.length;
      yaw = pitch = 0;
    } else if (code === "KeyR") {
      driver.reset();
      // Its wake does not come back to the start with it.
      hull.close();
      hull = sim.hull(HULL);
      Object.assign(controls, START);
      next = finished = yaw = pitch = 0;
      eye = null;
    }
  });

  function step(now: BoatState): void {
    state = now;
    hull.move(now.position, now.worldAxes[0] as unknown as Vec3, now.worldAxes[1] as unknown as Vec3);
    const time = performance.now();
    const elapsed = Math.min((time - last) / 1000, 0.1);
    last = time;

    // The boat's own time, so that nothing turns while paused.
    const running = now.status === "Paused" ? 0 : elapsed;
    const turn = axis(["KeyD", "ArrowRight"], ["KeyA", "ArrowLeft"]);
    // Held over, the rudder turns; let go, it comes back.
    controls.rudder += clamp(turn * 35 - controls.rudder, -60 * running, 60 * running);
    controls.power = clamp(controls.power + axis(["KeyW"], ["KeyS"]) * 40 * running, 0, 100);
    const both = axis(["KeyE", "ArrowDown"], ["KeyQ", "ArrowUp"]);
    controls.trim = clamp(controls.trim + (both + axis(["KeyX"], ["KeyZ"])) * 20 * running, 5, 90);
    controls.genTrim = clamp(controls.genTrim + (both + axis(["Period"], ["Comma"])) * 20 * running, 5, 90);

    const samples = probe.sample([...markPoints, cameraPoint]);
    marks.forEach((mark, i) => {
      const water = samples[i].water;
      const flat = home.point(mark.east, mark.north);
      const scale = (seaRadius + (water?.height ?? 0)) / Math.hypot(...flat);
      const buoy = floating[i];
      for (let c = 0; c < 3; c++) buoy.position[c] = flat[c] * scale;
      // Leaning with the water.
      const up = water?.normal ?? home.up;
      const along = home.east[0] * up[0] + home.east[1] * up[1] + home.east[2] * up[2];
      const x = home.east.map((e, c) => e - along * up[c]) as unknown as Vec3;
      const z: Vec3 = [x[1] * up[2] - x[2] * up[1], x[2] * up[0] - x[0] * up[2], x[0] * up[1] - x[1] * up[0]];
      buoy.axes = [x, up, z];
    });

    const distance = next < marks.length ? Math.hypot(marks[next].east - now.east, marks[next].north - now.north) : 0;
    if (next < marks.length && distance < ROUNDED && ++next === marks.length) finished = now.clock;

    camera(now, elapsed, samples[marks.length]);
    boat.pose(now.motion, controls, CLOSE[VIEWS[view]]?.cut === true);
    hud(now);
  }

  /** A point of the model, x forward, y up, z starboard, in the world. */
  const aboard = (now: BoatState, [x, y, z]: number[]): Vec3 =>
    now.position.map((p, c) => p + now.worldAxes[0][c] * x + now.worldAxes[1][c] * y + now.worldAxes[2][c] * z) as unknown as Vec3;

  function camera(now: BoatState, elapsed: number, below: { ground: number; water: { height: number } | null }): void {
    // It follows the waves slowly, or the horizon would bob with the boat.
    level += (now.height - level) * (eye ? 1 - Math.exp(-elapsed * 1.5) : 1);
    const close = CLOSE[VIEWS[view]];
    if (view === 1) {
      // Carried rigidly by the boat.
      const position = aboard(now, HELM);
      pose = { position, forward: vector(...bearing(now.heading + yaw, -0.08 - pitch)), up: home.up };
      cameraPoint = position;
      eye = null;
    } else if (close) {
      // Carried too, on a ball round what it looks at; under water if that is where it lands.
      const around = close.from * DEG + yaw;
      const reach = zoom.distance(close.distance);
      // Zoomed out it stays above the water.
      const above = clamp(close.above * DEG + pitch, reach > close.distance ? 0.05 : -0.3, 1.45);
      const out = [Math.cos(around) * Math.cos(above), Math.sin(above), Math.sin(around) * Math.cos(above)];
      const position = aboard(now, close.at.map((a, c) => a + out[c] * reach));
      const forward = aboard(now, close.at).map((a, c) => a - position[c]) as unknown as Vec3;
      pose = { position, forward, up: home.up };
      cameraPoint = position;
      eye = null;
    } else {
      const side = view === 2;
      const elevation = clamp((side ? 0.08 : 0.2) + pitch, 0.02, 1.3);
      const wanted = bearing(now.heading + yaw + (side ? 90 : 180) * DEG, elevation, zoom.distance(side ? 32 : 38));
      wanted[2] += 2;
      const target = [0, 0, 8];
      const share = eye ? 1 - Math.exp(-elapsed * 4) : 1;
      eye = wanted.map((w, c) => (eye ? eye[c] : w) + (w - (eye ? eye[c] : w)) * share);
      aim = target.map((w, c) => (aim.length ? aim[c] : w) + (w - (aim.length ? aim[c] : w)) * share);
      // Never under the water or the ground.
      const floor = Math.max(below.ground, below.water?.height ?? 0) + 1 + zoom.lift;
      const height = Math.max(level + eye[2], floor);
      const position = home.point(now.east + eye[0], now.north + eye[1], height);
      cameraPoint = position;
      pose = { position, forward: vector(aim[0] - eye[0], aim[1] - eye[1], level + aim[2] - height), up: home.up };
    }
    sim.look(pose);
  }

  function hud(now: BoatState): void {
    const angle = Math.abs(now.awa) / DEG;
    // The angle at which boreal.js drives best, and below which it does not drive.
    const best = angle < 28 ? "no drive, bear away" : `best ${Math.round(clamp(angle * 0.55, 8, 85))}°`;
    show.speed(`${(now.speed * 1.9438).toFixed(1)} kn`);
    show.heading(degrees(now.heading));
    show.wind(`${(now.windSpeed * 1.9438).toFixed(0)} kn from ${degrees(now.windFrom)}`);
    show.apparent(`${angle.toFixed(0)}° ${now.awa < 0 ? "port" : "starboard"}`);
    const sheet = (up: boolean, trim: number): string => (up ? `${trim.toFixed(0)}°` : "down");
    show.sheets(`${sheet(controls.main, controls.trim)}, ${sheet(controls.genoa, controls.genTrim)} · ${best}`);
    const { motion } = now;
    show.engine(`${controls.power.toFixed(0)}% · ${motion.engineRpm.toFixed(0)} rpm`);
    show.propeller(`${motion.propRpm.toFixed(0)} rpm`);
    show.turbine(`${motion.watts.toFixed(0)} W · ${motion.wh.toFixed(2)} Wh`);
    const rudder = Math.round(controls.rudder);
    show.rudder(rudder === 0 ? "Centred" : `${Math.abs(rudder)}° ${rudder < 0 ? "port" : "starboard"}`);
    show.depth(now.depth === null ? "–" : `${now.depth.toFixed(0)} m`);
    const stuck = ["Dry land", "Shallow water", "Recenter required"].includes(now.status);
    // One or the other: both do not fit the card.
    show.status(stuck ? `${now.status}: press R` : `${now.status} · ${VIEWS[view]}`);
    const mark = marks[next];
    show.mark(mark
      ? `${next + 1} of ${marks.length}, ${Math.hypot(mark.east - now.east, mark.north - now.north).toFixed(0)} m at ${degrees(Math.atan2(mark.east - now.east, mark.north - now.north))}`
      : "Course done!");
    const seconds = Math.floor(finished || now.clock);
    show.time(`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`);
  }

  scene.add((pass, from) => {
    if (!state) return;
    boat.draw(pass, from, state.position, state.worldAxes);
    buoys.forEach((buoy, i) => buoy.draw(pass, from, floating[i].position, floating[i].axes));
    if (next < marks.length) flag.draw(pass, from, floating[next].position, floating[next].axes);
  }, {
    transparent(pass, from) {
      if (state) turbine.draw(pass, from, state.position, state.worldAxes, boat.turbine.node, boat.turbine.spin);
    },
  });
}

/** The engine sets `window.broland` once it has a graphics device. */
function wait(): void {
  const { broland } = window;
  if (broland) void start(broland.sim, broland.scene);
  else requestAnimationFrame(wait);
}
wait();
