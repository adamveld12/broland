/**
 * The flight lab: the kit's flight model in a synthetic world, its models with
 * their moving parts, and every switch and reading beside them. No engine.
 */
import { createAirframe } from "../../games/bushwhacker/client/assets/airframe.mjs";
import { fromFlight, paintPanel } from "../../games/bushwhacker/client/assets/instruments.mjs";
import { button, card, element, fold, press } from "../../src/shell/dom.ts";
import { choiceRow, selectRow, sliderRow, switchRow } from "../../src/studio/controls.ts";
import { demo, weather } from "./demo.ts";
import { IDENTITY, renderer, type Batch, type Projection, type Vec3 } from "./draw.ts";

interface Part { pivot: Vec3; switch?: string; light?: string }
interface Aircraft {
  id: string; name: string; gear: string; span: number; area: number; mass: number;
  physics: { tankL: number; jet?: boolean; transport?: boolean };
  cockpit: { eyeXYZ: Vec3; textureSize: [number, number] };
  points: { name: string; role: string; fru: Vec3 }[];
  rig: Record<string, Part>;
}
interface State {
  h: number; e: number; n: number; v: number; vz: number; velocity: number[]; yaw: number; pitch: number; roll: number;
  alpha: number; beta: number; load: number; mass: number; mach: number; status: string; contact: boolean;
  fuelL: number; flowLph: number; rpm: number; n1L: number; n1R: number; power: number;
  gear: number; spoilers: number; door: number; ramp: number; skisDown: boolean;
}
interface Sample { ground: number; water: { height: number } | null; airDensity: number; wind: number[] }
interface Frame { state: State; samples: Sample[]; step: { dt: number; paused: boolean }; elapsed: number }
interface Flight { close(): void; setFuel(litres: number): void }
declare const BushPlanes: {
  fleet: Aircraft[];
  mount(options: object): Flight;
  offsets(state: State): number[][];
  rigInputs(state: State): object;
};
type Pose = { x: number; y: number; z: number; lit: boolean; lift?: number; visible?: boolean };

const { sin, cos, tan, min, max, abs, round, hypot, PI } = Math;
const clamp = (x: number, a: number, b: number) => max(a, min(b, x));
const DEG = 180 / PI;
const BUSH = [["kestrel", "Wheels"], ["osprey", "Floats"], ["lynx", "Skis"]] as const;
const fleet = BushPlanes.fleet;

/** Azimuth, elevation and magnification of the views from outside. */
const ORBITS: Record<string, readonly [number, number, number]> = {
  Overview: [-2.25, 0.33, 1], Rear: [0.53, 0.46, 1], Profile: [-PI / 2, 0, 1], Top: [0, PI / 2, 1], Front: [PI, 0.01, 1],
  Cabin: [2.14, 0.16, 2.4], Gear: [-2.52, -0.23, 2.4], Cargo: [-0.06, -0.035, 2.6],
};
const INSIDE = ["Cockpit", "Controls", "Switches"];

// What the pilot has set. Sliders are in percent, flaps in degrees.
const settings = {
  power: 52, roll: 0, pitch: 0, yaw: 0, trim: 0, rollTrim: 0, rudderTrim: 0, flaps: 0, targetKt: 204, fuel: 100,
  ignition: true, ignitionL: true, ignitionR: true, brake: false,
  nav: true, strobe: false, taxi: false, landing: false,
  gearDown: false, skisDown: true, spoilers: true, autoThrottle: false, rampOpen: false, doorOpen: false,
};
type NumberKey = { [K in keyof typeof settings]: (typeof settings)[K] extends number ? K : never }[keyof typeof settings];
type FlagKey = Exclude<keyof typeof settings, NumberKey>;

let plane = fleet[0];
let startMode: "air" | "surface" = "air";
let view = "Overview";
let orbit = ORBITS.Overview[0], elevation = ORBITS.Overview[1], magnify = 1, panX = 0, panY = 0;
let probes = false, selected = 0, checking = false, checkTime = 0;

// The page. ------------------------------------------------------------------

const app = element(document.body, "main", "lab");
const left = element(app, "div", "column");
const right = element(app, "div", "column");
/** Each shows a setting on its control. */
const shows: (() => void)[] = [];
const sync = () => shows.forEach((show) => show());

function slider(parent: HTMLElement, label: string, key: NumberKey, low: number, high: number, step: number, unit: string, ends: [string, string], then?: () => void) {
  const control = sliderRow(parent, label, low, high, step, ends, (value) => {
    settings[key] = value;
    checking = false;
    then?.();
  }, (value) => `${value}${unit}`);
  shows.push(() => control.set(settings[key]));
  return control.row;
}
function toggle(parent: HTMLElement, label: string, key: FlagKey) {
  const control = switchRow(parent, label, (on) => (settings[key] = on));
  shows.push(() => control.set(settings[key]));
  return control.row;
}
function readings(parent: HTMLElement, names: string[]): Record<string, HTMLElement> {
  const list = element(parent, "dl");
  return Object.fromEntries(names.map((name) => {
    element(list, "dt", "h-label", name);
    return [name, element(list, "dd", "", "—")];
  }));
}

