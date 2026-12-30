/**
 * The world being edited: the sections of its planet and the camera, saved as
 * one document, automatically in the browser and on request as a file.
 */
import type { Body } from "../bodies/body.ts";
import type { CameraState, Navigator } from "../nav/index.ts";
import type { Section, SectionData } from "../studio/types.ts";
import type { Weather, WeatherSettings } from "../weather/index.ts";
import { decode, encode, type WorldDocument } from "./file.ts";
import { readSaved, writeSaved } from "./store.ts";

const UNTITLED = "Untitled world";
/** Quiet after the last change before it is saved, ms. */
const SAVE_DELAY = 2000;
/** How often the camera is looked at, ms. */
const CAMERA_CHECK = 1000;
const ELSEWHERE = "Another tab of this site has saved since this one loaded. Autosave is off here: export to keep this world, or reload for the other.";

export interface WorldStatus {
  /** When the world was last autosaved, ms since the epoch. */
  readonly saved: number | null;
  /** There are changes not yet saved. */
  readonly dirty: boolean;
  readonly error: string | null;
}

export interface WorldOptions {
  readonly sections: readonly Section[];
  readonly navigator: Navigator;
  readonly weather: Weather;
}

/** A weather and a clock that are shown in place of the world's own, and not saved. */
export interface Sky {
  /** Seconds of the clock, as `sim.time`. */
  readonly time?: number;
  readonly weather?: Partial<WeatherSettings>;
  /** Seconds of that weather gone by when it is shown; 0 if left out. */
  readonly weatherTime?: number;
}

/** What a game that drives the clock and weather gives each frame; `weather` is laid over what is shown. */
export type Driven = () => Required<Sky>;

