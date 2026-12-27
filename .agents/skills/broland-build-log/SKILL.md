---
name: broland-build-log
description: "Add an entry with pictures to BROLAND's build log: which pictures to keep, what to write under them, and what must not be published. Use when asked to update the build log or gallery, and after a feature that can be seen has been merged."
---

# The build log

`docs/gallery/build-log.md` tells how the engine was built, newest first, with the pictures agents took to check their work. `scripts/build-log.ts` adds to it. Never edit the figures by hand, and never remove old entries.

Add an entry after the work is on `main`, not before: the log says what is there.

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
- `text`: one to three plain sentences on what is new for a visitor. Name faults openly. No praise, no numbers of pull requests.
- `caption`: what the picture shows, only as far as you know it. `context`: what was being tested.
- `session`: the transcript of the agent that took it. The script counts its tokens (without the cache) and tool calls, and quotes what it was asked.

## 4. Add it and look

```sh
mise exec -- bun scripts/build-log.ts /tmp/broland/entry.json
mise exec -- bun run docs /tmp/broland/site
```

A second run with the same title adds pictures to that entry, so do not run the same file twice. Read the quotes under the new pictures: they are the words of the user or of a brief, and will be public. If one is not what the picture was taken for, undo the entry and give that picture `request`: a few words of the right request, where the quote then starts. Look at the page, and at the timeline on its right.

Then land it (`broland-land`). A push of more than about 40 MB fails: commit the pictures in parts, and push after each.
