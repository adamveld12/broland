/**
 * Makes ../relay/scenarios.json, the skies that the relay's admin can set: storms over
 * airfields, a solar eclipse, dawn, dusk, a full moon, the midnight sun and the polar night.
 * Times and places are searched with the engine's own orbits and pressure.
 *
 *   mise exec -- bun games/bushwhacker/client/scenarios.ts
 *
 * The clouds and the rain are painted on the GPU, so a new storm seed is looked at in the
 * page before it is kept (STORMS below; `--candidates` prints the strongest).
 */
import { bodyRotation, bodyState, placedOf } from "../../../src/bodies/system.ts";
import { discCovered } from "../../../src/bodies/eclipse.ts";
import { HOME, TERRA } from "../../../src/bodies/home.ts";
import { SUN, type Vec3 } from "../../../src/contracts.ts";
import { length, rotate, type MQuat, type MVec3 } from "../../../src/nav/math.ts";
import { seasonOf } from "../../../src/weather/heat.ts";
import { newSlope, Pressure } from "../../../src/weather/pressure.ts";
import { Systems } from "../../../src/weather/systems.ts";
import type { WeatherSettings } from "../../../src/weather/index.ts";
import { along, type Airfield } from "./airfields-shared.ts";
import airfields from "./airfields.json";

const terra = placedOf(HOME, "Terra");
const luna = placedOf(HOME, "Luna");
const HOUR = 3600;
const DAY = TERRA.day;
const DEGREES = 180 / Math.PI;

const field = (name: string): Airfield => {
  const found = (airfields as Airfield[]).find((f) => f.name === name);
  if (!found) throw new Error(`no airfield ${name}`);
  return found;
};
const upOf = (f: Airfield): Vec3 => along(TERRA.radius, f, 0);

const centre: MVec3 = [0, 0, 0], moon: MVec3 = [0, 0, 0], velocity: MVec3 = [0, 0, 0];
const turn: MQuat = [0, 0, 0, 1];

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const apart = (a: Vec3, b: Vec3): number => Math.acos(Math.max(-1, Math.min(1, dot(a, b) / length(a) / length(b))));

/** The sun and the moon as seen from an airfield: elevations in degrees, angles in radians. */
function seen(up: Vec3, time: number) {
  bodyState(HOME, terra, time, centre, velocity);
  bodyState(HOME, luna, time, moon, velocity);
  const zenith = rotate(bodyRotation(HOME, terra, time, turn), up, [0, 0, 0]);
  const place: Vec3 = [centre[0] + zenith[0] * TERRA.radius, centre[1] + zenith[1] * TERRA.radius, centre[2] + zenith[2] * TERRA.radius];
  const sun: Vec3 = [-place[0], -place[1], -place[2]];
  const toMoon: Vec3 = [moon[0] - place[0], moon[1] - place[1], moon[2] - place[2]];
  const starAngle = Math.asin(SUN.radius / length(sun));
  const moonAngle = Math.asin(luna.body.radius / length(toMoon));
  const between = apart(sun, toMoon);
  return {
    sun: 90 - apart(zenith, sun) * DEGREES,
    moon: 90 - apart(zenith, toMoon) * DEGREES,
    /** Between their centres. */
    between,
    covered: discCovered(starAngle, moonAngle, between),
  };
}

/** Local solar hours, 0 to 24. */
function hoursAt(up: Vec3, time: number): number {
  bodyState(HOME, terra, time, centre, velocity);
  const q = bodyRotation(HOME, terra, time, turn);
  const sun = rotate([-q[0], -q[1], -q[2], q[3]], [-centre[0], -centre[1], -centre[2]], [0, 0, 0]);
  const hours = 12 + ((Math.atan2(up[1], up[0]) - Math.atan2(sun[1], sun[0])) * 12) / Math.PI;
  return ((hours % 24) + 24) % 24;
}

/** The time nearest `about` at which it is `hour` there. */
function atHour(up: Vec3, hour: number, about: number): number {
  let time = about;
  for (let i = 0; i < 4; i++) time += ((((hour - hoursAt(up, time)) % 24) + 36) % 24 - 12) * HOUR;
  return Math.round(time);
}

/** The first minute after `from` at which the sun passes `elevation` going up, or down. */
function sunPasses(up: Vec3, elevation: number, rising: boolean, from: number): number {
  let before = seen(up, from).sun;
  for (let time = from + 60; time < from + 2 * DAY; time += 60) {
    const now = seen(up, time).sun;
    if (rising ? before < elevation && now >= elevation : before > elevation && now <= elevation) return time;
    before = now;
  }
  throw new Error("the sun does not pass there");
}

