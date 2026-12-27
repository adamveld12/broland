/** The system as a game sees it (`sim.bodies`): the bodies by name, their pull and a craft's state in another's axes. */
import { add, quatConjugate, rotate, sub, type MQuat, type MVec3 } from "../nav/math.ts";
import type { Vec3 } from "../contracts.ts";
import type { Body, Placed, System } from "./body.ts";
import { bodyAcceleration, bodyRotation, bodyState, convertState, gravityAt, placedOf, sphereOfInfluence, turnPeriod } from "./system.ts";

export interface State {
  readonly position: MVec3;
  readonly velocity: MVec3;
}

/** A body or the star. */
export interface World {
  readonly name: string;
  readonly radius: number;
  readonly mass: number;
  /** Radius within which its pull rules a craft's motion; Infinity for the star. */
  readonly sphereOfInfluence: number;
  /** One turn about its axis as it is drawn, s; undefined for the star, whose turn is not modelled. */
  readonly day: number | undefined;
  /** What it goes round; undefined for the star. */
  readonly parent: World | undefined;
  /** Its centre's position and velocity at a time of the clock, in the system's axes. */
  at(time: number): State;
}

/** A world that is not the star, with all its data. */
export type BodyWorld = World & Body;

export class Worlds {
  readonly star: World;
  /** The star first. */
  readonly all: readonly World[];
  private readonly byName = new Map<string, BodyWorld>();

  constructor(private readonly system: System) {
    const { name, radius, mass } = system.star;
    this.star = {
      name, radius, mass, sphereOfInfluence: Infinity, day: undefined, parent: undefined,
      at: () => ({ position: [0, 0, 0], velocity: [0, 0, 0] }),
    };
    // Parents come before their moons in a system.
    for (const placed of system.bodies) {
      this.byName.set(placed.body.name, {
        ...placed.body,
        day: turnPeriod(system, placed),
        sphereOfInfluence: sphereOfInfluence(system, placed),
        parent: placed.parent === undefined ? this.star : this.body(placed.parent),
        at: (time) => {
          const state: State = { position: [0, 0, 0], velocity: [0, 0, 0] };
          bodyState(system, placed, time, state.position, state.velocity);
          return state;
        },
      });
    }
    this.all = [this.star, ...this.byName.values()];
  }

  body(name: string): BodyWorld {
    const world = this.byName.get(name);
    if (!world) throw new Error(`no body "${name}" in system "${this.system.name}"`);
    return world;
  }

  /** Undefined for the star, which stands for the system's axes: it is at their origin and does not turn. */
  private placed(world: World | string): Placed | undefined {
    const name = typeof world === "string" ? world : world.name;
    return name === this.star.name ? undefined : placedOf(this.system, name);
  }

  /** A position and velocity in one world's surface axes, in another's. The star's name means the system's axes. */
  convert(position: Vec3, velocity: Vec3, from: World | string, to: World | string, time: number): State {
    const state: State = { position: [0, 0, 0], velocity: [0, 0, 0] };
    convertState(this.system, position, velocity, this.placed(from), this.placed(to), time, state.position, state.velocity);
    return state;
  }

  /**
   * m/s² at a point in the surface axes of `here`, as felt there: the pull of every mass,
   * less the acceleration of the body's own centre along its orbit.
   */
  gravity(point: Vec3, here: string, time: number): MVec3 {
    const placed = placedOf(this.system, here);
    const rotation: MQuat = bodyRotation(this.system, placed, time);
    const { position: centre } = this.body(here).at(time);
    const at = add(rotate(rotation, point), centre);
    const pull = sub(gravityAt(this.system, at, time), bodyAcceleration(this.system, placed, time));
    return rotate(quatConjugate(rotation, rotation), pull, pull);
  }
}
