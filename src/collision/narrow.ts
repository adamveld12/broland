import type { Vec3 } from "../contracts.ts";
import type { Box, LocalContact, LocalImpact, Solid, Triangle } from "./geometry.ts";
import { closestTriangle } from "./closest.ts";

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function plane(p: Vec3, t: Triangle): number {
  return (p[0] - t.a[0]) * t.normal[0] + (p[1] - t.a[1]) * t.normal[1] + (p[2] - t.a[2]) * t.normal[2];
}

function tolerance(a: Vec3, radius: number, b: Vec3 = a): number {
  return 1e-8 + 64 * Number.EPSILON * Math.max(radius,
    Math.abs(a[0]), Math.abs(a[1]), Math.abs(a[2]), Math.abs(b[0]), Math.abs(b[1]), Math.abs(b[2]));
}

function contains(p: Vec3, solid: Solid, epsilon: number): boolean {
  if (solid.surfaceOnly) return false;
  for (const t of solid.triangles) if (plane(p, t) > epsilon) return false;
  return solid.triangles.length > 0;
}

/** A feature normal must support the whole convex piece, not just its triangle. */
function supports(q: Vec3, n: Vec3, solid: Solid, epsilon: number): boolean {
  if (solid.surfaceOnly) return true;
  for (const t of solid.triangles) {
    for (let corner = 0; corner < 3; corner++) {
      const v = corner === 0 ? t.a : corner === 1 ? t.b : t.c;
      if ((v[0] - q[0]) * n[0] + (v[1] - q[1]) * n[1] + (v[2] - q[2]) * n[2] > epsilon) return false;
    }
  }
  return true;
}

/** A triangulation edge is not an exposed sheet edge if its neighbour is nearer. */
function sheetFeature(at: Vec3, q: Vec3, triangle: Triangle, owner: Solid, solids: readonly Solid[], scratch: [number, number, number], epsilon: number): boolean {
  if (!owner.surfaceOnly) return true;
  const distance = Math.hypot(at[0] - q[0], at[1] - q[1], at[2] - q[2]);
  for (const solid of solids) {
    if (!solid.surfaceOnly) continue;
    for (const other of solid.triangles) {
      if (other === triangle || Math.abs(dot(other.normal, triangle.normal)) < 1 - 1e-10 || Math.abs(plane(q, other)) > epsilon) continue;
      closestTriangle(q, other, scratch);
      if (Math.hypot(scratch[0] - q[0], scratch[1] - q[1], scratch[2] - q[2]) > epsilon) continue;
      closestTriangle(at, other, scratch);
      if (Math.hypot(scratch[0] - at[0], scratch[1] - at[1], scratch[2] - at[2]) < distance - epsilon) return false;
    }
  }
  return true;
}

/** Includes shared caps: moving outward into another piece is not a union boundary. */
function exposed(q: Vec3, n: Vec3, owner: Solid, solids: readonly Solid[], epsilon: number): boolean {
  const probe: Vec3 = [q[0] + n[0] * epsilon * 8, q[1] + n[1] * epsilon * 8, q[2] + n[2] * epsilon * 8];
  for (const solid of solids) {
    if (solid !== owner && (contains(q, solid, -epsilon) || contains(probe, solid, epsilon))) return false;
  }
  return true;
}

function append(out: LocalContact[], q: Vec3, n: Vec3, penetration: number, part: string, epsilon: number): void {
  // Coincident normals alone are not enough: retain contacts on distinct parallel planes.
  for (const contact of out) {
    if (dot(contact.normal, n) < 1 - 1e-10) continue;
    if (Math.abs((q[0] - contact.point[0]) * n[0] + (q[1] - contact.point[1]) * n[1] + (q[2] - contact.point[2]) * n[2]) > epsilon * 4) continue;
    if (penetration > contact.penetration) {
      const index = out.indexOf(contact);
      out[index] = { point: [q[0], q[1], q[2]], normal: [n[0], n[1], n[2]], penetration, part };
    }
    return;
  }
  out.push({ point: [q[0], q[1], q[2]], normal: [n[0], n[1], n[2]], penetration, part });
}