const header = card(left, "", "Flight lab").body;
const aircraftSelect = selectRow(header, "Aircraft", fleet.map((a) => [a.id, `${a.name} · ${a.gear}`] as const), choose);
const gearChoice = choiceRow(header, "Landing gear (restarts the scenario)", BUSH.map(([id, name]) => ({ id, name })), choose);
const links = element(header, "p", "links");
const [saveGlb, savePoints, specPdf] = ["Save GLB", "Points JSON", "Specification PDF"].map((text) => element(links, "a", "", text));

const flightReadings = readings(card(left, "", "Flight").body, ["Status", "Airspeed", "Heading", "Altitude", "Vertical speed"]);

const stage = card(left, "", "View").body;
const viewport = element(stage, "div", "viewport");
const scene = element(viewport, "canvas");
const overlay = element(viewport, "canvas");
overlay.setAttribute("aria-label", "Aircraft model: drag to orbit, scroll to zoom, click switches in the cockpit");
const views = element(stage, "div", "actions");
const viewButtons = Object.fromEntries(["Overview", "Cockpit", "Controls", "Switches", "Gear", "Cargo", "Cabin", "Rear", "Profile", "Top", "Front"]
  .map((name) => [name, button(views, name, () => look(name))]));
button(views, "Zoom in", () => (magnify = min(9, magnify * 1.2)));
button(views, "Zoom out", () => (magnify = max(0.36, magnify / 1.2)));
const viewHint = element(stage, "p");

const chartBody = fold(left, "Vertical motion, last 30 s");
const chart = element(chartBody, "canvas", "chart");
const chartScale = element(chartBody, "p");

const data = fold(left, "Aircraft");
const specs = readings(data, ["Name", "Gear", "Wingspan", "Wing area", "Mass", "Triangles", "Exterior", "Cockpit triangles"]);

const points = fold(left, "Sample points");
switchRow(points, "Show probes", (on) => (probes = on));
const table = element(points, "table", "h-table");
table.setAttribute("aria-label", "Sample points, metres");
const tableHead = element(element(table, "thead"), "tr");
for (const [text, className] of [["Point", ""], ["Role", ""], ["Fwd", "num"], ["Right", "num"], ["Up", "num"], ["Clear", "num"]]) {
  element(tableHead, "th", className, text).scope = "col";
}
const tableBody = element(table, "tbody");

const controls = fold(right, "Flight controls");
const runRow = element(controls, "div", "actions");
const pause = button(runRow, "Pause", () => press(pause, (weather.paused = !weather.paused)));
press(pause, false);
button(runRow, "Recenter", () => {
  settings.roll = settings.pitch = settings.yaw = 0;
  settings.brake = false;
  restart();
});
const airStart = button(runRow, "Air start", () => startFrom("air"));
const surfaceStart = button(runRow, "Surface start", () => startFrom("surface"));
slider(controls, "Throttle", "power", 0, 100, 1, " %", ["Idle", "Full"]);
slider(controls, "Stick, left or right", "roll", -100, 100, 1, " %", ["Left", "Right"]);
slider(controls, "Stick, push or pull", "pitch", -100, 100, 1, " %", ["Push", "Pull"]);
slider(controls, "Rudder", "yaw", -100, 100, 1, " %", ["Left", "Right"]);
slider(controls, "Pitch trim", "trim", -100, 100, 1, " %", ["Down", "Up"]);
slider(controls, "Roll trim", "rollTrim", -100, 100, 1, " %", ["Left", "Right"]);
slider(controls, "Rudder trim", "rudderTrim", -100, 100, 1, " %", ["Left", "Right"]);
slider(controls, "Flaps", "flaps", 0, 40, 5, "°", ["Up", "Full"]);
const trimRow = element(controls, "div", "actions");
button(trimRow, "Center stick", () => {
  settings.roll = settings.pitch = settings.yaw = 0;
  sync();
});
button(trimRow, "Reset trim", () => {
  settings.trim = settings.rollTrim = settings.rudderTrim = 0;
  sync();
});
toggle(controls, "Brake", "brake");

const systems = fold(right, "Gear and systems");
const bushOnly = [toggle(systems, "Door open", "doorOpen")];
const retractable = [toggle(systems, "Landing gear down", "gearDown")];
const skiOnly = [toggle(systems, "Skis down", "skisDown")];
const spoilerOnly = [toggle(systems, "Spoilers armed", "spoilers")];
const jetOnly = [
  toggle(systems, "Autothrottle", "autoThrottle"),
  slider(systems, "Autothrottle target", "targetKt", 127, 422, 1, " kt", ["127", "422"]),
];
const rampOnly = [toggle(systems, "Cargo ramp open", "rampOpen")];
const cargoRead = element(systems, "p");
const twinOnly = [toggle(systems, "Left engines", "ignitionL"), toggle(systems, "Right engines", "ignitionR")];

