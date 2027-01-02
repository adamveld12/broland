/** Everything that belongs to one body: made as a whole, a system at a time, and freed as a whole. */
import { noAir, noRain, noSea, noTrees, noWind } from "./absent.ts";
import { activityAt, Aurora } from "./aurora/index.ts";
import { Balls } from "./bodies/balls.ts";
import type { Placed, System } from "./bodies/body.ts";
import { Neighbours } from "./bodies/neighbours.ts";
import { bodyRotation } from "./bodies/system.ts";
import { Cities } from "./cities/index.ts";
import { FarCities } from "./cities/afar.ts";
import { CityGlow } from "./cities/glow.ts";
import { Clouds } from "./clouds/field/index.ts";
import { CloudRenderer } from "./clouds/render/index.ts";
import { MAX_LEVEL, SCENE_SAMPLES, type EngineStats, type FrameTargets, type RiverCounts, type ShadowCaster, type Vec3, type ViewState } from "./contracts.ts";
import { Editor } from "./editor/index.ts";
import { Fall } from "./fall/index.ts";
import { Spray } from "./fall/spray.ts";
import type { FrameUniforms, SceneTargets } from "./frame.ts";
import { Lightning } from "./lightning/index.ts";
import { Meteors } from "./meteors/index.ts";
import { normalize, type Navigator } from "./nav/index.ts";
import { addScaled, cross, dot, quatConjugate, quatFromBasis, rotate, scale } from "./nav/math.ts";
import { GALAXY_CENTRE, GALAXY_NORTH } from "./sky/galaxy.ts";
import type { SpawnFilter } from "./nav/spawn.ts";
import { Ocean } from "./ocean/index.ts";
import { Owned } from "./owned.ts";
import { PaintStore, paintSection } from "./paint/index.ts";
import { BiomesTab, TerrainTab } from "./paint/tabs.ts";
import { BrushTool } from "./paint/tool.ts";
import { smoothstep } from "./planet/biomes.ts";
import { BareField, BareProducer, climateAt, CpuHeightField, landOf, PlanetProducer } from "./planet/index.ts";
import type { GroundField } from "./planet/terrain.ts";
import { Plants } from "./plants/index.ts";
import { Precipitation } from "./precipitation/index.ts";
import { Rehearsal } from "./rehearsal.ts";
import { Relief } from "./relief/index.ts";
import { Rivers } from "./rivers/index.ts";
import { Rocks } from "./rocks/index.ts";
import { Roads } from "./roads/index.ts";
import type { Scene } from "./scene.ts";
import type { Video } from "./shell/video.ts";
import { TreeShadows } from "./shadows/index.ts";
import { Collision } from "./collision/index.ts";
import { townsApi, type TownsApi } from "./towns/api.ts";
import { BorderLines } from "./towns/borders.ts";
import { Buildings } from "./towns/buildings.ts";
import { Towns } from "./towns/index.ts";
import { townSection } from "./towns/section.ts";
import { BARE_PLACES, PlacesMenu, START, TERRA_PLACES, type Part, type Profiler, type Sight, type Spot, type TreeCounts } from "./shell/index.ts";
import type { Simulators } from "./sim/index.ts";
import { dustOn, landAt } from "./sim/surface.ts";
import { AridWeather } from "./weather/arid.ts";
import { Air, PRESETS } from "./sky/air.ts";
import { Sky } from "./sky/index.ts";
import { MainLight } from "./sky/light.ts";
import { AirTab } from "./studio/air.ts";
import type { Studio } from "./studio/index.ts";
import { SkyTab } from "./studio/sky.ts";
import { WorldTab } from "./studio/world.ts";
import { Terrain } from "./terrain/index.ts";
import { TrackStore } from "./tracks/tiles.ts";
import { TrackWindow } from "./tracks/window.ts";
import { Vectors } from "./vector/index.ts";
import { featureSection } from "./vector/section.ts";
import { seasonOf } from "./weather/heat.ts";
import type { Weather } from "./weather/index.ts";
import { LocalAir, newPlace } from "./weather/local.ts";
import { Wind } from "./wind/index.ts";
import { World } from "./world/index.ts";
import { wire, wireExposure } from "./wireframe.ts";

/** What outlives a world, and every world uses. */
export interface Shared {
  readonly device: GPUDevice;
  readonly format: GPUTextureFormat;
  readonly canvas: HTMLCanvasElement;
  readonly ui: HTMLElement;
  /** Its pipeline switches say which parts of a world are worked out and drawn. */
  readonly video: Video;
  readonly system: System;
  readonly uniforms: FrameUniforms;
  readonly targets: SceneTargets;
  readonly navigator: Navigator;
  /** What games hold; they take the parts of a world when it opens. */
  readonly sim: Simulators;
  readonly scene: Scene;
  readonly perf: Profiler;
}

export interface Tick {
  /** Real seconds the waves move on. */
  readonly waveStep: number;
  /** Milliseconds since the last frame. */
  readonly elapsed: number;
}

/** What the flight data shows of the air and sea at the camera. */
export interface Readings {
  /** East, north and up; null where there is no air to speak of. */
  wind(): Vec3 | null;
  /** hPa at sea level; null where there is no air to speak of or its pressure is not known. */
  pressure(): number | null;
  /** The sea's state while the camera is low over the sea. */
  waves(): { readonly significantHeight: number; readonly peakPeriod: number } | null;
  readonly air: { readonly temperature: number; readonly humidity: number };
  readonly falling: { readonly rate: number; readonly snow: number } | null;
}