/** Exit the connected union along a ray; overlapping pieces cannot hide every escape face. */
function escape(at: Vec3, direction: Vec3, solids: readonly Solid[], epsilon: number): { distance: number; triangle: Triangle; solid: Solid } | null {
  let end = 0;
  let boundary: Triangle | null = null;
  let owner: Solid | null = null;
  // Each pass either joins a new interval or finishes; no distance-dependent stepping.
  for (let pass = 0; pass <= solids.length; pass++) {
    let extended = false;
    for (const solid of solids) {
      if (solid.surfaceOnly) continue;
      let enter = -Infinity, exit = Infinity;
      let face: Triangle | null = null;
      for (const t of solid.triangles) {
        const speed = dot(direction, t.normal);
        const distance = plane(at, t);
        if (Math.abs(speed) <= 1e-14) {
          if (distance > epsilon) { enter = Infinity; break; }
        } else {
          const time = -distance / speed;
          if (speed < 0) enter = Math.max(enter, time);
          else if (time < exit) { exit = time; face = t; }
        }
      }
      if (face && enter <= end + epsilon && exit > end + epsilon && enter <= exit) {
        end = exit;
        boundary = face;
        owner = solid;
        extended = true;
      }
    }
    if (!extended) break;
  }
  return boundary && owner ? { distance: end, triangle: boundary, solid: owner } : null;
}

/** Exact sphere contacts against the exposed boundary of a union of convex pieces. */
export function overlapSphere(at: Vec3, radius: number, solids: readonly Solid[], out: LocalContact[]): LocalContact[] {
  out.length = 0;
  const epsilon = tolerance(at, radius);
  let inside = solids.some(solid => contains(at, solid, -epsilon));
  if (!inside && solids.some(solid => contains(at, solid, epsilon))) {
    // A centre on a shared cap is still inside the union, not an exterior start.
    inside = !solids.some(solid => contains(at, solid, epsilon) && solid.triangles.some(t =>
      Math.abs(plane(at, t)) <= epsilon && exposed(at, t.normal, solid, solids, epsilon)));
  }
  const q: [number, number, number] = [0, 0, 0];
  const scratch: [number, number, number] = [0, 0, 0];
  if (inside) {
    const directions: Vec3[] = [];
    let nearest = Infinity;
    for (const solid of solids) for (const t of solid.triangles) {
      if (solid.surfaceOnly || directions.some(n => dot(n, t.normal) > 1 - 1e-10)) continue;
      directions.push(t.normal);
      const exit = escape(at, t.normal, solids, epsilon);
      if (!exit || exit.distance >= nearest) continue;
      q[0] = at[0] + t.normal[0] * exit.distance;
      q[1] = at[1] + t.normal[1] * exit.distance;
      q[2] = at[2] + t.normal[2] * exit.distance;
      if (exposed(q, exit.triangle.normal, exit.solid, solids, epsilon)) {
        nearest = exit.distance;
        out.length = 0;
        append(out, q, exit.triangle.normal, radius - plane(at, exit.triangle), exit.triangle.part, epsilon);
      }
    }
    return out;
  }
  for (const solid of solids) {
    if (at[0] + radius + epsilon < solid.min[0] || at[0] - radius - epsilon > solid.max[0]
      || at[1] + radius + epsilon < solid.min[1] || at[1] - radius - epsilon > solid.max[1]
      || at[2] + radius + epsilon < solid.min[2] || at[2] - radius - epsilon > solid.max[2]) continue;
    for (const t of solid.triangles) {
      closestTriangle(at, t, q);
      const dx = at[0] - q[0], dy = at[1] - q[1], dz = at[2] - q[2];
      const distance = Math.hypot(dx, dy, dz);
      if (distance > radius + epsilon) continue;
      const n: Vec3 = distance > epsilon ? [dx / distance, dy / distance, dz / distance] : t.normal;
      if (!supports(q, n, solid, epsilon) || !exposed(q, n, solid, solids, epsilon)
        || !sheetFeature(at, q, t, solid, solids, scratch, epsilon)) continue;
      append(out, q, n, Math.max(0, radius - distance), t.part, epsilon);
    }
  }
  return out;
}

