---
name: broland-parallel-work
description: "Split BROLAND work between several agents, each in its own git worktree, then review, combine and test it. Use when a request has two or more separable parts, or when changes from several branches have to be merged."
---

# Several agents on one engine

## Split

- One worktree and branch for each agent, beside the repository, made from `main`:
  ```sh
  git worktree add -b <name> ../planet-engine-<name> main
  ln -s ../planet-engine/node_modules ../planet-engine-<name>/node_modules
  ```
  The link is untracked. Never add it to a commit.
- Give each agent the files it owns. Where two need the same file, name the function each may change. The usual meeting points are `src/main.ts`, `src/vector/network.ts`, `src/vector/index.ts`, `src/rivers/rivers.wgsl` and `src/terrain/terrain.wgsl`, and for the games `examples/shared/`.
- Decide shared interfaces before starting, and write them into each brief.

## Brief

Say: what the user sees when it is done; the files; what must not change (feature ids, saved worlds, rivers near the start); the limits of 7 ms GPU and 2.5 GB; how to look at the result (`broland-test-in-browser`); that slow frames come from other copies running; no commits, pushes or releases; what to report, with numbers before and after and the paths of pictures.

When `main` moves, tell the agents that are still at work what changed in the files they touch. Do the rebase yourself at the end.

## Review

Read the diff and look at the pictures yourself. Ask for another round when a number has no explanation: the largest remaining error is often a separate fault. Check that every value comes from a cause and is not a clamp over a symptom.

## Combine

1. Commit in each worktree with a Conventional Commit. Each commit must pass `bun run check` on its own.
2. Make one branch from `main` and cherry-pick the parts, the one that changes the most shared code first.
3. Where one part repeats a rule of another (ice and the river mesh, for example), compare them again.
4. Build once and test everything together, also where the parts meet.
5. Release as `broland-release` says, then remove the worktrees and branches, and close the browsers and servers that the agents left open.
