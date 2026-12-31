// Usage: bun scripts/build.ts [out directory] [page directory with index.html, broland.js, style.css and the design system]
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
  if (/^(main|plants-worker|flora-worker|vector-worker|towns-worker|style)(-\w+)?\.(js|css)$|^cities-\w+\.bin$/.test(file)) await rm(`${out}/${file}`);
}

const worker = await bundle("src/plants/worker.ts", "plants-worker");
const flora = await bundle("src/plants/flora-worker.ts", "flora-worker");
const vectors = await bundle("src/vector/worker.ts", "vector-worker");
const towns = await bundle("src/towns/worker.ts", "towns-worker");
const census = `cities-${Bun.hash(await Bun.file("src/cities/census.bin").arrayBuffer()).toString(36)}.bin`;
await Bun.write(`${out}/${census}`, Bun.file("src/cities/census.bin"));
const main = await bundle("src/main.ts", "main", {
  PLANTS_WORKER_URL: JSON.stringify(worker),
  VECTOR_WORKER_URL: JSON.stringify(vectors),
  FLORA_WORKER_URL: JSON.stringify(flora),
  TOWNS_WORKER_URL: JSON.stringify(towns),
  CITY_CENSUS_URL: JSON.stringify(census),
});
const css = `${await Bun.file(`${page}/hermes.css`).text()}\n${await Bun.file(`${page}/style.css`).text()}`;
const style = `style-${Bun.hash(css).toString(36)}.css`;
await Bun.write(`${out}/${style}`, css);
// The engine's licence, and that of the ocean code it is partly ported from, which asks to go along.
await Bun.write(`${out}/LICENSE.txt`, `${await Bun.file("LICENSE").text()}\n${"-".repeat(78)}\n\n${(await Bun.file("src/ocean/LICENSE").text()).replace("this directory", "src/ocean")}`);
// The font goes with its licence, as that asks.
for (const file of ["DMMono-Regular.woff2", "OFL.txt"]) await Bun.write(`${out}/${file}`, Bun.file(`${page}/${file}`));

const html = await Bun.file(`${page}/index.html`).text();
await Bun.write(`${out}/index.html`, html.replace('"main.js"', `"${main}"`).replace('"style.css"', `"${style}"`));
const body = html.match(/<body[^>]*>([\s\S]*?)<script/)![1];
const embed = { STYLE: style, BODY: body.replace(/\s*\n\s*/g, ""), MAIN: main };
await Bun.write(`${out}/broland.js`, (await Bun.file(`${page}/broland.js`).text()).replace(/\b(STYLE|BODY|MAIN)\b/g, (name) => JSON.stringify(embed[name as keyof typeof embed])));
console.log([main, worker, flora, vectors, towns, style].join("\n"));