/** First root of a moving point against a sphere (also used in an edge's normal plane). */
function root(a: number, b: number, c: number): number {
  if (a === 0) return Infinity;
  const discriminant = b * b - a * c;
  if (discriminant < -16 * Number.EPSILON * (b * b + Math.abs(a * c))) return Infinity;
  const s = Math.sqrt(Math.max(0, discriminant));
  // Stable form of (-b - sqrt(discriminant)) / a.
  return b < 0 ? c / (-b + s) : (-b - s) / a;
}

export function sweepSphere(from: Vec3, to: Vec3, radius: number, solids: readonly Solid[]): LocalImpact | null {
  const epsilon = tolerance(from, radius, to);
  const velocity: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const length = Math.hypot(...velocity);
  const initial = overlapSphere(from, radius, solids, []);
  let contact: LocalContact | undefined;
  for (const candidate of initial) {
    if (candidate.penetration > epsilon && (!contact || candidate.penetration > contact.penetration)) contact = candidate;
  }
  if (contact) return { ...contact, fraction: 0, startedInside: true };
  if (length === 0) return initial[0] ? { ...initial[0], fraction: 0, startedInside: false } : null;
  for (const candidate of initial) {
    if (dot(velocity, candidate.normal) < -epsilon) return { ...candidate, fraction: 0, startedInside: false };
  }

  let best: LocalImpact | null = null;
  let fraction = Infinity;
  const centre: [number, number, number] = [0, 0, 0];
  const q: [number, number, number] = [0, 0, 0];
  const closest: [number, number, number] = [0, 0, 0];
  function accept(time: number, solid: Solid, triangle: Triangle): void {
    if (time < -epsilon / length || time > 1 || time >= fraction) return;
    time = Math.max(0, time);
    centre[0] = from[0] + velocity[0] * time;
    centre[1] = from[1] + velocity[1] * time;
    centre[2] = from[2] + velocity[2] * time;
    closestTriangle(centre, triangle, closest);
    if (Math.hypot(q[0] - closest[0], q[1] - closest[1], q[2] - closest[2]) > epsilon * 4) return;
    const dx = centre[0] - q[0], dy = centre[1] - q[1], dz = centre[2] - q[2];
    const distance = Math.hypot(dx, dy, dz);
    if (Math.abs(distance - radius) > epsilon * 4) return;
    const n: Vec3 = distance > epsilon ? [dx / distance, dy / distance, dz / distance] : triangle.normal;
    const approach = dot(velocity, n);
    // Tangency at a later instant is a hit; resting/separating starts must not stick.
    if (approach > epsilon || (time <= epsilon / length && approach >= -epsilon)) return;
    if (approach >= -epsilon && initial.some(start => dot(start.normal, n) > 1 - 1e-10
      && Math.abs((q[0] - start.point[0]) * n[0] + (q[1] - start.point[1]) * n[1] + (q[2] - start.point[2]) * n[2]) <= epsilon * 4)) return;
    if (!supports(q, n, solid, epsilon) || !exposed(q, n, solid, solids, epsilon)
      || !sheetFeature(centre, q, triangle, solid, solids, closest, epsilon)) return;
    fraction = time;
    best = { point: [q[0], q[1], q[2]], normal: n, penetration: 0, part: triangle.part, fraction: time, startedInside: false };
  }

  for (const solid of solids) {
    if (Math.max(from[0], to[0]) + radius < solid.min[0] || Math.min(from[0], to[0]) - radius > solid.max[0]
      || Math.max(from[1], to[1]) + radius < solid.min[1] || Math.min(from[1], to[1]) - radius > solid.max[1]
      || Math.max(from[2], to[2]) + radius < solid.min[2] || Math.min(from[2], to[2]) - radius > solid.max[2]) continue;
    for (const t of solid.triangles) {
      const speed = dot(velocity, t.normal);
      if (speed < 0 || (solid.surfaceOnly && speed > 0)) {
        const side = speed < 0 ? 1 : -1;
        const time = (side * radius - plane(from, t)) / speed;
        q[0] = from[0] + velocity[0] * time - t.normal[0] * side * radius;
        q[1] = from[1] + velocity[1] * time - t.normal[1] * side * radius;
        q[2] = from[2] + velocity[2] * time - t.normal[2] * side * radius;
        accept(time, solid, t);
      }
      for (let edge = 0; edge < 3; edge++) {
        const a = edge === 0 ? t.a : edge === 1 ? t.b : t.c;
        const b = edge === 0 ? t.b : edge === 1 ? t.c : t.a;
        const ex = b[0] - a[0], ey = b[1] - a[1], ez = b[2] - a[2];
        const square = ex * ex + ey * ey + ez * ez;
        const px = from[0] - a[0], py = from[1] - a[1], pz = from[2] - a[2];
        const along = (px * ex + py * ey + pz * ez) / square;
        const rate = (velocity[0] * ex + velocity[1] * ey + velocity[2] * ez) / square;
        const rx = px - along * ex, ry = py - along * ey, rz = pz - along * ez;
        const vx = velocity[0] - rate * ex, vy = velocity[1] - rate * ey, vz = velocity[2] - rate * ez;
        const time = root(vx * vx + vy * vy + vz * vz, rx * vx + ry * vy + rz * vz, rx * rx + ry * ry + rz * rz - radius * radius);
        const position = along + rate * time;
        if (position >= 0 && position <= 1) {
          q[0] = a[0] + ex * position; q[1] = a[1] + ey * position; q[2] = a[2] + ez * position;
          accept(time, solid, t);
        }
        const vertexTime = root(dot(velocity, velocity), px * velocity[0] + py * velocity[1] + pz * velocity[2], px * px + py * py + pz * pz - radius * radius);
        q[0] = a[0]; q[1] = a[1]; q[2] = a[2];
        accept(vertexTime, solid, t);
      }
    }
  }
  return best;
}

