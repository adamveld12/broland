---
name: broland-land
description: "Bring a finished BROLAND branch to a pull request or to main with one script, and publish a version. Use when a reviewed change is ready, when an open pull request needs an update or a rebase, or when a version is to be tagged."
---

# Land a branch

Only the main agent lands, and only after the change was looked at in the running page.

```sh
scripts/land.sh "feat(sky): a title" "What changes for the user, and what was not checked."
```

Run it in the worktree of the branch. It rebases onto `origin/main`, stops on conflicts, unsigned commits, a failed type check or files that are not committed, and then opens the pull request or updates the one it opened before. Never push by hand after a stopped run: fix what it says and run it again.

- `scripts/land.sh --main` goes straight to `main`. Use it only when the user asks for that.
- Never merge `main` into a branch, and never rebase in the main checkout: other sessions use it.
- Commits are Conventional Commits, signed, and each passes the check on its own. "failed to fill whole buffer" means that 1Password is locked: ask the user to unlock it.
- A pull request opened by this script has no preview, as the forge gives it no secrets. If the user wants one, push the branch (`git push origin HEAD:refs/heads/<branch>`) and let them open the pull request from the link.
- Title and description are set when the pull request is made. A later run does not change them. Agents cannot edit, close or merge one: ask the user.

## With the change

The docs and `.agents/skills` go in the same commit as the change that makes them wrong: search both for the old behaviour ("there are no …").

Saved worlds must still load. New fields are optional, and a missing one means the old behaviour. Do not write migrations unless asked.

When something in `examples/`, `examples/shared/` or `games/` changed, build each game that uses it: `mise exec -- bun run example <name> <folder>`.

## After the merge

1. A push to `main` publishes the site with the engine and the games (`.gitea/workflows/docs.yml`). Wait for it, then open the published page and the part that changed.
2. Bring the other open pull requests up to date: run the script again in each of their worktrees.
3. Remove the worktree and the branch: `git worktree remove <folder> && git branch -D <branch>`.
4. Report what changed for the user, and what was not checked.

A version that others can import gets a tag: `git tag -s v0.2.0 -m v0.2.0 && git push origin v0.2.0`. Never move a tag: pages rely on it.
