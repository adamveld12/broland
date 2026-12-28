// Usage: bun scripts/build-docs.ts [out directory]
//
// Makes a site of the pages in docs/, in the design system. docs/README.md is
// the first page, and its lists of links are the menu. A link that leads
// nowhere, or a page that the menu leaves out, fails the build. The engine
// itself goes to engine/, each version of it that has a tag (v1.2.3) to
// engine/<tag>/, each example in examples/ to examples/<name>/, and each game in
// games/<name>/client/ to games/<name>/. The site is replaced whole each time,
// so all versions are built again from their tags.
//
// DOCS_SOURCE: where links to files outside docs/ lead. DOCS_NOTE: shown at the top.
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { posix } from "node:path";
import { $ } from "bun";
import mermaid from "mermaid";

const [out = "dist-docs"] = process.argv.slice(2);
/** Links to the published site lead to the copy at hand, so that a preview opens its own engine. */
const SITE = "https://broland-docs.surge.sh/";
const REPOSITORY = "https://git.vdhsn.com/adam/planet-engine";
const source = process.env.DOCS_SOURCE ?? `${REPOSITORY}/src/branch/main`;
const note = process.env.DOCS_NOTE;

/** `at` is the time under the heading, on a page that is a log. */
interface Page { file: string; url: string; title: string; html: string; ids: Set<string>; sections: { id: string; text: string; at?: string }[] }

const urlOf = (file: string): string => (file === "README.md" ? "index.html" : file.replace(/\.md$/, ".html"));
const problems: string[] = [];

/** Newest first. The pages write VERSION for the first. */
const versions = (await $`git tag -l "v*" --sort=-v:refname --format=${"%(refname:short) %(creatordate:short)"}`.text()).trim().split("\n")
  .filter(Boolean).map((line) => line.split(" ") as [tag: string, date: string]);
const versionList = `<ul>${versions.map(([tag, date]) => `<li><code>${SITE}engine/${tag}/broland.js</code>, ${date}</li>`).join("")}</ul>`;

mermaid.initialize({ deterministic: true });
/** A diagram as SVG, to fit the column of text. docs.css has its colours. */
async function draw(file: string, code: string, index: number): Promise<string> {
  try {
    return (await mermaid.render(`diagram-${index}`, code, { availableWidth: 760 })).svg;
  } catch (error) {
    problems.push(`${file}: diagram ${index + 1}: ${(error as Error).message}`);
    return "";
  }
}

const pages = new Map<string, Page>();
for (const file of [...new Bun.Glob("**/*.md").scanSync("docs")].sort()) {
  const text = (await Bun.file(`docs/${file}`).text()).replaceAll("engine/VERSION/", versions.length ? `engine/${versions[0][0]}/` : "engine/");
  const diagrams = await Promise.all([...text.matchAll(/^```mermaid\n(.*?)^```$/gms)].map(([, code], i) => draw(file, code, i)));
  const html = Bun.markdown.html(text, { headings: { ids: true } }).replace("<!-- versions -->", versionList)
    .replace(/<pre><code class="language-mermaid">.*?<\/code><\/pre>/gs, () => `<div class="diagram">${diagrams.shift()}</div>`);
  const sections = [...html.matchAll(/<h2 id="([^"]+)">(.*?)<\/h2>(?:\s*<p class="h-label"><time datetime="([^"]+)">)?/g)]
    .map(([, id, text, at]) => ({ id, text: text.replace(/<[^>]+>/g, ""), at }));
  pages.set(file, {
    file, html, sections, url: urlOf(file),
    title: html.match(/<h1[^>]*>(.*?)<\/h1>/)![1].replace(/<[^>]+>/g, ""),
    ids: new Set([...html.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id)),
  });
}
const files = new Set(new Bun.Glob("images/**").scanSync("docs"));

/** What can be opened and played. */
const demos = [{ title: "Planet engine", url: "engine/index.html" }];
const games = ["examples/*/index.html", "games/*/client/index.html"].flatMap((pattern) => [...new Bun.Glob(pattern).scanSync()].sort()).map((file) => posix.dirname(file))
  .map((source) => ({ source, folder: source.replace(/\/client$/, "") }));
