// Usage: bun scripts/build-log.ts <entry.json>
//
// Adds an entry with its pictures to docs/gallery/build-log.md, at its place in
// time. If an entry of that name is there, the pictures are added to it. The
// file is an Entry, as below; .agents/skills/broland-build-log says how to fill it.
//
// What must not be published is in the git settings of the checkout, and never in
// the repository: git config --local --add broland.private <word or pattern>
import { stat } from "node:fs/promises";
import { basename } from "node:path";
import { $ } from "bun";

interface Picture {
  readonly file: string;
  /** What is seen, and one line on what it shows. */
  readonly alt: string;
  readonly caption: string;
  /** What was being tested, in a few words. */
  readonly context: string;
  /** Local time, as 2026-12-27T13:05; the file's own if left out. */
  readonly taken?: string;
  /** The transcript of the agent that took it. Of a main agent, only the request under way then counts. */
  readonly session: string;
  /** Words of the request it was taken for, where the quote then starts. For when the last message before it was about something else, or a brief starts with its setup. */
  readonly request?: string;
}

interface Entry {
  readonly title: string;
  /** Local time, as 2026-12-27T13:05. */
  readonly at: string;
  readonly text: string;
  readonly pictures: readonly Picture[];
}

interface Turn { at: number; request?: string; tokens: number; tools: number }

const PAGE = "docs/gallery/build-log.md";
const IMAGES = "docs/images/log";
/** Longest quote of a request, in characters. */
const QUOTE = 320;

const stop = (message: string): never => {
  console.error(`build-log: ${message}`);
  process.exit(1);
};
const words = (await $`git config --get-all broland.private`.nothrow().text()).trim().split("\n").filter(Boolean);
if (!words.length) stop("nothing is set as private: git config --local --add broland.private <word>");
const secret = new RegExp(`${words.join("|")}|gh[opsu]_\\w{8}|\\bsk-\\w{8}|AKIA\\w{12}|BEGIN [A-Z ]*KEY|password|[\\w.]+@[\\w-]+\\.\\w{2,}|\\b\\d{1,3}(\\.\\d{1,3}){3}\\b`, "i");

const entry: Entry = await Bun.file(process.argv[2] ?? stop("which file?")).json();
const local = (time: Date): string => new Date(time.getTime() - time.getTimezoneOffset() * 60_000).toISOString();

