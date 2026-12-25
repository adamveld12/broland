/**
 * Shows the flora. URL parameters:
 *   species=Name            six views of one species: side at detail 0 and 1, from below, 60 m, close by
 *   species=Name&view=V     one view filling the page: side, under, far or near
 *   species=A,B,...         a sheet of side views
 *   species=Name&seeds      seeds 1 to 4 across: side, from below, close by, 60 m, 60 m at detail 1
 *   species=A,B&seeds=1,2   one column per seed, one row per species
 *   slope=degrees           the ground rises to the right, with everything standing on it
 *   dist=M                  seen by a standing person M metres away
 *   patch=B                 about 200 plants of that biome's grasses (or form=F) at their spacing
 *   biome=B                 that biome's species in a row per form (form=tree keeps one); neither: every biome
 *   detail=0|1  angle=degrees  sun=azimuth degrees  seed=N  stats (times and triangle counts of all)
 */
import type { Vec3 } from "../../contracts.ts";
import { registerTile } from "../atlas.ts";
import { cross, dot, heading, MeshBuilder, random, sub, unit } from "../builder.ts";
import { BIOMES, paintAtlas, SPECIES, speciesFor, type PlantMesh, type PlantSpecies } from "../index.ts";
import { uploadAtlas } from "../upload.ts";
import shader from "./plant.wgsl" with { type: "text" };

const params = new URLSearchParams(location.search);
const seed = Number(params.get("seed") ?? 1);
const turn = (Number(params.get("angle") ?? 0) * Math.PI) / 180;
const sun = heading((Number(params.get("sun") ?? 50) * Math.PI) / 180, 0.75);
const detail = params.get("detail") === "1" ? 1 : 0;

const PLAIN = registerTile({ name: "preview plain", kind: "bark", paint: (rgba) => rgba.fill(255) });

interface Camera { eye: Vec3; target: Vec3; fov: number }
interface Panel {
  /** Shares of the canvas. */
  rect: [number, number, number, number];
  plants: { mesh: PlantMesh; at: Vec3; turn?: number }[];
  camera: (aspect: number) => Camera;
  label: string;
}

const meshes = new Map<string, PlantMesh>();
function meshOf(species: PlantSpecies, level: 0 | 1, from = seed): PlantMesh {
  const key = `${species.name}/${level}/${from}`;
  let mesh = meshes.get(key);
  if (!mesh) meshes.set(key, (mesh = species.build(from, level)));
  return mesh;
}

/** Height and widest reach of a mesh. */
function bounds(mesh: PlantMesh): { height: number; reach: number } {
  let height = 0, reach = 0;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    height = Math.max(height, mesh.positions[i + 1]);
    reach = Math.max(reach, Math.hypot(mesh.positions[i], mesh.positions[i + 2]));
  }
  return { height, reach };
}

function person(): PlantMesh {
  const b = new MeshBuilder();
  const coat: Vec3 = [0.35, 0.05, 0.03];
  const limb = (from: Vec3, to: Vec3, r: number, color: Vec3) =>
    b.tube([from, to], r, { tile: PLAIN, sides: 8, color, cap: 0.05 });
  for (const x of [-0.11, 0.11]) limb([x, 0, 0], [x, 0.85, 0], 0.08, [0.03, 0.03, 0.05]);
  limb([0, 0.82, 0], [0, 1.45, 0], 0.19, coat);
  limb([0, 1.55, 0], [0, 1.72, 0], 0.11, [0.4, 0.2, 0.13]);
  return b.build();
}

function ground(): PlantMesh {
  const b = new MeshBuilder();
  b.card({
    tile: PLAIN, base: [0, -0.01, 600], axis: [0, 0, -1200], side: unit([1, SLOPE, 0]),
    width: 1200 * Math.hypot(1, SLOPE), color: [0.09, 0.1, 0.045],
  });
  return b.build();
}

/** Rise of the ground per metre to the right. */
const SLOPE = Math.tan((Number(params.get("slope") ?? 0) * Math.PI) / 180);
const PERSON = person();
const GROUND = ground();
const triangles = (mesh: PlantMesh) => mesh.indices.length / 3;

type View = "side" | "under" | "near" | "far";
const dist = Number(params.get("dist") ?? 0);

