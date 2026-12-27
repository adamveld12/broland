/** Where a ray from the camera meets the terrain or the sea, found with the CPU height field. */
import type { Body } from "../bodies/body.ts";
import type { HeightField, Vec3 } from "../contracts.ts";
import { addScaled, dot, length, normalize, type MVec3 } from "../nav/math.ts";

const MAX_STEPS = 600;

/** Returns the unit direction of the hit, or null when the ray leaves the planet. */
export function pickGround(body: Body, field: HeightField, origin: Vec3, ray: Vec3): MVec3 | null {
  const shell = body.radius + body.maxHeight;
  const probe: MVec3 = [0, 0, 0];
  const gap = (t: number): number => {
    addScaled(origin, ray, t, probe);
    const r = length(probe);
    return r - body.radius - Math.max(field.heightAt(normalize(probe, probe)), 0);
  };

  // Skip the empty space above the highest ground.
  const along = dot(origin, ray);
  const outside = dot(origin, origin) - shell * shell;
  let t = 0;
  if (outside > 0) {
    const disc = along * along - outside;
    if (disc < 0 || along > 0) return null;
    t = -along - Math.sqrt(disc);
  }

  let last = t;
  let height = gap(t);
  for (let i = 0; i < MAX_STEPS; i++) {
    if (height <= 0) {
      let low = last, high = t;
      while (high - low > Math.max(0.05, high * 1e-6)) {
        const middle = (low + high) / 2;
        if (gap(middle) > 0) low = middle;
        else high = middle;
      }
      return normalize(addScaled(origin, ray, high));
    }
    // Half the clearance is safe on slopes up to 60 degrees; the floor is about two pixels at that range.
    last = t;
    t += Math.max(0.25, height * 0.5, t * 0.002);
    height = gap(t);
    if (height > body.maxHeight - body.minHeight && dot(probe, ray) > 0) break;
  }
  return null;
}
