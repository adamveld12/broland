#!/usr/bin/env bash
# Usage: scripts/land.sh "feat: title of the pull request" ["description"]
#        scripts/land.sh --main
#
# Rebases the branch you are on onto origin/main, checks it, and opens or updates
# its pull request; with --main it goes straight to main. Stops at the first thing
# that is wrong, so that nothing is pushed from a rebase that is not finished.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
stop() { echo "land: $*" >&2; exit 1; }

[ $# -ge 1 ] || stop 'give a title, or --main'
for state in rebase-merge rebase-apply MERGE_HEAD CHERRY_PICK_HEAD; do
  [ ! -e "$(git rev-parse --git-path "$state")" ] || stop "finish or abort what is in progress ($state)"
done
branch=$(git symbolic-ref --quiet --short HEAD) || stop 'you are on no branch'
[ "$branch" != main ] || stop 'make a branch first'
[ -z "$(git status --porcelain)" ] || { git status --short; stop 'commit or remove these files'; }

git fetch --quiet origin
git rebase --quiet origin/main || stop 'conflicts: resolve them, git rebase --continue, and run this again'
[ -n "$(git rev-list origin/main..HEAD)" ] || stop 'nothing that main does not have'
unsigned=$(git log --format='%h %G? %s' origin/main..HEAD | awk '$2 != "G" && $2 != "U"')
[ -z "$unsigned" ] || { echo "$unsigned"; stop 'not signed: unlock 1Password, then git rebase --force-rebase origin/main'; }
mise exec -- bun run check
git log --format='%h %s' origin/main..HEAD

if [ "$1" = --main ]; then
  git push origin HEAD:refs/heads/main
else
  # The topic names the pull request, so that a second run updates it. Options hold no line breaks.
  git push origin HEAD:refs/for/main -o topic="$branch" -o force-push=true \
    -o title="${1//$'\n'/ }" -o description="$(tr '\n' ' ' <<<"${2:-}")"
fi
