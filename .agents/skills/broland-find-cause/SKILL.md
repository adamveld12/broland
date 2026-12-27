---
name: broland-find-cause
description: "Find the cause of a fault in BROLAND before fixing it: make it happen, change one thing at a time, trace it to its source, and prove the fix where it failed. Use when something is black, wrong, missing, slow, stuttering, leaking or crashing, when a fix did not hold, or when asked for a root cause (RCA)."
---

# Find the cause

The order matters: a fix for a fault that was never seen to happen proves nothing.

If the user asks only for the cause ("RCA", "explain", "no code"), stop after step 4 and report.

## 1. Make it happen

Reproduce it in the build that has it, as the user met it: the place, the time, the weather, the way there. A saved world or an old build can be part of it, so ask for them if a fresh page is fine.

Write down what may decide it, for the run that fails and for each one that does not:

- commit, and whether the build is local or the published one
- place, clock, weather, and how long the page was open
- window size, pixel ratio, canvas size, render scale
- **which app is in front, and whether the page is hidden**: browsers treat a hidden page in another way
- browser and its version, and how many copies of the engine are running

If it does not happen, say so, and look for the difference in this list. Do not go on to a fix.

## 2. Make it small

Halve it until little is left: switch off one system, use an older build, use a page of its own with only the suspect call. A fault in a page without the engine is the browser's. A fault in a function that runs in Bun needs no browser at all.

Keep old builds: opening two side by side is the quickest way to the commit that brought it. Else use `git bisect` with a check that answers yes or no.

## 3. Change one thing at a time

For each guess, write what you expect to see if it is right, then look. Keep a table: what was changed, does it still happen. A run in which nothing could have gone wrong does not count.

Numbers first when it is slow: find which step takes the time (`broland-measure-performance`) before changing any.

## 4. Go to the source

Follow the bad value back to the first place where it is bad, and say why it is bad there.

- **Black or gone, and stays so:** NaN. It spreads through every texture that is read back into itself. Look for the root or power of a value that can fall just below zero, a division by a length, `normalize` of nothing (`broland-shaders`). Metal rounds in its own way, so the same formula can be fine in TypeScript.
- **Black once, or nothing drawn:** a shader that did not compile, or a pipeline with the wrong inputs. Read the GPU errors.
- **Flat, missing or floating:** the CPU and GPU versions of a formula differ, or a list of fixed size was full.
- **Slower with time, or memory grows:** find which kind grows, with `footprint -p <pid>` or `vmmap <pid>` on the page's process, before blaming a system. The engine counts only what it makes itself.
- **Stutter:** compare the longest frame with the median, and the camera with what it follows. An upload or a read-back in the middle of a frame can stop it.
- **Only after a merge:** look at what the two sides each assumed, not only at the lines in conflict.

A guard further on (a clamp, a reset, a retry) hides the source. Use one only if the source is not ours, and say so in a comment.

After 30 minutes without a cause, or after a second fix that did not hold, start a new agent with the table from step 3 and none of your guesses.

## 5. Prove the fix

In this order, under the conditions of step 1:

1. The build without the fix: it fails.
2. The build with the fix: it does not, for at least as long.
3. The build without the fix again, if it did not fail every time.

If the first run does not fail, the second proves nothing: go back to step 1. Look for the same mistake elsewhere with grep, and mend it there too.

## Report

- The cause in one sentence, with `file:line`, and since which commit.
- How it was made to happen, and both runs.
- What is measured and what is a guess. "Fixed" only if step 5 was done; else "should fix it, not shown".
- What could have caught it earlier.

For a fault of a browser: a page of its own that shows it, the exact steps and conditions, and what was not tried. Ask the user before posting it anywhere.
