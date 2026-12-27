// Usage: bun scripts/render-maps.ts [out directory]
//
// Renders global maps of Terra into docs/images/map-*.webp and writes their
// statistics to docs/images/map-stats.json. scripts/maps/page.ts does the work in
// a headless Chrome with WebGPU, with the engine's own code; set CHROME to its path
// if it is not in the usual place on a Mac.
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const out = process.argv[2] ?? "docs/images";
const chrome = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const built = await Bun.build({ entrypoints: [join(import.meta.dir, "maps/page.ts")] });
if (!built.success) throw new AggregateError(built.logs, "bundling failed");
const script = await built.outputs[0].text();

await mkdir(out, { recursive: true });
const done = Promise.withResolvers<void>();
const server = Bun.serve({
  port: 0,
  maxRequestBodySize: 64 * 1024 * 1024,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/") return new Response('<!doctype html><canvas></canvas><script type="module" src="page.js"></script>', { headers: { "content-type": "text/html" } });
    if (pathname === "/page.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
    if (pathname.startsWith("/file/")) {
      const name = pathname.slice("/file/".length);
      if (!/^[\w-]+\.(webp|json)$/.test(name)) return new Response("bad name", { status: 400 });
      await Bun.write(join(out, name), await request.arrayBuffer());
      console.log("wrote", join(out, name));
    } else if (pathname === "/log") console.log(await request.text());
    else if (pathname === "/done") done.resolve();
    else if (pathname === "/failed") done.reject(new Error(await request.text()));
    else return new Response("not found", { status: 404 });
    return new Response("ok");
  },
});

const profile = await mkdtemp(join(tmpdir(), "render-maps-"));
const browser = Bun.spawn(
  [chrome, "--headless=new", "--enable-unsafe-webgpu", "--use-angle=metal", "--disable-gpu-watchdog", "--no-first-run", `--user-data-dir=${profile}`, server.url.href],
  { stdout: "ignore", stderr: "ignore" },
);
void browser.exited.then((code) => done.reject(new Error(`Chrome left with ${code}`)));
try {
  await done.promise;
} finally {
  browser.kill();
  await browser.exited;
  server.stop(true);
  await rm(profile, { recursive: true, force: true });
}
