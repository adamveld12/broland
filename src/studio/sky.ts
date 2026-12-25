/** The Sky tab: the local time of day and the season. */
import { PLANET } from "../contracts.ts";
import type { Navigator } from "../nav/index.ts";
import { sliderRow, type Control } from "./controls.ts";
import type { Tab } from "./types.ts";

/** Slider step, hours: one minute. */
const MINUTE = 1 / 60;

function clock(hours: number): string {
  const minutes = Math.round(hours * 60) % 1440;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export class SkyTab implements Tab {
  readonly id = "sky";
  readonly title = "Sky";
  private time!: Control<number>;
  private day!: Control<number>;
  private shownTime = -1;
  private shownDay = -1;

  constructor(private readonly navigator: Navigator) {}

  mount(body: HTMLElement): void {
    const days = Math.floor(PLANET.yearLength / PLANET.dayLength);
    this.time = sliderRow(body, "Time of day", 0, 24 - MINUTE, MINUTE, (hours) => this.navigator.setLocalTime(hours), clock);
    this.day = sliderRow(body, "Season", 0, days - 1, 1, (day) => this.navigator.setDayOfYear(day), (day) => `Day ${day + 1} of ${days}`);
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
  }
}