const engine = fold(right, "Engine and fuel");
toggle(engine, "Ignition", "ignition");
slider(engine, "Set tank level", "fuel", 0, 100, 1, " %", ["Empty", "Full"], () => flight?.setFuel((plane.physics.tankL * settings.fuel) / 100));
const fuelBar = element(engine, "label", "h-progress");
const fuelName = element(fuelBar, "span", "h-label", "Fuel");
const fuelPercent = element(fuelBar, "output");
const fuelLevel = element(fuelBar, "progress");
fuelLevel.setAttribute("aria-label", "Fuel in the tank");
const engineReadings = readings(engine, ["Quantity", "Fuel flow", "Engine"]);

const lights = fold(right, "Lights and airframe");
toggle(lights, "Navigation lights", "nav");
toggle(lights, "Strobes", "strobe");
toggle(lights, "Taxi lights", "taxi");
toggle(lights, "Landing lights", "landing");
button(lights, "Run check", () => {
  checking = !checking;
  checkTime = 0;
  if (checking) look("Rear");
});

const conditions = fold(right, "Demo conditions");
const weatherSlider = (label: string, key: "wind" | "direction" | "gust" | "waves", high: number, step: number, unit: string, ends: [string, string]) => {
  const control = sliderRow(conditions, label, 0, high, step, ends, (value) => (weather[key] = value), (value) => `${value}${unit}`);
  control.set(weather[key]);
  return control.row;
};
weatherSlider("Wind speed", "wind", 20, 0.5, " m/s", ["Calm", "Strong"]);
weatherSlider("Wind from", "direction", 359, 1, "°", ["N", "N"]);
weatherSlider("Gust strength", "gust", 5, 0.1, " m/s", ["None", "Rough"]);
const waves = weatherSlider("Wave height", "waves", 2, 0.1, " m", ["Flat", "Rough"]);
const around = readings(conditions, ["Wind", "Surface", "Least clearance", "Air density"]);

const motion = readings(fold(right, "Motion"), ["Angle of attack", "Sideslip", "Load factor", "Ground speed", "Pitch", "Bank", "East, north"]);

// The scenario. --------------------------------------------------------------

const gl = renderer(scene);
const models = new Map<string, Promise<Batch[]>>();
let parts: Batch[] = [];
let flight: Flight | null = null;
let mixer = createAirframe(plane);
let last: Frame | null = null;
let history: [number, number, number][] = [];
let rows: HTMLTableRowElement[] = [];

function choose(id: string): void {
  plane = fleet.find((a) => a.id === id)!;
  settings.rampOpen = settings.doorOpen = settings.autoThrottle = false;
  checking = false;
  startFrom(startMode);
  show();
}

/** Throttle, trim and flaps as each start wants them. */
function startFrom(mode: "air" | "surface"): void {
  startMode = mode;
  settings.power = mode === "surface" ? 0 : plane.physics.jet ? 19 : plane.physics.transport ? 46 : 52;
  settings.trim = settings.rollTrim = settings.rudderTrim = settings.flaps = 0;
  settings.gearDown = mode === "surface";
  restart();
}

function restart(): void {
  flight?.close();
  press(airStart, startMode === "air");
  press(surfaceStart, startMode === "surface");
  history = [];
  last = null;
  mixer = createAirframe(plane);
  flight = BushPlanes.mount({
    id: plane.id,
    sim: demo(plane.id === "osprey"),
    start: startMode,
    fuelL: (plane.physics.tankL * settings.fuel) / 100,
    controls: () => ({
      power: settings.power / 100, roll: settings.roll / 100, pitch: settings.pitch / 100, yaw: settings.yaw / 100,
      trim: settings.trim / 100, rollTrim: settings.rollTrim / 100, rudderTrim: settings.rudderTrim / 100,
      flaps: settings.flaps / 40, ignition: settings.ignition, brake: settings.brake,
      ignitionL: settings.ignitionL, ignitionR: settings.ignitionR, gearDown: settings.gearDown, skisDown: settings.skisDown,
      spoilers: settings.spoilers, autoThrottle: settings.autoThrottle, targetMps: settings.targetKt / 1.94384, rampOpen: settings.rampOpen,
    }),
    render: frame,
    onError: (error: Error) => (flightReadings.Status.textContent = `Stopped: ${error.message}. Recenter to try again.`),
  });
  flightReadings.Status.textContent = "Starting";
  sync();
}

