import type { Body } from "../bodies/body.ts";
import { AU, type EngineStats, type FrameId, type Vec3, type ViewState } from "../contracts";
import { button, card, clock, element, fold, onKey, press } from "./dom";
import { Markers } from "./markers";

const TEXT_INTERVAL_MS = 100;
const FRAME_SAMPLES = 300;
const DEG = 180 / Math.PI;

const FRAMES: Record<FrameId, { name: string; speed: string; position: string }> = {
  surface: { name: "Surface", speed: "Ground speed", position: "Lat, long" },
  planet: { name: "Planet", speed: "Speed vs planet", position: "From centre" },
  system: { name: "Star system", speed: "Speed vs sun", position: "From sun" },
};

const HINTS = [
  ["Click", "capture the mouse"],
  ["WASD", "move"],
  ["Space / C", "up / down"],
  ["Q / E", "roll"],
  ["Shift", "boost"],
  ["Wheel", "speed"],
  ["F", "walk or fly"],
  ["1 2 3", "face sun, planet, start"],
  ["O", "hold an orbit"],
  ["[ ]", "time speed"],
  ["P", "pause"],
  ["/", "help"],
  ["H", "hide interface"],
  ["G", "debug view"],
  ["N", "markers"],
];

interface Row {
  label: HTMLElement;
  value: HTMLElement;
}

function rows<K extends string>(parent: HTMLElement, labels: Record<K, string>): Record<K, Row> {
  const list = element(parent, "dl");
  const result = {} as Record<K, Row>;
  for (const key in labels) {
    result[key] = { label: element(list, "dt", "h-label", labels[key]), value: element(list, "dd") };
  }
  return result;
}

function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

function showRow(row: Row, visible: boolean): void {
  if (row.value.hidden === visible) row.label.hidden = row.value.hidden = !visible;
}

/** m/s up to 100, km/h up to a kilometre a second, then km/s with thousands apart. */
function speedText(speed: number): string {
  if (speed < 99.95) return `${speed.toFixed(1)} m/s`;
  if (speed < 999.5) return `${Math.round(speed * 3.6).toLocaleString("en-US")} km/h`;
  const km = speed / 1000;
  const digits = km < 9.995 ? 2 : km < 99.95 ? 1 : 0;
  return `${km.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })} km/s`;
}

function distanceText(metres: number): string {
  const size = Math.abs(metres);
  if (size >= 0.01 * AU) return `${(metres / AU).toFixed(3)} AU`;
  if (size < 10_000) return `${metres.toFixed(size < 100 ? 1 : 0)} m`;
  const km = metres / 1000;
  return `${size < 1e6 ? km.toFixed(1) : Math.round(km).toLocaleString("en-US")} km`;
}

declare global {
  interface Performance {
    /** Chrome has it, Safari does not. */
    readonly memory?: { readonly usedJSHeapSize: number };
  }
}

const mebibytes = (bytes: number): string => `${(bytes / 2 ** 20).toFixed(0)} MiB`;

const POINTS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];

/** The wind's speed along the ground and the compass point it comes from. */
function windText([east, north]: Vec3): string {
  const speed = Math.hypot(east, north);
  if (speed < 0.05) return "Calm";
  return `${speed.toFixed(1)} m/s ${POINTS[Math.round(Math.atan2(-east, -north) * (8 / Math.PI) + 16) % 16]}`;
}

function latLongText([x, y, z]: Vec3): string {
  const lat = Math.atan2(z, Math.hypot(x, y)) * DEG;
  const lon = Math.atan2(y, x) * DEG;
  return `${Math.abs(lat).toFixed(4)}° ${lat < 0 ? "S" : "N"}, ${Math.abs(lon).toFixed(4)}° ${lon < 0 ? "W" : "E"}`;
}

export class Hud {
  /** The row of buttons at the top of the flight data's card. */
  readonly corner: HTMLElement;
  /** Under it, for the time controls and the places menu. */
  readonly controls: HTMLElement;
  private readonly markers: Markers;
  private readonly readout;
  private readonly debug;
  private readonly debugPanel: HTMLElement;
  /** Where the debug card's switches go. */
  readonly debugBody: HTMLElement;
  private readonly frameMs = new Float32Array(FRAME_SAMPLES);
  private readonly sorted = new Float32Array(FRAME_SAMPLES);
  private frameCount = 0;
  private lastFrame = 0;
  private lastText = -Infinity;