function view(species: PlantSpecies, level: 0 | 1, kind: View, rect: Panel["rect"], from = seed): Panel {
  const mesh = meshOf(species, level, from);
  const { height, reach } = bounds(mesh);
  const small = height < 2.5;
  const marker = Math.max(reach, 0.3) + 0.6;
  const plants = [{ mesh, at: [0, 0, 0] as Vec3 }, { mesh: PERSON, at: [marker, 0, 0] as Vec3 }];
  const camera = (aspect: number): Camera => {
    if (dist > 0) return { eye: [0, 1.7, dist], target: [0, Math.min(height / 2, 1.7 + dist * 0.4), 0], fov: 1.0 };
    if (kind === "side") {
      // A person beside small plants would leave them a few pixels.
      const half = small ? Math.max(height * 0.65, (reach * 1.15) / aspect) : Math.max(height * 0.55, 1.2, (marker + 0.3) / aspect);
      const fov = 0.5;
      const y = small ? height / 2 : Math.max(height, 1.8) / 2;
      const d = half / Math.tan(fov / 2) + reach;
      return { eye: [0, y + d * 0.06, d], target: [0, y, 0], fov };
    }
    if (kind === "under") {
      if (small) return { eye: [0, 1.7, Math.max(reach * 1.6, 1.4)], target: [0, height * 0.4, 0], fov: 0.9 };
      return { eye: [0, 1.7, Math.max(reach * 0.75, 3)], target: [0, height * 0.72, 0], fov: 1.45 };
    }
    if (kind === "near") {
      const d = small ? Math.max(reach * 2.5, 2) : reach + 4;
      return { eye: [0, 1.7, d], target: [0, small ? height / 2 : Math.min(height * 0.55, 6), 0], fov: 1.0 };
    }
    return { eye: [0, 1.7, 60], target: [0, Math.max(height, 1.8) / 2, 0], fov: small ? 0.12 : 0.65 };
  };
  if (small && kind === "side" && dist === 0) plants.pop();
  const seen = dist > 0 ? `${dist} m` : kind;
  return { rect, plants, camera, label: `${species.name} · ${seen} · d${level} · ${triangles(mesh)} tri · ${height.toFixed(1)} m` };
}

function row(list: PlantSpecies[], rect: Panel["rect"], name: string): Panel {
  const plants: Panel["plants"] = [{ mesh: PERSON, at: [0, 0, 0] }];
  let x = 0.8, height = 2;
  for (const species of list) {
    const mesh = meshOf(species, detail);
    const b = bounds(mesh);
    const room = Math.max(b.reach * 0.85, 0.4);
    x += room;
    plants.push({ mesh, at: [x, 0, 0] });
    x += room + 0.3;
    height = Math.max(height, b.height);
  }
  const camera = (aspect: number): Camera => {
    const fov = 0.3;
    const d = Math.max(height * 0.57, (x * 0.52) / aspect) / Math.tan(fov / 2);
    return { eye: [x / 2, height / 2 + d * 0.05, d], target: [x / 2, height / 2, 0], fov };
  };
  return { rect, plants, camera, label: `${name}: ${list.map((s) => s.name).join(", ")}` };
}

function patch(biome: (typeof BIOMES)[number]): Panel {
  const form = params.get("form") ?? "grass";
  const list = speciesFor(biome, form as PlantSpecies["form"]);
  if (list.length === 0) throw new Error(`no ${form} species in "${biome}"`);
  const spacing = list.reduce((sum, s) => sum + s.species.spacing * s.share, 0);
  const rand = random(seed);
  const plants: Panel["plants"] = [];
  for (let row = 0; row < 14; row++) {
    for (let column = 0; column < 15; column++) {
      let left = rand();
      const { species } = list.find((s) => (left -= s.share) <= 0) ?? list[0];
      const at: Vec3 = [(column - 7 + rand() - 0.5) * spacing, 0, -(dist + (row + 0.5 + rand()) * spacing)];
      plants.push({ mesh: meshOf(species, detail), at, turn: rand() * 2 * Math.PI });
    }
  }
  // From dist the view narrows to the patch's width.
  const camera = (aspect: number): Camera => dist > 0
    ? {
      eye: [0, 1.7, 0], target: [0, 0, -(dist + spacing * 6)],
      fov: Math.min(Math.max(2 * Math.atan((spacing * 8) / aspect / dist), 0.12), 0.9),
    }
    : { eye: [0, 1.7, 0.8], target: [0, 0, -Math.max(spacing * 6, 2.5)], fov: 0.9 };
  const seen = dist > 0 ? ` from ${dist} m` : "";
  return { rect: [0, 0, 1, 1], plants, camera, label: `${biome} ${form} patch${seen} · d${detail}` };
}

