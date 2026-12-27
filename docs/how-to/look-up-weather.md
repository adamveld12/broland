# How to look up the weather

Get the weather at a place from `broland.sim`. Paste the code into the browser console. All fields are in the [simulator API](../reference/simulator-api.md); how the weather arises is in [weather](../reference/weather.md).

## Air and wind at a point

Air and wind are taken at the height of the point. `frame.origin` is at sea level, so look up the ground first.

```js
const sim = broland.sim;
const here = sim.frame();
const [below] = await sim.read([here.origin]);
const ground = Math.max(0, below.ground);
// 2 m and 1000 m above the ground.
const samples = await sim.read([here.point(0, 0, ground + 2), here.point(0, 0, ground + 1000)]);
for (const s of samples) {
  const [east, north] = here.local(s.wind);
  const from = (Math.atan2(-east, -north) * 180 / Math.PI + 360) % 360;
  console.log(`${(s.temperature - 273.15).toFixed(1)} °C, humidity ${(s.humidity * 100).toFixed(0)} %, ` +
    `${(s.pressure / 100).toFixed(0)} hPa, ${s.airDensity.toFixed(3)} kg/m³, ` +
    `wind ${Math.hypot(east, north).toFixed(1)} m/s from ${from.toFixed(0)}°`);
}
```

For a place far away use `{ lat, lon, height }`:

```js
const [s] = await broland.sim.read([{ lat: 45, lon: 10, height: 1500 }]);
console.log(s.temperature - 273.15, s.humidity);
```

## Rain, snow and wet ground

```js
const [s] = await broland.sim.read();
console.log(`${s.rain.toFixed(1)} mm/h, snow share ${s.snow.toFixed(2)}`);
console.log(`on the ground: ${(s.surface.snow * 100).toFixed(1)} cm of fresh snow, wetness ${s.surface.wetness.toFixed(2)}`);
```

## Thunder

This logs each flash near the camera and how long its thunder takes to reach the camera. To find a storm, choose Thunderstorm in the list of places.

```js
const sim = broland.sim;
let from = null;
const stop = sim.onStep((step) => {
  from ??= step.weatherTime;
  const at = sim.frame().origin;
  for (const flash of broland.lightning.heard(from, step.weatherTime, at)) {
    console.log(`${flash.ground ? "strike" : "flash"} ${(flash.distance / 1000).toFixed(1)} km away, thunder in ${flash.delay.toFixed(0)} s`);
  }
  from = step.weatherTime;
});
// To end: stop();
```

## Sea state

```js
const sea = broland.sim.sea;
if (sea) {
  console.log(`${sea.significantHeight.toFixed(2)} m significant, ${sea.peakPeriod.toFixed(1)} s`);
  console.log(sea.windSea, sea.swells);
}
```

`sim.sea` is `null` high above the sea. For the height of a wave at a point, see [float a boat](float-a-boat.md).

## What is local and what is the camera's

| Value | Taken at |
|---|---|
| `wind` | The point, with gusts and the lift and shelter of the ground |
| `temperature`, `pressure`, `airDensity` | The point's place and height |
| `humidity` | The point, but the cloud base, cloud cover and rain that shape it are the camera's |
| `ice` | The point |
| `rain`, `snow` | The camera |
| `surface.snow`, `surface.wetness` | The ground under the camera |
| `sim.sea` | The sea around the camera |
| `heard` | Flashes within about 80 km of the camera; distance to your position |

A sample's pressure depends only on height and the settings of the Air tab. The highs and lows that drive the wind are not in it, so it cannot drive an altimeter error or a barometer's forecast. There is no visibility distance and no cloud data.

Weather runs on the planet's time (`step.weatherTime`), which the time buttons speed up.
