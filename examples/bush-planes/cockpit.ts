/**
 * A plane's gauges and the pilot's seat, both from its GLB: the kit's
 * instruments.mjs paints the gauges on a canvas, which is drawn on the node
 * `InstrumentPanel`; the node `PilotEye` says where the pilot looks from.
 */
import type { Vec3, ViewState } from "../../src/contracts.ts";
import type { Scene } from "../../src/scene.ts";
import { loadScreen, screens, type Screen } from "../shared/screen.ts";
import type { PlaneId, PlaneState } from "./flight.ts";
import { fromFlight, paintPanel } from "./assets/instruments.mjs";

/** The pilot's eye in the model: x right, y up, z aft, and how far it looks down, radians. */
export interface Eye { at: Vec3; tilt: number }

/** Metres within which the gauges are kept up to date. */
const RANGE = 30;
/** Milliseconds between paintings: 30 a second. */
const AGAIN = 1000 / 30;

export interface Cockpit {
  readonly eye: Eye;
  /** Paints the gauges, if they can be seen and it is time, and draws them. */
  draw(pass: GPURenderPassEncoder, view: ViewState, position: Vec3, axes: readonly (readonly number[])[], state: PlaneState): void;
}

/** Returns a function that loads the cockpit of a plane, once each. */
export function cockpits(scene: Scene): (id: PlaneId) => Promise<Cockpit> {
  const screen = screens(scene);
  const canvas = document.createElement("canvas");
  canvas.width = 1440;
  canvas.height = 640;
  // Kept in ordinary memory: WebKit takes tens of milliseconds to copy a canvas
  // that the graphics card holds, which stalls the frame.
  canvas.getContext("2d", { willReadFrequently: true });
  const loaded = new Map<PlaneId, Promise<Cockpit>>();

  const load = async (id: PlaneId): Promise<Cockpit> => {
    const { vertices, nodes } = await loadScreen(`${id}.glb`, "InstrumentPanel");
    const panel: Screen = screen(vertices, canvas.width, canvas.height);
    // Every view of the game travels with the plane.
    panel.ridesCamera = true;
    const config = nodes.find((node) => node.name === "Aircraft")!.extras!.broland as object;
    const { translation, rotation } = nodes.find((node) => node.name === "PilotEye")!;
    let painted = -Infinity;
    return {
      // The camera of the file is turned about x only.
      eye: { at: translation!, tilt: -2 * Math.atan2(rotation![0], rotation![3]) },
      draw(pass, view, position, axes, state) {
        const time = performance.now();
        // A millisecond early, or a 60 Hz screen would get 20 a second.
        if (time - painted > AGAIN - 1 && panel.seen(view, position, axes, RANGE)) {
          painted = time;
          paintPanel(canvas, fromFlight(state), config);
          panel.show(canvas);
        }
        panel.draw(pass, view, position, axes);
      },
    };
  };
  return (id) => {
    let cockpit = loaded.get(id);
    if (!cockpit) loaded.set(id, (cockpit = load(id)));
    return cockpit;
  };
}
