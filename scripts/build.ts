// Usage: bun scripts/build.ts [out directory] [page directory with index.html and style.css]
//
// Script and style names carry a content hash, so a browser that cached an
// earlier version cannot run it against the new page.
import { mkdir, readdir, rm } from "node:fs/promises";

const [out = "dist", page = "public"] = process.argv.slice(2);

async function bundle(entry: string, name: string, define: Record<string, string> = {}): Promise<string> {
  const result = await Bun.build({
    entrypoints: [entry],
    outdir: out,
    minify: true,
    naming: `${name}-[hash].[ext]`,
    define,
  });
  return result.outputs[0].path.split("/").pop()!;
}

await mkdir(out, { recursive: true });
for (const file of await readdir(out)) {
  if (/^(main|plants-worker|flora-worker|vector-worker|style)(-\w+)?\.(js|css)$/.test(file)) await rm(`${out}/${file}`);
}

const worker = await bundle("src/plants/worker.ts", "plants-worker");
const flora = await bundle("src/plants/flora-worker.ts", "flora-worker");
const vectors = await bundle("src/vector/worker.ts", "vector-worker");
const main = await bundle("src/main.ts", "main", {
  PLANTS_WORKER_URL: JSON.stringify(worker),
  VECTOR_WORKER_URL: JSON.stringify(vectors),
  FLORA_WORKER_URL: JSON.stringify(flora),
});
const css = await Bun.file(`${page}/style.css`).text();
const style = `style-${Bun.hash(css).toString(36)}.css`;
await Bun.write(`${out}/${style}`, css);

const html = await Bun.file(`${page}/index.html`).text();
await Bun.write(`${out}/index.html`, html.replace('"main.js"', `"${main}"`).replace('"style.css"', `"${style}"`));
console.log([main, worker, flora, vectors, style].join("\n"));
