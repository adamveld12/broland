/**
 * Finds the pipelines that a piece of code makes, without making anything: the
 * code runs against a device that notes them and otherwise does nothing. They can
 * then be compiled without holding up the picture, which a plain
 * createRenderPipeline does for as long as it takes, up to seconds for a world.
 */

/** Takes any call and gives itself, for what is only passed on. */
const nothing: unknown = new Proxy(() => {}, { get: () => nothing, apply: () => nothing });

export class Rehearsal {
  readonly device: GPUDevice;
  private readonly found: (() => Promise<GPUPipelineBase>)[] = [];

  constructor(device: GPUDevice) {
    const methods: Partial<Record<PropertyKey, unknown>> = {
      queue: nothing,
      createBuffer: ({ size }: GPUBufferDescriptor) => ({ size, destroy: () => {} }),
      createTexture: ({ format }: GPUTextureDescriptor) => ({ format, mipLevelCount: 0, sampleCount: 1, createView: () => nothing, destroy: () => {} }),
      createSampler: nothing,
      createBindGroup: nothing,
      createCommandEncoder: nothing,
      createRenderPipeline: (descriptor: GPURenderPipelineDescriptor) => {
        this.found.push(() => device.createRenderPipelineAsync(descriptor));
        return nothing;
      },
      createComputePipeline: (descriptor: GPUComputePipelineDescriptor) => {
        this.found.push(() => device.createComputePipelineAsync(descriptor));
        return nothing;
      },
    };
    this.device = new Proxy(device, {
      get(target, key) {
        if (key in methods) return methods[key];
        const value: unknown = Reflect.get(target, key, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  }

  /** While these are kept, the browser finds them again when the same are asked for. */
  compile(): Promise<GPUPipelineBase[]> {
    return Promise.all(this.found.map((make) => make()));
  }
}
