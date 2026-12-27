import { Clouds } from "./clouds/field/index.ts";
import { CloudRenderer } from "./clouds/render/index.ts";
import { Balls } from "./bodies/balls.ts";
import { HOME, TERRA } from "./bodies/home.ts";
import { Neighbours } from "./bodies/neighbours.ts";
import { MainLight } from "./sky/light.ts";
import type { EngineStats, FrameTargets, ShadowCaster, Vec3 } from "./contracts.ts";
import { FrameUniforms, SceneTargets } from "./frame.ts";
import { Navigator, normalize } from "./nav/index.ts";
import { addScaled, cross, dot, quatFromBasis, scale } from "./nav/math.ts";
import { OrbitLines } from "./shell/orbit-lines.ts";
import { Ocean } from "./ocean/index.ts";
import { PaintStore, paintSection } from "./paint/index.ts";
import { Bloom, Fxaa, MotionBlur, PostPasses, PostPipeline, Ssao } from "./post/index.ts";
import { BiomesTab, TerrainTab } from "./paint/tabs.ts";
import { BrushTool } from "./paint/tool.ts";
import { smoothstep } from "./planet/biomes.ts";
import { climateAt, CpuHeightField, PlanetProducer } from "./planet/index.ts";
import { Plants } from "./plants/index.ts";
import { Precipitation } from "./precipitation/index.ts";
import { Lightning } from "./lightning/index.ts";
import { Relief } from "./relief/index.ts";
import { AdaptiveResolution, createDevice, CursorDistance, FramePacer, GpuTimer, holdLoading, Hud, PlacesMenu, showFatal, TimeControl } from "./shell/index.ts";
import { Fall } from "./fall/index.ts";
import { TreeShadows } from "./shadows/index.ts";
import { Air } from "./sky/air.ts";
import { Sky } from "./sky/index.ts";
import { Editor } from "./editor/index.ts";
import { Studio } from "./studio/index.ts";
import { AirTab } from "./studio/air.ts";
import { SettingsTab } from "./studio/settings.ts";
import { SkyTab } from "./studio/sky.ts";
import { WorldTab } from "./studio/world.ts";
import { Rivers } from "./rivers/index.ts";
import { Scene } from "./scene.ts";
import { Simulators } from "./sim/index.ts";
import { Roads } from "./roads/index.ts";
import { Terrain } from "./terrain/index.ts";
import { TrackWindow } from "./tracks/window.ts";
import { Video } from "./shell/video.ts";
import { LocalAir, newPlace } from "./weather/local.ts";
import { Wind } from "./wind/index.ts";
import { Vectors } from "./vector/index.ts";
import { featureSection } from "./vector/section.ts";
import { World } from "./world/index.ts";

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

  const uniforms = new FrameUniforms(device, TERRA);
  const targets = new SceneTargets(device);
  const paint = new PaintStore();
  const vectors = new Vectors(TERRA, paint);
  const heightField = new CpuHeightField(TERRA, vectors, paint);
  /** The painted ground without features, which the editor and the brush work against. */
  const bare = new CpuHeightField(TERRA, undefined, paint);
  const navigator = new Navigator(HOME.bodies[0]!, HOME.star, canvas, heightField, (dir, height) => {
    const { temperature, moisture } = climateAt(TERRA.radius, dir, height, paint.at(dir));
    return temperature > 10 && temperature < 24 && moisture > 0.55;
  });
  const cloudField = new Clouds(device, TERRA, (dir, height) => climateAt(TERRA.radius, dir, height, paint.at(dir)), (dir) => bare.baseHeightAt(dir));
  paint.onChange(({ regions, climate }) => cloudField.paintChanged(regions, climate));
  const shadows = new TreeShadows(device);
  const producer = new PlanetProducer(device, TERRA, vectors, paint);
  const relief = new Relief(device, TERRA, producer, paint);
  paint.onChange(({ regions }) => relief.invalidate(regions));
  const air = new Air();
  const wind = new Wind(device, TERRA, cloudField.weather, air, (dir) => bare.heightAt(dir));
  const precipitation = new Precipitation(device, TERRA, cloudField.weather, wind, (dir, height) => climateAt(TERRA.radius, dir, height, paint.at(dir)));
  const localAir = new LocalAir(TERRA, (dir, height) => climateAt(TERRA.radius, dir, height, paint.at(dir)), (dir) => heightField.heightAt(dir), cloudField.weather, precipitation);
  const airPlace = newPlace();
  const sky = new Sky(device, TERRA, uniforms.layout, air, shadows, relief, precipitation, cloudField.shadow);
  const neighbours = new Neighbours(HOME, HOME.bodies[0]!);
  const mainLight = new MainLight(TERRA);
  const lighting = { wgsl: sky.lightingWgsl, layout: sky.lightingLayout, bindGroup: sky.lightingBindGroup };
  const balls = new Balls(device, sky.composing, neighbours, TERRA);
  const clouds = new CloudRenderer(device, TERRA, uniforms.layout, cloudField, lighting);
  const fall = new Fall(device, TERRA, uniforms.layout, shadows.casterLayout, lighting, wind, precipitation);
  clouds.rain = fall.curtain;
  const ocean = new Ocean(device, TERRA, heightField, wind, cloudField.weather);
  const sim = new Simulators(device, TERRA, HOME, ocean, wind, cloudField.weather, air, heightField, localAir, precipitation, (dir) => rivers.iceAt(dir), navigator, (at, radius) => plants.trees(at, radius), (at, radius) => roads.rails(at, radius));
  vectors.onChange(() => sim.invalidate());
  paint.onChange(() => sim.invalidate());
  const lightning = new Lightning(device, TERRA, uniforms.layout, precipitation, (dir) => heightField.heightAt(dir));
  const scene = new Scene(device, TERRA, uniforms, lighting);
  const broland = { sim, lightning, scene };
  Object.assign(window, { broland });
  const tracks = new TrackWindow(device, sim.tracks, (dir) => heightField.heightAt(dir));
  const terrain = new Terrain(device, TERRA, producer, uniforms.layout, sky.lightingWgsl, {
    ocean,
    tracks,
    lightingLayout: sky.lightingLayout,
    lightingBindGroup: sky.lightingBindGroup,
  });
  vectors.onChange((regions) => terrain.invalidate(regions));
  paint.onChange(({ regions }) => terrain.invalidate(regions));
  const rivers = new Rivers(device, TERRA, vectors, uniforms.layout, lighting, precipitation, ocean);
  navigator.iceAt = (dir) => rivers.iceAt(dir);
  const roads = new Roads(device, TERRA, vectors, heightField, uniforms.layout, lighting, shadows.casterLayout);
  // Trees and bridges share the shadow maps.
  const casters: ShadowCaster = {
    drawShadow(pass, cascade) {
      plants.drawShadow(pass, cascade);
      roads.drawShadow(pass, cascade);
    },
  };
  paint.onChange(({ regions }) => roads.invalidate(regions));
  const plants = new Plants(device, TERRA, uniforms.layout, lighting, shadows.casterLayout, vectors, paint, wind, air);
  // Keep the first view of a place clear of trees and shrubs.
  const clearView = (): void => plants.exclude(normalize(navigator.view.surfacePos), 10, 2);
  clearView();
  const hud = new Hud(TERRA, ui);
  const orbits = new OrbitLines(device, HOME, TERRA.name, uniforms, canvas, ui, hud.debugBody);
  const timeControl = new TimeControl(hud.controls);
  const places = new PlacesMenu(hud.controls, (place) => {
    if (place === "storm") goToStorm();
    else if (place === "rain") void goToRain();
    else if (place === "thunder") void goToThunder();
    else navigator.goTo(place);
    clearView();
  });
  const goToRain = async (): Promise<void> => {
    const dir = await precipitation.rainyPlace((at) => bare.heightAt(at), navigator.view.sunOffset);
    if (!dir) return places.say("It rains nowhere on land just now.");
    navigator.goTo({ lat: (Math.asin(dir[2]) * 180) / Math.PI, lon: (Math.atan2(dir[1], dir[0]) * 180) / Math.PI });
    clearView();
  };
  /** Leaves the camera flying `metres` above the sea or the ground, in the afternoon if it is dark there. */
  const hover = (dir: Vec3, metres: number): void => {
    navigator.goTo({ lat: (Math.asin(dir[2]) * 180) / Math.PI, lon: (Math.atan2(dir[1], dir[0]) * 180) / Math.PI });
    const height = TERRA.radius + Math.max(0, heightField.heightAt(dir)) + metres;
    navigator.loadState({ ...navigator.saveState(), walking: false, position: [dir[0] * height, dir[1] * height, dir[2] * height] });
    if (dot(dir, normalize(navigator.view.sunOffset)) < 0.15) navigator.setLocalTime(15);
  };
  /** Flies above the trees 15 km from the tower with the most flashes, looking at it from where no ridge hides it. */
  const goToThunder = async (): Promise<void> => {
    const tower = await precipitation.stormyPlace((at) => bare.heightAt(at), navigator.view.sunOffset);
    if (!tower) return places.say("There is no thunderstorm anywhere just now.");
    const north = normalize([-tower[2] * tower[0], -tower[2] * tower[1], 1 - tower[2] * tower[2]]);
    const east = cross(north, tower);
    const from = (turn: number, metres: number): Vec3 =>
      normalize(addScaled(addScaled(tower, north, (Math.cos(turn) * metres) / TERRA.radius), east, (Math.sin(turn) * metres) / TERRA.radius));
    // Outside the storm, whose flashes spread over 10 km either way.
    const away = 15_000;
    let at = from(0, away), least = Infinity;
    for (let i = 0; i < 16; i++) {
      const turn = (i / 16) * 2 * Math.PI;
      const stand = from(turn, away);
      const height = bare.heightAt(stand);
      const ridge = Math.max(...[0.97, 0.9, 0.8, 0.65, 0.45, 0.2].map((share) => bare.heightAt(from(turn, share * away)))) - height;
      // Rather on land, if the storm is by the coast.
      const cost = Math.max(0, ridge) + (height > 2 ? 0 : 300);
      if (cost < least) {
        at = stand;
        least = cost;
      }
    }
    hover(at, heightField.heightAt(at) > 0 ? 60 : 30);
    const level = normalize(addScaled(tower, at, -dot(tower, at)));
    // Tilted up to take in the tower above the horizon.
    const forward = normalize(addScaled(level, at, 0.2));
    const right = normalize(cross(forward, at));
    navigator.loadState({ ...navigator.saveState(), orientation: quatFromBasis(right, cross(right, forward), scale(forward, -1)) });
    clearView();
  };
  /** Flies 10 m above the sea in the strong winds of the strongest low. */
  const goToStorm = (): void => {
    const dir = wind.stormAtSea();
    if (!dir) return places.say("There is no storm at sea just now.");
    hover(dir, 10);
  };
  /** Above this many metres the camera is in space. */
  const SPACE = 50_000;
  const windHere: [number, number, number] = [0, 0, 0];
  /** East, north and up at the camera; null where there is no air to speak of. */
  const windAtCamera = (): typeof windHere | null => {
    const { altitudeSea, surfacePos } = navigator.view;
    if (air.settings.density === 0 || altitudeSea === null || altitudeSea > SPACE) return null;
    return wind.local(normalize(surfacePos), altitudeSea, undefined, windHere);
  };
  /** The sea's state while the camera is low over the sea. */
  const wavesNearby = () => {
    const { altitudeSea, surfacePos } = navigator.view;
    if (altitudeSea === null || altitudeSea > 1000 || heightField.heightAt(normalize(surfacePos)) >= 0) return null;
    return ocean.state;
  };
  const studio = new Studio({ canvas, ui, corner: hud.corner, navigator });
  const editor = new Editor({
    device, body: TERRA, format, canvas, ui, features: vectors, heightField, bare, paint, history: studio.history, frameLayout: uniforms.layout,
  });
  const brush = new BrushTool({
    device, body: TERRA, format, canvas, ui, paint, heightField, bare, history: studio.history, frameLayout: uniforms.layout,
  });
  const world = new World(TERRA, { sections: [featureSection(vectors), paintSection(TERRA.radius, paint), cloudField.weather.section, air.section], navigator });
  studio.add(editor.tab, editor.toolFor(false));
  studio.add(editor.roadsTab, editor.toolFor(true));
  studio.add(new TerrainTab(brush), brush);
  studio.add(new BiomesTab(brush), brush);
  studio.add(new SkyTab(navigator, cloudField.weather, studio.history));
  studio.add(new AirTab(air, studio.history));
  studio.add(new WorldTab(world, (load) => studio.replace(load)));
  const pacer = new FramePacer(device.queue);
  const video = new Video();
  const passes = new PostPasses(device);
  const bloom = new Bloom(passes);
  const fxaa = new Fxaa(passes, format);
  const ssao = new Ssao(device, uniforms.layout);
  const motionBlur = new MotionBlur(device, uniforms, (pass, view) => scene.drawRiding(pass, view));
  const post = new PostPipeline(passes, format, [ssao, motionBlur, bloom, fxaa]);
  studio.add(new SettingsTab(video, pacer, canvas, targets));
  await world.start();
  // Now that the saved world has loaded, pages may look at it and replace it.
  Object.defineProperties(broland, {
    world: {
      value: {
        get name() {
          return world.name;
        },
        load: (file: Blob) => studio.replace(() => world.import(file)),
      },
    },
    editing: { get: () => studio.editing },
  });
  const resolution = new AdaptiveResolution();
  const timer = new GpuTimer(device);
  const cursor = new CursorDistance(device, canvas);
  progress = () => {
    if (terrain.settled && plants.settled && vectors.settled && rivers.settled && roads.settled && cloudField.settled && relief.settled) return 1;
    return Math.min(0.05 + 0.2 * terrain.progress + 0.75 * plants.progress, 0.99);
  };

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
    ocean.wake.advance(waveStep);
    // Before the camera moves: a game's vehicle and its camera are then of the same frame.
    sim.update(navigator.view, waveStep, navigator.jumps);
    navigator.setWater(ocean.heightAtCamera, ocean.maxHeight);
    const view = navigator.update(elapsed / 1000, timeControl.timeScale);
    neighbours.update(view);
    mainLight.update(view, neighbours);
    uniforms.write(view, mainLight, targets.width, targets.height);
    vectors.update(view.surfacePos);
    studio.update(view);

    const encoder = device.createCommandEncoder();
    timer.begin(encoder);
    localAir.update(view.sunOffset);
    const airHere = localAir.at(normalize(view.surfacePos), view.altitudeSea ?? Infinity, airPlace);
    ocean.update(view, waveStep, encoder);
    sim.dispatch(encoder);
    // After the simulators' steps, which move their hulls.
    ocean.wake.update(view, encoder);
    rivers.update(view, targets.width, targets.height, waveStep, encoder);
    plants.update(view, targets.width / targets.height, encoder, waveStep);
    roads.update(view, targets.width / targets.height);
    // After the simulators' steps, which press the ruts.
    const here = precipitation.here;
    tracks.update(view, cloudField.weather.time, navigator.jumps, here ? here.rate * here.snow : 0, here ? here.rate * (1 - here.snow) : 0);
    terrain.update(view, encoder, targets.width / targets.height, plants.treeRange);
    shadows.update(view, mainLight.offset, encoder, casters);
    cloudField.present = air.settings.clouds;
    cloudField.update(view, mainLight.offset, encoder);
    wind.update(view.surfacePos);
    precipitation.update(view, encoder, cloudField.present, airHere.temperature);
    fall.update(view, waveStep, elapsed / 1000, navigator.jumps, ocean.heightAtCamera, targets.height, encoder, plants);
    relief.update(view, mainLight.offset, encoder);
    // The air on the ground, for the haze and fog. Wind stirs fog away.
    const under = normalize(view.surfacePos);
    const { humidity } = localAir.at(under, airPlace.ground, airPlace);
    const breeze = wind.at(under, airPlace.ground + 10, { gusts: false });
    const fog = localAir.fog(under, airPlace) * (1 - smoothstep(3, 8, Math.hypot(...breeze)));
    const groundAir = { humidity, fog, height: airPlace.ground, low: airPlace.low, cover: precipitation.here?.cover ?? 0.3 };
    lightning.update(view, cloudField.weather.time, sky.flash);
    clouds.lit = lightning.lit;
    sky.prepare(encoder, uniforms.bindGroup, view, groundAir, mainLight);

    // What shades heavily and has few edges is drawn with one sample: WebKit runs
    // a fragment shader once for every sample. What is thin follows with four.
    const thin = plants.inView || roads.thin || scene.occupied;
    const base = encoder.beginRenderPass({
      colorAttachments: [{ view: thin ? targets.base : targets.color, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] }],
      depthStencilAttachment: { view: targets.depth, depthLoadOp: "clear", depthStoreOp: "store", depthClearValue: 0 },
    });
    base.setBindGroup(0, uniforms.bindGroup);
    terrain.draw(base);
    roads.draw(base, false);
    // Water over a game's things has to be drawn after them, at four samples.
    if (!scene.occupied) rivers.draw(base);
    base.end();
    if (thin) {
      const pass = targets.beginSamples(encoder);
      pass.setBindGroup(0, uniforms.bindGroup);
      plants.draw(pass);
      roads.draw(pass, true);
      scene.draw(pass, view);
      if (scene.occupied) {
        pass.setBindGroup(0, uniforms.bindGroup);
        rivers.draw(pass, SCENE_SAMPLES);
      }
      pass.end();
      targets.resolveDepth(encoder);
    }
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
    const frameTargets: FrameTargets = { ...postFrame, hdr: solid };
    if (cloudField.present) clouds.render(frameTargets, view);
    const image = sky.composite(frameTargets, { color: solid, depth: targets.depth }, cloudField.present ? clouds : undefined,
      (pass) => {
        balls.draw(pass, cloudField.present);
        fall.draw(pass, targets.depth, uniforms.bindGroup);
      },
      cloudField.present ? (color) => lightning.draw(encoder, uniforms.bindGroup, color, targets.depth, clouds) : undefined);
    scene.drawTransparent(encoder, image, targets.depth, view);
    orbits.draw(encoder, image, targets.depth, view, sky.exposure * 2 ** settings.brightness);
    const output = context.getCurrentTexture().createView();
    post.present(postFrame, image, sky.exposure * 2 ** settings.brightness, mainLight.dark, output, canvas, timer.endWrites);
    studio.draw(encoder, output, targets.depth, uniforms.bindGroup);
    timer.resolve(encoder);
    device.queue.submit([encoder.finish()]);
    sim.collect();
    timer.collect();
    cursor.collect();

    cpuMs += (performance.now() - began - cpuMs) * 0.1;
    const stats: EngineStats = {
      ...terrain.stats,
      cpuMs,
      gpuMs: timer.ms,
      renderScale,
      gpuBytes: terrain.stats.gpuBytes + plants.gpuBytes + shadows.gpuBytes + fall.gpuBytes + ocean.gpuBytes + cloudField.gpuBytes + clouds.gpuBytes + rivers.gpuBytes + roads.gpuBytes + relief.gpuBytes + wind.buffer.size + precipitation.gpuBytes,
    };
    const hour = view.altitudeSea === null || view.altitudeSea > SPACE ? null : navigator.localTime;
    hud.update(view, stats, timeControl.timeScale, cursor.distance, hour, windAtCamera, wavesNearby, airHere, precipitation.here);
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
