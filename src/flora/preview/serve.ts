// Usage: bun src/flora/preview/serve.ts [port]
//
// Bundles the page on every load, apart from the engine build.
const page = `<!doctype html><meta charset="utf-8"><title>flora preview</title>
<style>html,body{margin:0;height:100%;overflow:hidden;background:#000}canvas{width:100%;height:100%;display:block}
#labels div{position:absolute;font:11px ui-monospace,monospace;color:#000;text-shadow:0 0 3px #fff;white-space:pre;pointer-events:none}</style>
<canvas></canvas><div id="labels"></div><script type="module" src="/main.js"></script>`;

Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.argv[2] ?? 8801),
  async fetch(request) {
    const headers = { "cache-control": "no-store" };
    const { pathname } = new URL(request.url);
    if (pathname !== "/main.js") {
      return new Response(page, { headers: { ...headers, "content-type": "text/html" } });
    }
    const result = await Bun.build({ entrypoints: [`${import.meta.dir}/main.ts`], throw: false });
    const script = result.success
      ? await result.outputs[0].text()
      : `document.body.textContent = ${JSON.stringify(result.logs.join("\n"))};`;
    return new Response(script, { headers: { ...headers, "content-type": "text/javascript" } });
  },
});