  /** In a `game` there is no help, and the flight data is hidden. */
  constructor(root: HTMLElement, private readonly game: boolean) {
    this.markers = new Markers(root);
    element(root, "div", "crosshair").setAttribute("aria-hidden", "true");

    const readout = fold(root, "BROLAND", "readout");
    readout.parentElement!.setAttribute("aria-label", "Flight data");
    // Above the readings, whose lines come and go.
    this.corner = element(readout, "div", "actions corner");
    this.controls = element(readout, "div", "rows");
    this.readout = rows(readout, {
      speed: "Speed",
      frame: "Coordinates",
      position: "Position",
      altitude: "Altitude",
      ground: "Above ground",
      hour: "Time of day",
      temperature: "Temperature",
      humidity: "Humidity",
      pressure: "Pressure",
      fall: "Precipitation",
      wind: "Wind",
      waves: "Waves",
      cursor: "Distance to cursor",
      mode: "Mode",
      time: "Time speed",
    });
    if (game) this.readout.speed.value.parentElement!.hidden = true;

    const debug = card(root, "debug", "Debug");
    this.debugPanel = debug.root;
    this.debugPanel.hidden = true;
    this.debugBody = debug.body;
    this.debug = rows(debug.body, {
      fps: "FPS",
      low: "1% low",
      cpu: "CPU",
      gpu: "GPU",
      drawn: "Tiles drawn",
      cached: "Tiles cached",
      pending: "Tiles pending",
      memory: "GPU memory",
      heap: "Heap memory",
      scale: "Render scale",
    });

    const toggleHelp = game ? null : this.help(root);

    onKey((code) => {
      if (code === "KeyH") root.classList.toggle("ui-hidden");
      else if (code === "Slash") toggleHelp?.();
      else if (code === "KeyN") this.markers.toggle();
      else if (code === "KeyG") {
        this.debugPanel.hidden = !this.debugPanel.hidden;
        this.lastText = -Infinity;
      }
    });
  }

  /** The card of keys, open at first, and its button; returns what opens and shuts it. */
  private help(root: HTMLElement): () => void {
    const keys = card(root, "help", "Help");
    const list = element(keys.body, "ul");
    for (const [key, action] of HINTS) {
      const item = element(list, "li");
      element(item, "kbd", "", key);
      item.append(action);
    }
    const toggle = (): void => show(keys.root.hidden !== false);
    const help = button(this.corner, "Help (/)", toggle);
    const show = (visible: boolean): void => {
      keys.root.hidden = !visible;
      press(help, visible);
    };
    show(true);
    button(keys.body, "Got it", () => show(false), "h-button primary");
    return toggle;
  }