function layout(): Panel[] {
  const wild = params.get("patch");
  if (wild) return [patch(wild as (typeof BIOMES)[number])];
  const names = params.get("species")?.split(",");
  const chosen = names?.map((name) => {
    const found = SPECIES.find((s) => s.name.toLowerCase() === name.toLowerCase());
    if (!found) throw new Error(`no species "${name}"`);
    return found;
  });
  const seeds = params.get("seeds")?.split(",").filter(Boolean).map(Number);
  if (chosen && seeds && (chosen.length > 1 || seeds.length > 0)) {
    const columns = seeds.length > 0 ? seeds : [1, 2, 3, 4];
    const kind = (params.get("view") as View | null) ?? "side";
    return chosen.flatMap((s, row) => columns.map((from, column) =>
      view(s, detail, kind, [column / columns.length, row / chosen.length, 1 / columns.length, 1 / chosen.length], from)));
  }
  if (chosen?.length === 1 && seeds) {
    const rows: [0 | 1, View][] = [[0, "side"], [0, "under"], [0, "near"], [0, "far"], [1, "far"]];
    return rows.flatMap(([level, kind], row) =>
      [1, 2, 3, 4].map((from) => view(chosen[0], level, kind, [(from - 1) / 4, row / 5, 1 / 4, 1 / 5], from)));
  }
  if (chosen?.length === 1) {
    const one = (params.get("view") ?? (dist > 0 ? "side" : null)) as View | null;
    if (one) return [view(chosen[0], detail, one, [0, 0, 1, 1])];
    const cells: [0 | 1, View][] = [[0, "side"], [1, "side"], [0, "under"], [0, "far"], [1, "far"], [0, "near"]];
    return cells.map(([level, kind], i) => view(chosen[0], level, kind, [(i % 3) / 3, Math.floor(i / 3) / 2, 1 / 3, 1 / 2]));
  }
  if (chosen) {
    const columns = Math.ceil(Math.sqrt(chosen.length * 1.6));
    const rows = Math.ceil(chosen.length / columns);
    const kind = (params.get("view") as View | null) ?? "side";
    return chosen.map((s, i) =>
      view(s, detail, kind, [(i % columns) / columns, Math.floor(i / columns) / rows, 1 / columns, 1 / rows]));
  }
  const forms = params.get("form")?.split(",") ?? ["tree", "shrub", "grass"];
  const biome = params.get("biome");
  const rows = (biome ? BIOMES.filter((b) => b === biome) : BIOMES).flatMap((b) =>
    forms
      .map((form) => ({ name: `${b} ${form}`, list: SPECIES.filter((s) => s.form === form && s.biomes[b]) }))
      .filter((r) => r.list.length > 0));
  const perColumn = biome ? rows.length : Math.ceil(rows.length / 2);
  const columns = Math.ceil(rows.length / perColumn);
  return rows.map((r, i) =>
    row(r.list, [Math.floor(i / perColumn) / columns, (i % perColumn) / perColumn, 1 / columns, 1 / perColumn], r.name));
}

/** Column-major view and projection, depth 0 to 1. */
function viewProjection({ eye, target, fov }: Camera, aspect: number): number[] {
  const back = unit(sub(eye, target));
  const right = unit(cross([0, 1, 0], back));
  const up = cross(back, right);
  const f = 1 / Math.tan(fov / 2);
  const near = 0.05, far = 4000;
  const rows = [right, up, back].map((axis) => [...axis, -dot(axis, eye)]);
  const x = rows[0].map((v) => v * (f / aspect));
  const y = rows[1].map((v) => v * f);
  const z = rows[2].map((v, i) => (v * far + (i === 3 ? far * near : 0)) / (near - far));
  const w = rows[2].map((v) => -v);
  return [0, 1, 2, 3].flatMap((i) => [x[i], y[i], z[i], w[i]]);
}

/** Build time and triangles of every species at both details. */
function stats(): object {
  const start = performance.now();
  const counts = SPECIES.map((s) => {
    const full = triangles(s.build(seed, 0));
    return { name: s.name, form: s.form, biomes: s.biomes, full, far: triangles(s.build(seed, 1)) };
  });
  return { buildMs: performance.now() - start, counts };
}

