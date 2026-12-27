/**
 * `?test` in the address: `broland.test`, with what is needed to look at the
 * engine from a script. The page then draws on while it is hidden, keeps keys
 * that are held when it loses the focus, and leaves the saved world alone.
 */
import type { EngineStats, Vec3 } from "./contracts.ts";
import type { Globe } from "./globe.ts";
import { normalize } from "./nav/math.ts";
import type { Navigator } from "./nav/index.ts";
import type { Simulators } from "./sim/index.ts";
import type { WeatherSettings } from "./weather/index.ts";

// Scripts that run without a page load the engine's modules too.
export const TESTING = new URLSearchParams(globalThis.location?.search).has("test");

/** Milliseconds after which a frame starts without the browser asking for one, as it never does for a hidden page. */
const HIDDEN_FRAME = 100;
/** Frames in a row in which nothing loads and the exposure rests. */
const QUIET_FRAMES = 15;
/** Largest change of a resting exposure from one frame to the next. */
const RESTING = 0.002;
/** Milliseconds to look for rain or a storm. A place where the camera already is ends the wait too. */
const SEARCH = 5_000;
const DEGREE = Math.PI / 180;

export function requestTestFrame(frame: FrameRequestCallback): void {
  const run = (now: number): void => {
    cancelAnimationFrame(request);
    clearTimeout(timer);
    frame(now);
  };
  const request = requestAnimationFrame(run);
  const timer = setTimeout(() => run(performance.now()), HIDDEN_FRAME);
}

export interface TestView {
  /** Degrees. */
  readonly lat: number;
  readonly lon: number;
  /** Metres above the ground or water; 1.8 if left out. */
  readonly up?: number;
  /** Degrees clockwise from north, and below level. */
  readonly heading?: number;
  readonly down?: number;
}

export interface TestSettings {
  /** Seconds of the clock, `sim.time`. */
  readonly time?: number;
  /** As the Sky tab shows them: the day from 1, then the local hour, 0 to 24. */
  readonly day?: number;
  readonly hour?: number;
  readonly weather?: Partial<WeatherSettings>;
}

interface Parts {
  readonly canvas: HTMLCanvasElement;
  readonly navigator: Navigator;
  readonly sim: Simulators;
  readonly globe: () => Globe;
}

interface Shown {
  readonly stats: EngineStats;
  /** Milliseconds since the frame before. */
  readonly elapsed: number;
}

const median = (values: readonly number[]): number => values.toSorted((a, b) => a - b)[values.length >> 1];
const menu = (): HTMLSelectElement | null => document.querySelector(".places select");

/** Make it before anything is made on the device, or errors are missed. */
export class TestPage {
  /** What went wrong so far, each once, in the order it came: on the GPU, in shaders and in scripts. */
  readonly errors: string[] = [];
  private readonly watchers = new Set<(shown: Shown) => void>();
  private parts!: Parts;

  constructor(device: GPUDevice) {
    const note = (error: string): void => {
      if (!this.errors.includes(error)) this.errors.push(error);
    };
    device.addEventListener("uncapturederror", (event) => {
      // A broken pipeline fails several times a frame, which would drown the console.
      event.preventDefault();
      note(event.error.message);
    });
    void device.lost.then(({ message }) => note(`The graphics device was lost. ${message}`));
    const create = device.createShaderModule.bind(device);
    device.createShaderModule = (descriptor) => {
      const module = create(descriptor);
      void module.getCompilationInfo().then(({ messages }) => {
        for (const { type, lineNum, message } of messages) if (type === "error") note(`${descriptor.label ?? "shader"} line ${lineNum}: ${message}`);
      });
      return module;
    };
    window.addEventListener("error", ({ message }) => note(message));
    window.addEventListener("unhandledrejection", ({ reason }) => note(String(reason)));
    // Before the engine's and a game's own listeners, which let go of all keys.
    window.addEventListener("blur", (event) => event.target === window && event.stopImmediatePropagation(), true);
  }

  begin(parts: Parts): void {
    this.parts = parts;
  }

  /** Call at the end of each frame, before the browser takes the picture from the canvas. */
  frame(shown: Shown): void {
    for (const watch of this.watchers) watch(shown);
  }

  /** Follows frames until `watch` gives something, or fails with what `late` says. */
  private follow<T>(seconds: number, watch: (shown: Shown) => T | undefined, late: () => string): Promise<T> {
    return new Promise((resolve, reject) => {
      const end = (): void => {
        clearTimeout(timer);
        this.watchers.delete(step);
      };
      const step = (shown: Shown): void => {
        const result = watch(shown);
        if (result === undefined) return;
        end();
        resolve(result);
      };
      const timer = setTimeout(() => {
        end();
        reject(new Error(late()));
      }, seconds * 1000);
      this.watchers.add(step);
    });
  }

  /**
   * Resolves when all that is in view has loaded and the exposure rests. Fails at once if anything
   * went wrong so far: WebKit freezes a page after half a minute of GPU errors.
   */
  async ready(seconds = 60): Promise<void> {
    const { globe } = this.parts;
    let quiet = 0, last = 0;
    const loading = (): boolean => globe().progress < 1 || !!document.querySelector("#loading");
    const failed = await this.follow(seconds, () => {
      if (this.errors.length) return true;
      const { exposure } = globe();
      quiet = !loading() && Math.abs(exposure / last - 1) < RESTING ? quiet + 1 : 0;
      last = exposure;
      return quiet < QUIET_FRAMES ? undefined : false;
    }, () => {
      const waiting = Object.entries(globe().systems).filter(([, settled]) => !settled).map(([name]) => name);
      return `Not ready after ${seconds} s: ${loading() ? `${Math.floor(globe().progress * 100)}% loaded, waiting for ${waiting.join(", ") || "terrain or plants"}` : "the exposure still changes"}`;
    });
    if (failed) throw new Error(this.errors.join("\n"));
  }

