/** The other bodies of the system as seen from the camera, once a frame, for whatever draws them or is lit by them. */
import type { Vec3, ViewState } from "../contracts.ts";
import { addScaled, length, normalize, quatConjugate, quatMul, rotate, scale, sub, type MQuat, type MVec3 } from "../nav/math.ts";
import type { Placed, System } from "./body.ts";
import { bodyRotation, bodyState } from "./system.ts";

/** All in metres and in the surface axes of the body the camera is at. */
export interface Neighbour {
  readonly placed: Placed;
  /** From the camera to its centre, and how far that is. */
  readonly offset: Vec3;
  readonly distance: number;
  /** From the centre of the body the camera is at to its own. */
  readonly centre: Vec3;
  /** Unit direction from it to the star. */
  readonly toStar: Vec3;
  /** Turns its own surface axes into ours. */
  readonly rotation: Readonly<MQuat>;
}

interface Entry {
  readonly placed: Placed;
  readonly offset: MVec3;
  distance: number;
  readonly centre: MVec3;
  readonly toStar: MVec3;
  readonly rotation: MQuat;
}

export class Neighbours {
  private readonly entries: Entry[];
  private readonly here: MVec3 = [0, 0, 0];
  private readonly there: MVec3 = [0, 0, 0];
  private readonly velocity: MVec3 = [0, 0, 0];
  private readonly back: MQuat = [0, 0, 0, 1];

  constructor(private readonly system: System, private readonly at: Placed) {
    this.entries = system.bodies.filter((placed) => placed !== at).map((placed) => ({
      placed, offset: [0, 0, 0], distance: 0, centre: [0, 0, 0], toStar: [0, 0, 0], rotation: [0, 0, 0, 1],
    }));
  }

  /** Every body but the one the camera is at. */
  get all(): readonly Neighbour[] {
    return this.entries;
  }

  update({ time, surfacePos }: Pick<ViewState, "time" | "surfacePos">): void {
    const { system, here, there, velocity, back } = this;
    bodyState(system, this.at, time, here, velocity);
    quatConjugate(bodyRotation(system, this.at, time, back), back);
    for (const entry of this.entries) {
      bodyState(system, entry.placed, time, there, velocity);
      normalize(scale(rotate(back, there, entry.toStar), -1, entry.toStar), entry.toStar);
      rotate(back, sub(there, here, entry.centre), entry.centre);
      addScaled(entry.centre, surfacePos, -1, entry.offset);
      entry.distance = length(entry.offset);
      quatMul(back, bodyRotation(system, entry.placed, time, entry.rotation), entry.rotation);
    }
  }
}
