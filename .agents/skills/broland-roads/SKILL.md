---
name: broland-roads
description: "Lay roads on BROLAND that are really connected: junctions, forks, side tracks and runways made in code or in a world file, and a check that finds roads that only look joined. Use when writing or changing a world script or a .planet file with roads, when making streets or tracks in code, or when ground comes through a road, a wall stands at a fork, or a road has a step."
---

# Roads that are connected

Two roads that touch on the map are not joined. Each road gets its own height, smoothed along its length, and **only roads that share a node share a height there**. Without that node one road may lie 10 m above the other at the same spot. The ground is shaped to fit both, so a wall stands in the road or soil comes through the asphalt.

The editor joins what is drawn by hand. Code that calls `addCurve` must do it itself.

How roads work: `docs/reference/roads.md`. A world script to copy from: `examples/backcountry/world.ts`.

## Lay them

1. Settle the ground first: paint, then rivers and lakes, then roads. A road takes its height from the ground at that moment.
2. Where two roads meet **end to end**, give both the same node id. Make it once with `addNode` and keep it by name. Two nodes at the same place are not one node.
3. Where a road starts, ends or crosses **partway along** another, put its end on the other's centre line and let `joinRoads` split that road.
4. After the last road, join them all in one go:

   ```ts
   // At most 64 changes a call, so until nothing is left to do.
   while (joinRoads(TERRA.radius, vectors, vectors.edits().curves.map((c) => c.curve)).length > 0);
   ```

5. Splitting gives the parts **new ids**. An id kept from `addCurve` may be gone, so look roads up again through `vectors.edits()` afterwards.

Never move a road's height, flatten the ground or paint over the place to hide a bad fork. Join it.

## Choose where they meet

A junction fixes the height of every arm, and the arms run level through it. The road must climb in what is left between two junctions. When that is too short, it gets a step: joining a track 357 m from the next junction, with 50 m to climb, made one of 144 %.

- Join where the main road lies near the natural ground, not on a cutting, a bank or a bridge. No deck comes within 15 m of a junction of three or more roads.
- Leave enough length to the next junction: at least the height between them divided by 0.1 for a paved road and 0.15 for a track, and some more for the level parts.
- Leave at a wide angle, 45° or more. Roads that run side by side near a fork shape the same ground at two heights.
- If the check finds a step, move the junction along the main road. Moving the side road is cheap; the main road's course is not yours to change unless asked.
- Roads that cross always make a junction. There are no overpasses or tunnels, so do not plan one.
- The first metres of a side road are paved like the junction, also on a dirt track.

## Check

Run it on every world file with roads after it is made again, and before a commit that holds one:

```sh
mise exec -- bun .agents/skills/broland-roads/check.ts examples/backcountry/world.planet
```

It reads the file as the game does, and exits with 1 on a fault:

| Fault | What to do |
|---|---|
| roads touch without a junction | `joinRoads` was not called, or not until nothing was left |
| a road ends just short of another | Put its end on the other's centre line, or end it well away if they should not meet |
| arms apart in height | They share a node but were solved apart: make the world again. If it stays, it is a fault of the engine (`broland-find-cause`) |
| a step in a road | Too short a climb between two fixed heights: move the junction |

Then look at each new junction in the page, from the driver's height and from above (`broland-test-in-browser`), and drive through it if a vehicle can. The check knows heights, not looks.

A saved world keeps its old roads. A game whose world changed says how players get the new one.
