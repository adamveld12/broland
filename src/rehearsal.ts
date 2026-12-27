/**
 * Finds the pipelines that a piece of code makes, without making anything: the
 * code runs against a device that notes them and otherwise does nothing. They can
 * then be compiled without holding up the picture, which a plain
 * createRenderPipeline does for as long as it takes, up to seconds for a world.
 * The code runs again against a device that hands them out.
 */

/** Takes any call and gives itself, for what is only passed on. */
const nothing: unknown = new Proxy(() => {}, { get: () => nothing, apply: () => nothing });

type Methods = Partial<Record<PropertyKey, unknown>>;

/** `device` with some methods replaced. */
function withMethods(device: GPUDevice, methods: Methods): GPUDevice {
  return new Proxy(device, {
    get(target, key) {
      if (key in methods) return methods[key];
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export class Rehearsal {
  readonly device: GPUDevice;
  private readonly found: { readonly key: string; readonly make: () => Promise<GPUPipelineBase> }[] = [];
  /** By their code, and numbered to tell them apart in a key. */
  private readonly modules = new Map<string, GPUShaderModule>();
  private readonly numbers = new Map<unknown, number>();

  constructor(private readonly real: GPUDevice) {
    const note = (descriptor: GPURenderPipelineDescriptor | GPUComputePipelineDescriptor): void => {
      const make = (): Promise<GPUPipelineBase> => "compute" in descriptor ? real.createComputePipelineAsync(descriptor) : real.createRenderPipelineAsync(descriptor);
      this.found.push({ key: this.keyOf(descriptor), make });
    };
    const pipeline = { getBindGroupLayout: () => nothing };
    const create = (descriptor: GPURenderPipelineDescriptor | GPUComputePipelineDescriptor): unknown => {
      note(descriptor);
      return pipeline;
    };
    const createAsync = async (descriptor: GPURenderPipelineDescriptor | GPUComputePipelineDescriptor): Promise<unknown> => create(descriptor);
    this.device = withMethods(real, {
      queue: nothing,
      createBuffer: ({ size }: GPUBufferDescriptor) => ({ size, destroy: () => {} }),
      createTexture: ({ format }: GPUTextureDescriptor) => ({ format, mipLevelCount: 0, sampleCount: 1, createView: () => nothing, destroy: () => {} }),
      createSampler: nothing,
      createBindGroup: nothing,
      createCommandEncoder: nothing,
      createShaderModule: this.moduleOf,
      createRenderPipeline: create,
      createComputePipeline: create,
      createRenderPipelineAsync: createAsync,
      createComputePipelineAsync: createAsync,
    });
  }

  /** Compiles what was found, one each time `turn` resolves, and gives the device that has it ready. */
  async compile(turn: () => Promise<unknown>): Promise<GPUDevice> {
    const making: Promise<GPUPipelineBase>[] = [];
    for (const { make } of this.found) {
      await turn();
      making.push(make());
    }
    // Those alike but for their layout are taken in the order they were found.
    const ready = new Map<string, GPUPipelineBase[]>();
    (await Promise.all(making)).forEach((pipeline, i) => {
      const { key } = this.found[i];
      const alike = ready.get(key);
      if (alike) alike.push(pipeline);
      else ready.set(key, [pipeline]);
    });
    const take = (descriptor: GPURenderPipelineDescriptor | GPUComputePipelineDescriptor): GPUPipelineBase | undefined =>
      ready.get(this.keyOf(descriptor))?.shift();
    const { real } = this;
    return withMethods(real, {
      createShaderModule: this.moduleOf,
      createRenderPipeline: (descriptor: GPURenderPipelineDescriptor) => take(descriptor) ?? real.createRenderPipeline(descriptor),
      createComputePipeline: (descriptor: GPUComputePipelineDescriptor) => take(descriptor) ?? real.createComputePipeline(descriptor),
      createRenderPipelineAsync: async (descriptor: GPURenderPipelineDescriptor) => take(descriptor) ?? real.createRenderPipelineAsync(descriptor),
      createComputePipelineAsync: async (descriptor: GPUComputePipelineDescriptor) => take(descriptor) ?? real.createComputePipelineAsync(descriptor),
    });
  }

  private readonly moduleOf = (descriptor: GPUShaderModuleDescriptor): GPUShaderModule => {
    let module = this.modules.get(descriptor.code);
    if (!module) {
      this.modules.set(descriptor.code, (module = this.real.createShaderModule(descriptor)));
      this.numbers.set(module, this.numbers.size);
    }
    return module;
  };

  /** Everything in a descriptor but the layout, which is an object without content of its own. */
  private keyOf(descriptor: GPURenderPipelineDescriptor | GPUComputePipelineDescriptor): string {
    return JSON.stringify(descriptor, (_, value: unknown) => this.numbers.get(value) ?? value);
  }
}
