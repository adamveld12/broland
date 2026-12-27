---
name: broland-measure-performance
description: "Measure BROLAND's GPU and CPU time fairly and compare two builds. Use when a change may cost frame time or memory, when something is reported as slow or laggy, or before a release of a heavy feature."
---

# Measure frame time

Limits: 7 ms of GPU time a frame and 2.5 GB of GPU memory. Aim for 1.5 GB: the space above it is for short peaks, not for a feature to fill.

## GPU

1. One copy of the engine on the machine. Ask the user to close theirs, and stop other agents' pages. With two copies the numbers mean nothing: times double, and the device may be lost.
2. Open the page with the `broland-test-in-browser` helpers.
3. `page("measure()")` follows the frames for 5 seconds and gives the least and the median GPU time, the longest frame, memory and render scale. Check that `hidden` is false.
4. Compare old and new at the same place, time, weather and window size, in the order old, new, old, new. The quality adapts to the load (`src/shell/adaptive.ts`), so keep the render scale with each number.
5. Measure the worst places, not only the changed one: `Storm at sea`, a rainforest at eye level, and a forest seen from a hill.

## CPU

Lag while editing or moving is mostly the CPU. Time the steps with `performance.now()` around the suspect calls in a scratch copy, or run the function alone in Bun with real data: that takes a second and does not depend on the GPU. Find what takes the time before changing anything.

Work that takes longer than about 2 ms is spread over frames or done in a worker. Work spread too thinly shows as lag of its own: 27 ms of work at 2 ms a frame arrives 14 frames late.

## Report

Say what was measured, where, with how many copies running, and the old number beside the new one. Say so when it was not measured.
