/**
 * The one main light, which casts the shadows: the sun, and at night the
 * brightest body in the sky. Between the two it goes out, so that it can change
 * direction unseen.
 */
import type { Body } from "../bodies/body.ts";
import { eclipsedLight, hiddenShare, shadowRadius, umbra } from "../bodies/eclipse.ts";
import type { Neighbour, Neighbours } from "../bodies/neighbours.ts";
import { levelHeight, upAt } from "../bodies/shape.ts";
import { SUN, type Vec3, type ViewState } from "../contracts.ts";
import { copy, dot, length, normalize, type MVec3 } from "../nav/math.ts";
import { smoothstep } from "../planet/biomes.ts";

/**
 * Full moonlight as a share of sunlight. The real share is 1/400,000, which the
 * night's exposure would show as nothing; an eye opens far further.
 */
const FULL_MOON = 1 / 80;
/** Most that a light in the night is taken to be, in roots of a full Moon: a planet that fills the sky lights a tenth of what the sun does there. */
const BRIGHTEST = 8;
/** (radius / distance)² of the Moon from Terra, which `FULL_MOON` is for. */
const MOON_SIZE = (1_737_400 / 384_400_000) ** 2;
/**
 * How bright a moonlit sky is seen, against what the moon's light would make it,
 * by colour: nearly dark, and blue to an eye used to the dark. What it sheds on
 * the land and clouds is not held back.
 */
const AIR_SHARE = [0.4, 0.6, 1] as const;
/** Of airglow and starlight that a full moon outshines. */
const OUTSHONE = 0.25;
/** Radians the sun is below everything in view: where its light starts to go, is out, and the moon's is whole. */
const SUN_WHOLE = -0.14;
const SWITCH = -0.22;
const MOON_WHOLE = -0.3;

export class MainLight {
  /** From the camera to the light, surface axes, m. */
  readonly offset: MVec3 = [1, 0, 0];
  angularRadius = 0;
  isSun = true;
  /** How far the sunlight has gone, 0 by day and at dusk, 1 at night. */
  dark = 0;
  /** Its light on a face turned to it, and what the air scatters of it, as shares of the sun's by colour. */
  readonly ground: [number, number, number] = [1, 1, 1];
  readonly air: [number, number, number] = [1, 1, 1];
  /** Of airglow and starlight, 0 to 1. */
  night = 1;
  /** A body that may be hiding the sun somewhere on this one: from the camera to it, m, and its radius, 0 for none. */
  readonly occluder = new Float32Array(4);
  umbra: Vec3 = [0, 0, 0];
  /** Share of the sun hidden at the camera. */
  eclipse = 0;
  private readonly shade: [number, number, number] = [1, 1, 1];
  private readonly up: MVec3 = [0, 0, 0];

  constructor(private readonly body: Body) {}

  update(view: Pick<ViewState, "surfacePos" | "sunOffset">, neighbours: Neighbours): void {
    const { surfacePos: p, sunOffset: sun } = view;
    const radius = length(p) || 1;
    const sunDistance = length(sun) || 1;
    const level = this.body.radius + levelHeight(this.body, normalize(p, this.up));
    const up = upAt(this.body, p, this.up);
    const muSun = dot(up, sun) / sunDistance;
    // From high up the ground in view reaches round to where the sun is higher.
    const highest = Math.asin(Math.max(-1, Math.min(1, muSun))) + Math.acos(Math.min(1, level / radius));
    const sunAngle = Math.asin(Math.min(1, SUN.radius / sunDistance));

    let moon: Neighbour | undefined;
    let strength = 0;
    this.occluder[3] = 0;
    this.eclipse = 0;
    for (const other of neighbours.all) {
      const { offset, distance, toStar, placed } = other;
      // Full is 1; the Moon's magnitude by the angle at it between the star and the camera (Allen).
      const cos = -(toStar[0] * offset[0] + toStar[1] * offset[1] + toStar[2] * offset[2]) / distance;
      const angle = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
      const phase = 10 ** (-0.4 * (0.026 * angle + 4e-9 * angle ** 4)) * smoothstep(0, 0.05, (1 + cos) / 2);
      // A cloudy body throws back some three times more than bare rock.
      const shown = ((placed.body.airHeight > 0 ? 3 : 1) * (placed.body.radius / distance) ** 2 / MOON_SIZE) * phase * other.sunlight;
      if (shown > strength) {
        strength = shown;
        moon = other;
      }
      this.seekEclipse(other, view, sunAngle, sunDistance, radius);
    }

    this.isSun = highest > SWITCH || !moon;
    this.dark = 1 - smoothstep(SWITCH, SUN_WHOLE, highest);
    // The eye's share: the real curve of brightness, halved in stops, so that a half moon is still seen.
    const bright = Math.min(Math.sqrt(strength), BRIGHTEST * neighbours.own.sunlight);
    const share = 1 - smoothstep(MOON_WHOLE, SWITCH, highest);
    let high = 0;
    if (moon) {
      const { offset, distance } = moon;
      // A low moon gives little, so it may outshine little: no night may get darker.
      high = Math.min(1, Math.max(0, (2 * dot(up, offset)) / distance));
    }
    this.night = 1 - OUTSHONE * Math.min(1, bright) * share * high;

    if (this.isSun) {
      copy(sun, this.offset);
      this.angularRadius = sunAngle;
      const left = smoothstep(SWITCH, SUN_WHOLE, highest) * neighbours.own.sunlight;
      this.ground.fill(left);
      this.air.fill(left);
      return;
    }
    const { offset, distance, placed } = moon!;
    copy(offset, this.offset);
    this.angularRadius = Math.asin(Math.min(1, placed.body.radius / distance));
    this.occluder[3] = 0;
    // Slightly warm grey from rock, bluish from a world with a sea and ochre from dust.
    const colour = placed.body.sea ? [0.85, 0.97, 1.2] : placed.body.arid ? [1.3, 0.93, 0.62] : [1.06, 1, 0.9];
    eclipsedLight(moon!, this.body, this.shade);
    for (let i = 0; i < 3; i++) {
      this.ground[i] = colour[i] * FULL_MOON * bright * share * this.shade[i];
      this.air[i] = this.ground[i] * AIR_SHARE[i];
    }
  }

  /** Takes `other` as the occluder if its shadow touches this body. */
  private seekEclipse({ offset, distance, centre, placed }: Neighbour, { sunOffset: sun }: Pick<ViewState, "sunOffset">, sunAngle: number, sunDistance: number, radius: number): void {
    if (distance >= sunDistance) return;
    const far = length(centre);
    const along = (centre[0] * sun[0] + centre[1] * sun[1] + centre[2] * sun[2]) / (far * sunDistance);
    const reach = sunAngle + Math.asin(Math.min(1, (placed.body.radius + Math.max(radius, this.body.radius)) / far));
    if (along <= Math.cos(reach)) return;
    this.occluder.set(offset);
    this.occluder[3] = shadowRadius(placed.body);
    this.umbra = umbra(placed.body);
    this.eclipse = hiddenShare([sun[0] / sunDistance, sun[1] / sunDistance, sun[2] / sunDistance], sunAngle, offset, this.occluder[3]);
  }
}
