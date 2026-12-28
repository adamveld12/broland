/**
 * What marks the airfields in the world: cones along the runway, boards at its
 * ends, buoys on water, a windsock that turns with the wind and a tall beacon.
 * The shapes are made here and drawn through `broland.scene`.
 */
import type { Vec3, ViewState } from "../../../src/contracts.ts";
import type { Scene } from "../../../src/scene.ts";
import type { Probe, Simulators } from "../../../src/sim/index.ts";
import { painter, type Model, type Part } from "../../../examples/shared/model.ts";
import { along, type Airfield } from "./airfields-shared.ts";

type Colour = readonly [number, number, number];
const ORANGE: Colour = [0.9, 0.18, 0.01], WHITE: Colour = [0.8, 0.8, 0.78], RED: Colour = [0.6, 0.02, 0.01];
const YELLOW: Colour = [0.85, 0.55, 0.02], DARK: Colour = [0.06, 0.06, 0.07];

/** A tapered, eight-sided piece of a cone from `y0` to `y1`, around the y axis, or with `lying` along -z. */
function tube(part: Part, colour: Colour, r0: number, r1: number, y0: number, y1: number, lying = false): Part {
  const first = part.vertices.length / 11;
  for (let i = 0; i <= 8; i++) {
    const a = (i / 8) * 2 * Math.PI;
    for (const [r, y] of [[r0, y0], [r1, y1]]) {
      const x = r * Math.cos(a), z = r * Math.sin(a);
      // No normals: the shader makes flat faces.
      part.vertices.push(...(lying ? [x, z, -y] : [x, y, z]), 0, 0, 0, ...colour, 0.7, 0);
    }
  }
  for (let i = 0; i < 8; i++) {
    const a = first + 2 * i;
    part.indices.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
  }
  return part;
}

const part = (): Part => ({ name: "marker", vertices: [], indices: [] });

const SHAPES = {
  cone: tube(tube(tube(part(), ORANGE, 0.55, 0.36, 0, 0.5), WHITE, 0.36, 0.22, 0.5, 0.85), ORANGE, 0.22, 0.02, 0.85, 1.4),
  board: tube(tube(part(), WHITE, 1.6, 1.6, 0, 0.5), RED, 1.1, 0, 0.5, 2.6),
  buoy: tube(tube(tube(part(), ORANGE, 0.5, 0.9, -0.3, 0.6), ORANGE, 0.9, 0.3, 0.6, 1.2), WHITE, 0.3, 0.05, 1.2, 2.2),
  pole: tube(part(), DARK, 0.12, 0.08, 0, 7),
  /** Lies along -z from its mouth, which hangs at the top of the pole. */
  sock: tube(tube(tube(tube(part(), ORANGE, 0.75, 0.65, 0, 1.2, true), WHITE, 0.65, 0.55, 1.2, 2.4, true), ORANGE, 0.55, 0.45, 2.4, 3.6, true), WHITE, 0.45, 0.35, 3.6, 4.8, true),
  /** A mast with bands and a fat lamp, to be seen from some kilometres. */
  beacon: tube(tube(tube(tube(tube(tube(part(), WHITE, 1.4, 1.2, 0, 15), RED, 1.2, 1, 15, 30), WHITE, 1, 0.8, 30, 45), RED, 0.8, 0.6, 45, 60), YELLOW, 0.6, 5, 60, 65), YELLOW, 5, 0, 65, 70),
};
type Shape = keyof typeof SHAPES;

interface Marker {
  readonly shape: Shape;
  /** Unit direction from the planet's centre, and the direction along the runway. */
  readonly up: Vec3;
  readonly ahead: Vec3;
  model: Model;
  position: Vec3 | null;
  axes: Vec3[];
}

/** Metres from the camera within which an airfield is marked; small things only nearer. */
const FAR = 25_000, NEAR = 4_000;
/** Seconds between looks at the ground and the wind under the markers. */
const AGAIN = 1;

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v: Vec3): Vec3 => {
  const length = Math.hypot(...v) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
};

/** Where the markers of a runway or water lane stand: metres along it and to its right. */
function layout({ surface, length, width }: Airfield): [Shape, number, number][] {
  const out: [Shape, number, number][] = [];
  const side = width / 2 + 1.5, half = length / 2;
  const water = surface === "water";
  // About every 100 m on a long runway, which stays well within the points that all probes share.
  const spans = Math.max(8, Math.round(length / 100));
  for (let i = 0; i <= spans; i++) for (const s of [-side, side]) out.push([water ? "buoy" : "cone", (i / spans - 0.5) * length, s]);
  if (!water) for (const a of [-half - 6, half + 6]) for (const s of [-side - 2, side + 2]) out.push(["board", a, s]);
  // Well clear of the wings.
  out.push(["pole", 0, side + 18], ["sock", 0, side + 18], ["beacon", -half * 0.4, side + 45]);
  return out;
}

