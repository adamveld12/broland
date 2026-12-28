/**
 * Draws the buildings of towns: a few boxes and a roof for each lot, stood on
 * the ground a few lots a frame, the nearest square first, and sent once when a
 * town changes.
 */
import type { Body } from "../bodies/body.ts";
import type { Lighting, ShadowCascade, Vec3 } from "../contracts.ts";
import { random } from "../flora/builder.ts";
import { cross } from "../nav/math.ts";
import source from "./buildings.wgsl" with { type: "text" };
import { Plane } from "./plane.ts";
import { mean, SQUARE, Squares, tile, type Ground, type Tile, type TileMesh } from "./squares.ts";
import { BUILDINGS, type BuildingKind, type Looks, type Lot, type Standing, type Wall } from "./types.ts";

/** Buildings are drawn this far, and from no higher, metres. */
const REACH = 6000;
/** Bytes of `Instance` in buildings.wgsl. */
const STRIDE = 64;
/** How far the plinth reaches below the lowest ground under it, metres. */
const SUNK = 0.5;
const WALLS: readonly Wall[] = ["boards", "plaster", "stone", "timber"];
/** Of an old town's church where the houses are timbered. */
const CHURCH_STONE = [0.36, 0.32, 0.26] as const;
/** How far an old house in a row may lie below the highest ground under it, so that its door stays near the street. */
const DUG = 1.2;
/** Colours that stand in for the town's on some buildings, the more the higher its variety. Linear. */
const WALL_COLOURS = [[0.28, 0.05, 0.03], [0.5, 0.31, 0.1], [0.72, 0.7, 0.64], [0.19, 0.25, 0.3], [0.23, 0.2, 0.16]] as const;
const ROOF_COLOURS = [[0.05, 0.055, 0.065], [0.2, 0.06, 0.035], [0.09, 0.09, 0.08]] as const;

/** A lot found fit to build on. */
interface Stood {
  readonly lot: Lot;
  /** Of the plinth's foot above sea level, and of the floor above the foot. */
  readonly foot: number;
  readonly floor: number;
}

/** One instance before it is packed. */
interface Part {
  readonly dir: Vec3;
  readonly front: Vec3;
  readonly foot: number;
  readonly floor: number;
  readonly halfWidth: number;
  readonly halfDepth: number;
  readonly wall: number;
  readonly roof: number;
  /** `code` of buildings.wgsl without the square. */
  readonly code: number;
  readonly seed: number;
  readonly wallColour: readonly number[];
  readonly roofColour: readonly number[];
  /** Metres from the plinth's foot to the highest point. */
  readonly height: number;
}

interface Square extends Tile {
  /** Its place among the mesh's origins. */
  readonly index: number;
  readonly lots: Lot[];
  /** Its buildings as last stood, if any. */
  instances: GPUBuffer | null;
  count: number;
  /** To be stood, or stood again. */
  waiting: boolean;
}

interface Mesh extends TileMesh<Square> {
  readonly plane: Plane;
  readonly looks: Looks;
}

/** Unit box faces and roofs as triangles of (u, v, part, face); see `shape` in buildings.wgsl. */
function unitBody(): Float32Array<ArrayBuffer> {
  const out: number[] = [];
  const quad = [-1, 0, 1, 0, 1, 1, -1, 0, 1, 1, -1, 1];
  const triangle = [-1, 0, 1, 0, 0, 1];
  const add = (part: number, faces: number, corners: readonly number[]): void => {
    for (let face = 0; face < faces; face++) {
      for (let i = 0; i < corners.length; i += 2) out.push(corners[i], corners[i + 1], part, face);
    }
  };
  add(0, 4, quad); // walls with their plinth
  add(1, 4, quad); // tower
  add(2, 2, triangle); // gable ends
  add(3, 2, quad); // gabled roof
  add(4, 4, quad); // hipped roof
  add(5, 5, quad); // chimney and its top
  add(6, 4, triangle); // spire
  return new Float32Array(out);
}

function colourOf(base: readonly number[], others: readonly (readonly number[])[], variety: number, next: () => number): number[] {
  const other = others[Math.floor(next() * others.length)];
  const share = next() < 0.6 * variety ? 0.4 + 0.6 * next() : 0;
  const shade = 1 + variety * (next() - 0.5) * 0.5;
  return base.map((c, i) => Math.min(1, (c + (other[i] - c) * share) * shade));
}

