/** The Air tab: what the atmosphere is made of. */
import { element } from "../shell/dom.ts";
import { PRESETS, type Air, type AirSettings, type Colour } from "../sky/air.ts";
import { choiceRow, colourRow, sliderRow, switchRow, type Control } from "./controls.ts";
import type { EditHistory, Tab } from "./types.ts";

type Preset = keyof typeof PRESETS;
type KeysOf<T> = { [K in keyof AirSettings]: AirSettings[K] extends T ? K : never }[keyof AirSettings];

/** Slider positions: the square root of the share of the largest value, which leaves room for thin air. */
const STEPS = 200;

const times = (v: number): string => `${v < 10 ? v.toFixed(2) : v.toFixed(1)}×`;
const km = (v: number): string => `${v < 10 ? v.toFixed(1) : v.toFixed(0)} km`;
const percent = (v: number): string => `${Math.round(v * 100)}%`;

export class AirTab implements Tab {
  readonly id = "air";
  readonly title = "Air";
  private preset!: Control<Preset>;
  private readonly shows: ((settings: AirSettings) => void)[] = [];
  private shown: AirSettings | null = null;
  /** The air as it was when the gesture under way began. */
  private before: AirSettings | null = null;

  constructor(private readonly air: Air, private readonly history: EditHistory) {}

  mount(body: HTMLElement): void {
    this.preset = choiceRow<Preset>(body, "Planet", [
      { id: "earth", name: "Earth" }, { id: "mars", name: "Mars-like" }, { id: "dense", name: "Dense" }, { id: "none", name: "No air" },
    ], (id) => this.change(PRESETS[id]));

    this.heading(body, "Gas");
    this.slider(body, "density", "Density", 20, times);
    this.colour(body, "colour", "Colour it scatters");
    this.slider(body, "falloff", "Thins out over", 50, km, 0.5);

    this.heading(body, "Dust");
    this.slider(body, "dust", "Amount", 100, times);
    this.colour(body, "dustColour", "Dust colour");
    this.slider(body, "dustAbsorption", "Absorption", 1, percent);
    this.slider(body, "dustFalloff", "Dust thins out over", 50, km, 0.5);
    this.slider(body, "glow", "Glow around the sun", 0.95, percent);
    const tint = sliderRow(body, "Glow colour", -0.3, 0.3, 0.01, ["Red", "Blue"], (glowTint) => this.drag({ glowTint }),
      (v) => (Math.abs(v) < 0.005 ? "Even" : `${percent(Math.abs(v) / 0.3)} ${v < 0 ? "redder" : "bluer"}`));
    this.gesture(tint.row, (s) => tint.set(s.glowTint));

    this.heading(body, "Absorbing layer");
    this.slider(body, "absorb", "Strength", 20, times);
    this.colour(body, "absorbColour", "Colour it absorbs");
    this.slider(body, "absorbAltitude", "Altitude", 100, km);
    this.slider(body, "absorbThickness", "Thickness", 100, km, 1);
    element(body, "p", "", "On the Earth this is ozone, which keeps the sky blue at dusk.");

    this.heading(body, "Whole atmosphere");
    this.slider(body, "height", "Height", 200, km, 20);
    this.slider(body, "ground", "Light from the ground", 1, percent);
    const clouds = switchRow(body, "Clouds", (on) => this.change({ clouds: on }));
    const shafts = switchRow(body, "Light shafts", (on) => this.change({ shafts: on }));
    this.shows.push((s) => clouds.set(s.clouds), (s) => shafts.set(s.shafts));
    element(body, "p", "", "Shafts are the shadows of mountains and clouds in the air: clearest in dusty air under a low sun.");
  }

  private heading(body: HTMLElement, text: string): void {
    element(body, "h3", "h-label", text);
  }

  private slider(body: HTMLElement, key: KeysOf<number>, label: string, most: number, format: (value: number) => string, least = 0): void {
    const value = (at: number): number => least + (most - least) * (at / STEPS) ** 2;
    // The exact value where the slider's nearest step stands for one.
    let exact = NaN;
    const row = sliderRow(body, label, 0, STEPS, 1, [format(least), format(most)], (at) => this.drag({ [key]: value(at) }),
      (at) => format(Number.isNaN(exact) ? value(at) : exact));
    this.gesture(row.row, (s) => {
      exact = s[key];
      row.set(Math.sqrt(Math.max(0, exact - least) / (most - least)) * STEPS);
      exact = NaN;
    });
  }

  private colour(body: HTMLElement, key: KeysOf<Colour>, label: string): void {
    const row = colourRow(body, label, (colour) => this.drag({ [key]: colour }));
    this.gesture(row.row, (s) => row.set(s[key]));
  }

  private drag(change: Partial<AirSettings>): void {
    this.before ??= this.air.settings;
    this.air.set(change);
  }

  /** One undo step per gesture on the row's input. */
  private gesture(row: HTMLElement, show: (settings: AirSettings) => void): void {
    this.shows.push(show);
    const input = row.querySelector("input")!;
    input.addEventListener("pointerdown", () => (this.before = null));
    input.addEventListener("change", () => {
      if (this.before) this.record(this.before);
      this.before = null;
      this.shown = null;
    });
  }

  private change(change: Partial<AirSettings>): void {
    const before = this.air.settings;
    this.air.set(change);
    this.record(before);
  }

  private record(before: AirSettings): void {
    const after = this.air.settings;
    this.history.record({ undo: () => this.air.set(before), redo: () => this.air.set(after) });
  }

  refresh(): void {
    const { settings } = this.air;
    if (settings === this.shown) return;
    this.shown = settings;
    // The slider under the pointer has its value already.
    if (!this.before) for (const show of this.shows) show(settings);
    const keys = Object.keys(settings) as (keyof AirSettings)[];
    const same = (Object.keys(PRESETS) as Preset[]).find((id) => keys.every((key) => String(PRESETS[id][key]) === String(settings[key])));
    this.preset.set((same ?? "") as Preset);
  }
}
