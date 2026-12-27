import { HOME } from "./bodies/home.ts";
import { placedOf } from "./bodies/system.ts";
import type { EngineStats } from "./contracts.ts";
import { FrameUniforms, SceneTargets } from "./frame.ts";
import { makeGlobe, SPACE, type Making, type Shared } from "./globe.ts";
import { Navigator } from "./nav/index.ts";
import { Bloom, Fxaa, MotionBlur, PostPasses, PostPipeline, Ssao } from "./post/index.ts";
import { AdaptiveResolution, createDevice, CursorDistance, FramePacer, GpuTimer, holdLoading, Hud, showFatal, TimeControl } from "./shell/index.ts";
import { OrbitLines } from "./shell/orbit-lines.ts";
import { TravelControls } from "./shell/travel.ts";
import { Video } from "./shell/video.ts";
import { Studio } from "./studio/index.ts";
import { SettingsTab } from "./studio/settings.ts";

async function start(canvas: HTMLCanvasElement, ui: HTMLElement): Promise<void> {
  // Set once the world exists, which is before the first frame asks.
  let progress = (): number => 0;
  // Before the first await and the other key listeners.
  let loading: ((elapsed: number) => boolean) | null = holdLoading(() => progress());
  const { device, context, format } = await createDevice(canvas);
  let running = true;
  const fail = (message: string): void => {
    running = false;
    showFatal(ui, message);
  };
  void device.lost.then((info) => fail(`The graphics device was lost. Reload the page to continue. ${info.message}`));

  const placed = placedOf(HOME, new URLSearchParams(location.search).get("at") ?? "Terra");
  const uniforms = new FrameUniforms(device);
  const targets = new SceneTargets(device);
  const navigator = new Navigator(HOME, placed, canvas);
  const shared: Shared = { device, format, canvas, ui, system: HOME, uniforms, targets, navigator };
  // Behind the loading screen there is no picture to hold up.
  const finish = (making: Making) => {
    let step = making.next();
    while (!step.done) step = making.next();
    return step.value;
  };
  /** The world the camera is at. */
  const globe = finish(makeGlobe(shared, placed));
  navigator.begin(globe.field, globe.suitable);
  // The clock starts at a full moon in the middle of an eclipse, which leaves the Moon dark.
  if (placed.parent) navigator.setTime(6 * 3600);
  const broland = {
    get sim() {
      return globe.sim;
    },
    get lightning() {
      return globe.lightning;
    },
    get scene() {
      return globe.scene;
    },
  };
  Object.assign(window, { broland });
  const hud = new Hud(ui);
  const orbits = new OrbitLines(device, HOME, placed.body.name, uniforms, canvas, ui, hud.debugBody);
  const timeControl = new TimeControl(hud.controls);
  const studio = new Studio({ canvas, ui, corner: hud.corner, navigator });
  const pacer = new FramePacer(device.queue);
  const video = new Video();
  const passes = new PostPasses(device);
  const bloom = new Bloom(passes);
  const fxaa = new Fxaa(passes, format);
  const ssao = new Ssao(device, uniforms.layout);
  const motionBlur = new MotionBlur(device, uniforms, (pass, view) => globe.scene.drawRiding(pass, view));
  const post = new PostPipeline(passes, format, [ssao, motionBlur, bloom, fxaa]);
  globe.open(hud.controls, studio);
  const travel = new TravelControls(ui, hud.controls, HOME, navigator.travel);
  studio.add(new SettingsTab(video, pacer, canvas, targets));
  await globe.world?.start();
  // Now that the saved world has loaded, pages may look at it and replace it.
  const world = {
    get name() {
      return globe.world!.name;
    },
    load: (file: Blob) => studio.replace(() => globe.world!.import(file)),
  };
  Object.defineProperties(broland, {
    world: { get: () => (globe.world ? world : undefined) },
    editing: { get: () => studio.editing },
  });
  const resolution = new AdaptiveResolution();
  const timer = new GpuTimer(device);
  const cursor = new CursorDistance(device, canvas);
  progress = () => globe.progress;

  let last = performance.now();
  let cpuMs = 0;

  const frame = (now: number): void => {
    if (!running) return;
    const began = performance.now();
    const elapsed = now - last;
    last = now;

    const { settings } = video;
    // Per side, of the canvas. Adapting goes down to half the canvas's, whatever the factor.
    const full = Math.sqrt(settings.superResolution);
    resolution.lowest = 0.5 / full;
    const adapted = settings.adaptive ? resolution.update(elapsed, timer.ms) : 1;
    const pixels = video.pixelRatio(canvas.clientWidth, canvas.clientHeight, device.limits.maxTextureDimension2D);
    ssao.enabled = settings.ssao;
    motionBlur.enabled = settings.motionBlur;
    bloom.enabled = settings.bloom;
    bloom.strength = settings.bloomStrength;
    fxaa.enabled = settings.fxaa;
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * pixels));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * pixels));
    const renderScale = Math.min(full * adapted, device.limits.maxTextureDimension2D / Math.max(canvas.width, canvas.height));
    targets.resize(
      Math.max(1, Math.round(canvas.width * renderScale)),
      Math.max(1, Math.round(canvas.height * renderScale)),
    );

    // Waves keep real time: at the planet's time scales they would only flicker.
    const waveStep = timeControl.timeScale === 0 ? 0 : Math.max(0, Math.min(elapsed / 1000, 0.1));
    const tick = { waveStep, elapsed };
    globe.simulate(tick);
    const view = navigator.update(elapsed / 1000, timeControl.timeScale);
    const { radius } = globe.placed.body;
    globe.follow(view);
    uniforms.write(view, radius, globe.light, targets.width, targets.height);
    studio.update(view);

    const encoder = device.createCommandEncoder();
    timer.begin(encoder);
    globe.prepare(encoder, view, tick);
    globe.draw(encoder, view);
    cursor.record(encoder, view, targets);

    const postFrame = {
      encoder,
      frameBindGroup: uniforms.bindGroup,
      depth: targets.depth,
      width: targets.width,
      height: targets.height,
      view,
      elapsed,
      jumps: navigator.jumps,
    };
    const solid = post.apply("scene", postFrame, targets.color);
    const image = globe.finish({ ...postFrame, hdr: solid }, view);
    const exposure = globe.exposure * 2 ** settings.brightness;
    orbits.draw(encoder, image, targets.depth, view, exposure);
    const output = context.getCurrentTexture().createView();
    post.present(postFrame, image, exposure, globe.light.dark, output, canvas, timer.endWrites);
    studio.draw(encoder, output, targets.depth, uniforms.bindGroup);
    timer.resolve(encoder);
    device.queue.submit([encoder.finish()]);
    globe.collect();
    timer.collect();
    cursor.collect();

    cpuMs += (performance.now() - began - cpuMs) * 0.1;
    const stats: EngineStats = { ...globe.stats, cpuMs, gpuMs: timer.ms, renderScale };
    const hour = view.altitudeSea === null || view.altitudeSea > SPACE ? null : navigator.localTime;
    const { wind, waves, air, falling } = globe.readings;
    hud.update(view, radius, stats, timeControl.timeScale, cursor.distance, hour, wind, waves, air, falling);
    travel.update(view);
    if (loading?.(elapsed)) loading = null;
    pacer.next(frame);
  };
  requestAnimationFrame(frame);
}

const canvas = document.querySelector<HTMLCanvasElement>("#view")!;
const ui = document.querySelector<HTMLElement>("#ui")!;
start(canvas, ui).catch((error: unknown) => {
  showFatal(ui, error instanceof Error ? error.message : String(error));
  throw error;
});
