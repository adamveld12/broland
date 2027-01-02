/** The picture's settings, kept in this browser and not in the world. */
import { MAX_LEVEL } from "../contracts.ts";

const STORAGE_KEY = "video";

const DEFAULTS = {
  /** Greatest width of the canvas, pixels; 0 for the display's own. */
  maxWidth: 1920,
  /** Pixels of the scene for each pixel of the canvas; above 1 the canvas has the display's own. */
  superResolution: 1,
  /** Fewer pixels than that while the GPU cannot keep up. */
  adaptive: true,
  fxaa: true,
  ssao: true,
  motionBlur: false,
  bloom: true,
  /** Share of the image that is bloom. */
  bloomStrength: 0.04,
  /** Stops of exposure over the automatic one. */
  brightness: 0,
  /** The interface's size, times what style.css draws it at. */
  uiScale: 1,
  // The parts of the rendering pipeline: one that is off does no work.
  flora: true,
  clouds: true,
  /** Rivers and lakes. */
  water: true,
  roads: true,
  towns: true,
  atmosphere: true,
  /** The terrain's tiles stay as chosen from where the camera was. */
  freezeTerrain: false,
  /** Levels taken off the terrain's finest, 0 for all. */
  terrainCoarser: 0,
};

export type VideoSettings = Readonly<typeof DEFAULTS>;

/** What each number may be: one of a list, or between two ends. */
export const MAX_WIDTHS = [1280, 1920, 2560, 3840, 0] as const;
export const SUPER_RESOLUTIONS = [1, 1.25, 1.33, 1.5, 2, 4] as const;
export const BLOOM_MOST = 0.2;
export const BRIGHTNESS_MOST = 2;
export const UI_SCALES = [0.75, 0.9, 1, 1.1, 1.25, 1.5] as const;
/** The coarsest the terrain's finest level may be set to. */
export const LEAST_DEPTH = 4;
/** Fired on `window` when the interface's size has changed. */
export const UI_SCALE_EVENT = "uiscale";

const VALID: { readonly [K in keyof VideoSettings]: (value: unknown) => boolean } = {
  maxWidth: (value) => MAX_WIDTHS.some((width) => width === value),
  superResolution: (value) => SUPER_RESOLUTIONS.some((factor) => factor === value),
  adaptive: (value) => typeof value === "boolean",
  fxaa: (value) => typeof value === "boolean",
  ssao: (value) => typeof value === "boolean",
  motionBlur: (value) => typeof value === "boolean",
  bloom: (value) => typeof value === "boolean",
  bloomStrength: (value) => typeof value === "number" && value >= 0 && value <= BLOOM_MOST,
  brightness: (value) => typeof value === "number" && Math.abs(value) <= BRIGHTNESS_MOST,
  uiScale: (value) => UI_SCALES.some((scale) => scale === value),
  flora: (value) => typeof value === "boolean",
  clouds: (value) => typeof value === "boolean",
  water: (value) => typeof value === "boolean",
  roads: (value) => typeof value === "boolean",
  towns: (value) => typeof value === "boolean",
  atmosphere: (value) => typeof value === "boolean",
  freezeTerrain: (value) => typeof value === "boolean",
  terrainCoarser: (value) => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_LEVEL - LEAST_DEPTH,
};

/** Anything missing or unusable gets its default. */
function read(): VideoSettings {
  let saved: unknown = null;
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
  } catch {
    // Not JSON: as if nothing was saved.
  }
  if (typeof saved !== "object" || saved === null) return DEFAULTS;
  const good = Object.entries(saved).filter(([key, value]) => Object.hasOwn(VALID, key) && VALID[key as keyof VideoSettings](value));
  return { ...DEFAULTS, ...Object.fromEntries(good) };
}

export class Video {
  private now = read();

  constructor() {
    this.scaleInterface();
  }

  get settings(): VideoSettings {
    return this.now;
  }

  set(change: Partial<VideoSettings>): void {
    this.now = { ...this.now, ...change };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(this.now));
    if (change.uiScale !== undefined) {
      this.scaleInterface();
      window.dispatchEvent(new Event(UI_SCALE_EVENT));
    }
  }

  /** --scale in style.css follows this. */
  private scaleInterface(): void {
    document.documentElement.style.setProperty("--ui-scale", String(this.now.uiScale));
  }

  /** Canvas pixels for each CSS pixel; `most` is the longest side the device allows. */
  pixelRatio(width: number, height: number, most: number): number {
    // Above one scene pixel a screen pixel the screen's are all there.
    const widest = this.now.superResolution > 1 ? most : this.now.maxWidth || most;
    return Math.min(devicePixelRatio, widest / Math.max(1, width), most / Math.max(1, width, height));
  }
}