/** The instances of a building: its body, and behind some houses a lower wing. */
function partsOf(plane: Plane, looks: Looks, { lot, foot, floor }: Stood, out: Part[]): void {
  const next = random(lot.seed);
  const { kind } = lot;
  const house = kind === "house" || kind === "large";
  const old = kind === "row" || kind === "back" || kind === "inn";
  const c = Math.cos(lot.yaw), s = Math.sin(lot.yaw);
  const { east, north } = plane;
  const front: Vec3 = [east[0] * c + north[0] * s, east[1] * c + north[1] * s, east[2] * c + north[2] * s];
  const least = kind === "inn" ? 3 : 1, most = kind === "inn" ? 4 : kind === "back" ? 2 : 7;
  const storeys = house || old ? Math.max(least, Math.min(most, Math.round(lot.storeys))) : 1;
  const tall: Record<BuildingKind, number> = { house: storeys, large: storeys, barn: 1.6, shed: 0.85, church: 2.2, row: storeys, back: storeys, inn: storeys };
  // Neighbours in an old row differ a little in the height of their floors.
  const wall = tall[kind] * (looks.storeyHeight + (old ? (next() - 0.5) * 0.4 : 0));
  const jitter = (next() - 0.5) * 10;
  const pitch = kind === "row" || kind === "inn" ? Math.min(60, looks.pitch + jitter)
    : kind === "back" ? Math.max(35, Math.min(45, looks.pitch - 10 + jitter))
    : kind === "barn" ? Math.max(20, Math.min(35, looks.pitch - 10 + jitter))
    : kind === "church" ? 45 + next() * 10
    : kind === "shed" ? looks.pitch * 0.7
    : looks.pitch + jitter;
  const slope = Math.tan((pitch * Math.PI) / 180);
  const hipped = kind === "inn" || (kind === "large" && next() < 0.5);
  const flat = kind === "shed" && next() < 0.4;
  const stoneChurch = kind === "church" && looks.wall === "timber";
  // Old houses take a whole colour of the palette, not a tint towards it.
  const palette = old ? looks.palette : undefined;
  const base = stoneChurch ? CHURCH_STONE
    : palette?.length && next() < looks.variety ? palette[Math.floor(next() * palette.length)]
    : looks.wallColour;
  const wallColour = colourOf(base, palette || stoneChurch ? [base] : WALL_COLOURS, looks.variety, next);
  const roofColour = colourOf(looks.roofColour, ROOF_COLOURS, looks.variety, next);
  if (kind === "church") for (let i = 0; i < 3; i++) wallColour[i] += (0.75 - wallColour[i]) * 0.6;
  const chimney = (house || kind === "row" || kind === "inn") && looks.chimneys
    ? 32 | (Math.floor(next() * 8) << 12) | (next() < 0.5 ? 0x8000 : 0)
    : 0;
  const winged = kind === "house" && lot.width >= 8 && lot.depth >= 10 && next() < 0.35;
  const material = WALLS.indexOf(stoneChurch ? "stone" : looks.wall) << 7;
  // Narrow houses more often turn their gable to the street.
  const gabled = kind === "row" && next() < (lot.width < 6.5 ? 0.65 : lot.width < 9 ? 0.35 : 0.2);
  // Upper floors that jut out over the street, or the taller tower of a town's large church.
  const jetty = kind === "row" && looks.wall === "timber" && storeys > 1 && next() < 0.35;
  const grand = kind === "church" && lot.depth > 26 && (looks.wall === "timber" || (looks.wall === "stone" && !!looks.palette));

  /** A body `dz` metres towards the front of the lot's middle and `dx` to the side. */
  const body = (dx: number, dz: number, halfWidth: number, halfDepth: number, wallHeight: number, floors: number, ridgeZ: boolean, extra: number): void => {
    const half = ridgeZ ? halfWidth : halfDepth;
    const roof = flat ? 0.12 : half * slope;
    const spire = kind === "church" ? (grand ? 8 : 2.5) + 4 * Math.min(0.45 * halfWidth, 2.4) : 1;
    out.push({
      dir: plane.from(lot.x + c * dz - s * dx, lot.y + s * dz + c * dx),
      front, foot, floor, halfWidth, halfDepth, wall: wallHeight, roof,
      code: BUILDINGS.indexOf(kind) | (hipped ? 8 : 0) | (ridgeZ ? 16 : 0) | (jetty || grand ? 64 : 0) | material | (floors << 9) | extra,
      seed: lot.seed,
      wallColour, roofColour,
      height: floor + wallHeight + roof + spire,
    });
  };

  const w = lot.width / 2, d = lot.depth / 2;
  if (!winged) {
    body(0, 0, w, d, wall, storeys, kind === "row" ? gabled : d > w, chimney);
    return;
  }
  // The wing takes the back of the footprint, a little in from one side so that
  // no two walls lie in one plane.
  const mainHalf = 0.65 * d, wingHalf = 0.55 * w;
  body(0, d - mainHalf, w, mainHalf, wall, storeys, mainHalf > w, chimney);
  const side = next() < 0.5 ? -1 : 1;
  body(side * (w - wingHalf - 0.15), -d / 2, wingHalf, d / 2, looks.storeyHeight * (storeys > 1 ? 1 : 0.85), 1, true, 0);
}

