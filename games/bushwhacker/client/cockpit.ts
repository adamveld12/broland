/**
 * A plane's gauges and the pilot's seat, both from its GLB: the kit's
 * instruments.mjs paints the gauges on a canvas, which is drawn on the node
 * `InstrumentPanel`; the node `PilotEye` says where the pilot looks from.
 */
import type { Vec3, ViewState } from "../../../src/contracts.ts";
import type { Scene } from "../../../src/scene.ts";
import { loadScreen, screens, type Screen } from "../../../examples/shared/screen.ts";
import { modelFile, type PlaneId, type PlaneState } from "./flight.ts";
import { fromFlight, paintPanel } from "./assets/instruments.mjs";
import type { Channel } from "./pilot.ts";

/** The pilot's eye in the model: x right, y up, z aft, and how far it looks down, radians. */
export interface Eye { at: Vec3; tilt: number }

/** Milliseconds between paintings: 30 a second. */
const AGAIN = 1000 / 30;

export interface Cockpit {
  readonly eye: Eye;
  /** Of the wings, metres. */
  readonly span: number;
  /** The cargo ramp's hinge in the model, or null without one. */
  readonly ramp: Vec3 | null;
  /** The switch under a point of the view as last drawn, `x` and `y` from its top left, of `width` by `height`. */
  pick(x: number, y: number, width: number, height: number): Channel | null;
  /**
   * Draws the panel. Its gauges are painted, when it is time, only for a `pilot`
   * looking at them: from outside they keep their last picture.
   */
  draw(pass: GPURenderPassEncoder, view: ViewState, position: Vec3, axes: readonly (readonly number[])[], state: PlaneState, pilot: boolean): void;
}

/** Returns a function that loads the cockpit of a plane's model. */
export function cockpits(scene: Scene): (id: PlaneId) => Promise<Cockpit> {
  const screen = screens(scene);

  return async (id) => {
    const { vertices, nodes } = await loadScreen(`${modelFile(id)}.glb`, "InstrumentPanel");
    const config = nodes.find((node) => node.name === "Aircraft")!.extras!.broland as { span: number; cockpit: { textureSize: [number, number] } };
    const switches = nodes.filter((node) => node.extras?.switch).map((node) => ({ channel: node.extras!.switch as Channel, at: node.translation! }));
    // Half the way between neighbours, or a little less: a click takes one switch only.
    const reach = 0.45 * Math.abs(switches[1].at[0] - switches[0].at[0]);
    let seen: { view: ViewState; position: Vec3; axes: readonly (readonly number[])[] } | null = null;
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = config.cockpit.textureSize;
    // Kept in ordinary memory: WebKit takes tens of milliseconds to copy a canvas
    // that the graphics card holds, which stalls the frame.
    canvas.getContext("2d", { willReadFrequently: true });
    const panel: Screen = screen(vertices, canvas.width, canvas.height);
    // Every view of the game travels with the plane.
    panel.ridesCamera = true;
    const { translation, rotation } = nodes.find((node) => node.name === "PilotEye")!;
    let painted = -Infinity;
    return {
      // The camera of the file is turned about x only.
      eye: { at: translation!, tilt: -2 * Math.atan2(rotation![0], rotation![3]) },
      span: config.span,
      ramp: nodes.find((node) => node.name === "CargoRamp")?.translation ?? null,
      pick(px, py, width, height) {
        if (!seen) return null;
        const { view, position, axes } = seen;
        const [x, y, z, w] = view.orientation;
        const tan = Math.tan(view.fovY / 2);
        const a = (2 * px / width - 1) * tan * width / height, b = (1 - 2 * py / height) * tan;
        // The ray in surface axes: ahead, `a` to the right and `b` up.
        const ray = [
          -2 * (x * z + w * y) + a * (1 - 2 * (y * y + z * z)) + b * 2 * (x * y - w * z),
          -2 * (y * z - w * x) + a * 2 * (x * y + w * z) + b * (1 - 2 * (x * x + z * z)),
          -(1 - 2 * (x * x + y * y)) + a * 2 * (x * z - w * y) + b * 2 * (y * z + w * x),
        ];
        const inModel = (v: readonly number[]): number[] => axes.map((axis) => axis[0] * v[0] + axis[1] * v[1] + axis[2] * v[2]);
        const from = inModel(view.surfacePos.map((c, i) => c - position[i])), to = inModel(ray);
        const length = Math.hypot(...to);
        let best: Channel | null = null, nearest = reach;
        for (const { channel, at } of switches) {
          // The lever stands out of the panel, towards +z.
          const d = [at[0] - from[0], at[1] - from[1], at[2] + 0.012 - from[2]];
          const along = (d[0] * to[0] + d[1] * to[1] + d[2] * to[2]) / length;
          const miss = Math.hypot(...d.map((c, i) => c - along * to[i] / length));
          if (along > 0 && miss < nearest) {
            best = channel;
            nearest = miss;
          }
        }
        return best;
      },
      draw(pass, view, position, axes, state, pilot) {
        seen = { view, position, axes };
        const time = performance.now();
        // A millisecond early, or a 60 Hz screen would get 20 a second.
        if (pilot && time - painted > AGAIN - 1) {
          painted = time;
          paintPanel(canvas, fromFlight(state), config);
          panel.show(canvas);
        }
        panel.draw(pass, view, position, axes);
      },
    };
  };
}
