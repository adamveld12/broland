# Lunar eclipse

The full Luna passes through Terra's shadow and turns copper. It stays wholly inside the shadow for an hour and 43 minutes.

![A copper-red full moon on a black sky.](../images/gallery-lunar-eclipse-totality.webp)
*Clock 173,662,204 s, the middle of totality. Taken with the field of view narrowed to 5°, which the interface cannot do.*

## When

The spot is 34.41° S, 166.12° W. Directions are clockwise from north. "In the shadow" is the share of Luna's disc inside Terra's umbra: the umbra is the cone behind a ball 1.5 % wider than Terra, for its air, narrowed by the Sun's radius as seen from 1 AU. The penumbra is the same cone widened by that radius.

| What | Clock, s | Day | Time of day | Luna's height | Direction | In the shadow |
| --- | --- | --- | --- | --- | --- | --- |
| Penumbra begins | 173,650,839 | 184 | 21:13 | 38.3° | 57° (ENE) | 0 % |
| First contact | 173,655,120 | 184 | 22:24 | 48.7° | 37° (NE) | 0 % |
| Partial, pictured | 173,657,704 | 184 | 23:07 | 52.9° | 22° (NNE) | 65 % |
| Totality begins | 173,659,101 | 184 | 23:30 | 54.2° | 12° (NNE) | 100 % |
| Middle | 173,662,204 | 185 | 00:22 | 54.4° | 351° (N) | 100 % |
| Totality ends | 173,665,309 | 185 | 01:13 | 50.7° | 331° (NNW) | 100 % |
| Last contact | 173,669,289 | 185 | 02:19 | 42.0° | 311° (NW) | 0 % |
| Penumbra ends | 173,673,570 | 185 | 03:31 | 29.8° | 295° (WNW) | 0 % |

Luna is 0.50° across. **Go to** sets 173,662,200 s, four seconds before the middle.

## See it yourself

1. Choose **Lunar eclipse** in the [Go to](../reference/interface.md#go-to) menu on Terra. It sets the clock and puts the camera 14 km above the spot, looking at Luna.
2. Press **P** to pause.
3. For another moment, open **Edit world (V)**, then **Sky**, and move **Time of day**, which moves in whole minutes. Over midnight, check **Season** too. For the exact second, set a time just before it, run at 1× and press **P** when `broland.sim.time` in the console reaches it.
4. Drag to keep Luna in view, or use the `look` function on [Solar eclipse](solar-eclipse.md#see-it-yourself): `look(351, 54, 14000)` for the middle.

## Pictures

![A black starry sky with a very small red dot in the middle.](../images/gallery-lunar-eclipse-wide.webp)
*Clock 173,662,200 s: the view on arrival. Luna is half a degree wide, so it is small.*

![A grey full moon with a copper edge at the lower right.](../images/gallery-lunar-eclipse-before.webp)
*Clock 173,655,000 s, two minutes before first contact. Field of view 5°.*

![A moon that is mostly copper, with a dark grey cap at the upper left.](../images/gallery-lunar-eclipse-partial.webp)
*Clock 173,657,704 s, 65 % in the umbra. Field of view 5°.*

## What is simplified

- The copper colour is drawn wherever more than 85 % of the Sun is hidden. It therefore appears before first contact and covers more of Luna than the umbra does.
- The colour is chosen, not computed from the air, and is far brighter than true, as an eye adapted to the dark would see it (`src/bodies/balls.ts`).
