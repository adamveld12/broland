/**
 * Spin blur for propellers and rotors: as one speeds up, a translucent disc
 * takes over from its blades. Draw it with `scene.add`'s `transparent`.
 */
import type { ViewState } from "../../src/contracts.ts";
import type { Scene } from "../../src/scene.ts";
import { VERTEX, type Part } from "./model.ts";
import shader from "./spin.wgsl" with { type: "text" };

type Vec3 = readonly [number, number, number];

export interface Disc {
  /**
   * `position` and `axes` are as `Model.draw` takes them, `node` as `Model.move`
   * took it, and `fade` is how far the disc has taken over, 0 to 1.
   */
  draw(pass: GPURenderPassEncoder, view: ViewState, position: Vec3, axes: readonly (readonly number[])[], node: Float32Array, fade: number): void;
}

/** Makes the one pipeline; returns a function that makes the disc of a rotor about its node's `axis`. */
export function discs(scene: Scene): (part: Part, axis: "x" | "z", blades: number) => Disc {
  const { device } = scene;
  const layout = device.createBindGroupLayout({
    entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} }],
  });
  const module = device.createShaderModule({ label: "spin disc", code: `${scene.frame.wgsl}\n${scene.lighting.wgsl}\n${shader}` });
  const pipeline = device.createRenderPipeline({
    label: "spin disc",
    layout: device.createPipelineLayout({ bindGroupLayouts: [scene.frame.layout, layout, scene.lighting.layout] }),
    vertex: { module, entryPoint: "vs" },
    fragment: {
      module,
      entryPoint: "fs",
      targets: [{
        format: scene.colorFormat,
        blend: {
          color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" },
          alpha: { srcFactor: "zero", dstFactor: "one" },
        },
      }],
    },
    primitive: { topology: "triangle-strip" },
    // Behind solid things, and hiding nothing.
    depthStencil: { format: scene.depthFormat, depthWriteEnabled: false, depthCompare: "greater" },
  });

  return (part, axis, blades) => {
    const along = axis === "x" ? 0 : 2;
    const across: Vec3 = axis === "x" ? [0, 0, 1] : [1, 0, 0];
    // The disc is as wide as the mesh, lies at its middle, and matches its farthest blade tip.
    const vertices = Array.from({ length: part.vertices.length / VERTEX }, (_, i) => {
      const at = i * VERTEX;
      const a = part.vertices[at + (axis === "x" ? 2 : 0)], b = part.vertices[at + 1];
      return { reach: Math.hypot(a, b), angle: Math.atan2(b, a), along: part.vertices[at + along], colour: part.vertices.slice(at + 6, at + 9) };
    });
    const tip = vertices.reduce((far, v) => (v.reach > far.reach ? v : far));
    const radius = tip.reach;
    const middle = vertices.reduce((sum, v) => sum + v.along, 0) / vertices.length;
    // Painted ends would tint the whole disc: they get a ring of their own.
    const inner = vertices.filter((v) => v.reach < 0.9 * radius);
    const colour = [0, 1, 2].map((c) => inner.reduce((sum, v) => sum + v.colour[c], 0) / Math.max(1, inner.length));
    const data = new Float32Array(52);
    data.set([axis === "x" ? middle : 0, 0, axis === "z" ? middle : 0, radius], 32);
    data.set([...across, blades], 36);
    data.set([0, 1, 0, 0], 40);
    data.set([...colour, tip.angle], 44);
    data.set(tip.colour, 48);
    const uniform = device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const bindGroup = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: uniform } }] });
    return {
      draw(pass, view, position, axes, node, fade) {
        if (fade <= 0) return;
        for (let column = 0; column < 3; column++) data.set(axes[column], 4 * column);
        // Subtract the camera here, in 64 bits: planet coordinates do not fit in 32.
        for (let c = 0; c < 3; c++) data[12 + c] = position[c] - view.surfacePos[c];
        data[15] = 1;
        data.set(node, 16);
        data[43] = fade;
        device.queue.writeBuffer(uniform, 0, data);
        pass.setPipeline(pipeline);
        pass.setBindGroup(1, bindGroup);
        pass.setBindGroup(2, scene.lighting.bindGroup);
        pass.draw(4);
      },
    };
  };
}