async function turnsOf(session: string): Promise<Turn[]> {
  const turns: Turn[] = [];
  for (const line of (await Bun.file(session).text()).split("\n")) {
    if (!line.includes('"type":"message"')) continue;
    const { message, timestamp } = JSON.parse(line);
    const parts: { type: string; text?: string }[] = typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content ?? [];
    const at = Date.parse(timestamp);
    if (message.role === "user") {
      const text = parts.map((part) => part.text ?? "").join("\n").trim();
      // Notices of the harness and of other agents are no requests.
      if (text && !/^(<|#+ Session update|\[Wait)/.test(text)) turns.push({ at, request: text, tokens: 0, tools: 0 });
    } else if (message.role === "assistant" && turns.length) {
      const { input = 0, cacheWrite = 0, output = 0 } = message.usage ?? {}, turn = turns.at(-1)!;
      turn.tokens += input + cacheWrite + output;
      turn.tools += parts.filter((part) => part.type === "toolCall").length;
    }
  }
  return turns;
}

/** What the agent was asked, without headings and marks, and cut to a quote. Empty if it has something private. */
function quote(request: string, main: boolean): string {
  let text = request.replace(/^Complete assignment thoroughly:\s*/, "");
  if (!main) text = text.slice(Math.max(0, text.search(/# (Changes?|Steps|Target)\b/)));
  text = text.replace(/^# (Changes?|Steps|Target)\b[^\n]*/, "").replace(/<[^>]{1,200}>/g, " ").replace(/\/Users\/\w+/g, "~").replace(/[#*`>]+/g, "").replace(/\s+/g, " ").trim();
  if (secret.test(text)) return "";
  return text.length > QUOTE ? `${text.slice(0, QUOTE).replace(/ \S*$/, "")} …` : text;
}

const amount = (n: number): string => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1000)}k`);

async function figure({ file, alt, caption, context, taken, session, request = "" }: Picture): Promise<{ taken: string; html: string }> {
  const at = taken ?? local((await stat(file)).mtime).slice(0, 16);
  // The main agent's transcript is named by its time, a subagent's by its name.
  const main = /^\d{4}-/.test(basename(session));
  const turns = await turnsOf(session), until = Date.parse(at) + 60_000;
  const first = main ? turns.findLastIndex((turn) => turn.at <= until && turn.request!.includes(request)) : 0;
  if (!turns[first]?.request!.includes(request)) stop(`${session} has no such request before ${at}: ${request}`);
  const counted = turns.slice(first).filter((turn) => !main || (request ? turn.at <= until : turn === turns[first]));
  const sum = (key: "tokens" | "tools"): number => counted.reduce((total, turn) => total + turn[key], 0);
  const asked = quote(counted[0].request!.slice(counted[0].request!.indexOf(request)), main || !!request);
  const line = `${context} · ${main ? "main agent" : basename(session, ".jsonl")} · ${amount(sum("tokens"))} tokens · ${sum("tools")} tool calls`;

  const name = `${at.slice(8, 10)}-${at.slice(11, 16).replace(":", "")}-${Bun.hash(await Bun.file(file).arrayBuffer()).toString(36).slice(0, 6)}.webp`;
  await $`cwebp -quiet -metadata none -q 80 ${file} -o ${IMAGES}/${name}`;
  await $`cwebp -quiet -metadata none -q 65 -resize 640 0 ${file} -o ${IMAGES}/small/${name}`;
  const size = new DataView(await Bun.file(`${IMAGES}/small/${name}`).slice(0, 30).arrayBuffer());
  const height = size.getUint16(28, true) & 0x3fff;
  const day = new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
  const html = `<figure><a href="../images/log/${name}"><img src="../images/log/small/${name}" width="640" height="${height}" alt="${Bun.escapeHTML(alt)}"></a><figcaption>${Bun.escapeHTML(caption)}<details><summary>${Bun.escapeHTML(line)}</summary>${day}, ${at.slice(11, 16)}.${asked && ` Asked: “${Bun.escapeHTML(asked)}”`}</details></figcaption></figure>`;
  return { taken: at, html };
}

// All of it before the first picture is written.
for (const text of [entry.title, entry.text, ...entry.pictures.flatMap(({ alt, caption, context, session }) => [alt, caption, context, basename(session)])]) {
  if (secret.test(text)) stop(`private: ${text}`);
}
const figures = (await Promise.all(entry.pictures.map(figure))).sort((a, b) => b.taken.localeCompare(a.taken)).map(({ html }) => html);

const [intro, ...sections] = (await Bun.file(PAGE).text()).split(/^(?=## )/m);
const same = sections.findIndex((section) => section.startsWith(`## ${entry.title}\n`));
if (same >= 0) {
  const section = sections[same];
  sections[same] = section.includes('<div class="gallery">\n')
    ? section.replace('<div class="gallery">\n', (start) => start + figures.map((html) => `${html}\n`).join(""))
    : `${section.trimEnd()}\n\n<div class="gallery">\n${figures.join("\n")}\n</div>\n\n`;
} else {
  const day = new Date(entry.at).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  const gallery = figures.length ? `<div class="gallery">\n${figures.join("\n")}\n</div>\n\n` : "";
  const section = `## ${entry.title}\n\n<p class="h-label"><time datetime="${entry.at}">${day}, ${entry.at.slice(11)}</time></p>\n\n${entry.text}\n\n${gallery}`;
  const older = sections.findIndex((other) => other.match(/datetime="([^"]+)"/)![1] < entry.at);
  sections.splice(older < 0 ? sections.length : older, 0, section);
}
const page = [intro, ...sections].join("");
const count = page.split("<figure>").length - 1;
await Bun.write(PAGE, page.replace(/These are [\d,]+ pictures/, `These are ${count} pictures`));
console.log(`${figures.length} pictures under "${entry.title}", ${count} in all`);