export class Buildings extends Squares<Square, Mesh> {
  private readonly vertices: number;

  constructor(
    device: GPUDevice,
    body: Body,
    frameLayout: GPUBindGroupLayout,
    lighting: Lighting,
    casterLayout: GPUBindGroupLayout,
    ground: Ground,
  ) {
    const unit = unitBody();
    super(device, body, frameLayout, lighting, casterLayout, ground, {
      label: "buildings",
      casterLabel: "building shadows",
      source,
      vertices: unit,
      buffers: [
        { arrayStride: 16, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x4" }] },
        {
          arrayStride: STRIDE,
          stepMode: "instance",
          attributes: [
            { shaderLocation: 1, offset: 0, format: "float32x3" },
            { shaderLocation: 2, offset: 12, format: "snorm16x4" },
            { shaderLocation: 3, offset: 20, format: "snorm16x4" },
            { shaderLocation: 4, offset: 28, format: "float32x4" },
            { shaderLocation: 5, offset: 44, format: "float32" },
            { shaderLocation: 6, offset: 48, format: "uint32x2" },
            { shaderLocation: 7, offset: 56, format: "unorm8x4" },
            { shaderLocation: 8, offset: 60, format: "unorm8x4" },
          ],
        },
      ],
      origins: "read-only-storage",
      reach: REACH,
      keepsFar: true,
    });
    this.vertices = unit.length / 4;
  }

  /** A town's lots sorted into squares; the ground is asked only for its middle. */
  protected plan({ origin, lots, looks }: Standing): Mesh | null {
    if (lots.length === 0) return null;
    const plane = new Plane(this.body.radius, origin);
    const height = this.body.radius + this.ground.heightAt(origin);
    const squares = new Map<string, Square>();
    for (const lot of lots) {
      const i = Math.floor(lot.x / SQUARE), j = Math.floor(lot.y / SQUARE);
      const key = `${i}:${j}`;
      let square = squares.get(key);
      if (!square) squares.set(key, (square = { ...tile(plane, i, j, height), index: squares.size, lots: [], instances: null, count: 0, waiting: true }));
      square.lots.push(lot);
    }
    const list = [...squares.values()];
    return { ...this.frame(origin, list.map((s) => s.centre), list), plane, looks };
  }

  protected waits(square: Square): boolean {
    return square.waiting;
  }

  protected spoil(square: Square): void {
    square.waiting = true;
  }

  protected drawMesh(pass: GPURenderPassEncoder, mesh: Mesh, cascade: ShadowCascade | null): void {
    for (const square of mesh.squares) {
      if (!square.instances || (cascade ? square.distance - square.radius > 1.5 * cascade.radius : !square.seen)) continue;
      pass.setVertexBuffer(1, square.instances);
      pass.draw(this.vertices, square.count);
    }
  }

  /** The buildings of a square on the ground as it is, a lot a step. */
  protected *stand(mesh: Mesh, square: Square): Generator<void, void> {
    const { plane } = mesh;
    const stood: Stood[] = [];
    for (const lot of square.lots) {
      const c = Math.cos(lot.yaw), s = Math.sin(lot.yaw);
      const stepped = lot.kind === "row" || lot.kind === "back" || lot.kind === "inn";
      let low = Infinity, high = -Infinity, door = 0, clear = true;
      // Corners, the middles of the sides and the centre.
      for (let k = 0; k < 9 && clear; k++) {
        const dz = ((k % 3) - 1) * (lot.depth / 2), dx = (Math.floor(k / 3) - 1) * (lot.width / 2);
        const dir = plane.from(lot.x + c * dz - s * dx, lot.y + s * dz + c * dx);
        // An old town's houses front right on the street, and stand in the corners of its junctions.
        const { road, roadway } = this.ground.edges(dir);
        if (stepped ? roadway < 0 : road < 0.5) {
          clear = false;
        } else {
          const h = this.ground.heightAt(dir);
          low = Math.min(low, h);
          high = Math.max(high, h);
          // The middle of the front.
          if (k === 5) door = h;
        }
      }
      // Rows step down slopes: their floors follow the ground at the door, not the highest under them.
      const level = stepped ? Math.min(high, Math.max(door + 0.25, high - DUG)) : high;
      if (clear) stood.push({ lot, foot: low - SUNK, floor: level - low + SUNK });
      yield;
    }
    this.keep(mesh, square, stood);
  }

  /** Sends a square's buildings in place of those it had. */
  private keep({ plane, looks, origins }: Mesh, square: Square, stood: readonly Stood[]): void {
    // A wing stays in its house's square.
    const parts: Part[] = [];
    for (const one of stood) partsOf(plane, looks, one, parts);
    this.release(square);
    square.waiting = false;
    if (parts.length === 0) return;

    const bytes = new ArrayBuffer(parts.length * STRIDE);
    const floats = new Float32Array(bytes), shorts = new Int16Array(bytes), words = new Uint32Array(bytes), colours = new Uint8Array(bytes);
    const R = this.body.radius;
    const origin = origins[square.index];
    const at = parts.map((p): Vec3 => [p.dir[0] * (R + p.foot), p.dir[1] * (R + p.foot), p.dir[2] * (R + p.foot)]);
    const centre = mean(at);
    let radius = 0;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const { halfWidth: w, halfDepth: d, height, dir, front } = part;
      const x = at[i][0] - centre[0], y = at[i][1] - centre[1], z = at[i][2] - centre[2];
      radius = Math.max(radius, Math.sqrt(x * x + y * y + z * z) + Math.sqrt(w * w + d * d + height * height) + 1);
      // Made square to up again in the shader.
      const right = cross(dir, front);
      const forward = cross(right, dir);
      const length = Math.sqrt(forward[0] * forward[0] + forward[1] * forward[1] + forward[2] * forward[2]);
      const o = i * STRIDE;
      floats.set([at[i][0] - origin[0], at[i][1] - origin[1], at[i][2] - origin[2]], o / 4);
      for (let k = 0; k < 3; k++) {
        shorts[o / 2 + 6 + k] = Math.round(dir[k] * 32767);
        shorts[o / 2 + 10 + k] = Math.round((forward[k] / length) * 32767);
        colours[o + 56 + k] = Math.round(part.wallColour[k] * 255);
        colours[o + 60 + k] = Math.round(part.roofColour[k] * 255);
      }
      floats.set([w, d, part.floor, part.wall, part.roof], o / 4 + 7);
      words[o / 4 + 12] = (part.code | (square.index << 16)) >>> 0;
      words[o / 4 + 13] = part.seed >>> 0;
    }
    square.centre = centre;
    square.radius = radius;
    square.count = parts.length;
    // Not mappedAtCreation: WebKit loses data written that way.
    square.instances = this.device.createBuffer({ size: bytes.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(square.instances, 0, bytes);
    this.meshBytes += square.instances.size;
  }

  private release(square: Square): void {
    if (!square.instances) return;
    this.meshBytes -= square.instances.size;
    square.instances.destroy();
    square.instances = null;
  }

  protected free(mesh: Mesh): void {
    for (const square of mesh.squares) this.release(square);
  }
}