  /**
   * Call once per rendered frame; the frame rate is measured from these calls.
   * `body` is the one the camera is at.
   * `cursor` is the distance to what is under the cursor, null for nothing.
   * `hour` is the local time, null in space. `wind` gives east, north and up at
   * the camera, null without air, `pressure` hPa at sea level, null where none is
   * known, and `waves` the sea's, null away from it. `air`
   * is in C and relative humidity 0 to 1, `falling` in mm of water an hour and the
   * share of it that is snow.
   */
  update(
    view: ViewState,
    body: Body,
    stats: EngineStats,
    timeScale: number,
    cursor: number | null,
    hour: number | null,
    wind: () => Vec3 | null,
    pressure: () => number | null,
    waves: () => { readonly significantHeight: number; readonly peakPeriod: number } | null,
    air: { readonly temperature: number; readonly humidity: number },
    falling: { readonly rate: number; readonly snow: number } | null,
  ): void {
    const now = performance.now();
    const interval = now - this.lastFrame;
    // Longer gaps are a hidden tab, not a slow frame.
    if (this.lastFrame > 0 && interval < 1000) this.frameMs[this.frameCount++ % FRAME_SAMPLES] = interval;
    this.lastFrame = now;
    const textDue = now - this.lastText >= TEXT_INTERVAL_MS;
    this.markers.update(view, body, textDue);
    if (!textDue) return;
    this.lastText = now;
    if (!this.debugPanel.hidden) this.updateDebug(stats);
    if (this.game) return;

    const r = this.readout;
    const frame = FRAMES[view.frame];
    setText(r.speed.label, frame.speed);
    setText(r.speed.value, view.boost ? `${speedText(view.speed)} · Shift` : speedText(view.speed));
    setText(r.frame.value, frame.name);
    setText(r.position.label, frame.position);
    setText(
      r.position.value,
      view.frame === "surface"
        ? latLongText(view.surfacePos)
        : view.frame === "planet"
          ? distanceText(Math.hypot(...view.planetPos))
          : `${(Math.hypot(...view.systemPos) / AU).toFixed(5)} AU`,
    );
    showRow(r.altitude, view.altitudeSea !== null);
    if (view.altitudeSea !== null) setText(r.altitude.value, distanceText(view.altitudeSea));
    const ground = view.altitudeGround;
    showRow(r.ground, ground !== null && ground < 10_000);
    if (ground !== null) setText(r.ground.value, distanceText(ground));
    showRow(r.hour, hour !== null);
    if (hour !== null) setText(r.hour.value, clock(hour));
    const blowing = wind();
    showRow(r.wind, blowing !== null);
    if (blowing !== null) setText(r.wind.value, windText(blowing));
    const weight = pressure();
    showRow(r.pressure, weight !== null);
    if (weight !== null) setText(r.pressure.value, `${weight.toFixed(0)} hPa`);
    const sea = waves();
    showRow(r.waves, sea !== null);
    if (sea !== null) setText(r.waves.value, `${sea.significantHeight.toFixed(1)} m, ${sea.peakPeriod.toFixed(0)} s`);
    const known = blowing !== null && falling !== null;
    for (const row of [r.temperature, r.humidity, r.fall]) showRow(row, known);
    if (known) {
      const { temperature, humidity } = air;
      const { rate, snow } = falling;
      // Adding 0 turns -0 into 0.
      setText(r.temperature.value, `${Math.round(temperature) + 0} °C`);
      setText(r.humidity.value, `${Math.round(humidity * 100)}%`);
      const kind = snow > 0.9 ? "Snow" : snow > 0.1 ? "Sleet" : "Rain";
      setText(r.fall.value, rate < 0.05 ? "None" : `${kind}, ${rate.toFixed(rate < 0.95 ? 1 : 0)} mm/h`);
    }
    setText(r.cursor.value, cursor === null ? "N/A" : distanceText(cursor));
    setText(r.mode.value, view.swimming ? "Swimming" : view.walking ? "Walking" : "Flying");
    setText(r.time.value, timeScale === 0 ? "Paused" : `${timeScale}×`);
  }

  private updateDebug(stats: EngineStats): void {
    const d = this.debug;
    const count = Math.min(this.frameCount, FRAME_SAMPLES);
    if (count > 0) {
      // Unfilled slots are zero and sort to the front.
      this.sorted.set(this.frameMs);
      this.sorted.sort();
      let total = 0;
      for (let i = FRAME_SAMPLES - count; i < FRAME_SAMPLES; i++) total += this.sorted[i];
      const worst = Math.ceil(count / 100);
      let slow = 0;
      for (let i = FRAME_SAMPLES - worst; i < FRAME_SAMPLES; i++) slow += this.sorted[i];
      setText(d.fps.value, ((1000 * count) / total).toFixed(0));
      setText(d.low.value, ((1000 * worst) / slow).toFixed(0));
    }
    setText(d.cpu.value, `${stats.cpuMs.toFixed(1)} ms`);
    setText(d.gpu.value, stats.gpuMs === null ? "n/a" : `${stats.gpuMs.toFixed(1)} ms`);
    setText(d.drawn.value, String(stats.tilesDrawn));
    setText(d.cached.value, String(stats.tilesCached));
    setText(d.pending.value, String(stats.tilesPending));
    setText(d.memory.value, mebibytes(stats.gpuBytes));
    setText(d.heap.value, performance.memory ? mebibytes(performance.memory.usedJSHeapSize) : "N/A");
    setText(d.scale.value, `${Math.round(stats.renderScale * 100)}%`);
  }
}