/** Everything that follows from which aircraft it is. */
async function show(): Promise<void> {
  const { id, physics } = plane;
  const bush = !physics.jet && !physics.transport;
  aircraftSelect.set(id);
  gearChoice.set(id as (typeof BUSH)[number][0]);
  gearChoice.row.hidden = !bush;
  waves.hidden = id !== "osprey";
  for (const [nodes, on] of [[bushOnly, bush], [retractable, !bush], [skiOnly, id === "torrenpolar"], [spoilerOnly, !bush],
    [jetOnly, !!physics.jet], [rampOnly, !!physics.transport], [twinOnly, !bush]] as const) {
    for (const node of nodes) node.hidden = !on;
  }
  cargoRead.hidden = !physics.transport;
  viewButtons.Cargo.hidden = !physics.transport;
  for (const [link, file] of [[saveGlb, `${id}.glb`], [savePoints, `${id}.json`], [specPdf, `${id}.pdf`]] as const) {
    link.href = file;
    link.download = file;
  }
  specs.Name.textContent = plane.name;
  specs.Gear.textContent = plane.gear;
  specs.Wingspan.textContent = `${plane.span.toFixed(2)} m`;
  specs["Wing area"].textContent = `${plane.area.toFixed(2)} m²`;
  specs.Mass.textContent = `${plane.mass} kg`;
  tableBody.replaceChildren();
  selected = 0;
  rows = plane.points.map(({ name, role, fru }, i) => {
    const row = element(tableBody, "tr");
    const head = element(row, "th");
    head.scope = "row";
    button(head, `${i + 1} ${name}`, () => (selected = i), "h-label");
    element(row, "td", "", role);
    for (const x of fru) element(row, "td", "num", x.toFixed(2));
    element(row, "td", "num", "—");
    return row;
  });
  look(view === "Cargo" && !physics.transport ? "Overview" : view);

  parts = [];
  let model = models.get(id);
  if (!model) models.set(id, (model = gl.load(`${id}.glb`)));
  const loaded = await model;
  // Another aircraft may have been picked while this one loaded.
  if (plane.id !== id) return;
  parts = loaded;
  let exterior = 0, cockpit = 0, wheels = 0;
  for (const { name, triangles } of parts) {
    if (/^(Pedal|RearPedal|Cabin|InstrumentPanel|Stick|Throttle|Switch)/.test(name)) cockpit += triangles;
    else exterior += triangles;
    if (name.includes("Wheel")) wheels += triangles;
  }
  specs.Triangles.textContent = (exterior + cockpit).toLocaleString("en-US");
  specs.Exterior.textContent = `${exterior.toLocaleString("en-US")}, ${wheels.toLocaleString("en-US")} of them wheels`;
  specs["Cockpit triangles"].textContent = cockpit.toLocaleString("en-US");
}

function look(name: string): void {
  view = name;
  const inside = INSIDE.includes(name);
  if (!inside) [orbit, elevation, magnify] = ORBITS[name];
  else magnify = 1;
  panX = panY = 0;
  if (name === "Cabin" && !plane.physics.jet && !plane.physics.transport) {
    settings.doorOpen = true;
    sync();
  }
  for (const [key, node] of Object.entries(viewButtons)) press(node, key === name);
  viewHint.textContent = inside
    ? "Click a switch. Shift-click steps flaps or trim back. Drag to pan, scroll to zoom."
    : "Drag to orbit, Shift-drag to pan, scroll to zoom.";
}

// Drawing. -------------------------------------------------------------------

const face = document.createElement("canvas");
const context = overlay.getContext("2d")!;
let projection: Projection = [];
let focal = 0, painted = 0, written = 0;
let pose: Record<string, Pose> = {};

/** Canvas pixels of a point, and its distance ahead in the views from inside. */
function screen(p: Vec3): [number, number, number] {
  const [x, y, , w] = projection.map(([a, b, c, d]) => a * p[0] + b * p[1] + c * p[2] + d);
  return [((x / w + 1) * overlay.width) / 2, ((1 - y / w) * overlay.height) / 2, w];
}

const corners = (low: Vec3, high: Vec3): Vec3[] =>
  [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [(i & 1 ? high : low)[0], (i & 2 ? high : low)[1], (i & 4 ? high : low)[2]]);

/** A node's place: its translation, then turned about Y, X and Z in that order. */
function place(pivot: Vec3, turn: Pose | undefined): Float32Array {
  const { x = 0, y = 0, z = 0, lift = 0 } = turn ?? {};
  const a = cos(x), b = sin(x), c = cos(y), d = sin(y), e = cos(z), f = sin(z);
  return new Float32Array([
    c * e + d * f * b, a * f, c * f * b - d * e, 0,
    d * e * b - c * f, a * e, d * f + c * e * b, 0,
    a * d, -b, a * c, 0,
    pivot[0], pivot[1] + lift, pivot[2], 1,
  ]);
}

function multiply(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[4 * c + r] += a[4 * k + r] * b[4 * c + k];
  return out;
}

