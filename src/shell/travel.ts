/** The other bodies marked on the view, and the list of places to fly to. */
import type { Placed, System } from "../bodies/body.ts";
import { bodyState } from "../bodies/system.ts";
import type { ViewState } from "../contracts.ts";
import { addScaled, dot, length, sub, type MVec3 } from "../nav/math.ts";
import type { Travel } from "../nav/travel.ts";
import { selectRow } from "../studio/controls.ts";
import { button, element, onKey, press } from "./dom.ts";
import { MarkLayer, type Marker } from "./markers.ts";

/** Metres above the nearest body from which the others are marked, or half its radius if that is less. */
const MARKED_ABOVE = 100_000;
const TEXT_INTERVAL_MS = 100;

export class TravelControls {
  private readonly layer: MarkLayer;
  private readonly marks: readonly { readonly placed: Placed; readonly marker: Marker; readonly centre: MVec3 }[];
  /** Null in a game, which has no tools for travelling. */
  private readonly buttons: { readonly orbit: HTMLButtonElement; readonly land: HTMLButtonElement } | null = null;
  private readonly offset: MVec3 = [0, 0, 0];
  private readonly other: MVec3 = [0, 0, 0];
  private readonly velocity: MVec3 = [0, 0, 0];
  private lastText = 0;

  constructor(root: HTMLElement, controls: HTMLElement, private readonly system: System, private readonly travel: Travel, game: boolean) {
    this.layer = new MarkLayer(root);
    this.marks = system.bodies.map((placed) => ({
      placed, centre: [0, 0, 0] as MVec3, marker: this.layer.add(placed.body.name, game ? undefined : () => travel.fly(placed)),
    }));
    if (game) return;

    const body = element(controls, "div", "travel");
    const names = system.bodies.map(({ body: { name } }) => [name, name] as const);
    const menu = selectRow(body, "Travel", [["", "Fly to…"], ...names], (name) => {
      const placed = system.bodies.find((each) => each.body.name === name);
      if (placed) travel.fly(placed);
      // So that the same one can be chosen again.
      menu.set("");
    });
    const actions = element(body, "div", "actions");
    this.buttons = {
      orbit: button(actions, "Orbit (O)", () => travel.toggleOrbit()),
      land: button(actions, "Land", () => travel.land()),
    };
    onKey((code) => {
      if (code === "KeyO") travel.toggleOrbit();
    });
  }

  /** Call once per rendered frame, after the camera has moved. */
  update({ fovY }: ViewState): void {
    const { travel } = this;
    const now = performance.now();
    const textDue = now - this.lastText >= TEXT_INTERVAL_MS;
    if (textDue) {
      this.lastText = now;
      if (this.buttons) {
        const { orbit, land } = this.buttons;
        press(orbit, travel.orbiting);
        orbit.disabled = !travel.orbiting && !travel.canOrbit;
        land.disabled = !travel.canLand;
      }
    }
    if (!this.layer.shown) return;

    const { position, orientation, time } = travel;
    const nearest = travel.nearest(position, time);
    for (const { placed, centre } of this.marks) bodyState(this.system, placed, time, centre, this.velocity);
    const below = this.marks.find(({ placed }) => placed === nearest)!.centre;
    const high = length(sub(position, below, this.offset)) - nearest.body.radius > Math.min(MARKED_ABOVE, nearest.body.radius / 2);
    for (const { placed, marker, centre } of this.marks) {
      marker.visible = high && placed !== nearest;
      if (!marker.visible) continue;
      const { offset } = this;
      sub(centre, position, offset);
      this.layer.place(marker, orientation, fovY, offset[0], offset[1], offset[2]);
      marker.dimmed = this.hidden(placed, marker.distance);
      marker.distance -= placed.body.radius;
    }
    this.layer.draw(textDue);
  }

  /** Whether another body is in the way of the line to `target`, which `offset` holds. */
  private hidden(target: Placed, distance: number): boolean {
    const { offset, other } = this;
    for (const { placed, centre } of this.marks) {
      if (placed === target) continue;
      sub(centre, this.travel.position, other);
      const along = Math.max(0, Math.min(1, dot(other, offset) / distance ** 2));
      if (length(addScaled(other, offset, -along, other)) < placed.body.radius) return true;
    }
    return false;
  }
}
