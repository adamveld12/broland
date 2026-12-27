/** A `window.broland.sim` of the lab's own: flat ground or waves, steady wind with gusts. East, north, up. */

export const weather = { wind: 3, direction: 305, gust: 0.5, waves: 0.12, paused: false };

export function demo(water: boolean) {
  const { sin, cos, exp, PI } = Math;
  let time = 0;
  return {
    frame: () => ({ point: (...q: number[]) => q, local: (v: number[]) => v }),
    probe: () => ({
      close() {},
      sample: (points: number[][]) => points.map(([east, north, height]) => {
        const speed = weather.wind + weather.gust * (0.54 * sin(time * 1.3) + 0.46 * cos(time * 0.9 + east * 0.07));
        const from = (weather.direction * PI) / 180;
        const phase = east * 0.13 + north * 0.07 - time * 1.25;
        const a = weather.waves;
        return {
          ready: true,
          ground: water ? -30 : 0,
          water: water
            ? {
                height: a * sin(phase),
                rise: -1.25 * a * cos(phase),
                normal: [-0.13 * a * cos(phase), -0.07 * a * cos(phase), 1],
                velocity: [0.25 * a * sin(phase), 0, -1.25 * a * cos(phase)],
              }
            : null,
          airDensity: 1.225 * exp(-height / 9000),
          wind: [-sin(from) * speed, -cos(from) * speed, weather.gust * 0.38 * sin(time * 1.82 + north * 0.01)],
        };
      }),
    }),
    onStep(step: (t: object) => void) {
      let previous = 0;
      let handle = requestAnimationFrame(function tick(now) {
        const dt = previous && !weather.paused ? Math.min(0.1, (now - previous) / 1000) : 0;
        previous = now;
        time += dt;
        handle = requestAnimationFrame(tick);
        step({ dt, paused: weather.paused, jumped: false });
      });
      return () => cancelAnimationFrame(handle);
    },
  };
}