/** The camera in the pilot's seat: straight ahead, with the picture shifted and scaled to hold the targets. */
function insideView(width: number, height: number): void {
  const [ex, ey, ez] = plane.cockpit.eyeXYZ;
  const panel = parts.filter((b) => b.name === "InstrumentPanel").flatMap((b) => corners(b.min, b.max));
  const switches = Object.values(plane.rig).filter((part) => part.switch).map((part) => part.pivot);
  const targets = view === "Cockpit" ? panel : view === "Controls" ? [...panel, ...switches] : switches;
  const us = targets.map(([x, , z]) => (x - ex) / (ez - z));
  const vs = targets.map(([, y, z]) => (ey - y) / (ez - z));
  const u = (min(...us) + max(...us)) / 2, v = (min(...vs) + max(...vs)) / 2;
  const [fillX, fillY, atY] = view === "Cockpit" ? [0.75, 0.55, 0.65] : [0.85, 0.75, 0.5];
  focal = magnify * min((width * fillX) / (max(...us) - min(...us)), (height * fillY) / (max(...vs) - min(...vs)));
  const ox = width * (0.5 + panX) - focal * u, oy = height * (atY + panY) - focal * v;
  const near = 0.03, far = 200;
  const a = (far + near) / (far - near), b = (-2 * far * near) / (far - near);
  // Clip w is the distance ahead of the eye, ez - z.
  const sx = (2 * ox) / width - 1, sy = 1 - (2 * oy) / height;
  projection = [
    [(2 * focal) / width, 0, -sx, sx * ez - (2 * focal * ex) / width],
    [0, (2 * focal) / height, -sy, sy * ez - (2 * focal * ey) / height],
    [0, 0, -a, a * ez + b],
    [0, 0, -1, ez],
  ];
}

/** A camera far off, without perspective. Returns the direction to the lamp of the studio. */
function orbitView(width: number, height: number): Vec3 {
  const right: Vec3 = [cos(orbit), 0, -sin(orbit)];
  const up: Vec3 = [-sin(orbit) * sin(elevation), cos(elevation), -cos(orbit) * sin(elevation)];
  const back: Vec3 = [sin(orbit) * cos(elevation), sin(elevation), cos(orbit) * cos(elevation)];
  const low = [0, 1, 2].map((i) => min(...parts.map((b) => b.min[i]))) as [number, number, number];
  const high = [0, 1, 2].map((i) => max(...parts.map((b) => b.max[i]))) as [number, number, number];
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const box = corners(low, high);
  const us = box.map((p) => dot(right, p)), vs = box.map((p) => dot(up, p));
  const scale = magnify * min((width * 0.83) / (max(...us) - min(...us)), (height * 0.75) / (max(...vs) - min(...vs)));
  let focus = low.map((x, i) => (x + high[i]) / 2) as [number, number, number];
  if (view === "Cargo") focus = [...plane.rig.CargoRamp.pivot];
  else if (view === "Cabin") focus = [0, plane.cockpit.eyeXYZ[1], plane.cockpit.eyeXYZ[2]];
  else if (view === "Gear") {
    const gear = plane.points.filter((p) => ["wheel", "ski", "float"].includes(p.role)).map((p) => p.fru);
    const mean = (i: number) => gear.reduce((sum, p) => sum + p[i], 0) / gear.length;
    focus = [0, mean(2), -mean(0)];
  }
  const x = (2 * scale) / width, y = (2 * scale) / height;
  projection = [
    [...right.map((v) => v * x), 2 * panX - x * dot(right, focus)],
    [...up.map((v) => v * y), -2 * panY - y * dot(up, focus)],
    [...back.map((v) => -v / 200), 0],
    [0, 0, 0, 1],
  ];
  return [0, 1, 2].map((i) => -0.42 * right[i] + 0.78 * up[i] + 0.46 * back[i]) as [number, number, number];
}

/** The horizon from the seat: two large rectangles, banked and pitched. */
function horizon({ roll, pitch }: State, width: number, height: number): void {
  const [, centre] = screen([plane.cockpit.eyeXYZ[0], plane.cockpit.eyeXYZ[1], plane.cockpit.eyeXYZ[2] - 100]);
  const c = cos(roll), s = sin(roll);
  const drop = focal * tan(clamp(pitch, -1.3, 1.3));
  const size = 4 * (width + height);
  const ground = plane.id === "lynx" || plane.id === "torrenpolar" ? [0.72, 0.78, 0.84, 1] : plane.id === "osprey" ? [0.04, 0.17, 0.24, 1] : [0.13, 0.17, 0.08, 1];
  for (const [from, colour] of [[-size, [0.25, 0.46, 0.66, 1]], [0, ground]] as const) {
    // The unit square to pixels about the centre, turned by the bank, then to clip space.
    const x = -size / 2, y = from + drop;
    const px = width / 2 + c * x + s * y, py = centre - s * x + c * y;
    gl.backdrop(new Float32Array([
      (2 * c * size) / width, (2 * s * size) / height, 0, 0,
      (2 * s * size) / width, (-2 * c * size) / height, 0, 0,
      0, 0, 1, 0,
      (2 * px) / width - 1, 1 - (2 * py) / height, 0, 1,
    ]), colour, projection);
  }
}