for (const { source, folder } of games) {
  const [, title] = (await Bun.file(`${source}/README.md`).text()).match(/^# (.+)/)!;
  demos.push({ title, url: `${folder}/index.html` });
}

/** Where a link of a page leads on the site. */
function resolve(from: string, link: string): string {
  if (link.startsWith(SITE)) {
    const url = link.slice(SITE.length).replace(/\/?$/, "/index.html");
    if (!demos.some((demo) => demo.url === url)) problems.push(`${from}: no page ${link}`);
    return posix.relative(posix.dirname(from), url);
  }
  if (/^[a-z]+:/.test(link)) return link;
  const [path, id] = link.split("#");
  const target = path ? posix.join(posix.dirname(from), path) : from;
  if (target.startsWith("../")) return `${source}/${target.slice(3)}`;
  const page = pages.get(target);
  if (!page && !files.has(target)) problems.push(`${from}: no file ${link}`);
  else if (id && !page?.ids.has(id)) problems.push(`${from}: no heading ${link}`);
  const to = posix.relative(posix.dirname(from), page?.url ?? target);
  return id === undefined ? to : `${path ? to : ""}#${id}`;
}

/** The menu: the first page's sections, with its bold lines and table rows as groups. */
const menu: { title: string; groups: { title: string; files: string[] }[] }[] = [];
for (const line of (await Bun.file("docs/README.md").text()).split("\n")) {
  const section = line.match(/^## ([^:]+)/)?.[1];
  if (section) menu.push({ title: section, groups: [] });
  const groups = menu.at(-1)?.groups;
  const group = line.match(/^\*\*(.+)\*\*$/)?.[1] ?? line.match(/^\| ([^|]+) \| .*\]\(/)?.[1];
  if (group) groups!.push({ title: group, files: [] });
  const linked = [...line.matchAll(/\]\(([^)#]+\.md)\)/g)].map(([, file]) => file).filter((file) => pages.has(file));
  if (!linked.length || !groups) continue;
  if (!groups.length) groups.push({ title: "", files: [] });
  groups.at(-1)!.files.push(...linked);
}
const listed = new Set(menu.flatMap(({ groups }) => groups.flatMap((g) => g.files)));
for (const file of pages.keys()) if (file !== "README.md" && !listed.has(file)) problems.push(`docs/README.md does not list ${file}`);

/** The sections of a log by day, in the order of the page. */
function timeline({ sections }: Page): string {
  const days = Map.groupBy(sections.filter(({ at }) => at), ({ at }) => at!.slice(0, 10));
  const list = [...days].map(([day, entries]) =>
    `<h3>${new Date(`${day}T12:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</h3><ol>${entries.map(({ id, text, at }) =>
      `<li><a href="#${id}"><time datetime="${at}">${at!.slice(11, 16)}</time>${text}</a></li>`).join("")}</ol>`).join("");
  return `<aside class="timeline"><h2 class="h-label">Timeline</h2>${list}</aside>`;
}

function render(page: Page): string {
  const root = posix.relative(posix.dirname(page.file), ".") || ".";
  const home = page.file === "README.md";
  const body = page.html
    .replace(/(href|src)="([^"]+)"/g, (_, name, link) => `${name}="${resolve(page.file, link)}"`)
    .replaceAll("<pre>", '<div class="code"><button class="h-button" type="button">Copy</button><pre>')
    .replaceAll("</pre>", "</pre></div>")
    .replaceAll("<img ", '<img loading="lazy" ')
    .replaceAll("<table>", '<div class="wide"><table class="h-table">')
    .replaceAll("</table>", "</table></div>");
  const item = (file: string): string =>
    `<li><a href="${root}/${pages.get(file)!.url}"${file === page.file ? ' aria-current="page"' : ""}>${pages.get(file)!.title}</a></li>`;
  const play = `<section><h2 class="h-label">Open it</h2><ul>${demos.map(({ title, url }) => `<li><a href="${root}/${url}">${title}</a></li>`).join("")}</ul></section>`;
  const nav = play + menu.map(({ title, groups }) => `<section><h2 class="h-label">${title}</h2>${groups.map((g) =>
    `${g.title && `<h3>${g.title}</h3>`}<ul>${g.files.map(item).join("")}</ul>`).join("")}</section>`).join("");
  const log = page.sections.some(({ at }) => at);
  const toc = log ? timeline(page) : !home && page.sections.length > 1
    ? `<aside><h2 class="h-label">On this page</h2><ul>${page.sections.map(({ id, text }) => `<li><a href="#${id}">${text}</a></li>`).join("")}</ul></aside>` : "";
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${home ? page.title : `${page.title} · BROLAND`}</title>
<link rel="stylesheet" href="${root}/hermes.css">
<link rel="stylesheet" href="${root}/docs.css">
<body class="h-ui${home ? " home" : ""}${log ? " log" : ""}">
<header>
<a class="h-label" href="${root}/index.html"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 17 12 4l9 13-9-5Z"/></svg>BROLAND / Documentation</a>
${note ? `<span class="h-label" data-status="standby">${note}</span>` : ""}
<a class="h-label" href="${REPOSITORY}">Source</a>
</header>
<div class="columns">
<details class="h-card menu" open><summary>Contents</summary><nav>${nav}</nav></details>
<main>${body}</main>
${toc}
</div>
<script>if (innerWidth < 900) document.querySelector(".menu").open = false; else document.querySelector("[aria-current]")?.scrollIntoView({ block: "center" });
for (const button of document.querySelectorAll(".code button")) button.onclick = async () => {
  await navigator.clipboard.writeText(button.nextElementSibling.textContent);
  button.textContent = "Copied";
  setTimeout(() => (button.textContent = "Copy"), 1500);
};
const marks = new Map([...document.querySelectorAll(".timeline a")].map((a) => [document.getElementById(a.hash.slice(1)), a]));
if (marks.size) {
  let shown;
  const mark = () => {
    const above = [...marks].filter(([heading]) => heading.getBoundingClientRect().top < innerHeight / 3);
    const a = (above.at(-1) ?? [...marks][0])[1];
    if (a === shown) return;
    shown?.removeAttribute("aria-current");
    (shown = a).setAttribute("aria-current", "true");
    // Scrolls the timeline alone, never the page.
    const list = a.closest("aside"), middle = a.getBoundingClientRect().top - list.getBoundingClientRect().top;
    list.scrollTop += middle - list.clientHeight / 2;
  };
  addEventListener("scroll", mark, { passive: true });
  mark();
}</script>
</body>
</html>
`;
}

const rendered = [...pages.values()].map((page) => [page.url, render(page)] as const);
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
await rm(out, { recursive: true, force: true });
for (const [url, html] of rendered) await Bun.write(`${out}/${url}`, html);
await cp("docs/images", `${out}/images`, { recursive: true });
for (const file of ["hermes.css", "DMMono-Regular.woff2", "OFL.txt"]) await Bun.write(`${out}/${file}`, Bun.file(`public/${file}`));
await Bun.write(`${out}/docs.css`, Bun.file("scripts/docs.css"));
await $`bun scripts/build.ts ${out}/engine`.quiet();
for (const [tag] of versions) {
  const source = await mkdtemp(posix.join(tmpdir(), "broland-"));
  await $`git archive ${tag} | tar -x -C ${source}`;
  await $`bun scripts/build.ts ${posix.resolve(out, "engine", tag)}`.cwd(source).quiet();
  await rm(source, { recursive: true });
}
// Surge then lets pages on other sites load the engine.
await Bun.write(`${out}/CORS`, "*");
for (const { folder } of games) await $`bun scripts/build-example.ts ${posix.basename(folder)} ${out}/${folder}`.quiet();
console.log(`${rendered.length} pages, the engine, ${versions.length} versions of it and ${games.length} games in ${out}`);
