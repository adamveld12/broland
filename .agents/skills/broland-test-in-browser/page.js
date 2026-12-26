// Helpers for omp's JavaScript kernel, which provides `browser` and `Bun`.
// Paste into a cell, or: (0, eval)(await Bun.file(".agents/skills/broland-test-in-browser/page.js").text())

globalThis.zz = (ms) => new Promise((r) => setTimeout(r, ms));

/** Serves a build and opens it in a new Tern browser block, with GPU errors collected. */
globalThis.openAt = async (dir, name, port = 8971) => {
  const index = `${dir}/index.html`, html = await Bun.file(index).text();
  const hook = `<script>window.gpuErr=[];const rd=GPUAdapter.prototype.requestDevice;GPUAdapter.prototype.requestDevice=async function(...a){const d=await rd.apply(this,a);d.addEventListener("uncapturederror",e=>gpuErr.push(e.error.message.slice(0,500)));const cm=d.createShaderModule.bind(d);d.createShaderModule=(x)=>{const m=cm(x);m.getCompilationInfo().then(i=>i.messages.filter(q=>q.type==="error").forEach(q=>gpuErr.push((x.label||"")+" "+q.lineNum+": "+q.message)));return m;};return d;};</script>`;
  if (!html.includes("gpuErr")) await Bun.write(index, html.replace("<script", `${hook}<script`));
  globalThis.server?.stop(true);
  globalThis.server = Bun.serve({ port, fetch: (r) => {
    const path = new URL(r.url).pathname;
    return new Response(Bun.file(dir + (path === "/" ? "/index.html" : path)));
  } });
  const request = { op: "open", owner: Number(process.env.TERN_PANE), url: `http://127.0.0.1:${port}/`, show: false, width: 1480, height: 832 };
  globalThis.block = (await Bun.$`tern browser ${JSON.stringify(request)}`.text()).match(/\d{10,}/)[0];
  globalThis.tab = await browser.open({ name, app: "tern", target: block });
  // The page may take a minute to start when other copies are running.
  for (let i = 0; i < 90 && !(await tab.evaluate(`!!document.querySelector(".places select") && !document.querySelector("#loading")`).catch(() => false)); i++) await zz(1000);
  await zz(5000);
};

globalThis.shut = async () => {
  server.stop(true);
  await browser.close({ name: tab.name });
  await Bun.$`tern browser ${JSON.stringify({ op: "close", block: Number(block) })}`.text();
};

/** Goes to a place of the menu, by its exact name. */
globalThis.go = async (place, ms = 5000) => {
  await tab.evaluate(`(() => { const s = document.querySelector(".places select"); s.value = ${JSON.stringify(place)}; s.dispatchEvent(new Event("change")); document.activeElement?.blur(); })()`);
  await zz(ms);
};

/**
 * Takes the camera to a place in degrees, `up` metres above the ground or water,
 * looking `down` degrees below level towards `heading`, clockwise from north.
 * `broland.sim.look(null)` gives it back, which the editor and the keys need.
 */
globalThis.stand = async (lat, lon, up, down = 5, heading = 0, ms = 8000) => {
  const at = (height) => tab.evaluate(`(() => {
    const f = broland.sim.frame({ lat: ${lat}, lon: ${lon} }), h = ${heading} * Math.PI / 180, d = ${down} * Math.PI / 180;
    const forward = f.north.map((n, i) => (n * Math.cos(h) + f.east[i] * Math.sin(h)) * Math.cos(d) - f.up[i] * Math.sin(d));
    broland.sim.look({ position: f.point(0, 0, ${height}), forward });
  })()`);
  // Roads, rivers and painting load around the camera, so the ground is asked for there.
  await at(5000);
  await zz(3000);
  const ground = await tab.evaluate(`broland.sim.read([{ lat: ${lat}, lon: ${lon} }]).then(([s]) => Math.max(s.ground, s.water?.height ?? 0, 0))`);
  await at(ground + up);
  await zz(ms);
};

const press = (label) => tab.evaluate(`[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(label)}).click()`);

/** Moves a slider of the studio's Sky page. */
globalThis.slide = async (label, value) => {
  if (!(await tab.count(".studio.open"))) await press("Edit world (V)");
  await press("Sky");
  await zz(200);
  await tab.evaluate(`(() => { const row = [...document.querySelectorAll(".studio-page:not([hidden]) .h-slider")].find((n) => n.querySelector("label").textContent === ${JSON.stringify(label)}); const s = row.querySelector("input"); s.value = "${value}"; s.dispatchEvent(new Event("input", { bubbles: true })); s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
};

globalThis.temp = (degrees) => slide("Temperature", degrees);
globalThis.wx = async ({ wind, humid, stab }) => {
  if (wind !== undefined) await slide("Wind strength", wind);
  if (humid !== undefined) await slide("Humidity", humid);
  if (stab !== undefined) await slide("Stability", stab);
};

/** Saves the canvas, without the interface. */
globalThis.inside = async (path) => {
  const url = await tab.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => {
    const c = document.querySelector("canvas"), k = document.createElement("canvas");
    k.width = c.width; k.height = c.height;
    k.getContext("2d").drawImage(c, 0, 0);
    done(k.toDataURL("image/png"));
  }))));
  await Bun.write(path, Buffer.from(url.split(",")[1], "base64"));
};

globalThis.gpuErrors = () => tab.evaluate("window.gpuErr.slice(0, 5).join(' || ') || 'none'");
globalThis.lost = async () => (await tab.text("body")).match(/graphics device was lost.{0,120}/i)?.[0] ?? "ok";
