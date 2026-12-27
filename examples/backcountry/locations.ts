/** What the game and the world script both use. */
import list from "./locations.json";

export interface Location {
  id: string;
  name: string;
  biome: string;
  lat: number;
  lon: number;
  /** Degrees east of north. */
  heading: number;
  /** The vehicle that starts here unless another is chosen. */
  vehicle?: string;
}

export const LOCATIONS: Location[] = list;

export const WORLD_NAME = "Backcountry";
