/** What the planet's air is made of: its controls, presets and saving, and the values the sky's shaders read. */
import type { Json, Section } from "../studio/types.ts";

/** Linear red, green and blue, 0 to 1. */
export type Colour = readonly [number, number, number];

export interface AirSettings {
  /** Gas, as a multiple of the Earth's. */
  readonly density: number;
  /** What the gas scatters, relative to its strongest colour. */
  readonly colour: Colour;
  /** Kilometres in which the gas thins to a third. */
  readonly falloff: number;
  /** Dust and haze, as a multiple of the Earth's. */
  readonly dust: number;
  readonly dustColour: Colour;
  /** Share of the light the dust swallows, on top of its colour. */
  readonly dustAbsorption: number;
  readonly dustFalloff: number;
  /** How tightly dust throws light forward, 0 to 0.95. */
  readonly glow: number;
  /** Positive makes the glow around the sun bluer, negative redder. */
  readonly glowTint: number;
  /** A layer that only absorbs, as ozone does on the Earth. */
  readonly absorb: number;
  readonly absorbColour: Colour;
  /** Middle and full thickness of that layer, kilometres. */
  readonly absorbAltitude: number;
  readonly absorbThickness: number;
  /** Top of the atmosphere, kilometres. */
  readonly height: number;
  /** Share of light the ground returns to the air. */
  readonly ground: number;
  readonly clouds: boolean;
  /** Mountains and clouds cast their shadows through the air. */
  readonly shafts: boolean;
}

/** Earth's strongest scattering and absorption per kilometre: Hillaire 2020, table 1. */
const GAS = 33.1e-3;
const DUST = 4.44e-3;
const OZONE = 1.881e-3;

const EARTH: AirSettings = {
  density: 1, colour: [5.802 / 33.1, 13.558 / 33.1, 1], falloff: 8,
  dust: 1, dustColour: [1, 1, 1], dustAbsorption: 0.1, dustFalloff: 1.2, glow: 0.8, glowTint: 0,
  absorb: 1, absorbColour: [0.65 / 1.881, 1, 0.085 / 1.881], absorbAltitude: 25, absorbThickness: 30,
  height: 100, ground: 0.3, clouds: true, shafts: true,
};

export const PRESETS = {
  earth: EARTH,
  mars: {
    ...EARTH, density: 0.05, falloff: 11, dust: 8, dustColour: [0.98, 0.85, 0.62], dustAbsorption: 0.02, dustFalloff: 11,
    glow: 0.72, glowTint: 0.12, absorb: 0, height: 120, ground: 0.2, clouds: false,
  },
  dense: {
    // Dust above the gas: blue gas on top would turn it grey from space.
    ...EARTH, density: 1.5, dust: 40, dustColour: [1, 0.82, 0.46], dustAbsorption: 0.02, dustFalloff: 12,
    glow: 0.7, absorb: 0, height: 150, clouds: false,
  },
  none: { ...EARTH, density: 0, dust: 0, absorb: 0, clouds: false },
} satisfies Record<string, AirSettings>;

/** Largest value of each number, which are all at least 0 but the glow's tint. */
const MOST: Partial<Record<keyof AirSettings, number>> = {
  density: 20, falloff: 50, dust: 100, dustAbsorption: 1, dustFalloff: 50, glow: 0.95, glowTint: 0.3,
  absorb: 20, absorbAltitude: 100, absorbThickness: 100, height: 200, ground: 1,
};
/** Lengths that are divided by. */
const LEAST: Partial<Record<keyof AirSettings, number>> = { falloff: 0.5, dustFalloff: 0.5, absorbThickness: 1, height: 20, glowTint: -0.3 };

const isColour = (value: unknown): value is Colour =>
  Array.isArray(value) && value.length === 3 && value.every((x) => typeof x === "number" && x >= 0 && x <= 1);

/** Floats that `pack` writes. */
export const AIR_FLOATS = 28;

/** Light the gas and dust take from a green ray straight down, which stands for how thick the air is. */
const thickness = (air: AirSettings): number =>
  air.density * GAS * air.colour[1] * air.falloff + air.dust * DUST * air.dustFalloff;

export class Air {
  readonly section: Section;
  /** Counts changes, for those who keep something made from the settings. */
  version = 0;
  private now: AirSettings = EARTH;
  private changed: () => void = () => {};

  constructor() {
    this.section = {
      key: "air",
      save: () => ({ json: this.now as unknown as Json }),
      load: (data) => this.load(data?.json ?? null),
      onChange: (listener) => (this.changed = listener),
    };
  }

  get settings(): AirSettings {
    return this.now;
  }

  set(change: Partial<AirSettings>): void {
    this.now = { ...this.now, ...change };
    this.version++;
    this.changed();
  }

  /** Writes the end of sky_Uniforms in common.wgsl, with `haze` times the dust of the settings. */
  pack(out: Float32Array, at: number, haze = 1): void {
    const air = this.now;
    const dust = air.dust * haze * DUST;
    const share = thickness(air) / thickness(EARTH);
    const night = 0.15 + 0.85 * Math.min(1, share);
    out.set(air.colour.map((c) => air.density * GAS * c), at);
    out[at + 3] = air.falloff;
    out.set(air.dustColour.map((c) => dust * c * (1 - air.dustAbsorption)), at + 4);
    out[at + 7] = air.dustFalloff;
    out.fill(dust, at + 8, at + 11);
    out[at + 11] = air.height;
    // Green on red's side: in the middle, the way from the blue glow to red dust would lead through green.
    out.set([-1, -0.25, 1].map((side) => Math.min(0.95, Math.max(0, air.glow + side * air.glowTint))), at + 12);
    out[at + 15] = air.ground;
    out.set(air.absorbColour.map((c) => air.absorb * OZONE * c), at + 16);
    out[at + 19] = air.absorbAltitude;
    // Airglow and scattered starlight, which take air.
    out.set([0.1 * night, 0.14 * night, 0.23 * night], at + 20);
    out[at + 23] = air.absorbThickness / 2;
    // out[at + 24] says whether there are light shafts this frame: see Sky.
  }

  private load(json: Json): void {
    const next: Record<string, unknown> = { ...EARTH };
    if (json !== null) {
      const saved: Record<string, unknown> = { shafts: true, ...(json as object) };
      for (const [key, usual] of Object.entries(EARTH)) {
        const value = saved[key];
        const id = key as keyof AirSettings;
        const fits = typeof usual === "number"
          ? typeof value === "number" && value >= (LEAST[id] ?? 0) && value <= MOST[id]!
          : typeof usual === "boolean" ? typeof value === "boolean" : isColour(value);
        if (!fits) throw new Error(`Air setting ${key} cannot be read.`);
        next[key] = value;
      }
    }
    this.now = next as unknown as AirSettings;
    this.version++;
  }
}
