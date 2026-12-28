// Usage: bun scripts/screenshot-places.ts [out directory]
//
// Builds the engine, then in a headless Chrome chooses every place of Terra's
// "Go to" menu and saves a picture of each to the out directory (dist-places),
// with results.json saying how each went. It loads at half the pictures' size
// and without screen effects, as a processor may be all there is to draw with.
// Exits with 1 if any had page or GPU
// errors or never finished loading. Set CHROME to its path if it is not in the
// usual place, CHROME_FLAGS for more flags and PLACE_TIMEOUT for the seconds a
// place may take.
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TERRA_PLACES } from "../src/shell/places.ts";

const mac = process.platform === "darwin";
const out = process.argv[2] ?? "dist-places";
const chrome = process.env.CHROME ?? (mac ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "google-chrome");
const timeout = Number(process.env.PLACE_TIMEOUT ?? 120) * 1000;

/** Frames in a row, and milliseconds, the view must stay complete. Few frames, as one may take seconds. */
const QUIET_FRAMES = 5;
const QUIET_MS = 2_000;
/** Pixels of each picture; until one is taken the page draws `LOADING` of them per side. */
const WIDTH = 640;
const HEIGHT = 360;
const LOADING = 0.5;

const root = join(import.meta.dir, "..");
const site = await mkdtemp(join(tmpdir(), "places-site-"));
const profile = await mkdtemp(join(tmpdir(), "places-chrome-"));
const build = Bun.spawnSync([process.execPath, "run", "build", site], { cwd: root, stdout: "inherit", stderr: "inherit" });
if (!build.success) throw new Error("the build failed");
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const server = Bun.serve({
  port: 0,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/favicon.ico") return new Response(null, { status: 204 });
    const file = Bun.file(join(site, pathname === "/" ? "index.html" : pathname));
    return (await file.exists()) ? new Response(file) : new Response("not found", { status: 404 });
  },
});

const browser = Bun.spawn(
  [
    chrome, "--headless=new", "--enable-unsafe-webgpu", "--disable-gpu-watchdog", "--no-first-run",
    "--remote-debugging-port=0", `--user-data-dir=${profile}`,
    ...(mac ? ["--use-angle=metal"] : ["--no-sandbox", "--disable-dev-shm-usage", "--enable-features=Vulkan"]),
    ...(process.env.CHROME_FLAGS?.split(/\s+/).filter(Boolean) ?? []),
    "about:blank",
  ],
  { stdout: "ignore", stderr: Bun.file(join(out, "chrome.log")) },
);

/** What went wrong since the last place was saved. */
const errors: string[] = [];
const replies = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();

/** What Chrome says of an exception. */
interface Thrown {
  text: string;
  exception?: { description?: string };
}

/** A message from Chrome: the answer to a command, or an event with the parameters of its method. */
interface Message {
  id?: number;
  result?: unknown;
  error?: { message: string };
  method?: string;
  params: {
    exceptionDetails: Thrown;
    type: string;
    args: { description?: string; value?: unknown }[];
    entry: { level: string; text: string; url?: string };
  };
}
let socket: WebSocket;
let sent = 0;

/** A Chrome DevTools Protocol command, which fails after `limit` milliseconds. */
function send<T = object>(method: string, params: object = {}, limit = 60_000): Promise<T> {
  const id = ++sent;
  const reply = Promise.withResolvers<T>();
  // Chrome answers with what the method is documented to give.
  replies.set(id, reply as PromiseWithResolvers<unknown>);
  const timer = setTimeout(() => reply.reject(new Error(`${method}: no answer in ${limit / 1000} s`)), limit);
  socket.send(JSON.stringify({ id, method, params }));
  return reply.promise.finally(() => {
    clearTimeout(timer);
    replies.delete(id);
  });
}

async function evaluate<T>(expression: string, limit?: number): Promise<T> {
  const { result, exceptionDetails } = await send<{ result: { value: T }; exceptionDetails?: Thrown }>("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, limit);
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
}

/** The canvas has `scale` pixels for each pixel of the picture, per side. */
async function resize(scale: number): Promise<void> {
  await send("Emulation.setDeviceMetricsOverride", { width: WIDTH, height: HEIGHT, deviceScaleFactor: scale, mobile: false });
}

async function connect(): Promise<void> {
  const portFile = join(profile, "DevToolsActivePort");
  const deadline = Date.now() + 30_000;
  let target: { webSocketDebuggerUrl: string } | undefined;
  while (!target) {
    if (Date.now() > deadline || browser.exitCode !== null) throw new Error(`Chrome did not start: see ${join(out, "chrome.log")}`);
    await Bun.sleep(100);
    // Not there yet, or read while Chrome was writing it.
    const [port, path] = (await readFile(portFile, "utf8").catch(() => "")).split("\n");
    if (!path) continue;
    const targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
    target = targets.find(({ type }) => type === "page");
  }
  socket = new WebSocket(target.webSocketDebuggerUrl);
  const opened = Promise.withResolvers<void>();
  socket.onopen = () => opened.resolve();
  socket.onerror = () => opened.reject(new Error("no connection to Chrome"));
  socket.onclose = () => {
    for (const reply of replies.values()) reply.reject(new Error("Chrome closed the connection"));
  };
  socket.onmessage = ({ data }) => {
    const { id, method, params, result, error } = JSON.parse(String(data)) as Message;
    if (id) {
      if (error) replies.get(id)?.reject(new Error(error.message));
      else replies.get(id)?.resolve(result);
    } else if (method === "Runtime.exceptionThrown") {
      errors.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
    } else if (method === "Runtime.consoleAPICalled" && (params.type === "error" || params.type === "assert")) {
      errors.push(params.args.map((arg) => arg.description ?? String(arg.value)).join(" "));
    } else if (method === "Log.entryAdded" && params.entry.level === "error") {
      errors.push(`${params.entry.text} ${params.entry.url ?? ""}`.trim());
    } else if (method === "Inspector.targetCrashed") {
      errors.push("the page crashed");
    }
  };
  await opened.promise;
  for (const domain of ["Runtime", "Page", "Log", "Inspector"]) await send(`${domain}.enable`);
  await resize(LOADING);
  // GPU errors reach no console in a form that can be told apart, so they are collected on the device.
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `localStorage.setItem("video", JSON.stringify({ adaptive: false, fxaa: false, ssao: false, bloom: false }));
    if (globalThis.GPUAdapter) {
      const request = GPUAdapter.prototype.requestDevice;
      GPUAdapter.prototype.requestDevice = async function (descriptor) {
        const device = await request.call(this, descriptor);
        device.addEventListener("uncapturederror", ({ error }) => console.error("GPU " + error.constructor.name + ": " + error.message));
        device.lost.then((info) => { window.__lost = true; console.error("GPU device lost: " + info.reason + " " + info.message); });
        return device;
      };
    }`,
  });
}