/** Call the methods of a frame in the order they are listed. */
export interface Globe {
  readonly placed: Placed;
  readonly lightning: Lightning | null;
  /** What the Sky tab sets; null where the weather is not to be set. */
  readonly weather: Weather | null;
  readonly field: GroundField;
  /** Where the player may start. */
  readonly suitable: SpawnFilter;
  /** What is saved and edited; null on a body that cannot be edited. */
  readonly world: World | null;
  /** The towns as a game has them, where there can be any. */
  readonly towns: TownsApi | null;
  readonly stats: Omit<EngineStats, "cpuMs" | "gpuMs" | "renderScale">;
  /** The ground is complete, so the world can be changed to; the rest of what shows from afar may still be coming. */
  readonly enterable: boolean;
  /** Everything that shows from afar has loaded. */
  readonly ready: boolean;
  /** Whether each system that may load after the change to this world has settled, for the log. */
  readonly systems: Readonly<Record<string, boolean>>;
  /** Share loaded, 1 only when the view is complete. */
  readonly progress: number;
  /** Resolves once the making has nothing more to do by itself. */
  readonly made: Promise<unknown>;
  /** Eases; set it to go on from another world's. */
  exposure: number;
  /** The sun, or at night a moon. */
  readonly light: MainLight;
  readonly readings: Readings;
  /** Null where no trees grow. */
  readonly trees: TreeCounts | null;
  /** Null where no rivers run. */
  readonly rivers: RiverCounts | null;

  /** Takes the page: the places to go to, the editor's tabs and what games hold. The camera must be at this body. */
  open(controls: HTMLElement | null, studio: Studio): void;
  /** Gives the page back and saves what is not yet saved. */
  close(): Promise<void>;
  /** Frees all of it. Call between frames, once closed. */
  destroy(): void;
  /** Makes the pipelines that otherwise wait for their first use. Only for a rehearsal. */
  rehearse?(): void;

  /** Before the camera moves: a game's vehicle and its camera are then of the same frame. */
  simulate(tick: Tick): void;
  /** Finds the other bodies and the light, and loads what lies around the camera. */
  follow(view: ViewState): void;
  /** With `follow`, also what a world needs beside the one that is shown, whose turn is first. */
  prepare(encoder: GPUCommandEncoder, view: ViewState, tick: Tick): void;
  /** Draws what is solid, and the water, into the scene's colour and depth. */
  draw(encoder: GPUCommandEncoder, view: ViewState): void;
  /** Adds the air and what is in it to the scene, which `frame.hdr` holds; returns the finished image. */
  finish(frame: FrameTargets, view: ViewState): GPUTextureView;
  /**
   * After the submit, reads back what the frame asked of the GPU. Not in `prepare`: WebKit
   * sends the uploads so far whenever a buffer is mapped, and needs a further command buffer for the rest.
   */
  collect(): void;
}

/** Yields between systems, so that the making can be spread over frames. */
export type Making = Generator<undefined, Globe, undefined>;

export const makeGlobe = (shared: Shared, placed: Placed): Making =>
  placed.body.sea ? makeLiving(shared, placed) : makeBare(shared, placed);

/** Milliseconds of each frame for making a world beside the one shown; a step that takes longer is not cut short. */
const MAKING_BUDGET = 4;

/**
 * Makes a world while another is shown: its shaders first, then a few systems a frame.
 * The milliseconds that each stage took are added to `times`.
 */
export async function makeAside(shared: Shared, placed: Placed, times: string[]): Promise<Globe> {
  const nextFrame = (): Promise<unknown> => new Promise(requestAnimationFrame);
  const spread = async (making: Making): Promise<Globe> => {
    for (;;) {
      await nextFrame();
      const end = performance.now() + MAKING_BUDGET;
      do {
        const step = making.next();
        if (step.done) return step.value;
      } while (performance.now() < end);
    }
  };
  const rehearsal = new Rehearsal(shared.device);
  const rehearse = async (): Promise<void> => {
    const rehearsed = await spread(makeGlobe({ ...shared, device: rehearsal.device }, placed));
    await nextFrame();
    rehearsed.rehearse?.();
    rehearsed.destroy();
  };
  await timed(times, "rehearsal", rehearse());
  const device = await timed(times, "compile", rehearsal.compile(nextFrame));
  const globe = await timed(times, "build", spread(makeGlobe({ ...shared, device }, placed)));
  await timed(times, "made", globe.made);
  return globe;
}

export async function timed<T>(times: string[], stage: string, work: Promise<T>): Promise<T> {
  const start = performance.now();
  const result = await work;
  times.push(`${stage}=${(performance.now() - start).toFixed(0)}`);
  return result;
}

/** Metres of trees drawn one by one where there are none: the terrain's far forest then never begins. */
const NO_TREES = 1e9;
const NO_CASTER: ShadowCaster = { drawShadow() {} };

/** Above this many metres the camera is in space. */
export const SPACE = 50_000;

/**
 * What shades heavily and has few edges is drawn with one sample: WebKit runs
 * a fragment shader once for every sample. What is thin follows with four.
 */
function drawScene({ uniforms, targets, perf }: Shared, encoder: GPUCommandEncoder, exposure: number, ground: (part: Part) => void, thin: ((part: Part) => void) | null, cover: ((pass: GPURenderPassEncoder) => void) | null = null): void {
  if (cover) {
    perf.stage("tree cover pass");
    const pass = targets.beginCover(encoder);
    pass.setBindGroup(0, uniforms.bindGroup);
    cover(pass);
    pass.end();
  }
  perf.stage("ground pass");
  const color = thin ? targets.base : targets.color;
  const base = encoder.beginRenderPass({
    label: "ground",
    colorAttachments: [{ view: color, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] }],
    depthStencilAttachment: { view: targets.depth, depthLoadOp: "clear", depthStoreOp: "store", depthClearValue: 0 },
  });
  if (cover) targets.drawCover(base);
  const setup = (pass: GPURenderPassEncoder): void => {
    pass.setBindGroup(0, uniforms.bindGroup);
    wireExposure(pass, exposure);
  };
  perf.parts(base, () => targets.moreGround(encoder, color), setup, ground);
  if (!thin) return;
  perf.stage("sample pass");
  perf.parts(targets.beginSamples(encoder, perf.split), () => targets.moreSamples(encoder), setup, thin);
  if (perf.split) {
    perf.stage("· resolve samples");
    targets.resolveColor(encoder);
  }
  perf.stage("depth resolve");
  targets.resolveDepth(encoder);
}