function draw({ state, step }: Frame): void {
  const ratio = devicePixelRatio;
  const width = round(overlay.clientWidth * ratio), height = round(overlay.clientHeight * ratio);
  if (!width || !parts.length) return;
  for (const canvas of [scene, overlay]) {
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
  }
  const dt = step.paused ? 0 : step.dt;
  let inputs: object = {
    ...BushPlanes.rigInputs(state),
    nav: settings.nav, strobe: settings.strobe, taxi: settings.taxi, landing: settings.landing,
    brake: settings.brake, ignition: settings.ignition, trim: settings.trim / 100, doorOpen: settings.doorOpen,
    ...(plane.physics.jet || plane.physics.transport
      ? { rampOpen: settings.rampOpen, spoilersArmed: settings.spoilers, skisDown: settings.skisDown,
          ignitionL: settings.ignitionL, ignitionR: settings.ignitionR, autoThrottle: settings.autoThrottle }
      : {}),
  };
  if (checking) {
    checkTime += dt;
    const phase = (checkTime * PI) / 3, wave = sin(phase), sweep = 0.5 - 0.5 * cos(phase);
    inputs = { ...inputs, rpm: 260, propRPM: [119, 119, 119, 119], roll: wave, pitch: wave, yaw: wave, steering: wave,
      flaps: sweep, ramp: sweep, door: 1, spoilers: sweep, gear: 1, throttle: 0.5 + 0.5 * wave, groundSpeedMps: 1.5,
      WheelLMps: 1.5, WheelRMps: 1.5, TailWheelMps: 1.5, WheelNoseMps: 1.5, SkiLRad: 0.18 * wave, SkiRRad: -0.18 * wave, TailSkiRad: 0.12 * wave };
  }
  pose = mixer.step(inputs, dt) as Record<string, Pose>;

  const inside = INSIDE.includes(view);
  // From outside the model pitches and banks; from the seat the world does.
  const [p, r] = inside ? [0, 0] : [state.pitch, state.roll];
  const attitude = new Float32Array([cos(r), -sin(r), 0, 0, cos(p) * sin(r), cos(p) * cos(r), sin(p), 0, -sin(p) * sin(r), -sin(p) * cos(r), cos(p), 0, 0, 0, 0, 1]);
  let light: Vec3 = [-0.42, 0.78, 0.46];
  if (inside) insideView(width, height);
  else light = orbitView(width, height);
  gl.begin(projection, light);
  if (inside) {
    horizon(state, width, height);
    const now = performance.now();
    if (now - painted > 33) {
      painted = now;
      const [w, h] = plane.cockpit.textureSize;
      if (face.width !== w || face.height !== h) Object.assign(face, { width: w, height: h });
      paintPanel(face, fromFlight(state as never), plane);
      gl.panel(face);
    }
  }
  const model = inside ? IDENTITY : attitude;
  for (const glass of [false, true]) {
    for (const batch of parts) {
      const turn = pose[batch.name];
      if (batch.glass !== glass || turn?.visible === false || (glass && inside)) continue;
      if ((view === "Controls" && batch.name === "CabinBacks") || (view === "Cabin" && batch.name === "BracesR")) continue;
      let colour = batch.colour;
      const lamp = plane.rig[batch.name]?.light;
      if (lamp) {
        colour = !turn.lit ? [colour[0] * 0.26, colour[1] * 0.26, colour[2] * 0.26, colour[3]]
          : batch.name === "NavL" ? [1, 0.01, 0.01, 1] : batch.name === "NavR" ? [0.01, 1, 0.13, 1]
          : lamp === "taxi" ? [1, 0.73, 0.4, 1] : [1, 0.96, 0.85, 1];
      }
      gl.draw(batch, multiply(model, place(batch.pivot, turn)), colour, !!lamp && turn.lit);
    }
  }
  annotate(state, inside, attitude, width, height, ratio);
}

/** The sample points in the model's axes, from where the flight model has them. */
function samplePoints(state: State, level: boolean): Vec3[] {
  const still = level ? { ...state, yaw: 0, pitch: 0, roll: 0 } : { ...state, yaw: 0 };
  return BushPlanes.offsets(still).map(([east, north, up]) => [east, up, -north]);
}