export class Markers {
  private readonly fields = new Map<Airfield, Marker[]>();
  private readonly paint: ReturnType<typeof painter>;
  private waited = AGAIN;
  /** Under the buoys nearest the camera, which rock on the waves and wakes. */
  private readonly probe: Probe;
  private busy = false;

  constructor(private readonly sim: Simulators, scene: Scene, private readonly airfields: readonly Airfield[]) {
    this.paint = painter(scene);
    this.probe = sim.probe({ wakes: true });
    scene.add((pass, view) => this.draw(pass, view));
  }

  /** Call once a frame; `camera` is where the view is, in surface axes. */
  update(camera: Vec3, dt: number): void {
    this.rock(camera);
    if (this.busy || (this.waited += dt) < AGAIN) return;
    this.waited = 0;
    const here = unit(camera);
    const distance = (field: Airfield): number => {
      const up = along(this.sim.body.radius, field, 0);
      return this.sim.body.radius * Math.hypot(up[0] - here[0], up[1] - here[1], up[2] - here[2]);
    };
    // One airfield at a time: a read holds its points for a few frames, and all probes share 128.
    const near = this.airfields.filter((field) => distance(field) < FAR).sort((a, b) => distance(a) - distance(b));
    for (const field of this.fields.keys()) if (!near.includes(field)) this.fields.delete(field);
    const next = near.find((field) => !this.fields.has(field)) ?? near[this.turn++ % (near.length || 1)];
    if (next) void this.look(next);
  }

  private turn = 0;

  /** Floats the buoys of the lane nearest the camera. */
  private rock(camera: Vec3): void {
    const R = this.sim.body.radius;
    const away = ({ position }: Marker): number => Math.hypot(...position!.map((c, i) => c - camera[i]));
    const lanes = [...this.fields.values()].map((markers) => markers.filter(({ shape, position }) => shape === "buoy" && position)).filter((buoys) => buoys.length && away(buoys[0]) < NEAR);
    if (!lanes.length) return;
    const buoys = lanes.reduce((near, lane) => (away(lane[0]) < away(near[0]) ? lane : near));
    this.probe.sample(buoys.map(({ up }) => [up[0] * R, up[1] * R, up[2] * R] as const)).forEach(({ water }, i) => {
      if (!water) return;
      const buoy = buoys[i], radius = R + water.height;
      buoy.position = [buoy.up[0] * radius, buoy.up[1] * radius, buoy.up[2] * radius];
      const right = unit(cross(buoy.ahead, water.normal));
      buoy.axes = [right, [...water.normal], cross(right, water.normal)];
    });
  }

  private async look(field: Airfield): Promise<void> {
    const R = this.sim.body.radius;
    this.busy = true;
    let markers = this.fields.get(field);
    if (!markers) {
      markers = layout(field).map(([shape, a, side]): Marker => {
        const up = along(R, field, a, side), next = along(R, field, a + 10, side);
        return { shape, up, ahead: unit([next[0] - up[0], next[1] - up[1], next[2] - up[2]]), model: this.paint([SHAPES[shape]]), position: null, axes: [] };
      });
    }
    const samples = await this.sim.read(markers.map(({ up }) => [up[0] * R, up[1] * R, up[2] * R] as const));
    markers.forEach((marker, i) => {
      const { up, ahead, shape } = marker;
      const { ground, depth, wind } = samples[i];
      // Once afloat, a buoy is moved by the water.
      if (shape === "buoy" && marker.position) return;
      const radius = R + ground + depth + (shape === "sock" ? 6.5 : 0);
      marker.position = [up[0] * radius, up[1] * radius, up[2] * radius];
      // -z is ahead: along the runway, or for the windsock downwind, drooping in light air.
      let forward = ahead;
      if (shape === "sock") {
        const lift = wind[0] * up[0] + wind[1] * up[1] + wind[2] * up[2];
        const level: Vec3 = [wind[0] - lift * up[0], wind[1] - lift * up[1], wind[2] - lift * up[2]];
        const full = Math.min(1, Math.hypot(...level) / 8);
        const to = unit(level);
        forward = unit([0, 1, 2].map((c) => to[c] * (0.25 + full) - up[c] * (1 - full)) as unknown as Vec3);
      }
      const right = unit(cross(forward, up));
      marker.axes = [right, cross(right, forward), [-forward[0], -forward[1], -forward[2]]];
    });
    this.fields.set(field, markers);
    this.busy = false;
  }

  private draw(pass: GPURenderPassEncoder, view: ViewState): void {
    for (const markers of this.fields.values()) {
      for (const { shape, position, axes, model } of markers) {
        if (!position) continue;
        if (shape !== "beacon" && Math.hypot(position[0] - view.surfacePos[0], position[1] - view.surfacePos[1], position[2] - view.surfacePos[2]) > NEAR) continue;
        model.draw(pass, view, position, axes);
      }
    }
  }
}
