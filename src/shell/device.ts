const ARRAY_LAYERS = 512;
/** Asked for where the adapter allows: src/terrain then holds more tiles, and one level finer. */
const WANTED_LAYERS = 1536;
/** And these for the close relief, whose vertices read the ground's colour and cover. */
const WANTED_TEXTURES = 18;

export async function createDevice(canvas: HTMLCanvasElement): Promise<{
  device: GPUDevice;
  context: GPUCanvasContext;
  format: GPUTextureFormat;
  hasTimestamps: boolean;
}> {
  if (!navigator.gpu) {
    throw new Error(
      isSecureContext
        ? "This browser does not support WebGPU. Use a current version of Chrome, Edge or Safari."
        : "WebGPU needs a secure page. Open this over https or from localhost.",
    );
  }
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) {
    throw new Error(
      "No graphics adapter is available for WebGPU. Turn on hardware acceleration in your browser settings, update the browser, then reload.",
    );
  }
  const layers = adapter.limits.maxTextureArrayLayers;
  if (layers < ARRAY_LAYERS) {
    throw new Error(
      `This graphics device allows ${layers} texture array layers and ${ARRAY_LAYERS} are needed. Try another browser or a newer computer.`,
    );
  }
  const requiredFeatures = (["timestamp-query", "float32-filterable"] as const).filter((name) =>
    adapter.features.has(name),
  );
  const device = await adapter.requestDevice({
    requiredFeatures,
    requiredLimits: {
      maxTextureArrayLayers: Math.min(layers, WANTED_LAYERS),
      maxSampledTexturesPerShaderStage: Math.min(adapter.limits.maxSampledTexturesPerShaderStage, WANTED_TEXTURES),
    },
  });
  const context = canvas.getContext("webgpu");
  if (!context) throw new Error("The canvas could not start WebGPU. Reload the page or restart the browser.");
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: "opaque" });
  return { device, context, format, hasTimestamps: device.features.has("timestamp-query") };
}
