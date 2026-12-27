// The page of scripts/render-maps.ts: builds Terra's weather, wind and ground
// from the engine's own modules, samples them over the whole globe and posts
// images and statistics back. The world is a fresh one: seed 0, every control at
// its default, nothing painted or drawn.
import { bodyWgsl } from "../../src/bodies/body.ts";
import { HOME, TERRA } from "../../src/bodies/home.ts";
import { bodyRotation, bodyState, placedOf } from "../../src/bodies/system.ts";
import { Clouds, windAngle } from "../../src/clouds/field/index.ts";
import type { Vec3, ViewState } from "../../src/contracts.ts";
import { normalize, quatConjugate, rotate } from "../../src/nav/math.ts";
import { BIOMES, biomeAt, climateAt } from "../../src/planet/biomes.ts";
import { CpuHeightField } from "../../src/planet/terrain.ts";
import { Precipitation } from "../../src/precipitation/index.ts";
import { createDevice } from "../../src/shell/device.ts";
import { Air } from "../../src/sky/air.ts";
import { seasonOf } from "../../src/weather/heat.ts";
import { HIGHS, LOWS, STATE, SYSTEMS, TROPICS } from "../../src/weather/systems.ts";
import { Wind } from "../../src/wind/index.ts";
import sampleSource from "./sample.wgsl" with { type: "text" };

const W = 2048, H = 1024, PIXELS = W * H;
const WIND_W = 720, WIND_H = 360;
const LEGEND = 80;
const R = TERRA.radius;
/** Weather seconds of the maps: the engine's own starting time on a world with a sea (src/main.ts). */
const MAP_TIME = 324_600;
const YEAR = 365.25 * 86_400;
/** Weather times of the statistics: the middle of each half month, the hour of day moving on by 5 h each. */
const TIMES = Array.from({ length: 24 }, (_, i) => Math.round(((i + 0.5) * YEAR) / 24 + ((i * 5) % 24) * 3600));
/** Area of the circle that precip_lightning counts flashes in, m². */
const FLASH_AREA = Math.PI * 10_000 ** 2;
/** Floats of one result of sample.wgsl. */
const RESULT = 8;
const CHUNK = 1 << 18;

const post = (path: string, body: BodyInit = "") => fetch(path, { method: "POST", body });
const log = (text: string) => post("/log", text);

/** Latitude of a row and longitude of a column of an equirectangular grid, radians. */
const latOf = (y: number, h: number) => (0.5 - (y + 0.5) / h) * Math.PI;
const lonOf = (x: number, w: number) => ((x + 0.5) / w - 0.5) * 2 * Math.PI;
const dirOf = (lat: number, lon: number): Vec3 => [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
const round = (v: number, digits = 4) => Number(v.toPrecision(digits));

type Rgb = readonly [number, number, number];
type Stops = readonly (readonly [number, Rgb])[];

function ramp(stops: Stops, v: number): Rgb {
  if (v <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [b, cb] = stops[i];
    if (v > b) continue;
    const [a, ca] = stops[i - 1];
    const t = (v - a) / (b - a);
    return [ca[0] + (cb[0] - ca[0]) * t, ca[1] + (cb[1] - ca[1]) * t, ca[2] + (cb[2] - ca[2]) * t];
  }
  return stops[stops.length - 1][1];
}

interface Legend {
  readonly title: string;
  /** A colour scale over its stops, which are evenly spaced along the bar, or named swatches. */
  readonly stops?: Stops;
  readonly swatches?: readonly (readonly [string, Rgb])[];
}

const css = ([r, g, b]: Rgb) => `rgb(${r},${g},${b})`;

/** Draws an image of the map's pixels with a legend strip below, and posts it as WebP. */
async function save(name: string, legend: Legend, colour: (x: number, y: number) => Rgb, overlay?: (c: CanvasRenderingContext2D) => void): Promise<void> {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H + LEGEND;
  const c = canvas.getContext("2d")!;
  const image = c.createImageData(W, H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const at = 4 * (y * W + x);
      const [r, g, b] = colour(x, y);
      image.data[at] = r;
      image.data[at + 1] = g;
      image.data[at + 2] = b;
      image.data[at + 3] = 255;
    }
  }
  c.putImageData(image, 0, 0);
  overlay?.(c);

  c.fillStyle = "#111418";
  c.fillRect(0, H, W, LEGEND);
  c.fillStyle = "#e8e8e8";
  c.font = "22px sans-serif";
  c.textBaseline = "top";
  c.textAlign = "left";
  c.fillText(legend.title, 16, H + 10);
  c.font = "18px sans-serif";
  if (legend.stops) {
    const left = 24, width = W - 48, step = width / (legend.stops.length - 1);
    for (let i = 0; i < width; i++) {
      const k = Math.min(legend.stops.length - 2, Math.floor(i / step));
      const [a] = legend.stops[k], [b] = legend.stops[k + 1];
      c.fillStyle = css(ramp(legend.stops, a + (b - a) * (i / step - k)));
      c.fillRect(left + i, H + 40, 1, 14);
    }
    c.fillStyle = "#e8e8e8";
    // The end labels stand inside the image.
    const stops = legend.stops;
    stops.forEach(([v], i) => {
      c.textAlign = i === 0 ? "left" : i === stops.length - 1 ? "right" : "center";
      c.fillText(String(v), left + i * step, H + 57);
    });
    c.textAlign = "left";
  }
  let left = 16;
  for (const [label, rgb] of legend.swatches ?? []) {
    c.fillStyle = css(rgb);
    c.fillRect(left, H + 45, 20, 20);
    c.fillStyle = "#e8e8e8";
    c.fillText(label, left + 28, H + 45);
    left += 50 + c.measureText(label).width;
  }
  const { promise, resolve } = Promise.withResolvers<Blob>();
  canvas.toBlob((b) => resolve(b!), "image/webp", 0.9);
  const blob = await promise;
  await post(`/file/map-${name}.webp`, blob);
}

