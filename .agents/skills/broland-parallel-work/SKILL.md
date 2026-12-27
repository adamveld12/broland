---
name: broland-parallel-work
description: "Split BROLAND work between several agents, each in its own git worktree, then review, combine and test it. Use when a request has two or more separable parts, or when changes from several branches have to be merged."
---

# Several agents on one engine

## Split

- Look at the open pull requests first. If one touches the same files, talk to its session (or the user) before starting.
- One worktree and branch for each agent, beside the repository, made from `origin/main` (the local `main` is often behind):
  ```sh
  git fetch origin
  git worktree add -b <name> ../planet-engine-<name> origin/main
  ln -s ../planet-engine/node_modules ../planet-engine-<name>/node_modules
  ```
  The link is untracked. Never add it to a commit.
- Give each agent the files it owns. Where two need the same file, name the function each may change. The usual meeting points are `src/main.ts`, `src/vector/network.ts`, `src/vector/index.ts`, `src/rivers/rivers.wgsl` and `src/terrain/terrain.wgsl`, and for the games `examples/shared/`.
- `src/main.ts`, `src/globe.ts` and `src/sim/index.ts` have one owner at a time. The other agents report the lines they need there, and the owner puts them in.
- Decide shared interfaces before starting, and write them into each brief.
- Start all agents that do not wait for each other in one go.

## Brief

Subagents may see neither this file nor `AGENTS.md`, so the brief carries the rules. Start each one with this, filled in:

```text
Worktree: <path>, branch <name>. Change only: <files>. No commits, pushes or releases.
Read first: AGENTS.md and .agents/skills/<the ones that fit>/SKILL.md in the worktree.
Tools: the read, grep, glob, edit and write tools. cat, head, tail, grep, sed -i, find and echo > are blocked in the shell.
Time: <20> minutes. Then stop and report what you have and what is missing.
Checks: `mise exec -- bun run check`, then one look before and one after at <place>. No further rounds of pictures or timings unless the picture is wrong.
Browser: only page.js of broland-test-in-browser (openAt, page, shoot, shut). No tools of your own. Shut it before you report.
Waiting: call wait only for a job you started and that ends by itself. Nobody answers unless you asked something. A server never ends.
Every loop and every probe in the page has a time limit.
Limits: 7 ms of GPU time a frame, 2.5 GB of GPU memory. Slow frames can come from other copies running.
```

Then say: what the user sees when it is done; what must not change (feature ids, saved worlds, rivers near the start); where the work differs from a paper or kit, if it may; what to report, with the paths of pictures.

If an agent needs a second round of work, start a new one with the report of the first. An agent that is given task after task reads its whole past with every step.

When `main` moves, tell the agents that are still at work what changed in the files they touch. Do the rebase yourself at the end.

## Review

Read the diff and look at the pictures yourself. Ask for another round when a number has no explanation: the largest remaining error is often a separate fault. Check that every value comes from a cause and is not a clamp over a symptom.

## Combine

1. Commit in each worktree with a Conventional Commit. Each commit must pass `bun run check` on its own.
2. Make one branch from `main` and cherry-pick the parts, the one that changes the most shared code first.
3. Where one part repeats a rule of another (ice and the river mesh, for example), compare them again.
4. Build once and test everything together, also where the parts meet.
5. Land it as `broland-land` says, then remove the worktrees and branches, and close the browsers and servers that the agents left open.
