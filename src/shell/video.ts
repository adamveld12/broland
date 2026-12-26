/** The picture's settings, kept in this browser and not in the world. */
const STORAGE_KEY = "video";

const DEFAULTS = {
  /** Greatest width of the canvas, pixels; 0 for the display's own. */
  maxWidth: 1920,
  /** Share of the canvas's resolution the scene is drawn at; 0 to follow the GPU's load. */
  renderScale: 0,
  fxaa: true,
  ssao: true,
  motionBlur: false,
  bloom: true,
  /** Share of the image that is bloom. */
  bloomStrength: 0.04,
  /** Stops of exposure over the automatic one. */
  brightness: 0,
};

export type VideoSettings = Readonly<typeof DEFAULTS>;

/** What each number may be: one of a list, or between two ends. */
export const MAX_WIDTHS = [1280, 1920, 2560, 3840, 0] as const;
export const RENDER_SCALES = [0, 1, 0.75, 0.5] as const;
export const BLOOM_MOST = 0.2;
export const BRIGHTNESS_MOST = 2;

const VALID: { readonly [K in keyof VideoSettings]: (value: unknown) => boolean } = {
  maxWidth: (value) => MAX_WIDTHS.some((width) => width === value),
  renderScale: (value) => RENDER_SCALES.some((scale) => scale === value),
  fxaa: (value) => typeof value === "boolean",
  ssao: (value) => typeof value === "boolean",
  motionBlur: (value) => typeof value === "boolean",
  bloom: (value) => typeof value === "boolean",
  bloomStrength: (value) => typeof value === "number" && value >= 0 && value <= BLOOM_MOST,
  brightness: (value) => typeof value === "number" && Math.abs(value) <= BRIGHTNESS_MOST,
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

  get settings(): VideoSettings {
    return this.now;
  }

  set(change: Partial<VideoSettings>): void {
    this.now = { ...this.now, ...change };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(this.now));
  }

  /** Canvas pixels for each CSS pixel; `most` is the longest side the device allows. */
  pixelRatio(width: number, height: number, most: number): number {
    return Math.min(devicePixelRatio, (this.now.maxWidth || most) / Math.max(1, width), most / Math.max(1, width, height));
  }
}