/** Lamp glows, sample points and the compass, over the picture. */
function annotate(state: State, inside: boolean, attitude: Float32Array, width: number, height: number, ratio: number): void {
  const style = getComputedStyle(document.body);
  const [ink, muted, signal] = ["--ink", "--muted", "--signal"].map((name) => style.getPropertyValue(name));
  context.clearRect(0, 0, width, height);
  context.font = `${11 * ratio}px ${style.getPropertyValue("--mono")}`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  const dot = (x: number, y: number, radius: number, fill: string | CanvasGradient) => {
    context.fillStyle = fill;
    context.beginPath();
    context.arc(x, y, radius, 0, 2 * PI);
    context.fill();
  };
  if (!inside) {
    for (const [name, part] of Object.entries(plane.rig)) {
      if (!part.light || !pose[name]?.lit) continue;
      const [x, y, z] = part.pivot;
      const [u, v] = screen([attitude[0] * x + attitude[4] * y + attitude[8] * z, attitude[1] * x + attitude[5] * y + attitude[9] * z, attitude[2] * x + attitude[6] * y + attitude[10] * z]);
      const radius = 14 * ratio;
      const glow = context.createRadialGradient(u, v, 0, u, v, radius);
      const rgb = name === "NavL" ? "255,15,24" : name === "NavR" ? "0,240,88" : "255,244,214";
      glow.addColorStop(0, `rgba(${rgb},.9)`);
      glow.addColorStop(1, `rgba(${rgb},0)`);
      dot(u, v, radius, glow);
    }
  }
  if (probes) {
    samplePoints(state, inside).forEach((point, i) => {
      const [u, v, w] = screen(point);
      if (w <= 0) return;
      dot(u, v, 9 * ratio, i === selected ? signal : muted);
      context.fillStyle = "#231f1b";
      context.fillText(String(i + 1), u, v);
    });
  }
  // Compass: the view follows the heading; the pointer is the nose, the arrow where the wind comes from.
  const x = width - 44 * ratio, y = 44 * ratio, radius = 30 * ratio;
  context.save();
  context.translate(x, y);
  context.strokeStyle = muted;
  context.lineWidth = ratio;
  context.beginPath();
  context.arc(0, 0, radius, 0, 2 * PI);
  context.stroke();
  context.fillStyle = muted;
  context.fillText("N", 0, -radius + 7 * ratio);
  const pointer = (angle: number, colour: string, tip: number, tail: number) => {
    context.save();
    context.rotate(angle);
    context.fillStyle = colour;
    context.beginPath();
    context.moveTo(0, tip * radius);
    context.lineTo(0.16 * radius, tail * radius);
    context.lineTo(-0.16 * radius, tail * radius);
    context.fill();
    context.restore();
  };
  pointer(state.yaw, ink, -0.6, 0.45);
  if (last) pointer(windFrom(last.samples[0]), signal, -0.55, -1);
  context.restore();
}

// Readings. ------------------------------------------------------------------

const windFrom = ({ wind: [east, north] }: Sample) => Math.atan2(-east, -north);
const bearing = (angle: number) => `${String((round(angle * DEG) + 360) % 360).padStart(3, "0")}°`;

function write({ state: s, samples, step, elapsed }: Frame): void {
  const surface = samples[0].water?.height ?? samples[0].ground;
  const set = (list: Record<string, HTMLElement>, values: Record<string, string>) => {
    for (const [name, value] of Object.entries(values)) list[name].textContent = value;
  };
  set(flightReadings, {
    Status: step.paused ? "Paused" : s.status, Airspeed: `${(s.v * 1.94384).toFixed(1)} kn`, Heading: bearing(s.yaw),
    Altitude: `${s.h.toFixed(1)} m`, "Vertical speed": `${s.vz.toFixed(1)} m/s`,
  });
  const fuel = s.fuelL / plane.physics.tankL;
  fuelLevel.value = fuel;
  fuelPercent.textContent = `${round(fuel * 100)} %`;
  fuelName.textContent = fuel <= 0 ? "Fuel: empty" : fuel <= 0.15 ? "Fuel: low" : "Fuel";
  set(engineReadings, {
    Quantity: `${s.fuelL.toFixed(2)} / ${plane.physics.tankL} L`, "Fuel flow": `${s.flowLph.toFixed(1)} L/h`,
    Engine: plane.physics.jet ? `N1 ${round(s.n1L)} / ${round(s.n1R)} %` : `${round(s.rpm)} RPM`,
  });
  if (plane.physics.transport) {
    const ramp = s.ramp === 1 ? (s.contact ? "Loading" : "Level") : s.door === 0 ? "Closed" : settings.rampOpen ? "Opening" : "Closing";
    cargoRead.textContent = `Upper door ${round(s.door * 100)} %, ramp ${round(s.ramp * 100)} %: ${ramp}`;
  }
  const clearance = BushPlanes.offsets(s).map((offset, i) => s.h + offset[2] - (samples[i].water?.height ?? samples[i].ground));
  const snow = plane.id === "lynx" || (plane.id === "torrenpolar" && s.skisDown);
  set(around, {
    Wind: `${hypot(samples[0].wind[0], samples[0].wind[1]).toFixed(1)} m/s from ${bearing(windFrom(samples[0]))}`,
    Surface: `${samples[0].water ? "Water" : snow ? "Snow" : "Ground"} at ${surface.toFixed(1)} m`,
    "Least clearance": `${min(...clearance).toFixed(2)} m`,
    "Air density": `${samples[0].airDensity.toFixed(3)} kg/m³`,
  });
  set(motion, {
    "Angle of attack": `${(s.alpha * DEG).toFixed(1)}°`, Sideslip: `${(s.beta * DEG).toFixed(1)}°`, "Load factor": `${s.load.toFixed(2)} g`,
    "Ground speed": `${hypot(s.velocity[0], s.velocity[1]).toFixed(1)} m/s`, Pitch: `${(s.pitch * DEG).toFixed(1)}°`, Bank: `${(s.roll * DEG).toFixed(1)}°`,
    "East, north": `${s.e.toFixed(0)}, ${s.n.toFixed(0)} m`,
  });
  specs.Mass.textContent = `${s.mass.toFixed(1)} kg`;
  rows.forEach((row, i) => {
    row.lastElementChild!.textContent = clearance[i].toFixed(1);
    row.setAttribute("aria-selected", String(i === selected));
  });

  if (!history.length || elapsed - history[history.length - 1][0] >= 0.095) history.push([elapsed, s.h, surface]);
  while (elapsed - history[0][0] > 30) history.shift();
  const values = history.flatMap(([, height, ground]) => [height, ground]);
  const low = 10 * Math.floor(min(0, ...values) / 10), high = 10 * Math.ceil(max(10, ...values) / 10);
  chartScale.textContent = `Aircraft and surface, ${low} to ${high} m`;
  const w = (chart.width = chart.clientWidth * devicePixelRatio), h = (chart.height = chart.clientHeight * devicePixelRatio);
  if (!w) return;
  const g = chart.getContext("2d")!, style = getComputedStyle(document.body);
  for (const [at, name] of [[1, "--signal"], [2, "--muted"]] as const) {
    g.strokeStyle = style.getPropertyValue(name);
    g.lineWidth = 2 * devicePixelRatio;
    g.beginPath();
    for (const sample of history) g.lineTo(w * (1 - (elapsed - sample[0]) / 30), 4 + ((high - sample[at]) * (h - 8)) / (high - low));
    g.stroke();
  }
}

