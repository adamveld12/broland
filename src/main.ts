import { airFloor } from "./bodies/body.ts";
import { HOME } from "./bodies/home.ts";
import { Neighbours } from "./bodies/neighbours.ts";
import { upAt } from "./bodies/shape.ts";
import { placedOf } from "./bodies/system.ts";
import type { EngineStats } from "./contracts.ts";
import { Crossing } from "./crossing.ts";
import { FrameUniforms, SceneTargets } from "./frame.ts";
import { makeGlobe, SPACE, type Globe, type Making, type Shared } from "./globe.ts";
import { Navigator } from "./nav/index.ts";
import { addScaled, dot, normalize } from "./nav/math.ts";
import { Bloom, Fxaa, MotionBlur, PostPasses, PostPipeline, Ssao } from "./post/index.ts";
import { Scene } from "./scene.ts";
import { AdaptiveResolution, createDevice, CursorDistance, DebugHud, FramePacer, GpuTimer, holdLoading, Hud, Profiler, showFatal, TimeControl } from "./shell/index.ts";
import { OrbitLines } from "./shell/orbit-lines.ts";
import { TravelControls } from "./shell/travel.ts";
import { VideoScreen } from "./shell/video-screen.ts";
import { Video } from "./shell/video.ts";
import { Simulators } from "./sim/index.ts";
import { Studio } from "./studio/index.ts";
import { SettingsTab } from "./studio/settings.ts";
import { TESTING, TestPage } from "./testing.ts";
import { wireSwitches } from "./wireframe.ts";
import type { Driven, Sky } from "./world/index.ts";

