// Usage: bun scripts/build-example.ts <name> [out directory]
//
// Builds the engine, then the example in examples/<name>, or the game in
// games/<name>/client, beside it: its main.ts, style.css and index.html, whose
// script and style names this fills in, so that the page loads the engine's own
// script and then the game. Its files.json names what is copied as it is:
// {"name in the output": "path in the example"}.
import { readdir, rm } from "node:fs/promises";
import { $ } from "bun";

const [name, out = `dist-examples/${name}`] = process.argv.slice(2);
if (!name) throw new Error("Which example? bun run example <folder in examples/ or games/>");
const source = (await Bun.file(`games/${name}/client/index.html`).exists()) ? `games/${name}/client` : `examples/${name}`;

await $`bun scripts/build.ts ${out}`;
const engine = await Bun.file(`${out}/index.html`).text();
const main = engine.match(/main-\w+\.js/)![0];
const style = engine.match(/style-\w+\.css/)![0];

for (const file of await readdir(out)) if (new RegExp(`^${name}(-\\w+)?\\.(js|css)$`).test(file)) await rm(`${out}/${file}`);
const game = await Bun.build({ entrypoints: [`${source}/main.ts`], outdir: out, minify: true, naming: `${name}-[hash].[ext]` });
const css = await Bun.file(`${source}/style.css`).text();
const gameStyle = `${name}-${Bun.hash(css).toString(36)}.css`;
await Bun.write(`${out}/${gameStyle}`, css);
const files: Record<string, string> = await Bun.file(`${source}/files.json`).json();
for (const [to, from] of Object.entries(files)) await Bun.write(`${out}/${to}`, Bun.file(`${source}/${from}`));

const html = await Bun.file(`${source}/index.html`).text();
await Bun.write(
  `${out}/index.html`,
  html
    .replace('"main.js"', `"${main}"`)
    .replace('"style.css"', `"${style}"`)
    .replace('"game.js"', `"${game.outputs[0].path.split("/").pop()}"`)
    .replace('"game.css"', `"${gameStyle}"`),
);
console.log(`${out} is ready to serve: bunx serve ${out}`);
