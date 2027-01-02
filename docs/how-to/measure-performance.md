# Measure performance

Find out what a change costs in GPU time and memory, against the budget of 7 ms of GPU time a frame and 2.5 GB of GPU memory. Aim for 1.5 GB of memory; the rest is for short peaks.

## Read the numbers

1. [Run the build](run-and-build.md) in one tab. Run only one copy at a time: copies share the GPU and spoil each other's times. Close other heavy pages.
2. Keep the tab in front and visible.
3. Wait for the loading screen to go and for **Tiles pending** to reach 0.
4. Press G.

| Row | Read it as |
|---|---|
| GPU | GPU time of a frame, a few frames old. Compare with 7 ms |
| GPU memory | All buffers and textures of the world, in MiB. 2.5 GB is about 2380 MiB |
| Render scale | GPU times compare only at the same scale |
| CPU | JavaScript time of a frame. Tern's browser never frees a command buffer and looks through all of them for each new one, so there it grows with the frames drawn: compare builds in newly opened pages of the same age |
| FPS, 1% low | Smoothness, capped by the display |

What the GPU time leaves out: the editor overlay and uploads made outside passes. It needs `timestamp-query`; otherwise it reads `n/a`.

What GPU memory leaves out: the scene colour and depth, post-processing, and what a game makes itself. It is a lower bound.

The render scale drops only when frames pass 16.6 ms, so within the budget it stays at 100%.

## Compare two builds

1. Build each into its own directory:

   ```sh
   bun scripts/build.ts dist-before
   # switch to your change
   bun scripts/build.ts dist-after
   ```

2. Fix a scene in the first build: go to the place, press P to stop time, set the panel controls, then **Export** in the World tab. The file holds the camera, the clock and the weather.
3. Serve one build, for example `bunx serve dist-before`.
4. Press P, **Import** the file, and close the panel with V.
5. Wait until **Tiles pending** is 0, then watch GPU for some seconds and note its typical value, **GPU memory** and **Render scale**. Note which places you used.
6. Stop the server, close the tab, and repeat steps 3 to 5 with the other build.

Keep these the same for both:

- the window size and the display (the canvas is one pixel per device pixel, up to 1920 wide);
- the render scale;
- the **Save memory** setting;
- power: mains or battery, and the same temperature as far as you can.

Browser storage is kept per address, so two ports have separate autosaves and settings.

## Pick scenes

Measure where your change shows and where the frame is already expensive. The [Go to](../reference/interface.md) menu gives repeatable places: a forest at eye height, the mountains, **Storm at sea**. Then fly up and look from high above.

The debug HUD (backquote key) gives the CPU and GPU time of each stage. Passes overlap on the GPU, so to find what a part really costs, switch it off and compare the whole: **Clouds** and **Light shafts** are switches in the Air tab.

## See also

[The frame](../reference/frame.md): order of passes and quality scaling.
