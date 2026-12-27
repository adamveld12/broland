/** The other bodies of the system as seen from the camera, once a frame, for whatever draws them or is lit by them. */
import { AU, type Vec3, type ViewState } from "../contracts.ts";
import { addScaled, length, normalize, quatConjugate, quatMul, rotate, scale, sub, type MQuat, type MVec3 } from "../nav/math.ts";
import type { Placed, System } from "./body.ts";
import { bodyRotation, bodyState, takeoverRadius } from "./system.ts";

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
  /** How bright the star is there, against 1 AU from it. */
  readonly sunlight: number;
  /** Turns its own surface axes into ours. */
  readonly rotation: Readonly<MQuat>;
}

interface Entry {
  readonly placed: Placed;
  readonly offset: MVec3;
  distance: number;
  readonly centre: MVec3;
  readonly toStar: MVec3;
  sunlight: number;
  readonly rotation: MQuat;
}

export class Neighbours {
  private readonly entries: Entry[];
  /** The body the camera is at, as it is seen from elsewhere. Its `centre` is from its parent's, if it has one. */
  readonly own: Neighbour & { distance: number; sunlight: number };
  /** What the body the camera is at goes round, unless that is the star. */
  readonly parent: Neighbour | undefined;
  /** From the centre of the body the camera is at, to where the nearest other world takes over. */
  handover = Infinity;
  private readonly reaches: number[];
  private readonly ownReach: number;
  private readonly ownOffset: MVec3 = [0, 0, 0];
  private readonly ownCentre: MVec3 = [0, 0, 0];
  private readonly ownStar: MVec3 = [0, 0, 0];
  private readonly here: MVec3 = [0, 0, 0];
  private readonly there: MVec3 = [0, 0, 0];
  private readonly velocity: MVec3 = [0, 0, 0];
  private readonly back: MQuat = [0, 0, 0, 1];

  constructor(private readonly system: System, private readonly at: Placed) {
    this.entries = system.bodies.filter((placed) => placed !== at).map((placed) => ({
      placed, offset: [0, 0, 0], distance: 0, centre: [0, 0, 0], toStar: [0, 0, 0], sunlight: 1, rotation: [0, 0, 0, 1],
    }));
    this.own = { placed: at, offset: this.ownOffset, distance: 0, centre: this.ownCentre, toStar: this.ownStar, sunlight: 1, rotation: [0, 0, 0, 1] };
    this.parent = this.entries.find(({ placed }) => placed.body.name === at.parent);
    this.reaches = this.entries.map(({ placed }) => takeoverRadius(system, placed));
    this.ownReach = takeoverRadius(system, at);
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
      entry.sunlight = (AU / length(there)) ** 2;
      normalize(scale(rotate(back, there, entry.toStar), -1, entry.toStar), entry.toStar);
      rotate(back, sub(there, here, entry.centre), entry.centre);
      addScaled(entry.centre, surfacePos, -1, entry.offset);
      entry.distance = length(entry.offset);
      quatMul(back, bodyRotation(system, entry.placed, time, entry.rotation), entry.rotation);
    }
    scale(surfacePos, -1, this.ownOffset);
    this.own.distance = length(surfacePos);
    this.own.sunlight = (AU / length(here)) ** 2;
    normalize(scale(rotate(back, here, this.ownStar), -1, this.ownStar), this.ownStar);
    if (this.parent) scale(this.parent.centre, -1, this.ownCentre);
    this.handover = this.ownReach;
    this.entries.forEach(({ centre }, i) => {
      const edge = length(centre) - this.reaches[i];
      // Within another's reach already, it ends at its own.
      if (edge > 0) this.handover = Math.min(this.handover, edge);
    });
  }
}
