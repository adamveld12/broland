# Planet engine

## How to work here

- Use the `gt` CLI for operations related to `git.vdhsn.com`.
- A question, "explain", "review" or "let's talk" gets an answer from reading. Write no code and no scripts until the user says go. Answer first, look deeper after.
- Before starting: `git fetch`, and look at the open pull requests. Other sessions often work on the engine at the same time. If one touches the same files, sort it out first; else open a draft pull request early, so that they see yours.
- Work in a worktree made from `origin/main`. Never switch branches or rebase in the main checkout.
- `.agents/skills/` has a skill for most work: testing in the browser, splitting work between agents, landing a branch, shaders, performance, example games, simulators, the interface. Read the one that fits before starting, and name it in the brief of every subagent.
- Read with the read tool, search with grep and glob, change with edit and write. `cat`, `head`, `tail`, `grep`, `sed -i`, `find` and `echo >` are blocked in the shell.
- Limits: 7 ms of GPU time a frame. 1.5 GB of GPU memory is the aim and 2.5 GB the most. A few KB sent to the GPU a frame, as WebKit is slow to free uploads.
- `mise exec -- bun run check` before every commit. It reads no shaders, so look at the page after a change that can be seen: once before and once after, at one place. More only if the picture is wrong or the user asks.
- A black screen, NaN or leak: make it happen first, find where the bad value starts, and mend it there. A guard further on is not a fix, and a test that could not have failed proves nothing.
- Follow a paper or a kit as it is, and say where you differ. Anything that helps the player is off until the user asks for it.
- Before starting agents, list what they will change in one short message. When one returns, say in a line what is merged, live, running and next.
- Merge or push to `main` only when the user says so. Otherwise open a pull request.
- The repository and its site are public: nothing about employers, private hosts or other projects.

## User interface

Hermes UI is the design system. All interface is built from it.

- `public/hermes.css` and the DM Mono font are exact copies of the design system. Never edit them here: change the design system, then copy it again.
- `public/style.css` only says where things go. Colours, type, borders and control styles come from `hermes.css`, through its variables (`--ink`, `--muted`, `--line`, `--panel`, `--signal`) and classes.
- Which component to use when: `.agents/skills/hermes-ui/SKILL.md`.
- Build with `card`, `fold`, `button` and `press` from `src/shell/dom.ts`, and with the rows of `src/studio/controls.ts` (text, number, slider, colour, switch, choice, select). They give the design system's markup. Add a missing control there, not in the place that needs it.
- One main action per card is `primary`; a button that stays down shows `primary` while it is on (`press`).
- Text on a card: `h-label` for names, DM Mono for values, plain `p` for explanations.
- Anything positioned must land on whole pixels, or its text blurs.
