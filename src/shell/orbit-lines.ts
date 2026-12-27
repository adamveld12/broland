/** Debug view: each body's equator, poles, sphere of influence, orbit and name, as lines that the land hides. */
import type { System } from "../bodies/body.ts";
import { bodyRotation, bodyState, orbitalPeriod, placedOf, sphereOfInfluence } from "../bodies/system.ts";
import { DEPTH_FORMAT, HDR_FORMAT, type Vec3, type ViewState } from "../contracts.ts";
import frameShader from "../frame.wgsl" with { type: "text" };
import { add, addScaled, quatConjugate, rotate, sub, type MQuat, type MVec3 } from "../nav/math.ts";
import { switchRow } from "../studio/controls.ts";
import { element } from "./dom.ts";

const SHADER = `
struct Line { @builtin(position) at: vec4f, @location(0) colour: vec3f };
@vertex fn vs(@location(0) position: vec3f, @location(1) colour: vec3f) -> Line {
  return Line(frame.viewProj * vec4f(position, 1.0), colour);
}
@fragment fn fs(line: Line) -> @location(0) vec4f { return vec4f(line.colour, 1.0); }
`;

const EQUATOR: Vec3 = [2, 1.4, 0.2];
const POLES: Vec3 = [2, 0.3, 0.3];
const INFLUENCE: Vec3 = [0.2, 1.2, 2];
const ORBIT: Vec3 = [0.6, 2, 0.6];
const CIRCLE = 128;
const ORBIT_STEPS = 256;
const AXES: readonly Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
/** Position and colour. */
const FLOATS = 6;

export class OrbitLines {
  private on = false;
  private readonly labels: HTMLElement;
  private readonly names: HTMLElement[];
  private gpu: { readonly pipeline: GPURenderPipeline; readonly buffer: GPUBuffer } | null = null;
  private readonly data: Float32Array<ArrayBuffer>;
  private used = 0;
  /** Scales the colours against the exposure. */
  private bright = 1;

  constructor(
    private readonly device: GPUDevice,
    private readonly system: System,
    /** Name of the body whose surface axes the view is in. */
    private readonly here: string,
    private readonly uniforms: { readonly layout: GPUBindGroupLayout; readonly bindGroup: GPUBindGroup; readonly viewProj: Float32Array },
    private readonly canvas: HTMLCanvasElement,
    root: HTMLElement,
    debug: HTMLElement,
  ) {
    // The markers' class gives the interface's scale.
    this.labels = element(root, "div", "markers");
    this.labels.hidden = true;
    this.names = [system.star, ...system.bodies.map((p) => p.body)].map(({ name }) => element(this.labels, "div", "h-label body-name", name));
    const segments = (system.bodies.length + 1) * (CIRCLE + 2) + system.bodies.length * (3 * CIRCLE + ORBIT_STEPS);
    this.data = new Float32Array(segments * 2 * FLOATS);
    switchRow(debug, "Orbits and spheres", (on) => {
      this.on = on;
      this.labels.hidden = !on;
    });
  }

