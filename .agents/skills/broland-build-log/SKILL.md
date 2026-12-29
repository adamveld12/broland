---
name: broland-build-log
description: "Add an entry with pictures to BROLAND's build log: which pictures to keep, what to write under them, and what must not be published. Use when asked to update the build log or gallery, and after a feature that can be seen has been merged."
---

# The build log

`docs/gallery/build-log.md` tells how the engine was built, newest first, with the pictures agents took to check their work. `scripts/build-log.ts` adds to it. Never edit the figures by hand, and never remove old entries.

Add an entry after the work is on `main`: the log says what is there. If the user asks for it earlier, begin its text with "In development:".

## 1. What happened

Start from the newest entry's time: `git log origin/main --since=<time>` and the merged pull requests. One entry for each thing a visitor could notice, two or three a day at most. Small fixes and work on tools share one entry, or have none.

## 2. The pictures

Use the pictures that agents took while they worked. Take new ones only if the user asks for it. Where to look:

- the folders named in the reports of subagents, and `/tmp/broland`
- the other sessions that worked on the engine: ask them for folders, times and what was tested

Look at each one in full size. Keep those that show something: the feature, a fault worth telling, a fine view. At most three of one view. Leave out what is black, half loaded or blown out, grids of several pictures, and plots.

**Private.** The site is public. Leave out every picture with another page, a terminal, a chat or a desktop in it, and everything about employers, private hosts and other projects. The script stops at words set with `git config --local --add broland.private <word>`, and leaves out requests that hold one. It cannot read pictures: that is up to you. Never write those words into the repository.

## 3. The entry

Write it to a file outside the repository:

```json
{
  "title": "Mars",
  "at": "2026-12-26T23:43",
  "text": "Canyons, volcanoes, dunes and ice caps, in dusty air, with a blue sunset.",
  "pictures": [{
    "file": "/tmp/broland/canyon.png",
    "alt": "Layered cliffs above a rocky plain under a brown sky.",
    "caption": "The floor of a canyon.",
    "context": "Mars test",
    "session": "/path/to/the/transcript/Mars.jsonl"
  }]
}
```

- `at` is when it reached `main`, in local time. The time of a picture is that of its file; give `taken` if it was copied.
- `text`: the write-up, in Markdown (see below). Name faults openly. No praise, no numbers of pull requests.
- `caption`: what the picture shows, only as far as you know it. `context`: what was being tested.
- `session`: the transcript of the agent that took it. The script counts its tokens (without the cache) and tool calls, and quotes what it was asked.

### The write-up

A reader should learn what is new and how it was done. Use plain words, and a paragraph for each of these that applies:

1. **What is new** for a visitor or for a game, in one to three sentences. It comes first.
2. **How it works:** the techniques used, by name, and why they were picked over the obvious way. Name the paper or kit, and where the engine differs from it. Say in a few words what a term means.
3. **Performance:** every change that makes it cheaper or dearer: time per frame or step, data sent to the GPU, memory, number of lookups or draws. For measured numbers give a table with old and new side by side, and say what was measured it on: the scene, its size, and the limit it is held against. Small fixes and work on tools need no table.
4. **Faults** met on the way, what caused them, and what mended them.
5. **What is left:** limits, and what was not checked.

Take numbers only from measurements that were made (`broland-measure-performance`, the reports of subagents, commit messages). Never estimate one, and never measure anew just for the log. A gain that was not timed is called "not timed". A small feature may need only the first two paragraphs: do not pad.

A table goes in `text` as Markdown, with a blank line before and after it:

```json
"text": "What is new.\n\nHow it works.\n\n| | Before | Now |\n|---|---|---|\n| Sent for one square | 161 KB | 7 KB |\n\nWhat that was measured on."
```

## 4. Add it and look

```sh
mise exec -- bun scripts/build-log.ts /tmp/broland/entry.json
mise exec -- bun run docs /tmp/broland/site
```

A second run with the same title adds pictures to that entry, so do not run the same file twice. Read the quotes under the new pictures: they are the words of the user or of a brief, and will be public. If one is not what the picture was taken for, undo the entry and give that picture `request`: a few words of the right request, where the quote then starts. Look at the page, and at the timeline on its right.

Then land it (`broland-land`). A push of more than about 40 MB fails: commit the pictures in parts, and push after each.