function frame(next: Frame): void {
  last = next;
  draw(next);
  const now = performance.now();
  if (now - written < 100) return;
  written = now;
  write(next);
}

// The mouse. -----------------------------------------------------------------

/** What a cockpit switch does, by the channel the kit gives it. */
function operate(channel: string, back: boolean): void {
  if (channel === "trim") settings.trim = clamp(settings.trim + (back ? -5 : 5), -100, 100);
  else if (channel === "flaps") settings.flaps = (settings.flaps + (back ? 40 : 5)) % 45;
  else {
    const key = (channel === "gear" ? "gearDown" : channel === "spoilersArmed" ? "spoilers" : channel) as FlagKey;
    settings[key] = !settings[key];
  }
  sync();
}

function click(event: PointerEvent): void {
  if (!last) return;
  const bounds = overlay.getBoundingClientRect();
  const u = ((event.clientX - bounds.left) * overlay.width) / bounds.width;
  const v = ((event.clientY - bounds.top) * overlay.height) / bounds.height;
  const near = (point: Vec3, radius: (w: number) => number) => {
    const [x, y, w] = screen(point);
    const distance = hypot(x - u, y - v);
    return w > 0 && distance < radius(w) ? distance : Infinity;
  };
  if (INSIDE.includes(view)) {
    const hits = Object.values(plane.rig).filter((part) => part.switch)
      .map((part) => [near(part.pivot, (w) => (0.05 * focal) / w), part.switch!] as const)
      .filter(([distance]) => distance < Infinity)
      .sort((a, b) => a[0] - b[0]);
    if (hits.length) return operate(hits[0][1], event.shiftKey);
  }
  if (probes) {
    const hit = samplePoints(last.state, INSIDE.includes(view)).findIndex((point) => near(point, () => 10 * devicePixelRatio) < Infinity);
    if (hit >= 0) selected = hit;
  }
}

let drag: { x: number; y: number; moved: number } | null = null;
overlay.addEventListener("pointerdown", (event) => {
  overlay.setPointerCapture(event.pointerId);
  drag = { x: event.clientX, y: event.clientY, moved: 0 };
});
overlay.addEventListener("pointermove", (event) => {
  if (!drag) return;
  const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
  drag = { x: event.clientX, y: event.clientY, moved: drag.moved + abs(dx) + abs(dy) };
  if (INSIDE.includes(view) || event.shiftKey) {
    panX += dx / overlay.clientWidth;
    panY += dy / overlay.clientHeight;
  } else {
    orbit -= dx * 0.008;
    elevation = clamp(elevation + dy * 0.008, -1.57, 1.57);
  }
});
overlay.addEventListener("pointerup", (event) => {
  if (drag && drag.moved < 5) click(event);
  drag = null;
});
overlay.addEventListener("pointercancel", () => (drag = null));
overlay.addEventListener("wheel", (event) => {
  event.preventDefault();
  magnify = clamp(magnify * Math.exp(-event.deltaY * 0.0015), 0.36, 9);
}, { passive: false });

choose(plane.id);