  /** Call once the scene is finished: draws over `color`, tested against `depth`. */
  draw(encoder: GPUCommandEncoder, color: GPUTextureView, depth: GPUTextureView, view: ViewState, exposure: number): void {
    if (!this.on) return;
    this.bright = 1 / exposure;
    this.build(view);
    const { pipeline, buffer } = (this.gpu ??= this.create());
    this.device.queue.writeBuffer(buffer, 0, this.data, 0, this.used);
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: color, loadOp: "load", storeOp: "store" }],
      depthStencilAttachment: { view: depth, depthReadOnly: true },
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, this.uniforms.bindGroup);
    pass.setVertexBuffer(0, buffer);
    pass.draw(this.used / FLOATS);
    pass.end();
  }

  private build({ time, surfacePos }: ViewState): void {
    const { system } = this;
    const origin: MVec3 = [0, 0, 0], velocity: MVec3 = [0, 0, 0];
    const back: MQuat = [0, 0, 0, 1], turn: MQuat = [0, 0, 0, 1];
    const here = placedOf(system, this.here);
    bodyState(system, here, time, origin, velocity);
    quatConjugate(bodyRotation(system, here, time, back), back);
    /** A point in system axes, from the camera, in the view's axes. */
    const seen = (p: Vec3, out: MVec3): MVec3 => sub(rotate(back, sub(p, origin, out), out), surfacePos, out);
    this.used = 0;

    const centre: MVec3 = [0, 0, 0], a: MVec3 = [0, 0, 0], b: MVec3 = [0, 0, 0];
    /** A circle in the plane of two axes turned by `q`, about `centre`. */
    const circle = (radius: number, x: Vec3, y: Vec3, q: MQuat, colour: Vec3): void => {
      const u = rotate(q, x), v = rotate(q, y);
      for (let i = 0; i <= CIRCLE; i++) {
        const angle = (i / CIRCLE) * 2 * Math.PI;
        const out = i % 2 ? b : a;
        seen(addScaled(addScaled(centre, u, radius * Math.cos(angle), out), v, radius * Math.sin(angle), out), out);
        if (i > 0) this.line(a, b, colour);
      }
    };

    const bodies = [undefined, ...system.bodies];
    for (let n = 0; n < bodies.length; n++) {
      const placed = bodies[n];
      const { radius } = placed?.body ?? system.star;
      if (placed) {
        bodyState(system, placed, time, centre, velocity);
        bodyRotation(system, placed, time, turn);
      } else {
        centre.fill(0);
        turn.splice(0, 4, 0, 0, 0, 1);
      }
      this.label(this.names[n], seen(centre, a));
      // Clear of the land, which may rise above the radius.
      circle(radius * 1.005, AXES[0], AXES[1], turn, EQUATOR);
      const axis = rotate(turn, AXES[2]);
      for (const end of [-1, 1]) {
        seen(addScaled(centre, axis, end * radius, a), a);
        seen(addScaled(centre, axis, end * radius * 1.4, b), b);
        this.line(a, b, POLES);
      }
      if (!placed) continue;

      const reach = sphereOfInfluence(system, placed);
      for (let k = 0; k < 3; k++) circle(reach, AXES[k], AXES[(k + 1) % 3], turn, INFLUENCE);

      // From now on for one turn, so that the line passes through the body; about where its parent is now.
      const parent = placed.parent === undefined ? undefined : placedOf(system, placed.parent);
      const period = orbitalPeriod(system, placed);
      const about: MVec3 = [0, 0, 0], then: MVec3 = [0, 0, 0];
      if (parent) bodyState(system, parent, time, about, velocity);
      for (let i = 0; i <= ORBIT_STEPS; i++) {
        const out = i % 2 ? b : a;
        const t = time + (i / ORBIT_STEPS) * period;
        bodyState(system, placed, t, out, velocity);
        if (parent) {
          bodyState(system, parent, t, then, velocity);
          add(sub(out, then, out), about, out);
        }
        seen(out, out);
        if (i > 0) this.line(a, b, ORBIT);
      }
    }
  }

  private line(a: Vec3, b: Vec3, colour: Vec3): void {
    for (const end of [a, b]) {
      this.data.set(end, this.used);
      for (let c = 0; c < 3; c++) this.data[this.used + 3 + c] = colour[c] * this.bright;
      this.used += FLOATS;
    }
  }

  /** Puts a name at a point from the camera; hidden behind it. */
  private label(node: HTMLElement, [x, y, z]: Vec3): void {
    const m = this.uniforms.viewProj;
    const w = m[3] * x + m[7] * y + m[11] * z;
    node.hidden = w <= 0;
    if (node.hidden) return;
    // The layer is scaled; whole screen pixels after that keep the text sharp.
    const scale = Number(getComputedStyle(this.labels).zoom) || 1;
    const px = (((m[0] * x + m[4] * y + m[8] * z) / w + 1) / 2) * this.canvas.clientWidth;
    const py = ((1 - (m[1] * x + m[5] * y + m[9] * z) / w) / 2) * this.canvas.clientHeight;
    node.style.transform = `translate(${Math.round(px) / scale}px, ${Math.round(py) / scale}px)`;
  }

  private create(): { pipeline: GPURenderPipeline; buffer: GPUBuffer } {
    const module = this.device.createShaderModule({ label: "orbit lines", code: frameShader + SHADER });
    return {
      pipeline: this.device.createRenderPipeline({
        label: "orbit lines",
        layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.uniforms.layout] }),
        vertex: {
          module,
          buffers: [{
            arrayStride: FLOATS * 4,
            attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }, { shaderLocation: 1, offset: 12, format: "float32x3" }],
          }],
        },
        fragment: { module, targets: [{ format: HDR_FORMAT }] },
        primitive: { topology: "line-list" },
        depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: "greater" },
      }),
      buffer: this.device.createBuffer({ size: this.data.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST }),
    };
  }
}