/** The full moon highest in a dark sky over an airfield, within two months. */
function fullMoon(up: Vec3): { time: number; moon: number; from180: number } {
  let best = { score: -Infinity, time: 0, moon: 0, from180: 0 };
  for (let night = 0; night < 60; night++) {
    const time = atHour(up, 23, night * DAY);
    const sky = seen(up, time);
    const from180 = 180 - sky.between * DEGREES;
    // Within the shadow of Terra, under 1.5 degrees, it would be copper and dim.
    if (sky.sun > -18 || from180 < 2) continue;
    const score = sky.moon - 6 * from180;
    if (score > best.score) best = { score, time, moon: sky.moon, from180 };
  }
  return best;
}

/** The solar eclipse nearest the start that covers most of a sun well up over one of the airfields. */
function eclipse(): { field: Airfield; time: number; covered: number; sun: number } {
  const places = (airfields as Airfield[]).map((f) => ({ field: f, up: upOf(f) }));
  let best = { field: places[0]!.field, time: 0, covered: 0, sun: 0 };
  const geocentric = (time: number): number => {
    bodyState(HOME, terra, time, centre, velocity);
    bodyState(HOME, luna, time, moon, velocity);
    return apart([-centre[0], -centre[1], -centre[2]], [moon[0] - centre[0], moon[1] - centre[1], moon[2] - centre[2]]);
  };
  const STEP = 6 * HOUR, SPAN = 20 * 365.25 * DAY;
  let a = geocentric(-SPAN - STEP), b = geocentric(-SPAN);
  for (let time = -SPAN + STEP; time < SPAN; time += STEP) {
    const c = geocentric(time);
    const newMoon = b < a && b <= c && b < 2.2 / DEGREES;
    a = b;
    b = c;
    if (!newMoon) continue;
    for (const { field, up } of places) {
      for (let t = time - STEP - 8 * HOUR; t < time - STEP + 8 * HOUR; t += 60) {
        const sky = seen(up, t);
        if (sky.covered < 0.95 || sky.sun < 20) continue;
        // Whole percent first, then nearest to the start; Alder Field before the others.
        const rank = (x: { covered: number; time: number; field: Airfield }): number =>
          Math.floor(x.covered * 100 + 1e-9) * 1e12 + (x.field.name === "Alder Field" ? 1e11 : 0) - Math.abs(x.time);
        const here = { field, time: t, covered: sky.covered, sun: sky.sun };
        if (rank(here) > rank(best)) best = here;
      }
    }
  }
  if (!best.covered) throw new Error("no eclipse");
  // The middle of totality, not its first minute.
  const up = upOf(best.field);
  let first = best.time, last = best.time, deepest = best.time, near = Infinity;
  for (let t = best.time - HOUR; t <= best.time + HOUR; t++) {
    const sky = seen(up, t);
    if (sky.between < near) [near, deepest] = [sky.between, t];
    if (sky.covered >= best.covered) [first, last] = [Math.min(first, t), Math.max(last, t)];
  }
  const sky = seen(up, deepest);
  console.log(`eclipse: ${best.field.name}, ${(100 * sky.covered).toFixed(1)} % at ${deepest} s, sun ${sky.sun.toFixed(0)} deg up, at least ${(100 * best.covered).toFixed(1)} % for ${last - first} s`);
  return { field: best.field, time: deepest, covered: sky.covered, sun: sky.sun };
}

type Weather = Omit<WeatherSettings, "paused"> & { readonly time: number };

/** The weather that the game's world has (airfields.ts), in which its start is fair. */
const USUAL: Weather = { seed: 0, humidity: -0.2, temperature: 0, stability: 0.3, wind: 0.35, speed: 1, time: 0 };
/** Calm and nearly cloudless, for looking at the sky. */
const CLEAR: Weather = { seed: 2839, humidity: -0.8, temperature: 0, stability: 0.3, wind: 0.5, speed: 1, time: 0 };
const STORMY = { humidity: 0.8, temperature: 0, stability: -0.7, wind: 1.3, speed: 1 } as const;

/**
 * The strongest pressure slopes of lows over an airfield in the early afternoon,
 * over seeds and two days of weather; one for each seed.
 */
function storms(f: Airfield, count: number): { seed: number; time: number; slope: number; clock: number }[] {
  const up = upOf(f);
  const clock = atHour(up, 13, 0);
  const settings = { ...STORMY, seed: 0, paused: false };
  const pressure = new Pressure(TERRA, { settings, season: seasonOf(HOME, terra, clock), systems: new Systems(TERRA) });
  const slope = newSlope();
  const found: { seed: number; time: number; slope: number; clock: number }[] = [];
  for (let seed = 1; seed <= 1000; seed++) {
    settings.seed = seed;
    let best = { seed, time: 0, slope: 0, clock };
    for (let time = 0; time <= 48 * HOUR; time += 2 * HOUR) {
      pressure.prepare(settings.wind * time);
      pressure.slope(up, 1, slope);
      const size = Math.hypot(...slope.rise) * slope.storm;
      if (size > best.slope) best = { seed, time, slope: size, clock };
    }
    found.push(best);
  }
  return found.sort((a, b) => b.slope - a.slope).slice(0, count);
}