/** A position on the map of a surface direction, pixels. */
const onMap = ([x, y, z]: Vec3): [number, number] => [
  (Math.atan2(y, x) / (2 * Math.PI) + 0.5) * W,
  (0.5 - Math.asin(Math.max(-1, Math.min(1, z))) / Math.PI) * H,
];

async function main(): Promise<void> {
  const { device } = await createDevice(document.querySelector("canvas")!);
  device.addEventListener("uncapturederror", (e) => void post("/failed", (e as GPUUncapturedErrorEvent).error.message));

  // As src/globe.ts makes them, without paint or drawn features.
  const ground = new CpuHeightField(TERRA);
  const climate = (dir: Vec3, height: number) => climateAt(R, dir, height);
  const clouds = new Clouds(device, TERRA, climate, (dir) => ground.baseHeightAt(dir));
  const weather = clouds.weather;
  const air = new Air();
  const wind = new Wind(device, TERRA, weather, air, (dir) => ground.heightAt(dir));
  const precipitation = new Precipitation(device, TERRA, weather, wind, climate);
  const terra = placedOf(HOME, "Terra");

  await log("reading the ground");
  while (weather.regrounding) weather.readGround();

  /** Sets the weather to `time` and paints the whole map, as src/clouds does on a jump of the clock. */
  async function setTime(time: number): Promise<void> {
    const position: [number, number, number] = [0, 0, 0], velocity: [number, number, number] = [0, 0, 0];
    bodyState(HOME, terra, time, position, velocity);
    const toSurface = quatConjugate(bodyRotation(HOME, terra, time), [0, 0, 0, 1]);
    const sun = normalize(rotate(toSurface, [-position[0], -position[1], -position[2]]));
    weather.season = seasonOf(HOME, terra, time);
    const encoder = device.createCommandEncoder();
    weather.update(time, sun, (drift) => windAngle(R, drift), encoder);
    // From far out, where nothing is looked up around the camera.
    const view = { surfacePos: [10 * R, 0, 0], altitudeSea: 9 * R, altitudeGround: null } as unknown as ViewState;
    wind.update([0, 0, 0]);
    precipitation.update(view, encoder, true, 0);
    device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();
  }

  const module = device.createShaderModule({
    code: bodyWgsl(TERRA) + precipitation.wgsl + sampleSource,
  });
  const pipeline = device.createComputePipeline({ layout: "auto", compute: { module, entryPoint: "sample_points" } });
  const buffer = (usage: number, floats: number) => device.createBuffer({ size: CHUNK * floats * 4, usage });
  const pointBuffer = buffer(GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, 4);
  const resultBuffer = buffer(GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC, RESULT);
  const readback = buffer(GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST, RESULT);
  const group = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    // The climate and history are used by no function that the entry point calls.
    entries: ([
      [0, { buffer: precipitation.buffer }], [1, precipitation.weatherView],
      [4, precipitation.sampler], [5, { buffer: pointBuffer }], [6, { buffer: resultBuffer }],
    ] as const).map(([binding, resource]) => ({ binding, resource })),
  });

  /** sample.wgsl's results at `count` points, whose direction and height `point` gives. */
  async function sample(count: number, point: (i: number, out: Float32Array, at: number) => void): Promise<Float32Array> {
    const all = new Float32Array(count * RESULT);
    const points = new Float32Array(CHUNK * 4);
    for (let from = 0; from < count; from += CHUNK) {
      const size = Math.min(CHUNK, count - from);
      for (let i = 0; i < size; i++) point(from + i, points, 4 * i);
      device.queue.writeBuffer(pointBuffer, 0, points);
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(Math.ceil(size / 64));
      pass.end();
      encoder.copyBufferToBuffer(resultBuffer, 0, readback, 0, size * RESULT * 4);
      device.queue.submit([encoder.finish()]);
      await readback.mapAsync(GPUMapMode.READ);
      all.set(new Float32Array(readback.getMappedRange(), 0, size * RESULT), from * RESULT);
      readback.unmap();
    }
    return all;
  }

  // ---- The ground, which stays ----
  await log("sampling terrain");
  const dirs = new Float32Array(PIXELS * 3);
  const heights = new Float32Array(PIXELS);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const d = dirOf(latOf(y, H), lonOf(x, W));
      dirs.set(d, 3 * i);
      heights[i] = ground.heightAt(d);
    }
  }
  const rowWeight = Array.from({ length: H }, (_, y) => Math.cos(latOf(y, H)));
  const totalWeight = rowWeight.reduce((a, b) => a + b, 0) * W;
  const atGround = (i: number, out: Float32Array, at: number) => {
    out.set(dirs.subarray(3 * i, 3 * i + 3), at);
    out[at + 3] = Math.max(0, heights[i]);
  };

  let landWeight = 0, landSum = 0, seaSum = 0, lowest = Infinity, highest = -Infinity;
  for (let i = 0; i < PIXELS; i++) {
    const h = heights[i], w = rowWeight[Math.floor(i / W)];
    lowest = Math.min(lowest, h);
    highest = Math.max(highest, h);
    if (h > 0) {
      landWeight += w;
      landSum += w * h;
    } else seaSum += w * h;
  }
  const terrainStats = {
    landFraction: round(landWeight / totalWeight),
    elevationMinM: round(lowest),
    elevationMaxM: round(highest),
    elevationMeanM: round((landSum + seaSum) / totalWeight),
    landMeanM: round(landSum / landWeight),
    seaFloorMeanM: round(seaSum / (totalWeight - landWeight)),
    note: "CpuHeightField.heightAt at 2048x1024 pixel centres (about 20 km apart at the equator), so min and max are of the samples, not of every peak and trench.",
  };

  /** Light from the north-west on a slope taken from neighbouring pixels, exaggerated to read at this scale. */
  const shade = (x: number, y: number): number => {
    const h = (a: number, b: number) => Math.max(0, heights[Math.max(0, Math.min(H - 1, b)) * W + ((a + W) % W)]);
    const step = (Math.PI * R) / H;
    const east = (h(x + 1, y) - h(x - 1, y)) / (2 * step * Math.max(0.1, rowWeight[y]));
    const north = (h(x, y - 1) - h(x, y + 1)) / (2 * step);
    return Math.max(0.55, Math.min(1.35, 1 + 25 * (east - north) * 0.7));
  };
  const lit = (rgb: Rgb, k: number): Rgb => [rgb[0] * k, rgb[1] * k, rgb[2] * k];
  const coast = (x: number, y: number): boolean => {
    const land = heights[y * W + x] > 0;
    return land !== heights[y * W + ((x + 1) % W)] > 0 || (y + 1 < H && land !== heights[(y + 1) * W + x] > 0);
  };

  const elevation: Stops = [
    [-6000, [8, 20, 60]], [-4000, [14, 45, 100]], [-1000, [35, 90, 150]], [-1, [100, 165, 200]], [0, [60, 120, 60]],
    [300, [120, 160, 80]], [800, [190, 180, 110]], [1500, [150, 110, 70]], [2500, [120, 90, 80]], [4000, [250, 250, 250]],
  ];
  await save("elevation", { title: "Terrain elevation, m above sea level (hill-shaded; scale not linear)", stops: elevation },
    (x, y) => lit(ramp(elevation, heights[y * W + x]), shade(x, y)));

  const temperature = new Float32Array(PIXELS), moisture = new Float32Array(PIXELS);
  const biome = new Int8Array(PIXELS).fill(-1);
  const weights = new Float32Array(BIOMES.length);
  const biomeArea = new Array<number>(BIOMES.length).fill(0);
  let warmth = 0, landWarmth = 0, wetness = 0, landWetness = 0;
  /** Metres either side over which the slope that biomeAt asks for is taken. */
  const REACH = 100;
  for (let i = 0; i < PIXELS; i++) {
    const d: Vec3 = [dirs[3 * i], dirs[3 * i + 1], dirs[3 * i + 2]];
    const h = heights[i], w = rowWeight[Math.floor(i / W)];
    const air = climateAt(R, d, Math.max(0, h));
    temperature[i] = air.temperature;
    moisture[i] = air.moisture;
    warmth += w * air.temperature;
    wetness += w * air.moisture;
    if (h <= 0) continue;
    landWarmth += w * air.temperature;
    landWetness += w * air.moisture;
    const east = normalize([-d[1], d[0], 0]);
    const north: Vec3 = [-d[2] * east[1], d[2] * east[0], d[0] * east[1] - d[1] * east[0]];
    const beside = (t: Vec3) => ground.heightAt(normalize([d[0] + (t[0] * REACH) / R, d[1] + (t[1] * REACH) / R, d[2] + (t[2] * REACH) / R]));
    const slope = Math.hypot(beside(east) - h, beside(north) - h) / REACH;
    biomeAt(R, d, h, slope, weights);
    let most = 0;
    for (let b = 0; b < BIOMES.length; b++) {
      biomeArea[b] += w * weights[b];
      if (weights[b] > weights[most]) most = b;
    }
    biome[i] = most;
  }

  const biomeColours: Rgb[] = [
    [20, 100, 40], [170, 170, 60], [225, 195, 120], [150, 130, 70], [190, 175, 115],
    [70, 140, 60], [60, 140, 130], [40, 85, 70], [160, 160, 150], [235, 235, 240],
  ];
  const sea: Rgb = [30, 60, 100];
  await save("biomes", { title: "Biomes: the largest of biomeAt's shares on land", swatches: [...BIOMES.map((n, i) => [n, biomeColours[i]] as const), ["sea", sea]] },
    (x, y) => {
      const b = biome[y * W + x];
      return b < 0 ? sea : lit(biomeColours[b], shade(x, y));
    });

  const tempStops: Stops = [[-30, [90, 40, 140]], [-20, [50, 70, 180]], [-10, [70, 140, 210]], [0, [200, 230, 240]], [10, [140, 200, 110]], [20, [240, 210, 80]], [30, [210, 60, 40]], [40, [120, 10, 30]]];
  await save("temperature", { title: "Yearly mean of the air temperature at the ground or sea, °C (climateAt; the season is added to it)", stops: tempStops },
    (x, y) => coast(x, y) ? [0, 0, 0] : ramp(tempStops, temperature[y * W + x]));
  const moistStops: Stops = [[0, [150, 100, 50]], [0.2, [200, 165, 100]], [0.4, [225, 220, 160]], [0.6, [130, 195, 130]], [0.8, [40, 140, 160]], [1, [20, 60, 140]]];
  await save("moisture", { title: "Surface moisture, 0 to 1 (climateAt; does not change with time)", stops: moistStops },
    (x, y) => coast(x, y) ? [0, 0, 0] : ramp(moistStops, moisture[y * W + x]));

  // ---- Weather at the maps' time ----
  await log("weather maps");
  await setTime(MAP_TIME);
  /** Four points in each pixel, at the pixel's ground height: showers are finer than a pixel. */
  const quad = await sample(4 * PIXELS, (i, out, at) => {
    const pixel = Math.floor(i / 4);
    const x = pixel % W, y = Math.floor(pixel / W);
    out.set(dirOf(latOf(y + ((i >> 1) & 1) / 2 - 0.25, H), lonOf(x + (i & 1) / 2 - 0.25, W)), at);
    out[at + 3] = Math.max(0, heights[pixel]);
  });
  const mean4 = (pixel: number, field: number): number => {
    let sum = 0;
    for (let k = 0; k < 4; k++) sum += quad[(4 * pixel + k) * RESULT + field];
    return sum / 4;
  };
  const rain = new Float32Array(PIXELS), cover = new Float32Array(PIXELS), type = new Float32Array(PIXELS), flash = new Float32Array(PIXELS);
  for (let i = 0; i < PIXELS; i++) {
    rain[i] = mean4(i, 0);
    flash[i] = mean4(i, 2);
    cover[i] = mean4(i, 4);
    type[i] = mean4(i, 5);
  }
  /** The base under the weather: grey-blue ground with its coasts. */
  const basemap = (x: number, y: number): Rgb => coast(x, y) ? [150, 150, 150] : heights[y * W + x] > 0 ? [52, 56, 52] : [24, 32, 46];
  const over = (base: Rgb, top: Rgb, a: number): Rgb => [base[0] + (top[0] - base[0]) * a, base[1] + (top[1] - base[1]) * a, base[2] + (top[2] - base[2]) * a];

  const rainStops: Stops = [[0, [90, 130, 170]], [0.1, [90, 200, 230]], [0.5, [60, 140, 240]], [1, [40, 200, 90]], [2, [230, 230, 60]], [5, [245, 150, 30]], [10, [225, 40, 40]], [20, [210, 40, 200]], [30, [255, 255, 255]]];
  await save("rain-rate", { title: "Rain rate reaching the ground, mm/h (snow as water); dry where the map shows ground; scale not linear", stops: rainStops },
    (x, y) => {
      const r = rain[y * W + x];
      return r > 0.01 && !coast(x, y) ? over(basemap(x, y), ramp(rainStops, r), Math.min(1, 0.35 + r / 0.3)) : basemap(x, y);
    });

  const coverStops: Stops = [[0, [20, 35, 60]], [0.25, [70, 90, 115]], [0.5, [130, 145, 165]], [0.75, [190, 200, 210]], [1, [255, 255, 255]]];
  await save("cloud-cover", { title: "Cloud cover, 0 to 1 (weather map red channel)", stops: coverStops },
    (x, y) => coast(x, y) ? [240, 170, 60] : ramp(coverStops, cover[y * W + x]));

  const typeStops: Stops = [[0, [90, 170, 230]], [0.25, [90, 210, 170]], [0.45, [200, 220, 80]], [0.7, [245, 150, 40]], [1, [225, 40, 60]]];
  await save("cloud-type", { title: "Cloud type: 0 stratocumulus sheet, 0.45 cumulus, 1 tower (weather map green channel); fades out where there is no cloud", stops: typeStops },
    (x, y) => coast(x, y) ? [220, 220, 220] : over([20, 24, 32], ramp(typeStops, type[y * W + x]), Math.min(1, cover[y * W + x] / 0.6)));

  const states = new Float64Array(SYSTEMS * STATE);
  weather.systems.state(states, weather.settings.seed, weather.driftAt(MAP_TIME), 0, weather.season);
  const low: Rgb = [255, 210, 60], high: Rgb = [90, 170, 255], tropical: Rgb = [255, 90, 90];
  await save("storm-systems", {
    title: "The moving systems over cloud cover: circle = one system radius (its cloud reaches 2.6), line width = strength",
    swatches: [["mid-latitude low", low], ["high", high], ["tropical cluster", tropical]],
  }, (x, y) => coast(x, y) ? [110, 130, 110] : ramp(coverStops, cover[y * W + x]), (c) => {
    for (let s = 0; s < SYSTEMS; s++) {
      const [cx, cy, cz, radius, strength] = states.subarray(s * STATE, s * STATE + 5);
      if (strength <= 0.01) continue;
      const [letter, colour] = s < LOWS ? ["L", low] as const : s < LOWS + HIGHS ? ["H", high] as const : ["T", tropical] as const;
      const east = normalize([-cy, cx, 0]);
      const north: Vec3 = [-cz * east[1], cz * east[0], cx * east[1] - cy * east[0]];
      // `radius` is a chord on the unit sphere.
      const angle = 2 * Math.asin(radius / 2);
      c.strokeStyle = css(colour);
      c.lineWidth = 1 + 4 * Math.min(1, strength);
      c.beginPath();
      let last = 0;
      for (let k = 0; k <= 180; k++) {
        const turn = (k * Math.PI) / 90;
        const e = Math.sin(angle) * Math.cos(turn), n = Math.sin(angle) * Math.sin(turn), u = Math.cos(angle);
        const [px, py] = onMap(normalize([cx * u + east[0] * e + north[0] * n, cy * u + east[1] * e + north[1] * n, cz * u + east[2] * e + north[2] * n]));
        if (k === 0 || Math.abs(px - last) > W / 2) c.moveTo(px, py);
        else c.lineTo(px, py);
        last = px;
      }
      c.stroke();
      const [px, py] = onMap([cx, cy, cz]);
      c.fillStyle = c.strokeStyle;
      c.font = "bold 24px sans-serif";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(letter, px, py);
    }
  });

  /** Flashes a second per km², from flashes a minute within 10 km. */
  const flashStops: Stops = [[0, [70, 40, 120]], [0.5, [140, 50, 170]], [1, [220, 60, 120]], [2, [250, 130, 50]], [4, [255, 220, 60]], [8, [255, 255, 255]]];
  await save("lightning", { title: "Lightning: flashes a minute within 10 km (precip_lightning); basemap where none; scale not linear", stops: flashStops },
    (x, y) => {
      const f = flash[y * W + x];
      return f > 0.005 && !coast(x, y) ? over(basemap(x, y), ramp(flashStops, f), Math.min(1, 0.5 + f)) : basemap(x, y);
    });

  // ---- Pressure at the maps' time ----
  await log("pressure");
  const hpa = new Float32Array(PIXELS);
  for (let i = 0; i < PIXELS; i++) hpa[i] = wind.pressureAt([dirs[3 * i], dirs[3 * i + 1], dirs[3 * i + 2]]);
  /** hPa between two isobars. */
  const ISOBAR = 4;
  const lineOf = (x: number, y: number) => Math.floor(hpa[Math.min(H - 1, y) * W + (x % W)] / ISOBAR);
  const pressureStops: Stops = [[950, [90, 30, 110]], [970, [60, 60, 160]], [990, [60, 130, 190]], [1005, [130, 190, 200]], [1013, [225, 225, 215]], [1020, [235, 190, 120]], [1030, [205, 100, 50]]];
  await save("pressure", { title: "Air pressure at sea level, hPa, with isobars every 4 hPa; L low, H high, T tropical cluster of 5 hPa or more", stops: pressureStops },
    (x, y) => {
      const at = lineOf(x, y);
      if (at !== lineOf(x + 1, y) || at !== lineOf(x, y + 1)) return [40, 40, 50];
      return coast(x, y) ? [110, 110, 110] : ramp(pressureStops, hpa[y * W + x]);
    },
    (c) => {
      c.fillStyle = "#101014";
      c.font = "bold 24px sans-serif";
      c.textAlign = "center";
      c.textBaseline = "middle";
      for (let s = 0; s < LOWS + HIGHS + TROPICS; s++) {
        const at = s * STATE;
        if (Math.abs(states[at + 10]) < 5) continue;
        const [px, py] = onMap([states[at], states[at + 1], states[at + 2]]);
        c.fillText(s < LOWS ? "L" : s < LOWS + HIGHS ? "H" : "T", px, py);
      }
    });

  // ---- Wind at the maps' time ----
  await log("wind");
  const flow = new Float32Array(WIND_W * WIND_H * 2);
  const out: [number, number, number] = [0, 0, 0];
  const above = (dir: Vec3) => Math.max(0, ground.heightAt(dir)) + 10;
  for (let y = 0; y < WIND_H; y++) {
    for (let x = 0; x < WIND_W; x++) {
      const d = dirOf(latOf(y, WIND_H), lonOf(x, WIND_W));
      wind.local(d, above(d), { gusts: false }, out);
      flow[2 * (y * WIND_W + x)] = out[0];
      flow[2 * (y * WIND_W + x) + 1] = out[1];
    }
  }
  const flowAt = (x: number, y: number): [number, number] => {
    const i = 2 * (Math.min(WIND_H - 1, Math.floor((y / H) * WIND_H)) * WIND_W + Math.min(WIND_W - 1, Math.floor((x / W) * WIND_W)));
    return [flow[i], flow[i + 1]];
  };
  const windStops: Stops = [[0, [20, 30, 60]], [3, [40, 90, 140]], [6, [50, 150, 130]], [9, [130, 180, 70]], [12, [230, 190, 50]], [16, [230, 100, 40]], [22, [200, 30, 80]], [30, [250, 170, 250]]];
  await save("wind", { title: "Mean wind 10 m above ground or sea, m/s, without gusts; arrows point where the air goes, length by speed", stops: windStops },
    (x, y) => coast(x, y) ? [220, 220, 220] : ramp(windStops, Math.hypot(...flowAt(x, y))),
    (c) => {
      c.strokeStyle = "rgba(255,255,255,0.85)";
      c.fillStyle = "rgba(255,255,255,0.85)";
      c.lineWidth = 1.5;
      for (let y = 20; y < H; y += 32) {
        for (let x = 16; x < W; x += 32) {
          const [e, n] = flowAt(x, y);
          const speed = Math.hypot(e, n);
          if (speed < 0.3) continue;
          const length = 8 + Math.min(20, speed * 1.4);
          const ux = e / speed, uy = -n / speed;
          const tipX = x + (ux * length) / 2, tipY = y + (uy * length) / 2;
          c.beginPath();
          c.moveTo(x - (ux * length) / 2, y - (uy * length) / 2);
          c.lineTo(tipX, tipY);
          c.stroke();
          c.beginPath();
          c.moveTo(tipX, tipY);
          c.lineTo(tipX - 6 * ux + 3.5 * uy, tipY - 6 * uy - 3.5 * ux);
          c.lineTo(tipX - 6 * ux - 3.5 * uy, tipY - 6 * uy + 3.5 * ux);
          c.fill();
        }
      }
    });

  // ---- Statistics over the year ----
  // Rates are binned on a logarithmic scale for the percentiles.
  const BINS = 4000, LOW = 1e-4, HIGH = 1e3;
  const binOf = (r: number) => Math.min(BINS - 1, Math.max(0, Math.floor((Math.log(r / LOW) / Math.log(HIGH / LOW)) * BINS)));
  const binRate = (b: number) => LOW * (HIGH / LOW) ** ((b + 0.5) / BINS);
  const pooled = new Float64Array(BINS);
  /** The value below which `share` of the area lies, where `dry` of it has no rain. */
  const percentile = (bins: Float64Array, dry: number, total: number, share: number): number => {
    let sum = dry;
    if (sum >= share * total) return 0;
    for (let b = 0; b < BINS; b++) {
      sum += bins[b];
      if (sum >= share * total) return round(binRate(b), 3);
    }
    return HIGH;
  };
  const BAND = 10;
  const windSpeed = new Array<number>(180 / BAND).fill(0), windEast = new Array<number>(180 / BAND).fill(0), windWeight = new Array<number>(180 / BAND).fill(0);
  const bandRain = new Array<number>(180 / BAND).fill(0), bandRainWeight = new Array<number>(180 / BAND).fill(0);
  const perTime = [];
  let pooledDry = 0, pooledMax = 0;
  const sums = { mean: 0, coarse: 0, land: 0, sea: 0, any: 0, wet: 0, wetRate: 0, flashes: 0, flashesLand: 0, cover: 0, clouded: 0, flashing: 0 };
  for (const [n, time] of TIMES.entries()) {
    await log(`statistics ${n + 1}/${TIMES.length}`);
    await setTime(time);
    const results = await sample(PIXELS, atGround);
    const s = { mean: 0, coarse: 0, land: 0, sea: 0, any: 0, wet: 0, wetRate: 0, flashes: 0, flashesLand: 0, cover: 0, clouded: 0, flashing: 0 };
    let max = 0;
    for (let i = 0; i < PIXELS; i++) {
      const at = i * RESULT, y = Math.floor(i / W), w = rowWeight[y];
      const rate = results[at], flashes = results[at + 2], cloud = results[at + 4];
      const land = heights[i] > 0;
      s.mean += w * rate;
      s.coarse += w * results[at + 1];
      if (land) s.land += w * rate;
      else s.sea += w * rate;
      if (rate > 0) {
        s.any += w;
        pooled[binOf(rate)] += w;
        max = Math.max(max, rate);
      } else pooledDry += w;
      if (rate > 0.1) {
        s.wet += w;
        s.wetRate += w * rate;
      }
      s.cover += w * cloud;
      if (cloud > 0.5) s.clouded += w;
      if (flashes > 0) {
        // Per second over the pixel's area.
        const global = (flashes / 60 / FLASH_AREA) * (R * R * w * (Math.PI / H) * ((2 * Math.PI) / W));
        s.flashes += global;
        if (land) s.flashesLand += global;
        s.flashing += w;
      }
      const band = Math.min(windSpeed.length - 1, Math.floor((y * 180) / H / BAND));
      bandRain[band] += w * rate;
      bandRainWeight[band] += w;
    }
    pooledMax = Math.max(pooledMax, max);
    for (let y = 0; y < WIND_H / 2; y++) {
      const lat = latOf(y, WIND_H / 2), weight = Math.cos(lat), band = Math.floor((y * 180) / (WIND_H / 2) / BAND);
      for (let x = 0; x < WIND_W / 2; x++) {
        const d = dirOf(lat, lonOf(x, WIND_W / 2));
        wind.local(d, above(d), { gusts: false }, out);
        windSpeed[band] += weight * Math.hypot(out[0], out[1]);
        windEast[band] += weight * out[0];
        windWeight[band] += weight;
      }
    }
    s.mean /= totalWeight;
    s.coarse /= totalWeight;
    s.land /= landWeight;
    s.sea /= totalWeight - landWeight;
    s.any /= totalWeight;
    s.wetRate = s.wet > 0 ? s.wetRate / s.wet : 0;
    s.wet /= totalWeight;
    s.cover /= totalWeight;
    s.clouded /= totalWeight;
    s.flashing /= totalWeight;
    for (const key of Object.keys(sums) as (keyof typeof sums)[]) sums[key] += s[key] / TIMES.length;
    perTime.push({ weatherSeconds: time, meanMmPerHour: round(s.mean), shareAreaAbove0_1: round(s.wet), maxMmPerHour: round(max), flashesPerSecond: round(s.flashes), meanCloudCover: round(s.cover) });
  }

  const total = totalWeight * TIMES.length;
  const wetBins = percentile.bind(null, pooled);
  const anyShare = 1 - pooledDry / total;
  const stats = {
    method: {
      command: "bun scripts/render-maps.ts",
      world: "Terra, fresh world: seed 0, humidity 0, temperature 0, stability 0, wind 1; nothing painted or drawn",
      grid: "2048x1024 equirectangular pixel centres, weighted by cos(latitude); longitude -180 at the left edge, north at the top",
      rain: "precip_rate of src/precipitation/precipitation.wgsl at the ground's height (sea level over sea), run on the GPU on the weather map of src/weather/map.wgsl; one point per pixel and time",
      times: `24 weather times over one year of 365.25 days, each in its season: ${TIMES.join(", ")} s`,
      lightning: "precip_lightning (flashes a minute within 10 km) / 60 / (pi * 10 km squared), integrated over the sphere",
      wind: "Wind.local at 10 m above ground or sea, gusts off, terrain shelter and lift on; 360x180 grid, mean over the 24 times",
      mapTimeWeatherSeconds: MAP_TIME,
    },
    rain: {
      meanMmPerHourAllArea: round(sums.mean),
      meanMmPerDay: round(sums.mean * 24),
      meanMmPerYear: round(sums.mean * 8766),
      meanMmPerHourLand: round(sums.land),
      meanMmPerHourSea: round(sums.sea),
      meanMmPerHourFromCoarseAreaMean_precip_mean: round(sums.coarse),
      shareOfAreaRainingAtAll: round(sums.any),
      shareOfAreaAbove0_1MmPerHour: round(sums.wet),
      meanMmPerHourWhereAbove0_1: round(sums.wetRate),
      percentilesMmPerHourAllArea: { p50: wetBins(pooledDry, total, 0.5), p95: wetBins(pooledDry, total, 0.95), p99: wetBins(pooledDry, total, 0.99) },
      percentilesMmPerHourWhereRainingAtAll: { p50: wetBins(0, total * anyShare, 0.5), p95: wetBins(0, total * anyShare, 0.95) },
      maxMmPerHour: round(pooledMax),
      meanMmPerHourByLatitude: bandRain.map((v, i) => ({ fromLat: 90 - BAND * (i + 1), toLat: 90 - BAND * i, mean: round(v / bandRainWeight[i]) })),
      earthForComparison: "about 2.7 to 3 mm a day, about 1000 mm a year",
    },
    lightning: {
      meanFlashesPerSecondGlobal: round(sums.flashes),
      meanFlashesPerSecondOverLand: round(sums.flashesLand),
      shareOfAreaWithAnyFlashing: round(sums.flashing),
    },
    cloud: { meanCover: round(sums.cover), shareOfAreaOverHalfCovered: round(sums.clouded) },
    windByLatitude: windSpeed.map((v, i) => ({ fromLat: 90 - BAND * (i + 1), toLat: 90 - BAND * i, meanSpeedMs: round(v / windWeight[i], 3), meanEastwardMs: round(windEast[i] / windWeight[i], 3) })),
    terrain: terrainStats,
    climate: {
      meanTemperatureC: round(warmth / totalWeight),
      meanLandTemperatureC: round(landWarmth / landWeight),
      meanMoisture: round(wetness / totalWeight),
      meanLandMoisture: round(landWetness / landWeight),
      biomeShareOfLand: Object.fromEntries(BIOMES.map((name, i) => [name, round(biomeArea[i] / landWeight, 3)])),
    },
    perTime,
  };
  await post("/file/map-stats.json", JSON.stringify(stats, null, 2) + "\n");
}

main().then(() => post("/done"), (error: unknown) => post("/failed", error instanceof Error ? `${error.message}\n${error.stack}` : String(error)));
