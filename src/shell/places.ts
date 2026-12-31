/** Menu of places to jump to: on Terra one per biome, a city, the lights of many, a storm, the rain, a thunderstorm and two eclipses. */
import { selectRow } from "../studio/controls";
import { element } from "./dom";

/** Degrees north and east. */
export interface Spot {
  readonly lat: number;
  readonly lon: number;
  /** Where to look on arrival, degrees clockwise from north. */
  readonly facing?: number;
  /** Time of the clock, s, for what is dark or hidden at others. */
  readonly time?: number;
  /** Come in the afternoon if it is dark there. */
  readonly byDay?: true;
  /** Fly this many metres above the sea and look down on the land, at an hour of the local time. */
  readonly above?: number;
  /** Degrees below level to look then, 42 if left out. */
  readonly tilt?: number;
  readonly hour?: number;
}

/** Something to be seen from a spot at one time of the clock, s: the star or another body, by name. */
export interface Sight extends Spot {
  readonly time: number;
  readonly toward: string;
}

/**
 * Null is the start, "storm" wherever the sea is rough just now, "rain" where it pours, "thunder" near the tower that flashes most,
 * "aurora" under one on a clear night and "aurora above" over it in space, "galaxy" where the Milky Way rises by night.
 */
export type Place = Spot | Sight | "storm" | "rain" | "thunder" | "aurora" | "aurora above" | "galaxy" | null;

export type Places = readonly (readonly [name: string, place: Place])[];

/** On every body. */
export const START: Places = [["Start", null]];

export const TERRA_PLACES: Places = [
  ...START,
  ["Temperate forest", { lat: -32.469, lon: -164.538 }],
  ["Rainforest", { lat: -20.12, lon: 175.539 }],
  ["Savanna", { lat: -14.147, lon: -160.152 }],
  ["Shrubland", { lat: -20.338, lon: 128.869 }],
  ["Steppe", { lat: -43.769, lon: -165.959 }],
  ["Desert", { lat: -34.41, lon: -166.12 }],
  ["Wetland", { lat: -46.26295, lon: -158.18 }],
  ["Boreal forest", { lat: -48.315, lon: -163.133 }],
  ["Tundra", { lat: -53.378, lon: -152.643 }],
  ["Mountains", { lat: -37.62, lon: -164.903 }],
  // On a street, looking to the towers.
  ["City", { lat: -6.32985, lon: 128.19922, facing: 123, byDay: true }],
  // Over a gulf whose shores the harbours trace.
  ["City lights", { lat: 32, lon: 56, facing: 0, above: 450_000, hour: 23 }],
  // Towards one of the largest, from beside it.
  ["City glow", { lat: -28.36, lon: -44.692, facing: 0, above: 900, tilt: -5, hour: 22 }],
  ["Aurora", "aurora"],
  ["Aurora from orbit", "aurora above"],
  ["Milky Way", "galaxy"],
  ["Storm at sea", "storm"],
  ["Rain", "rain"],
  ["Thunderstorm", "thunder"],
  // Both total, at their middle.
  ["Solar eclipse", { lat: 5.818, lon: 36.01, time: 47_243_160, toward: "Sun" }],
  ["Lunar eclipse", { lat: -34.41, lon: -166.12, time: 173_662_200, toward: "Luna" }],
];

const MARS_PLACES: Places = [
  ...START,
  ["Canyon rim", { lat: -12.20107, lon: 286.83086, facing: 0 }],
  ["Canyon floor", { lat: -12.05, lon: 286.5, facing: 200 }],
  ["Olympus Mons, summit", { lat: 18.04869, lon: 226.08547, facing: 45 }],
  ["Olympus Mons, cliff", { lat: 24, lon: 226.2, facing: 200 }],
  ["Dune field", { lat: -45.6446, lon: 37.444, facing: 150 }],
  ["North cap", { lat: 86, lon: 120, facing: 300, time: 0 }],
  ["Edge of the north cap", { lat: 83.961, lon: 314.2355, facing: 290, time: 0 }],
  // Its midsummer.
  ["South cap", { lat: -86.1938, lon: 310.5806, facing: 0, time: 42_523_225 }],
  ["Hellas basin", { lat: -42, lon: 70 }],
  ["Northern plains", { lat: 40, lon: 150 }],
];

const PHOBOS_PLACES: Places = [
  ...START,
  ["Rim of Stickney", { lat: -2.6, lon: 290.35, facing: 84, time: 3_060 }],
  ["Floor of Stickney", { lat: 1, lon: 311, facing: 90, time: 0 }],
];

const DEIMOS_PLACES: Places = [
  ...START,
  ["Edge of the southern hollow", { lat: -31, lon: 261, facing: 195, time: 0 }],
];

/** Of the worlds of bare ground, by name. */
export const BARE_PLACES: Readonly<Record<string, Places>> = { Mars: MARS_PLACES, Phobos: PHOBOS_PLACES, Deimos: DEIMOS_PLACES };

export class PlacesMenu {
  private readonly root: HTMLElement;
  private readonly note: HTMLElement;

  constructor(parent: HTMLElement, list: Places, go: (place: Place) => void) {
    const places = new Map(list);
    const body = this.root = element(parent, "div", "places");
    const menu = selectRow(body, "Go to", [["", "Choose a place"], ...list.map(([name]) => [name, name] as const)], (name) => {
      const place = places.get(name);
      this.say("");
      if (place !== undefined) go(place);
      // The camera moves on, so no place stays chosen, and each can be chosen again.
      menu.set("");
    });
    this.note = element(body, "p");
    this.note.setAttribute("role", "status");
    this.note.hidden = true;
  }

  remove(): void {
    this.root.remove();
  }

  /** Shows why the camera stayed, until the next choice. */
  say(text: string): void {
    this.note.textContent = text;
    this.note.hidden = text === "";
  }
}
