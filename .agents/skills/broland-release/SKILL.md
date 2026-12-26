---
name: broland-release
description: "Merge a finished BROLAND branch to main with signed commits, push it and make the release build. Use when a reviewed change is ready for main."
---

# Release

Only the main agent releases, and only after the change was looked at in the running page.

1. Rebase the branch onto `main`; never merge `main` into it. In the main checkout, bring the commits over signed:
   ```sh
   git format-patch -q -o /tmp/release main..<branch>
   git am -3 -S /tmp/release/*.patch
   git diff --stat <branch>   # must print nothing
   git log --format='%h %G? %s' -4   # G: signed
   git push origin main
   ```
   If signing fails with "failed to fill whole buffer", 1Password is locked: ask the user to unlock it. Never push unsigned commits.
2. Build from the main checkout. The result is in `dist/`:
   ```sh
   mise exec -- bun run check && mise exec -- bun run build
   ```
   When something in `examples/` or `examples/shared/` changed, build each game that uses it too: `mise exec -- bun run example <name>`.
3. Remove the branch and its worktree.
4. The push publishes the documentation site, with the engine and the games (`.gitea/workflows/docs.yml`). For a version that others can import, tag it: `git tag -s v0.2.0 -m v0.2.0 && git push origin v0.2.0`. Never move a tag: pages rely on it.
5. Report what changed for the user, and what was not checked.

The docs and `.agents/skills` go in the same commit as the change that makes them wrong: search both for the old behaviour ("there are no …").

Saved worlds must still load. New fields are optional, and a missing one means the old behaviour. Do not write migrations unless asked.
