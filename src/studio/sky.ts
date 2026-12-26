/** The Sky tab: the local time of day, the season and the weather. */
import { PLANET } from "../contracts.ts";
import type { Navigator } from "../nav/index.ts";
import { button, element, press } from "../shell/dom.ts";
import type { Weather, WeatherSettings } from "../weather/index.ts";
import { sliderRow, type Control } from "./controls.ts";
import type { EditHistory, Tab } from "./types.ts";

/** Slider step, hours: one minute. */
const MINUTE = 1 / 60;

function clock(hours: number): string {
  const minutes = Math.round(hours * 60) % 1440;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

type Slider = "humidity" | "temperature" | "stability" | "wind" | "speed";

const percent = (value: number): string => `${Math.round(Math.abs(value) * 100)}%`;

type Row = readonly [
  Slider, label: string, min: number, max: number, step: number, ends: readonly [string, string], hint: string, format: (value: number) => string,
];

const SLIDERS: readonly Row[] = [
  ["humidity", "Humidity", -1, 1, 0.05, ["Dry", "Moist"], "Drier air clears the sky; moister air fills it and lowers the cloud base.",
    (v) => (v === 0 ? "Normal" : `${percent(v)} ${v < 0 ? "drier" : "moister"}`)],
  ["temperature", "Temperature", -10, 10, 0.5, ["−10", "+10"], "Warmer air builds taller clouds and stronger tropical storms.",
    (v) => (v === 0 ? "Normal" : `${v > 0 ? "+" : ""}${v} °C`)],
  ["stability", "Stability", -1, 1, 0.05, ["Low", "High"], "Stable air makes low sheets; unstable air makes towering clouds.",
    (v) => (v === 0 ? "Normal" : `${percent(v)} ${v < 0 ? "unstable" : "stable"}`)],
  ["wind", "Wind strength", 0, 3, 0.1, ["0×", "3×"], "How fast winds carry clouds and storms; at zero storms neither form nor fade.", (v) => `${v.toFixed(1)}×`],
  ["speed", "Weather speed", 0.25, 2, 0.25, ["0.25×", "2×"], "How fast the weather changes, on top of the time buttons.", (v) => `${v}×`],
];

export class SkyTab implements Tab {
  readonly id = "sky";
  readonly title = "Sky";
  private time!: Control<number>;
  private day!: Control<number>;
  private shownTime = -1;
  private shownDay = -1;
  private readonly sliders: (readonly [Slider, Control<number>])[] = [];
  private pause!: HTMLButtonElement;
  private shownWeather: WeatherSettings | null = null;
  /** The weather as it was when the slider gesture under way began. */
  private before: WeatherSettings | null = null;

  constructor(private readonly navigator: Navigator, private readonly weather: Weather, private readonly history: EditHistory) {}

  mount(body: HTMLElement): void {
    const days = Math.floor(PLANET.yearLength / PLANET.dayLength);
    this.time = sliderRow(body, "Time of day", 0, 24 - MINUTE, MINUTE, ["0h", "24h"], (hours) => this.navigator.setLocalTime(hours), clock);
    this.day = sliderRow(body, "Season", 0, days - 1, 1, ["1", String(days)], (day) => this.navigator.setDayOfYear(day), (day) => `Day ${day + 1} of ${days}`);
    for (const [key, label, min, max, step, ends, hint, format] of SLIDERS) {
      const control = sliderRow(body, label, min, max, step, ends, (value) => {
        this.before ??= this.weather.settings;
        this.weather.set({ [key]: value });
      }, format);
      // One undo step per gesture. A drag that ends where it began sends no change.
      const input = control.row.querySelector("input")!;
      input.addEventListener("pointerdown", () => (this.before = null));
      input.addEventListener("change", () => {
        if (this.before) this.record(this.before);
        this.before = null;
      });
      element(body, "p", "", hint);
      this.sliders.push([key, control]);
    }
    const actions = element(body, "div", "actions");
    this.pause = button(actions, "Pause weather", () => this.change({ paused: !this.weather.settings.paused }));
    button(actions, "New weather", () => this.change({ seed: 1 + Math.floor(Math.random() * 1_000_000) }));
    element(body, "p", "", "Pause holds the clouds still; New weather puts different storms and fronts in the sky.");
  }

  private change(change: Partial<WeatherSettings>): void {
    const before = this.weather.settings;
    this.weather.set(change);
    this.record(before);
  }

  private record(before: WeatherSettings): void {
    const after = this.weather.settings;
    this.history.record({ undo: () => this.weather.set(before), redo: () => this.weather.set(after) });
  }

  refresh(): void {
    const time = Math.round(this.navigator.localTime / MINUTE);
    const day = Math.floor(this.navigator.dayOfYear);
    if (time !== this.shownTime) {
      this.shownTime = time;
      this.time.set(time * MINUTE);
    }
    if (day !== this.shownDay) {
      this.shownDay = day;
      this.day.set(day);
    }
    const settings = this.weather.settings;
    if (settings !== this.shownWeather) {
      this.shownWeather = settings;
      for (const [key, control] of this.sliders) control.set(settings[key]);
      press(this.pause, settings.paused);
    }
  }
}