async function main(): Promise<void> {
  const report: { errors: string[]; paintMs?: number; stats?: object; done?: boolean } = { errors: [] };
  Object.assign(window, { report });
  const fail = (message: string) => {
    report.errors.push(message);
    document.title = "ERROR";
    document.body.insertAdjacentHTML("beforeend", `<pre style="position:fixed;top:0;background:#fff;color:#c00">${message}</pre>`);
  };
  addEventListener("unhandledrejection", (e) => fail(String((e as PromiseRejectionEvent).reason)));
  addEventListener("error", (e) => fail((e as ErrorEvent).message));

  const adapter = await navigator.gpu.requestAdapter();
  const device = await adapter!.requestDevice();
  device.addEventListener("uncapturederror", (e) => fail((e as GPUUncapturedErrorEvent).error.message));

  if (params.has("stats")) report.stats = stats();
  const panels = layout();
  const start = performance.now();
  const painted = paintAtlas();
  report.paintMs = performance.now() - start;
  const atlas = uploadAtlas(device, painted);

  const canvas = document.querySelector("canvas")!;
  const width = (canvas.width = Math.round(canvas.clientWidth * devicePixelRatio));
  const height = (canvas.height = Math.round(canvas.clientHeight * devicePixelRatio));
  const context = canvas.getContext("webgpu")!;
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format });

  const module = device.createShaderModule({ code: shader });
  const attribute = (location: number, size: number, type: GPUVertexFormat): GPUVertexBufferLayout => ({
    arrayStride: size,
    attributes: [{ shaderLocation: location, offset: 0, format: type }],
  });
  const pipeline = device.createRenderPipeline({
    layout: "auto",
    vertex: {
      module,
      buffers: [
        attribute(0, 12, "float32x3"), attribute(1, 12, "float32x3"), attribute(2, 8, "float32x2"),
        attribute(3, 12, "float32x3"), attribute(4, 4, "uint32"),
      ],
    },
    fragment: { module, targets: [{ format }] },
    depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "less" },
    multisample: { count: 4, alphaToCoverageEnabled: true },
  });
  const sampler = device.createSampler({
    addressModeU: "repeat", addressModeV: "repeat",
    magFilter: "linear", minFilter: "linear", mipmapFilter: "linear", maxAnisotropy: 4,
  });
  const upload = (data: ArrayBufferView<ArrayBuffer>, usage: number) => {
    const buffer = device.createBuffer({ size: Math.ceil(data.byteLength / 4) * 4, usage: usage | GPUBufferUsage.COPY_DST });
    const bytes = new Uint8Array(buffer.size);
    bytes.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    device.queue.writeBuffer(buffer, 0, bytes);
    return buffer;
  };
  const kinds = upload(new Uint32Array(painted.foliage), GPUBufferUsage.STORAGE);

  const uploaded = new Map<PlantMesh, { buffers: GPUBuffer[]; indices: GPUBuffer; count: number }>();
  const buffersOf = (mesh: PlantMesh) => {
    let entry = uploaded.get(mesh);
    if (!entry) {
      const vertex = GPUBufferUsage.VERTEX;
      entry = {
        buffers: [mesh.positions, mesh.normals, mesh.uvs, mesh.colors, new Uint32Array(mesh.tiles)].map((a) => upload(a, vertex)),
        indices: upload(mesh.indices, GPUBufferUsage.INDEX),
        count: mesh.indices.length,
      };
      uploaded.set(mesh, entry);
    }
    return entry;
  };

  const target = (kind: GPUTextureFormat) =>
    device.createTexture({ size: [width, height], format: kind, sampleCount: 4, usage: GPUTextureUsage.RENDER_ATTACHMENT }).createView();
  const encoder = device.createCommandEncoder();
  const pass = encoder.beginRenderPass({
    colorAttachments: [{
      view: target(format), resolveTarget: context.getCurrentTexture().createView(),
      clearValue: [0.62, 0.74, 0.86, 1], loadOp: "clear", storeOp: "discard",
    }],
    depthStencilAttachment: { view: target("depth32float"), depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "discard" },
  });
  pass.setPipeline(pipeline);
  const labels = document.querySelector("#labels")!;
  for (const panel of panels) {
    const [px, py, pw, ph] = panel.rect;
    const x = Math.round(px * width), y = Math.round(py * height);
    const w = Math.round((px + pw) * width) - x - 2, h = Math.round((py + ph) * height) - y - 2;
    pass.setViewport(x, y, w, h, 0, 1);
    pass.setScissorRect(x, y, w, h);
    const camera = panel.camera(w / h);
    const matrix = viewProjection(camera, w / h);
    for (const { mesh, at, turn: yaw = 0 } of [{ mesh: GROUND, at: [0, 0, 0] as Vec3 }, ...panel.plants]) {
      const fixed = mesh === GROUND || mesh === PERSON;
      const uniform = upload(
        new Float32Array([
          ...matrix, ...camera.eye, fixed ? 0 : turn + yaw, ...sun, 0,
          at[0], mesh === GROUND ? 0 : at[1] + at[0] * SLOPE, at[2], 0,
        ]),
        GPUBufferUsage.UNIFORM,
      );
      pass.setBindGroup(0, device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniform } },
          { binding: 1, resource: atlas.createView({ dimension: "2d-array" }) },
          { binding: 2, resource: sampler },
          { binding: 3, resource: { buffer: kinds } },
        ],
      }));
      const entry = buffersOf(mesh);
      entry.buffers.forEach((buffer, slot) => pass.setVertexBuffer(slot, buffer));
      pass.setIndexBuffer(entry.indices, "uint16");
      pass.drawIndexed(entry.count);
    }
    const label = document.createElement("div");
    label.textContent = panel.label;
    label.style.cssText = `left:${px * 100}%;top:${py * 100}%;max-width:${pw * 100}%;overflow:hidden`;
    labels.append(label);
  }
  pass.end();
  device.queue.submit([encoder.finish()]);
  await device.queue.onSubmittedWorkDone();
  report.done = true;
}

await main();
