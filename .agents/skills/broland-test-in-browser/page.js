// Opens a build in Tern for omp's JavaScript kernel, which provides `browser` and `Bun`.
// Load it with: (0, eval)(await Bun.file(".agents/skills/broland-test-in-browser/page.js").text())
// What the page itself can do is `broland.test`: docs/reference/test-page.md.

globalThis.zz = (ms) => new Promise((r) => setTimeout(r, ms));

/** All agents on this machine share this many browsers: each runs a whole planet. */
const BROWSERS = 3;
const POOL = "/tmp/broland-browsers";

/** Waits for a free browser place, up to `minutes`. A place whose browser is gone is free. */
const takePlace = async (name, minutes = 20) => {
  await Bun.$`mkdir -p ${POOL}`;
  for (let waited = 0; waited < minutes * 60; waited += 5) {
    const open = await Bun.$`tern ls`.text();
    for (let i = 1; i <= BROWSERS; i++) {
      const place = `${POOL}/${i}`;
      const [block, since] = (await Bun.file(`${place}/holder`).text().catch(() => "")).split(" ");
      if (since && !open.includes(block) && Date.now() - Number(since) > 60_000) await Bun.$`rm -rf ${place}`;
      if ((await Bun.$`mkdir ${place}`.nothrow().quiet()).exitCode === 0) {
        await Bun.write(`${place}/holder`, `opening ${Date.now()} ${name}`);
        return place;
      }
    }
    await zz(5000);
  }
  throw new Error(`all ${BROWSERS} browsers are taken: see ${POOL}/*/holder`);
};

const tern = async (request) => {
  const { ok, error } = JSON.parse(await Bun.$`tern browser ${JSON.stringify(request)} --timeout 20`.nothrow().quiet().text() || '{"error":{"message":"Tern gave no answer"}}');
  if (error) throw new Error(error.message);
  return ok;
};
/** With a short time limit, as a page can freeze: WebKit does after half a minute of GPU errors. */
const ask = async (expression) => (await tern({ op: "eval", block, function: `() => (${expression})` })).value;

/**
 * Serves a build, opens it with `?test` in a new Tern browser block, and waits until it is ready.
 * `query` adds to the address, such as "at=Luna". A full address in place of the folder opens that.
 * Fails with the errors of a page that starts with any.
 * `tab` is omp's handle of it, for the interface: tab.screenshot({ selector }), tab.click(…).
 * Closes the one opened before, and waits while all of the machine's browsers are in use.
 */
globalThis.openAt = async (from, name, query = "") => {
  if (globalThis.place) await shut();
  globalThis.place = await takePlace(name);
  let address = from;
  if (!/^https?:/.test(from)) {
    globalThis.server = Bun.serve({ port: 0, fetch: ({ url }) => {
      const path = new URL(url).pathname;
      return new Response(Bun.file(from + (path === "/" ? "/index.html" : path)));
    } });
    address = `http://127.0.0.1:${server.port}/`;
  }
  const request = { op: "open", owner: Number(process.env.TERN_PANE), url: `${address}?test&${query}`, show: false, width: 1480, height: 832 };
  globalThis.block = Number(JSON.stringify(await tern(request)).match(/\d{10,}/)[0]);
  await Bun.write(`${place}/holder`, `${block} ${Date.now()} ${name}`);
  for (let i = 0; !(await ask("!!window.broland?.test").catch(() => false)); i++) {
    if (i > 60) throw new Error(`the page did not start: ${await ask("document.body.innerText")}`);
    await zz(500);
  }
  await page("ready(120)");
  globalThis.tab = await browser.open({ name, app: "tern", target: String(block) });
};

/** Runs a call of `broland.test` in the page and gives its result: page("go('Desert')"). */
globalThis.page = async (call) => {
  // Polled, as a browser may give up on one long call.
  await ask(`void (async () => broland.test.${call})().then((value) => ({ value }), ({ message }) => ({ error: message })).then((result) => (window.testRun = JSON.stringify(result)), (window.testRun = ""))`);
  for (let i = 0; i < 1200; i++) {
    const text = await ask("window.testRun");
    if (text) {
      const { value, error } = JSON.parse(text);
      if (error) throw new Error(error);
      return value;
    }
    await zz(250);
  }
  throw new Error(`no answer after 5 minutes: ${call}`);
};

/** Saves the picture without the interface, and gives where and when it was taken. */
globalThis.shoot = async (path) => {
  const url = await page("picture()");
  await Bun.write(path, Buffer.from(url.split(",")[1], "base64"));
  return page("state");
};

/** Closes the page, also one that is gone already, and frees its place. */
globalThis.shut = async () => {
  globalThis.server?.stop(true);
  globalThis.server = null;
  if (globalThis.tab) await browser.close({ name: tab.name }).catch(() => {});
  if (globalThis.block) await tern({ op: "close", block }).catch(() => {});
  await Bun.$`rm -rf ${place}`;
  globalThis.place = globalThis.tab = globalThis.block = null;
};