/**
 * Waits until the engine says the view is complete and stays so: every tile,
 * plant, river, road and cloud of it. False, with the reason among the errors,
 * if the engine stops or that does not happen in time.
 */
async function settle(): Promise<boolean> {
  const failure = await evaluate<string>(
    `new Promise((resolve) => {
      const start = performance.now();
      let frames = 0, since = start;
      // Not only on frames, which stop if the page fails.
      const late = setTimeout(() => resolve("still loading after ${timeout / 1000} s"), ${timeout});
      const tick = () => {
        const now = performance.now();
        const fatal = document.querySelector(".fatal p")?.textContent;
        if (fatal) return clearTimeout(late), resolve(fatal);
        const complete = window.broland?.progress === 1 && !document.querySelector("#loading") && !window.__lost;
        if (!complete) frames = 0, since = now;
        else frames++;
        if (frames >= ${QUIET_FRAMES} && now - since >= ${QUIET_MS}) return clearTimeout(late), resolve("");
        if (now - start < ${timeout}) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    })`,
    timeout + 30_000,
  );
  if (failure) errors.push(failure);
  return !failure;
}

/** Presses a key of the page: H hides and shows the panels. */
async function press(key: string): Promise<void> {
  const event = { key: key.toLowerCase(), code: `Key${key}`, windowsVirtualKeyCode: key.charCodeAt(0) };
  await send("Input.dispatchKeyEvent", { type: "keyDown", ...event });
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
}

/** Opens the page and waits for its first view. */
async function load(): Promise<void> {
  await send("Page.navigate", { url: server.url.href });
  if (!(await settle())) throw new Error("the first view did not load");
}

interface Result {
  name: string;
  file: string | null;
  seconds: number;
  errors: string[];
}

const results: Result[] = [];
try {
  await connect();
  let loaded = false;
  for (const [index, [name]] of TERRA_PLACES.entries()) {
    const start = performance.now();
    let file: string | null = `${String(index).padStart(2, "0")}-${name.toLowerCase().replaceAll(" ", "-")}.webp`;
    let settled = false;
    try {
      if (!loaded) await load();
      loaded = true;
      // Chosen as from the menu, whose list the browser draws outside the page.
      await evaluate(`{
        const menu = document.querySelector(".places select");
        menu.value = ${JSON.stringify(name)};
        if (menu.value !== ${JSON.stringify(name)}) throw new Error("not in the Go to menu");
        menu.dispatchEvent(new Event("change", { bubbles: true }));
      }`);
      settled = await settle();
      // Why the camera stayed, such as no storm just now.
      const note = await evaluate<string>(`document.querySelector(".places p:not([hidden])")?.textContent ?? ""`);
      if (note) errors.push(note);
    } catch (error) {
      errors.push(String(error));
    }
    try {
      // Without the panels, which hide much of the view.
      if (settled) await press("H");
      await resize(1);
      await evaluate("new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))", 30_000);
      const { data } = await send<{ data: string }>("Page.captureScreenshot", { format: "webp", quality: 80 });
      await Bun.write(join(out, file), Buffer.from(data, "base64"));
      await resize(LOADING);
      if (settled) await press("H");
    } catch (error) {
      errors.push(`no picture: ${error}`);
      file = null;
    }
    const result = { name, file, seconds: Math.round((performance.now() - start) / 1000), errors: [...new Set(errors.splice(0))] };
    results.push(result);
    await Bun.write(join(out, "results.json"), JSON.stringify(results, null, 2));
    console.log(`${result.errors.length ? "FAIL" : "ok"} ${name} (${result.seconds} s)`);
    for (const error of result.errors) console.log(`  ${error}`);
    // A page that failed may not recover, so the next place gets a fresh one.
    if (result.errors.length) loaded = false;
  }
} finally {
  socket!?.close();
  browser.kill();
  await browser.exited;
  server.stop(true);
  await rm(site, { recursive: true, force: true });
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
process.exit(results.some((result) => result.errors.length) ? 1 : 0);
