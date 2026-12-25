/** Menu of places to jump to, one per biome. */
import { button, element } from "./dom";

/** Degrees north and east; null is the start. */
export type Place = { readonly lat: number; readonly lon: number } | null;

const PLACES: readonly (readonly [string, Place])[] = [
  ["Start", null],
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
];

export class PlacesMenu {
  constructor(root: HTMLElement, go: (place: Place) => void) {
    const panel = element(root, "div", "panel places");
    const list = element(panel, "div", "places-list");
    const show = (open: boolean): void => {
      list.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
    };
    for (const [name, place] of PLACES) {
      button(list, name, () => {
        go(place);
        show(false);
      });
    }
    const toggle = button(panel, "Go to", () => show(list.hidden === true));
    show(false);
  }
}