/** A body with air, sea and life. */
function* makeLiving(shared: Shared, placed: Placed): Making {
  const { uniforms, targets, navigator, canvas, ui, video, format, system, sim, scene, perf } = shared;
  const { body } = placed;
  const owned = new Owned(shared.device);
  const { device } = owned;
  const paint = new PaintStore();
  const vectors = new Vectors(body, paint);
  const heightField = new CpuHeightField(body, vectors, paint);
  /** The painted ground without features, which the editor and the brush work against. */
  const bare = new CpuHeightField(body, undefined, paint);
  const climate = (dir: Vec3, height: number) => climateAt(body.radius, dir, height, paint.at(dir));
  yield;
  const cloudField = new Clouds(device, body, climate, (dir) => bare.baseHeightAt(dir));
  paint.onChange(({ regions, climate: changed }) => cloudField.paintChanged(regions, changed));
  yield;
  const shadows = new TreeShadows(device);
  const producer = new PlanetProducer(device, body, vectors, paint, vectors.cities);
  yield;
  const relief = new Relief(device, body, producer, paint);
  paint.onChange(({ regions }) => relief.invalidate(regions));
  yield;
  const air = new Air();
  const wind = new Wind(device, body, cloudField.weather, air, (dir) => bare.heightAt(dir));
  const precipitation = new Precipitation(device, body, cloudField.weather, wind, climate);
  const localAir = new LocalAir(body, climate, (dir) => heightField.heightAt(dir), cloudField.weather, precipitation);
  const airPlace = newPlace();
  yield;
  const sky = new Sky(device, body, (time, out) => bodyRotation(system, placed, time, out), uniforms.layout, air, shadows, relief, precipitation, cloudField.shadow);
  const neighbours = new Neighbours(system, placed);
  const light = new MainLight(body);
  const balls = new Balls(device, sky.composing, neighbours, body);
  const lighting = { wgsl: sky.lightingWgsl, layout: sky.lightingLayout, bindGroup: sky.lightingBindGroup };
  yield;
  const farCities = new FarCities(device, body, uniforms.layout, lighting, vectors.cities, CITY_CENSUS_URL);
  const cityGlow = new CityGlow(device, body, farCities);
  sky.cityGlow = cityGlow;
  const aurora = new Aurora(device, body, uniforms.layout);
  sky.aurora = aurora;
  const meteors = new Meteors(device, body, sky.composing);
  yield;
  const clouds = new CloudRenderer(device, body, uniforms.layout, cloudField, lighting, cityGlow);
  yield;
  const fall = new Fall(device, body, uniforms.layout, shadows.casterLayout, lighting, wind, precipitation);
  clouds.rain = fall.curtain;
  yield;
  const ocean = new Ocean(device, body, heightField, wind, cloudField.weather);
  yield;
  const spray = new Spray(device, body, uniforms.layout, lighting, wind, ocean, heightField);
  yield;
  vectors.onChange(() => sim.invalidate());
  paint.onChange(() => sim.invalidate());
  const lightning = new Lightning(device, body, uniforms.layout, lighting, { trees: shadows, land: relief }, precipitation, (dir) => heightField.heightAt(dir));
  const ruts = new TrackStore(body.radius);
  const tracks = new TrackWindow(device, ruts, (dir) => heightField.heightAt(dir));
  yield;
  const terrain = new Terrain(device, body, producer, uniforms.layout, sky.lightingWgsl, {
    ocean,
    tracks,
    lightingLayout: sky.lightingLayout,
    lightingBindGroup: sky.lightingBindGroup,
  });
  vectors.onChange((regions) => terrain.invalidate(regions));
  paint.onChange(({ regions }) => terrain.invalidate(regions));
  yield;
  const rivers = new Rivers(device, body, vectors, uniforms.layout, lighting, precipitation, ocean);
  yield;
  const roads = new Roads(device, body, vectors, heightField, uniforms.layout, lighting, shadows.casterLayout);
  yield;
  const towns = new Towns(body, vectors, paint);
  const collision = new Collision(body.radius, {
    heightAt: (dir) => heightField.heightAt(dir), edges: (dir) => vectors.edges(dir),
  }, towns, body.minHeight);
  const buildings = new Buildings(device, body, uniforms.layout, lighting, shadows.casterLayout, {
    heightAt: (dir) => heightField.heightAt(dir), edges: (dir) => vectors.edges(dir),
  });
  const borders = new BorderLines(device, body, uniforms.layout, lighting, shadows.casterLayout, {
    heightAt: (dir) => heightField.heightAt(dir), edges: (dir) => vectors.edges(dir),
  });
  towns.onTown((id, town) => {
    buildings.set(id, town);
    borders.set(id, town);
  });
  vectors.onChange((regions) => {
    buildings.invalidate(regions);
    borders.invalidate(regions);
    collision.invalidate(regions);
  });
  // Trees, bridges and buildings share the shadow maps.
  const casters: ShadowCaster = {
    drawShadow(pass, cascade) {
      const { flora, roads: paved, towns: built } = video.settings;
      if (flora) plants.drawShadow(pass, cascade);
      if (paved) roads.drawShadow(pass, cascade);
      if (built) {
        buildings.drawShadow(pass, cascade);
        borders.drawShadow(pass, cascade);
        cities.drawShadow(pass, cascade);
      }
    },
  };
  /** Which of them cast at the last frame. */
  let casting = 0;
  /** Only the shown world holds its terrain's detail: one being made beside it loads what it shows. */
  let opened = false;
  paint.onChange(({ regions }) => {
    roads.invalidate(regions);
    buildings.invalidate(regions);
    borders.invalidate(regions);
    collision.invalidate(regions);
  });
  yield;
  const cities = new Cities(device, body, vectors.cities, heightField, uniforms.layout, lighting, shadows.casterLayout);
  vectors.onChange((regions) => cities.invalidate(regions));
  paint.onChange(({ regions }) => cities.invalidate(regions));
  yield;
  const plants = new Plants(device, body, uniforms.layout, lighting, shadows.casterLayout, vectors, paint, wind, air);
  const world = new World(body, { sections: [featureSection(vectors), paintSection(body.radius, paint), townSection(towns), cloudField.weather.section, air.section], navigator, weather: cloudField.weather });

  // Keep the first view of a place clear of trees and shrubs.
  const clearView = (): void => {
    const { surfacePos, orientation } = navigator.view;
    if (!navigator.atStart) return plants.exclude(normalize(surfacePos), 10, 2);
    // The first view looks up at Luna, which takes a glade ahead: one disc from the feet to 60 m out.
    const up = normalize(surfacePos);
    const forward = rotate(orientation, [0, 0, -1]);
    const level = normalize(addScaled(forward, up, -dot(forward, up)));
    plants.exclude(normalize(addScaled(surfacePos, level, 30)), 32, 32);
  };
  const say = (text: string): void => places?.say(text);
  const goToRain = async (): Promise<void> => {
    const dir = await precipitation.rainyPlace((at) => bare.heightAt(at), navigator.view.sunOffset);
    if (!dir) return say("It rains nowhere on land just now.");
    navigator.goTo({ lat: (Math.asin(dir[2]) * 180) / Math.PI, lon: (Math.atan2(dir[1], dir[0]) * 180) / Math.PI });
    clearView();
  };
  /** Leaves the camera flying `metres` above the sea or the ground, in the afternoon if it is dark there. */
  const hover = (dir: Vec3, metres: number): void => {
    navigator.goTo({ lat: (Math.asin(dir[2]) * 180) / Math.PI, lon: (Math.atan2(dir[1], dir[0]) * 180) / Math.PI });
    const height = body.radius + Math.max(0, heightField.heightAt(dir)) + metres;
    navigator.loadState({ ...navigator.saveState(), walking: false, position: [dir[0] * height, dir[1] * height, dir[2] * height] });
    if (dot(dir, normalize(navigator.view.sunOffset)) < 0.15) navigator.setLocalTime(15);
  };
  /** Flies above the trees 15 km from the tower with the most flashes, looking at it from where no ridge hides it. */
  const goToThunder = async (): Promise<void> => {
    const tower = await precipitation.stormyPlace((at) => bare.heightAt(at), navigator.view.sunOffset);
    if (!tower) return say("There is no thunderstorm anywhere just now.");
    const north = normalize([-tower[2] * tower[0], -tower[2] * tower[1], 1 - tower[2] * tower[2]]);
    const east = cross(north, tower);
    const from = (turn: number, metres: number): Vec3 =>
      normalize(addScaled(addScaled(tower, north, (Math.cos(turn) * metres) / body.radius), east, (Math.sin(turn) * metres) / body.radius));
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
  /** Sets the clock and flies above the spot, looking at the body named. */
  const watch = (sight: Sight): void => {
    navigator.setTime(sight.time);
    navigator.goTo(sight);
    const up = normalize(navigator.view.surfacePos);
    // Above most cloud, which would hide what is looked at.
    const height = body.radius + Math.max(0, heightField.heightAt(up)) + 14_000;
    neighbours.update(navigator.view);
    const sighted = normalize(neighbours.all.find(({ placed: { body: { name } } }) => name === sight.toward)?.offset ?? navigator.view.sunOffset);
    // A little above the middle, where the cursor's dot would hide all of a Moon.
    const forward = normalize(addScaled(sighted, up, -0.02));
    const right = normalize(cross(forward, up));
    navigator.loadState({
      ...navigator.saveState(), walking: false, position: [up[0] * height, up[1] * height, up[2] * height],
      orientation: quatFromBasis(right, cross(right, forward), scale(forward, -1)),
    });
  };
  /** Flies high above the spot, looking down on the land ahead at its hour. */
  const overlook = (spot: Spot, above: number): void => {
    navigator.goTo(spot);
    if (spot.hour !== undefined) navigator.setLocalTime(spot.hour);
    const up = normalize(navigator.view.surfacePos), turn = ((spot.facing ?? 0) * Math.PI) / 180, down = ((spot.tilt ?? 42) * Math.PI) / 180;
    const north = normalize([-up[2] * up[0], -up[2] * up[1], 1 - up[2] * up[2]]);
    const level = addScaled(scale(north, Math.cos(turn)), cross(north, up), Math.sin(turn));
    const forward = normalize(addScaled(scale(level, Math.cos(down)), up, -Math.sin(down)));
    const right = normalize(cross(forward, up));
    const height = body.radius + above;
    navigator.loadState({
      ...navigator.saveState(), walking: false, position: [up[0] * height, up[1] * height, up[2] * height],
      orientation: quatFromBasis(right, cross(right, forward), scale(forward, -1)),
    });
  };
  /**
   * A clear winter night just off the oval, at the height of a storm: under it on
   * land, or `above` metres up in space.
   */
  const goToAurora = async (above: number): Promise<void> => {
    // The sun as it stands to longitude 0 at 23:00 there; the pole it is away from has winter.
    const high = normalize(navigator.view.sunOffset)[2], wide = Math.sqrt(1 - high * high), west = (-11 / 12) * Math.PI;
    const sun: Vec3 = [wide * Math.cos(west), wide * Math.sin(west), high], north = high < 0 ? 1 : -1;
    const aside = above > 0 ? 0.08 : 0.022;
    const spots = Array.from({ length: 72 }, (_, i) => {
      const lon = i * 5, turn = (lon * Math.PI) / 180, c = Math.cos(turn), s = Math.sin(turn);
      const there: Vec3 = [c * sun[0] - s * sun[1], s * sun[0] + c * sun[1], sun[2]];
      const dirOf = (lat: number): Vec3 => [Math.cos(lat) * c, Math.cos(lat) * s, north * Math.sin(lat)];
      let low = 0.7, top = 1.5;
      for (let k = 0; k < 24; k++) {
        const middle = (low + top) / 2;
        if (aurora.offset(dirOf(middle), there, 0.9) > aside) low = middle;
        else top = middle;
      }
      return { lat: (north * low * 180) / Math.PI, lon, dir: dirOf(low), ahead: dirOf(low + 0.012) };
    });
    const over = await precipitation.coverOver([...spots.map(({ dir }) => dir), ...spots.map(({ ahead }) => ahead)]);
    let best = spots[0], least = Infinity;
    spots.forEach((spot, i) => {
      const height = bare.heightAt(spot.dir);
      const cost = above > 0 ? 0 : over[i] + over[spots.length + i] + (height > 5 && height < 1500 ? 0 : 0.7);
      if (cost < least) {
        best = spot;
        least = cost;
      }
    });
    navigator.goTo(best);
    navigator.setLocalTime(23);
    const today = navigator.view.time;
    let when = today;
    for (let n = 1; n < 40 && activityAt(when, body.seed) < 0.85; n++) when = today + n * body.day;
    navigator.setTime(when);
    const ground = Math.max(0, heightField.heightAt(best.dir)) + 40;
    overlook({ ...best, facing: north > 0 ? -12 : 168, tilt: above > 0 ? 24 : -21, hour: 23 }, above > 0 ? above : ground);
    clearView();
  };
  /** Above the clouds, where the brightest part of the Milky Way rises from the horizon, at the next time of the year when it does. */
  const goToGalaxy = (): void => {
    const today = navigator.view.time;
    for (let n = 0; n < 40; n++) {
      navigator.setTime(today + 10 * n * body.day);
      const back = quatConjugate(bodyRotation(system, placed, navigator.view.time, [0, 0, 0, 1]));
      const sun = normalize(navigator.view.sunOffset);
      const [north, middle] = [GALAXY_NORTH, GALAXY_CENTRE].map((v) => normalize(rotate(back, v)));
      // A little beside its middle, where star clouds and the great rift are.
      const along = cross(north, middle), aim = normalize(addScaled(middle, along, 0.3));
      // The band rises aslant from the horizon, and that spot is 22 degrees above it.
      const slope = normalize(addScaled(north, cross(north, aim), -0.9));
      const up = addScaled(scale(aim, 0.375), slope, 0.927);
      if (dot(up, sun) > -0.6) continue;
      const height = body.radius + 13_000, forward = aim, right = normalize(cross(forward, up));
      navigator.goTo({ lat: (Math.asin(up[2]) * 180) / Math.PI, lon: (Math.atan2(up[1], up[0]) * 180) / Math.PI });
      navigator.loadState({
        ...navigator.saveState(), walking: false, position: [up[0] * height, up[1] * height, up[2] * height],
        orientation: quatFromBasis(right, cross(right, forward), scale(forward, -1)),
      });
      return;
    }
  };
  /** Rides the waves in the strong winds of the deepest low, looking to where they come from. */
  const goToStorm = (): void => {
    const dir = wind.stormAtSea();
    if (!dir) return say("There is no storm at sea just now.");
    hover(dir, 3);
    const blowing = wind.at(dir, 10, { gusts: false, terrain: false });
    navigator.face(normalize(addScaled(scale(blowing, -1), dir, dot(blowing, dir))));
  };
  const windHere: [number, number, number] = [0, 0, 0];
  let airHere = localAir.at([1, 0, 0], Infinity, airPlace);
  let places: PlacesMenu | null = null;

  return {
    placed, lightning, light, world, made: balls.made, weather: cloudField.weather, rivers: rivers.counts,
    get trees() {
      return video.settings.flora ? plants.counts : null;
    },
    towns: townsApi(towns, sim, body.radius),
    field: heightField,
    suitable: (dir, height) => {
      const { temperature, moisture } = climate(dir, height);
      return temperature > 10 && temperature < 24 && moisture > 0.55;
    },
    get stats() {
      return { ...terrain.stats, gpuBytes: owned.bytes };
    },
    get enterable() {
      return terrain.settled && relief.settled;
    },
    get ready() {
      const { water, roads: paved, towns: built } = video.settings;
      return this.enterable && vectors.settled && (!water || rivers.settled) && (!paved || roads.settled)
        && towns.settled && (!built || (buildings.settled && borders.settled)) && cloudField.settled;
    },
    get systems() {
      return { vectors: vectors.settled, rivers: rivers.settled, roads: roads.settled, towns: towns.settled && buildings.settled && borders.settled, clouds: cloudField.settled };
    },
    get progress() {
      if (this.ready && (!video.settings.flora || plants.settled) && (!video.settings.towns || cities.settled)) return 1;
      return Math.min(0.05 + 0.2 * terrain.progress + 0.75 * plants.progress, 0.99);
    },
    get exposure() {
      return sky.exposure;
    },
    set exposure(exposure) {
      sky.exposure = exposure;
    },
    get readings() {
      return {
        wind: () => {
          const { altitudeSea, surfacePos } = navigator.view;
          if (air.settings.density === 0 || altitudeSea === null || altitudeSea > SPACE) return null;
          return wind.local(normalize(surfacePos), altitudeSea, undefined, windHere);
        },
        pressure: () => {
          const { altitudeSea, surfacePos } = navigator.view;
          if (air.settings.density === 0 || altitudeSea === null || altitudeSea > SPACE) return null;
          return wind.pressureAt(normalize(surfacePos));
        },
        waves: () => {
          const { altitudeSea, surfacePos } = navigator.view;
          if (altitudeSea === null || altitudeSea > 1000 || heightField.heightAt(normalize(surfacePos)) >= 0) return null;
          return ocean.state;
        },
        air: airHere,
        falling: precipitation.here,
      };
    },

    open(controls, studio) {
      opened = true;
      navigator.iceAt = (dir) => rivers.iceAt(dir);
      sim.enter({
        device, body, ocean, wind, weather: cloudField.weather, air, field: heightField, localAir, precipitation, tracks: ruts, landAt,
        iceAt: (dir) => rivers.iceAt(dir), shoreAt: (dir) => rivers.shoreAt(dir), treesAt: (at, radius) => plants.trees(at, radius), railsAt: (at, radius) => roads.rails(at, radius),
        cityBuildingsAt: (at, radius) => cities.buildings(at, radius),
        collision,
      });
      scene.enter(body, lighting);
      if (navigator.view.walking) clearView();
      if (controls) {
        places = new PlacesMenu(controls, TERRA_PLACES, (place) => {
          if (place === "storm") goToStorm();
          else if (place === "rain") void goToRain();
          else if (place === "thunder") void goToThunder();
          else if (place === "aurora") void goToAurora(0);
          else if (place === "aurora above") void goToAurora(400_000);
          else if (place === "galaxy") goToGalaxy();
          else if (place && "toward" in place) watch(place);
          else if (place?.above) overlook(place, place.above);
          else {
            navigator.goTo(place);
            if (place?.byDay && dot(normalize(navigator.view.surfacePos), normalize(navigator.view.sunOffset)) < 0.15) navigator.setLocalTime(15);
            if (place?.facing !== undefined) navigator.faceHeading(place.facing);
          }
          clearView();
        });
      }
      const { history } = studio;
      const tools = { device, body, format, canvas, ui, heightField, bare, paint, history, frameLayout: uniforms.layout };
      const editor = new Editor({ ...tools, features: vectors, towns });
      const brush = new BrushTool(tools);
      studio.add(editor.tab, editor.toolFor("features"));
      studio.add(editor.roadsTab, editor.toolFor("roads"));
      studio.add(editor.townsTab, editor.toolFor("towns"));
      studio.add(new TerrainTab(brush), brush);
      studio.add(new BiomesTab(brush), brush);
      studio.add(new SkyTab(navigator, cloudField.weather, history));
      studio.add(new AirTab(air, history));
      studio.add(new WorldTab(world, (load) => studio.replace(load).then(clearView)));
    },
    async close() {
      opened = false;
      places?.remove();
      await world.stop();
    },
    destroy() {
      vectors.destroy();
      collision.destroy();
      towns.destroy();
      farCities.destroy();
      plants.destroy();
      owned.destroy();
    },
    rehearse: () => plants.rehearse(),

    simulate({ waveStep }) {
      ocean.wake.advance(waveStep);
      sim.update(navigator.view, waveStep, navigator.jumps);
      navigator.setWater(ocean.heightAtCamera, ocean.maxHeight);
    },
    follow(view) {
      neighbours.update(view);
      light.update(view, neighbours);
      vectors.update(view.surfacePos);
      towns.update();
    },
    prepare(encoder, view, { waveStep, elapsed }) {
      const { settings } = video;
      const aspect = targets.width / targets.height;
      perf.stage("weather");
      cloudField.weather.season = seasonOf(system, placed, view.time);
      localAir.update(view.sunOffset);
      airHere = localAir.at(normalize(view.surfacePos), view.altitudeSea ?? Infinity, airPlace);
      perf.stage("ocean");
      ocean.update(view, waveStep, encoder);
      perf.stage("spray");
      spray.update(view, waveStep);
      perf.stage("simulator compute");
      sim.dispatch(encoder);
      perf.stage("wakes");
      // After the simulators' steps, which move their hulls.
      ocean.wake.update(view, encoder);
      perf.stage("rivers update");
      if (settings.water) rivers.update(view, targets.width, targets.height, waveStep, encoder);
      else rivers.survey(view);
      perf.stage("plants update");
      if (settings.flora) plants.update(view, aspect, encoder, waveStep);
      // A game that feels for trunks has them still.
      else if (plants.felt) plants.stream(view);
      perf.stage("roads and buildings update");
      // Rails are built with the road meshes, and a game may ride them.
      if (settings.roads || roads.ridden) roads.update(view, aspect);
      if (settings.towns) {
        buildings.update(view, aspect);
        borders.update(view, aspect);
      }
      perf.stage("cities update");
      // A game that asks for their walls has them still.
      if (settings.towns || cities.asked) cities.update(view, aspect);
      farCities.update(view);
      // It lights the clouds too, which stay without an atmosphere.
      cityGlow.update(view, encoder);
      perf.stage("aurora and meteors update");
      aurora.update(view, waveStep, air.settings.density > 0);
      meteors.update(view, waveStep);
      perf.stage("tracks");
      // After the simulators' steps, which press the ruts.
      const here = precipitation.here;
      tracks.update(view, cloudField.weather.time, navigator.jumps, here ? here.rate * here.snow : 0, here ? here.rate * (1 - here.snow) : 0);
      perf.stage("terrain update");
      // Without flora no trees are drawn one by one at any distance, which leaves the far forest out too.
      terrain.update(view, encoder, aspect, settings.flora ? plants.treeRange : NO_TREES,
        MAX_LEVEL - settings.terrainCoarser, settings.freezeTerrain && opened);
      perf.stage("lightning");
      // Before the shadows, which a strike casts too.
      lightning.update(view, cloudField.weather.time, sky.flashes);
      clouds.lit = lightning.lit;
      perf.stage("shadows");
      const cast = Number(settings.flora) | Number(settings.roads) << 1 | Number(settings.towns) << 2;
      // A map drawn with what is gone, or without what is back, must not wait its turn.
      if (cast !== casting) shadows.redraw();
      casting = cast;
      shadows.update(view, light.offset, encoder, casters, lightning.strike, cast !== 0);
      perf.stage("cloud field");
      cloudField.present = air.settings.clouds && settings.clouds;
      cloudField.update(view, light.offset, encoder);
      perf.stage("wind");
      wind.update(view.surfacePos);
      perf.stage("precipitation");
      precipitation.update(view, encoder, air.settings.clouds, airHere.temperature);
      perf.stage("rain and snow fall");
      fall.update(view, waveStep, elapsed / 1000, navigator.jumps, ocean.heightAtCamera, targets.height, encoder, settings.flora ? plants : NO_CASTER);
      perf.stage("relief");
      relief.update(view, light.offset, encoder, lightning.strike);
      perf.stage("air and sky tables");
      // The air on the ground, for the haze and fog. Wind stirs fog away.
      const under = normalize(view.surfacePos);
      const { humidity } = localAir.at(under, airPlace.ground, airPlace);
      const breeze = wind.at(under, airPlace.ground + 10, { gusts: false });
      const fog = localAir.fog(under, airPlace) * (1 - smoothstep(3, 8, Math.hypot(...breeze)));
      const groundAir = { humidity, fog, height: airPlace.ground, low: airPlace.low, cover: precipitation.here?.cover ?? 0.3 };
      sky.prepare(encoder, uniforms.bindGroup, view, groundAir, light, !settings.atmosphere);
    },
    draw(encoder, view) {
      const { flora, water, roads: paved, towns: built } = video.settings;
      const covering = flora && !wire.plants && plants.coverPays(view.altitudeGround) && plants.inView;
      drawScene(shared, encoder, sky.exposure, (part) => {
        // Before the ground, which is not shaded behind them.
        if (built && cities.inView) part("· city depth", (pass) => cities.mask(pass));
        part("· terrain", (pass) => terrain.draw(pass));
        if (paved) part("· roads", (pass) => roads.draw(pass, false));
        part("· far cities", (pass) => farCities.draw(pass));
        // Water over a game's things has to be drawn after them, at four samples.
        if (water && !scene.occupied) part("· rivers", (pass) => rivers.draw(pass));
      }, (flora && plants.inView) || (paved && roads.thin) || (built && (cities.inView || buildings.inView || borders.inView)) || scene.occupied ? (part) => {
        if (built && cities.inView) part("· city buildings", (pass) => cities.draw(pass));
        if (flora) part("· plants", (pass) => plants.draw(pass));
        if (paved) part("· thin road parts", (pass) => roads.draw(pass, true));
        if (built) {
          part("· buildings", (pass) => {
            buildings.draw(pass);
            borders.draw(pass);
          });
        }
        part("· game's things", (pass) => scene.draw(pass, view));
        if (water && scene.occupied) {
          part("· rivers over game", (pass) => {
            pass.setBindGroup(0, uniforms.bindGroup);
            rivers.draw(pass, SCENE_SAMPLES);
          });
        }
      } : null, covering ? (pass) => plants.drawCover(pass) : null);
    },
    finish(frame, view) {
      const { encoder } = frame;
      perf.stage("lightning on the scene");
      lightning.shine(frame);
      const { atmosphere } = video.settings;
      perf.stage("aurora");
      if (atmosphere) aurora.render(frame, view);
      perf.stage("clouds");
      if (cloudField.present) clouds.render(frame, view);
      else clouds.forget();
      const image = sky.composite(frame, { color: frame.hdr, depth: targets.depth }, perf, cloudField.present ? clouds : undefined,
        (part) => {
          // The sun, moons and planets are the sky's.
          if (atmosphere) part("· balls", (pass) => balls.draw(pass, cloudField.present));
          if (atmosphere) part("· meteors", (pass) => meteors.draw(pass, cloudField.present));
          part("· spray", (pass) => spray.draw(pass, targets.depth, uniforms.bindGroup));
          part("· rain and snow", (pass) => fall.draw(pass, targets.depth, uniforms.bindGroup));
        },
        cloudField.present ? (color) => {
          perf.stage("lightning bolts");
          lightning.draw(encoder, uniforms.bindGroup, color, targets.depth, clouds);
        } : undefined, !atmosphere);
      perf.stage("game's transparent things");
      scene.drawTransparent(encoder, image, targets.depth, view);
      return image;
    },
    collect() {
      ocean.collect();
      terrain.collect();
      precipitation.collect();
    },
  };
}

/** A body of bare ground, with no more over it than thin air. */
function* makeBare(shared: Shared, placed: Placed): Making {
  const { uniforms, targets, navigator, video, system, sim, scene, perf } = shared;
  const { body } = placed;
  const { arid } = body;
  const owned = new Owned(shared.device);
  const { device } = owned;
  const paint = new PaintStore();
  const land = landOf(body);
  const field = new BareField(land, paint);
  const producer = new BareProducer(device, land, paint);
  yield;
  const relief = new Relief(device, body, producer, paint);
  yield;
  const shadows = arid && new TreeShadows(device);
  const air = new Air();
  // Made in the Earth's air, which the exposure is measured against.
  const sky = new Sky(device, body, (time, out) => bodyRotation(system, placed, time, out), uniforms.layout, air, shadows ?? noTrees(device), relief, noRain(device));
  const neighbours = new Neighbours(system, placed);
  const light = new MainLight(body);
  const balls = new Balls(device, sky.composing, neighbours, body);
  air.set(arid ? arid.air : PRESETS.none);
  const lighting = { wgsl: sky.lightingWgsl, layout: sky.lightingLayout, bindGroup: sky.lightingBindGroup };
  yield;
  const sea = noSea(device, body);
  const clock = { time: 0 };
  const weather = arid && new AridWeather(body, arid.climate, (dir) => field.heightAt(dir), clock);
  const ruts = new TrackStore(body.radius);
  const tracks = new TrackWindow(device, ruts, (dir) => field.heightAt(dir));
  const terrain = new Terrain(device, body, producer, uniforms.layout, sky.lightingWgsl, {
    ocean: sea,
    tracks,
    lightingLayout: sky.lightingLayout,
    lightingBindGroup: sky.lightingBindGroup,
  });
  yield;
  const rocks = arid && new Rocks(device, land, arid.colours.rock, uniforms.layout, lighting, shadows!.casterLayout);
  const groundAir = { humidity: 0, fog: 0, height: 0, low: 0, cover: 0 };
  const readings: Readings = weather
    ? {
      wind() {
        const { altitudeSea, surfacePos } = navigator.view;
        return altitudeSea === null || altitudeSea > SPACE ? null : sim.frame().local(weather.wind.at(normalize(surfacePos), altitudeSea));
      },
      pressure: () => null,
      waves: () => null,
      get air() {
        const { altitudeSea, surfacePos } = navigator.view;
        return weather.air.at(normalize(surfacePos), altitudeSea ?? Infinity);
      },
      falling: { rate: 0, snow: 0 },
    }
    : { wind: () => null, pressure: () => null, waves: () => null, air: noAir.at(), falling: null };
  let places: PlacesMenu | null = null;
  let opened = false;
  // An airless world has no atmosphere to leave out.
  const plain = (): boolean => !!arid && !video.settings.atmosphere;

  return {
    placed, field, readings, light,
    made: balls.made,
    lightning: null,
    weather: null,
    trees: null,
    rivers: null,
    // On a small moon, where its planet is in sight.
    suitable: body.axes ? ([x]) => x > 0.45 && x < 0.85 : () => true,
    world: null,
    towns: null,
    get stats() {
      return { ...terrain.stats, gpuBytes: owned.bytes };
    },
    get enterable() {
      return this.ready;
    },
    systems: {},
    get ready() {
      return terrain.settled && relief.settled && (rocks?.settled ?? true);
    },
    get progress() {
      return this.ready ? 1 : Math.min(0.05 + 0.95 * terrain.progress, 0.99);
    },
    get exposure() {
      return sky.exposure;
    },
    set exposure(exposure) {
      sky.exposure = exposure;
    },
    open(controls) {
      opened = true;
      navigator.iceAt = () => -Infinity;
      sim.enter({
        device, body, ocean: sea, wind: weather?.wind ?? noWind, weather: clock, air, field, localAir: weather?.air ?? noAir,
        precipitation: { here: null }, tracks: ruts, landAt: dustOn(land),
        iceAt: () => -Infinity, shoreAt: () => 0, treesAt: () => [], railsAt: () => [], cityBuildingsAt: () => [], collision: null,
      });
      scene.enter(body, lighting);
      if (controls) {
        places = new PlacesMenu(controls, BARE_PLACES[body.name] ?? START, (place) => {
          const spot = place && typeof place === "object" ? place : null;
          if (spot?.time !== undefined) navigator.setTime(spot.time);
          navigator.goTo(spot);
          if (spot && dot(normalize(navigator.view.surfacePos), normalize(navigator.view.sunOffset)) < 0.15) navigator.setLocalTime(15);
          if (spot?.facing !== undefined) navigator.faceHeading(spot.facing);
        });
      }
    },
    async close() {
      opened = false;
      places?.remove();
    },
    destroy: () => owned.destroy(),
    simulate({ waveStep }) {
      sim.update(navigator.view, waveStep, navigator.jumps);
    },
    follow(view) {
      neighbours.update(view);
      light.update(view, neighbours);
    },
    prepare(encoder, view) {
      perf.stage("weather");
      clock.time = view.weatherTime;
      weather?.update(view.sunOffset);
      perf.stage("tracks");
      // After the simulators' steps, which press the ruts.
      tracks.update(view, clock.time, navigator.jumps, 0, 0);
      perf.stage("terrain update");
      const { terrainCoarser, freezeTerrain } = video.settings;
      terrain.update(view, encoder, targets.width / targets.height, NO_TREES, MAX_LEVEL - terrainCoarser, freezeTerrain && opened);
      perf.stage("rocks and shadows");
      if (rocks) {
        rocks.update(view);
        shadows!.update(view, light.offset, encoder, rocks);
      }
      perf.stage("relief");
      relief.update(view, light.offset, encoder);
      perf.stage("air and sky tables");
      sky.prepare(encoder, uniforms.bindGroup, view, groundAir, light, plain());
    },
    draw(encoder, view) {
      drawScene(shared, encoder, sky.exposure, (part) => {
        part("· terrain", (pass) => terrain.draw(pass));
        if (rocks) part("· rocks", (pass) => rocks.draw(pass));
      }, scene.occupied ? (part) => part("· game's things", (pass) => scene.draw(pass, view)) : null);
    },
    finish(frame, view) {
      const empty = plain();
      const image = sky.composite(frame, { color: frame.hdr, depth: targets.depth }, perf, undefined,
        empty ? undefined : (part) => part("· balls", (pass) => balls.draw(pass, false)), undefined, empty);
      perf.stage("game's transparent things");
      scene.drawTransparent(frame.encoder, image, targets.depth, view);
      return image;
    },
    collect: () => terrain.collect(),
  };
}