  /** The names `go` takes in this world. */
  get places(): string[] {
    return [...(menu()?.options ?? [])].map(({ value }) => value).filter(Boolean);
  }

  /** Goes to a place of the menu, by its name, and waits until it is ready. */
  async go(name: string): Promise<void> {
    if (!this.places.includes(name)) throw new Error(`No place "${name}" here. There are: ${this.places.join(", ")}`);
    const { navigator, sim } = this.parts;
    sim.look(null);
    const from = navigator.view.surfacePos.join(), began = performance.now(), select = menu()!;
    select.value = name;
    select.dispatchEvent(new Event("change"));
    const note = document.querySelector<HTMLElement>(".places p")!;
    // Rain and thunderstorms are looked for first, and may be nowhere.
    await this.follow(20, () => !note.hidden || navigator.view.surfacePos.join() !== from || performance.now() - began > SEARCH || undefined, () => "No frames were drawn.");
    if (!note.hidden) throw new Error(note.textContent!);
    await this.ready();
  }

  /** Holds the camera at a place and waits until it is ready. `sim.look(null)` gives it back to the keys. */
  async stand({ lat, lon, up = 1.8, heading = 0, down = 5 }: TestView): Promise<void> {
    const { sim } = this.parts;
    const at = { lat, lon }, { north, east, up: above, point } = sim.frame(at);
    const [ahead, right, under] = [Math.cos(heading * DEGREE) * Math.cos(down * DEGREE), Math.sin(heading * DEGREE) * Math.cos(down * DEGREE), Math.sin(down * DEGREE)];
    const forward = north.map((n, i) => n * ahead + east[i] * right - above[i] * under) as unknown as Vec3;
    // Roads, rivers and painting load around the camera, so the ground is asked for from above it.
    sim.look({ position: point(0, 0, 5000), forward });
    await this.ready();
    const [{ ground, water }] = await sim.read([at]);
    sim.look({ position: point(0, 0, Math.max(ground, water?.height ?? -Infinity) + up), forward });
    await this.ready();
  }

  /** Sets the clock and the weather, and waits until the picture is ready. */
  async set({ time, day, hour, weather }: TestSettings): Promise<void> {
    const { navigator, globe } = this.parts;
    if (weather) {
      const own = globe().weather;
      if (!own) throw new Error("The weather of this world cannot be set.");
      own.set(weather);
    }
    if (time !== undefined) navigator.setTime(time);
    if (day !== undefined) navigator.setDayOfYear(day - 1);
    if (hour !== undefined) navigator.setLocalTime(hour);
    await this.ready();
  }

  /** The next frame as a PNG in a data URL, without the interface. */
  picture(): Promise<string> {
    const { canvas } = this.parts;
    return this.follow(10, () => canvas.toDataURL("image/png"), () => "No frame was drawn for 10 s.");
  }

  /** Holds keys by their codes, such as "KeyW", and lets go. */
  async hold(codes: string | readonly string[], seconds: number): Promise<void> {
    const send = (type: string): void => {
      for (const code of [codes].flat()) this.parts.canvas.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true }));
    };
    send("keydown");
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
    send("keyup");
  }

  /** Follows the frames for some seconds. Times are in ms; the GPU's is null in a browser that does not tell. */
  async measure(seconds = 5) {
    const frames: Shown[] = [];
    const end = performance.now() + seconds * 1000;
    await this.follow(seconds + 10, (shown) => (frames.push(shown), performance.now() > end || undefined), () => "No frames were drawn.");
    const { cpuMs, gpuBytes, renderScale } = frames.at(-1)!.stats;
    const times = frames.map(({ elapsed }) => elapsed), gpu = frames.flatMap(({ stats: { gpuMs } }) => gpuMs ?? []);
    return {
      frames: frames.length,
      frameMs: { median: median(times), worst: Math.max(...times) },
      gpuMs: gpu.length ? { least: Math.min(...gpu), median: median(gpu) } : null,
      cpuMs, gpuBytes, renderScale,
      ...this.page,
    };
  }

  /** Where and when the page is, to be kept with every picture and number. */
  get state() {
    const { navigator, globe, sim } = this.parts;
    const { surfacePos, altitudeGround } = navigator.view, [x, y, z] = normalize(surfacePos);
    return {
      body: globe().placed.body.name,
      lat: Math.asin(z) / DEGREE,
      lon: Math.atan2(y, x) / DEGREE,
      altitude: altitudeGround,
      time: sim.time,
      day: navigator.dayOfYear + 1,
      hour: navigator.localTime,
      weather: globe().weather?.settings ?? null,
      ...this.page,
    };
  }

  /** What decides how a browser treats the page. */
  private get page() {
    const { canvas } = this.parts;
    return { hidden: document.hidden, focus: document.hasFocus(), window: [innerWidth, innerHeight], pixelRatio: devicePixelRatio, canvas: [canvas.width, canvas.height] };
  }
}