async function start(canvas: HTMLCanvasElement, ui: HTMLElement): Promise<void> {
  // Set once the world exists, which is before the first frame asks.
  let progress = (): number => 0;
  // A page that is only a game has no world editor and no tools for travelling.
  const game = document.body.hasAttribute("data-game");
  // Sizes the interface, the loading screen too.
  const video = new Video();
  // Before the first await and the other key listeners.
  let loading: ((elapsed: number) => boolean) | null = holdLoading(() => progress());
  const { device, context, format } = await createDevice(canvas);
  const test = TESTING ? new TestPage(device) : null;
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
  // What a game makes is its own to free.
  const scene = new Scene(device, uniforms);
  const sim = new Simulators(HOME, navigator);
  const perf = new Profiler(device);
  const shared: Shared = { device, format, canvas, ui, video, system: HOME, uniforms, targets, navigator, sim, scene, perf };
  // Behind the loading screen there is no picture to hold up.
  const finish = (making: Making) => {
    let step = making.next();
    while (!step.done) step = making.next();
    return step.value;
  };
  const first = finish(makeGlobe(shared, placed));
  navigator.begin(first.field, first.suitable);
  // The clock starts at a full moon in the middle of an eclipse, which leaves the Moon dark.
  if (placed.parent === "Terra") navigator.setTime(6 * 3600);
  // A low sun behind and a nearly full Luna well above the trees ahead.
  if (placed.body.sea) navigator.setTime(324_600);
  // From a small moon, its planet.
  const sight = placed.body.sea ? "Luna" : placed.body.axes && placed.parent;
  if (sight) {
    const neighbours = new Neighbours(HOME, placed);
    neighbours.update(navigator.view);
    const up = upAt(placed.body, navigator.view.surfacePos);
    const { offset } = neighbours.all.find((other) => other.placed.body.name === sight)!;
    // Tilted up a little, so that it is above the middle and the ground stays in the picture.
    navigator.face(normalize(addScaled(normalize(addScaled(offset, up, -dot(offset, up))), up, 0.33)));
    navigator.keepStart();
  }
  const hud = new Hud(ui, game);
  const debug = new DebugHud(ui, perf);
  const pacer = new FramePacer(device.queue);
  // Before the keys of the editor, the camera's helpers and a game's.
  const screen = new VideoScreen(ui, (body) => {
    const tab = new SettingsTab(video, pacer, canvas, targets);
    tab.mount(body);
    return tab;
  });
  const orbits = new OrbitLines(device, HOME, placed, uniforms, canvas, ui, debug.body);
  wireSwitches(debug.body);
  const timeControl = new TimeControl(hud.controls, game);
  const studio = new Studio({ canvas, ui, corner: hud.corner, navigator, game });
  const passes = new PostPasses(device);
  const bloom = new Bloom(passes);
  const fxaa = new Fxaa(passes, format);
  const ssao = new Ssao(device, uniforms.layout);
  const motionBlur = new MotionBlur(device, uniforms, (pass, view) => scene.drawRiding(pass, view));
  const post = new PostPipeline(passes, format, [ssao, motionBlur, bloom, fxaa], (name) => perf.stage(name));
  /** Gives the page to a globe, at whose body the camera is. */
  const open = (globe: Globe): void => {
    globe.open(game ? null : hud.controls, studio);
    studio.add(new SettingsTab(video, pacer, canvas, targets));
  };
  const crossing = new Crossing(shared, first, (next, last) => {
    // First, as putting a tool away can end an edit.
    studio.clear();
    const closing = last.close();
    const { placed, field, suitable, light } = next;
    navigator.enter(placed, field, suitable);
    next.exposure = last.exposure;
    orbits.here = placed;
    uniforms.write(navigator.view, placed.body.radius + airFloor(placed.body), light, targets.width, targets.height);
    motionBlur.turn(navigator.view);
    open(next);
    next.world?.start();
    return closing;
  });
  const broland = {
    sim,
    scene,
    get lightning() {
      return crossing.globe.lightning;
    },
    /** The video settings over the view. */
    settings: screen,
  };
  // Before the world's own places, which come and go with it.
  const travel = new TravelControls(ui, hud.controls, HOME, navigator.travel, game);
  open(first);
  if (test) {
    test.begin({ canvas, navigator, sim, globe: () => crossing.globe });
    Object.assign(broland, { test });
  }
  Object.assign(window, { broland });
  await first.world?.restore(true);
  first.world?.start();
  // Now that the saved world has loaded, pages may look at it and replace it.
  const world = {
    get name() {
      return crossing.globe.world!.name;
    },
    load: (file: Blob) => studio.replace(() => crossing.globe.world!.import(file)),
    sky: (sky: Sky | null) => crossing.globe.world!.sky(sky),
    drive: (source: Driven | null) => crossing.globe.world!.drive(source),
  };
  Object.defineProperties(broland, {
    world: { get: () => (crossing.globe.world ? world : undefined) },
    towns: { get: () => crossing.globe.towns ?? undefined },
    editing: { get: () => studio.editing },
  });
  const resolution = new AdaptiveResolution();
  const timer = new GpuTimer(device);
  const cursor = new CursorDistance(device, canvas);
  progress = () => crossing.globe.progress;

  let last = performance.now();
  let cpuMs = 0;

  const frame = (now: number): void => {
    if (!running) return;
    const began = performance.now();
    const elapsed = now - last;
    last = now;
    perf.start();
    perf.stage("frame setup");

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
    const width = Math.max(1, Math.round(canvas.clientWidth * pixels));
    const height = Math.max(1, Math.round(canvas.clientHeight * pixels));
    // Setting a canvas's size resets it, even to the size it has.
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const renderScale = Math.min(full * adapted, device.limits.maxTextureDimension2D / Math.max(canvas.width, canvas.height));
    targets.resize(
      Math.max(1, Math.round(canvas.width * renderScale)),
      Math.max(1, Math.round(canvas.height * renderScale)),
    );

    // Waves keep real time: at the planet's time scales they would only flicker.
    const waveStep = timeControl.timeScale === 0 ? 0 : Math.max(0, Math.min(elapsed / 1000, 0.1));
    const tick = { waveStep, elapsed };
    perf.stage("world crossing");
    // A game that drives the sky sets the clocks itself, paused or not.
    const clockScale = crossing.globe.world?.advance() ? 0 : timeControl.timeScale;
    crossing.update(elapsed, clockScale);
    const { globe } = crossing;
    perf.stage("simulation and game step");
    globe.simulate(tick);
    perf.stage("camera");
    const view = navigator.update(elapsed / 1000, clockScale);
    const { body } = globe.placed;
    perf.stage("loading around the camera");
    globe.follow(view);
    perf.stage("camera");
    uniforms.write(view, body.radius + airFloor(body), globe.light, targets.width, targets.height);
    studio.update(view);

    const encoder = device.createCommandEncoder();
    // A frame whose passes are timed one by one is not timed as a whole: a pass takes one set of timestamps.
    const timed = perf.record(encoder);
    if (!timed) timer.begin(encoder);
    globe.prepare(encoder, view, tick);
    perf.stage("next world");
    crossing.prepare(encoder, tick);
    globe.draw(encoder, view);
    perf.stage("cursor distance");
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
    perf.stage("orbit lines");
    orbits.draw(encoder, image, targets.depth, view, exposure);
    const output = context.getCurrentTexture().createView();
    post.present(postFrame, image, exposure, globe.light.dark, output, canvas, timed ? undefined : timer.endWrites);
    perf.stage("editor overlay");
    studio.draw(encoder, output, targets.depth, uniforms.bindGroup);
    perf.stage("submit and readback");
    if (!timed) timer.resolve(encoder);
    perf.resolve(encoder, globe.trees);
    device.queue.submit([encoder.finish()]);
    globe.collect();
    crossing.collect();
    sim.collect();
    timer.collect();
    cursor.collect();
    perf.collect();

    cpuMs += (performance.now() - began - cpuMs) * 0.1;
    const { stats: shown } = globe;
    const stats: EngineStats = { ...shown, gpuBytes: shown.gpuBytes + crossing.bytes, cpuMs, gpuMs: timer.ms, renderScale };
    const hour = view.altitudeSea === null || view.altitudeSea > SPACE ? null : navigator.localTime;
    const { wind, pressure, waves, air, falling } = globe.readings;
    perf.stage("interface");
    hud.update(view, body, timeControl.timeScale, cursor.distance, hour, wind, pressure, waves, air, falling);
    travel.update(view);
    if (loading?.(elapsed)) loading = null;
    debug.frame(cpuMs, stats, globe.rivers);
    perf.finish();
    test?.frame({ stats, elapsed });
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