/**
 * The wind of a storm as it is set, lower than it was searched with so that it can be flown in.
 * The weather map follows the wind times the weather's time, so the time makes up for it.
 */
const WIND = 0.7;

/** Picked from the candidates and looked at in the page. */
const STORMS = [
  { id: "storm-alder", airfield: "Alder Field", pick: 1 },
  { id: "storm-steppe", airfield: "Steppe Airfield", pick: 5 },
  { id: "storm-boreal", airfield: "Boreal Base", pick: 5 },
] as const;

if (process.argv.includes("--candidates")) {
  for (const { airfield } of STORMS) console.log(airfield, JSON.stringify(storms(field(airfield), 8)));
  process.exit(0);
}

/** A day of real length, for skies that the usual short day would rush past. */
const REAL_DAY = DAY;

/** Without `secondsPerDay` the day keeps the length that the relay has. */
const scenario = (id: string, name: string, description: string, airfield: string, time: number, weather: Weather, secondsPerDay?: number) =>
  ({ id, name, description, airfield, clock: { time: Math.round(time), secondsPerDay }, weather });

const scenarios = STORMS.map(({ id, airfield, pick }) => {
  const found = storms(field(airfield), pick + 1)[pick]!;
  return scenario(id, `Storm over ${airfield}`, "A deep low in the early afternoon: strong wind, an overcast sky and passing showers.",
    airfield, found.clock, { ...STORMY, wind: WIND, seed: found.seed, time: Math.round((found.time * STORMY.wind) / WIND) });
});

const found = eclipse();
const share = Math.floor(found.covered * 100);
scenarios.push(scenario("eclipse", `Solar eclipse over ${found.field.name}`,
  `${share === 100 ? "A total eclipse" : `${share} % of the sun covered`}, the sun ${found.sun.toFixed(0)} degrees up. Starts five minutes before the middle of it.`,
  found.field.name, found.time - 300, CLEAR, REAL_DAY));

const alder = field("Alder Field"), home = upOf(alder);
const night = atHour(home, 0, 0);
scenarios.push(
  scenario("dawn-alder", "Dawn at Alder Field", "The sun is about to rise.", alder.name, sunPasses(home, -2, true, night), USUAL, REAL_DAY),
  scenario("dusk-alder", "Dusk at Alder Field", "The sun is setting.", alder.name, sunPasses(home, 2, false, atHour(home, 12, 0)), USUAL, REAL_DAY),
);

const full = fullMoon(home);
console.log(`full moon: ${full.time} s, ${full.moon.toFixed(0)} deg up, ${full.from180.toFixed(1)} deg from full`);
scenarios.push(scenario("full-moon", "Full moon at Alder Field", "Eleven at night under a full moon, with little cloud.", alder.name, full.time, CLEAR));

/** The night of a year on which the sun stands highest, and the day on which it stands lowest, at an airfield. */
function polar(f: Airfield, hour: number, sign: 1 | -1): { time: number; sun: number } {
  const up = upOf(f);
  let best = { time: 0, sun: -Infinity * sign };
  for (let day = 0; day < 366; day++) {
    const time = atHour(up, hour, day * DAY);
    const { sun } = seen(up, time);
    if (sign * sun > sign * best.sun) best = { time, sun };
  }
  return best;
}

const ice = field("Far Ice");
const summer = polar(ice, 0, 1), winter = polar(ice, 12, -1);
if (summer.sun <= 0 || winter.sun >= 0) throw new Error("Far Ice has no polar day or night");
console.log(`Far Ice: midnight sun ${summer.sun.toFixed(1)} deg at ${summer.time} s, polar noon ${winter.sun.toFixed(1)} deg at ${winter.time} s`);
scenarios.push(
  scenario("midnight-sun", "Midnight sun at Far Ice", `Midnight in high summer: the sun stays ${summer.sun.toFixed(1)} degrees up.`, ice.name, summer.time, CLEAR),
  scenario("polar-night", "Polar night at Far Ice", `Noon in midwinter: the sun stays ${(-winter.sun).toFixed(1)} degrees below the horizon.`, ice.name, winter.time, CLEAR),
);

await Bun.write(new URL("../relay/scenarios.json", import.meta.url).pathname, `${JSON.stringify(scenarios, null, 2)}\n`);
console.log(`scenarios.json: ${scenarios.length} scenarios`);