const boxShapes = new WeakMap<readonly Box[], readonly Solid[]>();

/** Conservative surface-axis AABBs, not rotated building-local boxes. */
function boxes(solids: readonly Box[]): readonly Solid[] {
  const cached = boxShapes.get(solids);
  if (cached) return cached;
  const result = solids.map(solid => {
    const { min, max } = solid;
    const vertices: Vec3[] = [
      [min[0], min[1], min[2]], [max[0], min[1], min[2]],
      [min[0], max[1], min[2]], [max[0], max[1], min[2]],
      [min[0], min[1], max[2]], [max[0], min[1], max[2]],
      [min[0], max[1], max[2]], [max[0], max[1], max[2]],
    ];
    const triangles: Triangle[] = [];
    const part = "bounds";
    function face(a: number, b: number, c: number, d: number, normal: Vec3): void {
      triangles.push({ a: vertices[a]!, b: vertices[b]!, c: vertices[c]!, normal, part },
        { a: vertices[a]!, b: vertices[c]!, c: vertices[d]!, normal, part });
    }
    face(0, 4, 6, 2, [-1, 0, 0]); face(1, 3, 7, 5, [1, 0, 0]);
    face(0, 1, 5, 4, [0, -1, 0]); face(2, 6, 7, 3, [0, 1, 0]);
    face(0, 2, 3, 1, [0, 0, -1]); face(4, 5, 7, 6, [0, 0, 1]);
    return { min, max, triangles };
  });
  boxShapes.set(solids, result);
  return result;
}

/** Whether a sphere reaches any box; no contacts are worked out. */
export function touchesBoxes(at: Vec3, radius: number, boxes: readonly Box[]): boolean {
  const reach = radius + tolerance(at, radius);
  return boxes.some(({ min, max }) => {
    const x = Math.max(min[0] - at[0], 0, at[0] - max[0]);
    const y = Math.max(min[1] - at[1], 0, at[1] - max[1]);
    const z = Math.max(min[2] - at[2], 0, at[2] - max[2]);
    return x * x + y * y + z * z <= reach * reach;
  });
}

export function overlapBoxes(at: Vec3, radius: number, solids: readonly Box[], out: LocalContact[]): LocalContact[] {
  return overlapSphere(at, radius, boxes(solids), out);
}

export function sweepBoxes(from: Vec3, to: Vec3, radius: number, solids: readonly Box[]): LocalImpact | null {
  return sweepSphere(from, to, radius, boxes(solids));
}