export class World {
  private title = UNTITLED;
  private saved: number | null = null;
  private error: string | null = null;
  /** The revision of the autosave this page last read or wrote. */
  private revision = 0;
  /** Set when autosaving would destroy something: another tab's work or an unreadable save. */
  private blocked = false;
  /** Counts changes to what the world file holds, against the count last saved. */
  private changes = 0;
  private savedChanges = 0;
  private moved = false;
  private loading = false;
  private timer = 0;
  private watch = 0;
  private pose = "";
  /** Where the camera was when it left for another world. */
  private left: CameraState | null = null;
  /** The world's own weather and clocks while a passing sky is shown; they are what is saved. */
  private own: { readonly weather: SectionData; readonly time: number; readonly weatherTime: number } | null = null;
  private driver: Driven | null = null;
  /** Another world is being put in place, which the driver must not write into. */
  private swapping = false;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly body: Body, private readonly options: WorldOptions) {
    for (const section of options.sections) {
      section.onChange(() => {
        if (!this.loading) this.touch();
      });
    }
  }

  get name(): string {
    return this.title;
  }

  set name(name: string) {
    if (name === this.title) return;
    this.title = name || UNTITLED;
    this.touch();
  }

  get status(): WorldStatus {
    return { saved: this.saved, dirty: this.changes !== this.savedChanges || this.moved, error: this.error };
  }

  /** Calls the listener when the name or status changes; returns an unsubscribe function. */
  onChange(listener: () => void): void {
    this.listeners.add(listener);
  }

  /** Loads the autosaved world, with its camera or beside another world. Call once, when every section is ready. */
  async restore(withCamera: boolean): Promise<void> {
    await this.run(async () => {
      try {
        const { world, camera } = await readSaved();
        if (!world) return;
        this.revision = world.revision;
        const document = await decode(world.file);
        await this.replace(camera?.revision === world.revision ? { ...document, camera: camera.camera } : document, withCamera);
        this.saved = world.at;
      } catch (error) {
        this.blocked = true;
        this.error = `The autosaved world could not be loaded and is kept as it is. ${message(error)} Start a new world or import one to replace it.`;
      }
    });
  }

  /** Loads what `export` gave when it could not be saved, beside another world. It is still to be saved. */
  async resume(file: Blob): Promise<void> {
    await this.run(async () => this.replace(await decode(file), false));
    this.changes++;
  }

  /** Begins saving, once the camera is in this world. */
  start(): void {
    this.pose = this.cameraPose();
    if (this.changes !== this.savedChanges) this.schedule();
    this.watch = window.setInterval(() => {
      const pose = this.cameraPose();
      if (pose === this.pose) return;
      this.pose = pose;
      this.moved = true;
      this.schedule();
    }, CAMERA_CHECK);
    addEventListener("visibilitychange", this.hidden);
    this.notify();
  }

  /** Ends the saving, with what is not yet saved. The camera may leave as soon as this is called. */
  async stop(): Promise<void> {
    clearInterval(this.watch);
    removeEventListener("visibilitychange", this.hidden);
    this.moved ||= this.cameraPose() !== this.pose;
    this.left = this.options.navigator.saveState();
    await this.flush();
  }

  private get camera(): CameraState {
    const camera = this.left ?? this.options.navigator.saveState();
    return this.own ? { ...camera, time: this.own.time, weatherTime: this.own.weatherTime } : camera;
  }

  /**
   * Shows another sky without making it the world's; null brings the world's own
   * back. The weather starts at a set time of its own, so that a seed always gives the same.
   */
  async sky(sky: Sky | null): Promise<void> {
    await this.run(() => this.show(sky));
  }

  /**
   * Takes the clock and weather from `source` every frame, without saving them;
   * null gives the world's own back.
   */
  async drive(source: Driven | null): Promise<void> {
    await this.run(async () => {
      if (source) {
        this.own ??= await this.capture();
        this.driver = source;
      } else if (this.driver) await this.show(null);
    });
  }

  /** Call once a frame before the camera moves. True while the clocks are driven, and are not to run by themselves. */
  advance(): boolean {
    if (!this.driver) return false;
    if (!this.swapping) {
      const { navigator, weather } = this.options;
      const { time, weather: settings, weatherTime } = this.driver();
      navigator.driveTime(time);
      weather.drive(settings, weatherTime, navigator.view.weatherTime);
    }
    return true;
  }

  private async capture(): Promise<NonNullable<World["own"]>> {
    const { navigator, weather: { section } } = this.options;
    const { time, weatherTime } = navigator.saveState();
    return { weather: await section.save(), time, weatherTime };
  }

  private async show(sky: Sky | null): Promise<void> {
    const { navigator, weather: { section } } = this.options;
    const own = this.own ?? await this.capture();
    this.driver = null;
    let shown = own.weather, { weatherTime } = own;
    if (sky) {
      shown = { json: { ...(own.weather.json as object), ...sky.weather, offset: 0, windShift: 0 } };
      weatherTime = sky.weatherTime ?? 0;
    }
    await section.load(shown);
    this.own = sky ? own : null;
    navigator.loadState({ ...navigator.saveState(), weatherTime });
    navigator.setTime(sky?.time ?? own.time);
  }

  private readonly hidden = (): void => {
    if (document.visibilityState === "hidden" && this.status.dirty) void this.flush();
  };

  async newWorld(): Promise<void> {
    await this.run(() => this.swap(async () => {
      await this.load(new Map());
      this.options.navigator.reset();
      this.title = UNTITLED;
    }));
  }

  async export(): Promise<Blob> {
    return this.run(async () => encode(await this.document()));
  }

  /** Replaces the world with the file's, or rejects with a message for the user and changes nothing. */
  async import(file: Blob): Promise<void> {
    await this.run(async () => {
      const document = await decode(file);
      await this.swap(() => this.replace(document));
    });
  }

  /** Puts in a world the user chose, so it may replace a save that could not be read. */
  private async swap(put: () => Promise<void>): Promise<void> {
    this.swapping = true;
    try {
      await put();
      // A driven sky stays, over the new world's own.
      this.own = this.driver ? await this.capture() : null;
    } finally {
      this.swapping = false;
    }
    if (this.error !== ELSEWHERE) {
      this.blocked = false;
      this.error = null;
    }
    this.touch();
  }

  /** One thing at a time, so a save never sees a half-loaded world. */
  private run<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task);
    this.queue = result.catch(() => {});
    return result;
  }

  private async document(): Promise<WorldDocument> {
    const sections = new Map<string, SectionData>();
    for (const section of this.options.sections) sections.set(section.key, await section.save());
    if (this.own) sections.set(this.options.weather.section.key, this.own.weather);
    return { name: this.title, planets: [{ seed: this.body.seed, sections }], camera: this.camera };
  }

  private async replace({ name, planets: [planet], camera }: WorldDocument, withCamera = true): Promise<void> {
    if (planet.seed !== this.body.seed) throw new Error(`This world is of another planet (seed ${planet.seed}).`);
    const known = new Set(this.options.sections.map((s) => s.key));
    const unknown = [...planet.sections.keys()].find((key) => !known.has(key));
    if (unknown) throw new Error(`This world has a part this build does not know: ${unknown}.`);
    const { navigator } = this.options;
    const before = navigator.saveState();
    const kept = (await this.document()).planets[0].sections;
    try {
      if (withCamera) navigator.loadState(camera);
      await this.load(planet.sections);
    } catch (error) {
      console.error(error);
      if (withCamera) navigator.loadState(before);
      await this.load(kept);
      throw new Error("This world file is damaged or incomplete.");
    }
    this.title = name;
  }

  private async load(sections: ReadonlyMap<string, SectionData>): Promise<void> {
    this.loading = true;
    try {
      for (const section of this.options.sections) await section.load(sections.get(section.key) ?? null);
    } finally {
      this.loading = false;
    }
  }

  private cameraPose(): string {
    const { frame, position, orientation, walking } = this.options.navigator.saveState();
    // Rounded, as standing still rewrites the last digits.
    return [frame, walking, this.options.navigator.jumps, ...position.map((x) => x.toFixed(2)), ...orientation.map((x) => x.toFixed(4))].join();
  }

  private touch(): void {
    this.changes++;
    this.schedule();
  }

  /** Saves a while after the first unsaved change; later ones do not put it off. */
  private schedule(): void {
    this.timer ||= window.setTimeout(() => void this.flush(), SAVE_DELAY);
    this.notify();
  }

  private flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = 0;
    return this.run(async () => {
      const { changes } = this;
      if (this.blocked || (changes === this.savedChanges && !this.moved)) return;
      this.moved = false;
      try {
        const at = Date.now();
        // A move alone claims no revision, so an idle page cannot take over from one being edited.
        const world = changes !== this.savedChanges || this.revision === 0 ? { at, file: await encode(await this.document()) } : undefined;
        if (await writeSaved(this.revision, this.camera, world)) {
          if (world) this.revision++;
          this.saved = at;
          this.savedChanges = changes;
          this.error = null;
        } else {
          this.blocked = true;
          this.moved = true;
          this.error = ELSEWHERE;
        }
      } catch (error) {
        this.moved = true;
        this.error = `Autosave failed; the last good save is kept. ${message(error)}`;
      }
      this.notify();
    });
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
