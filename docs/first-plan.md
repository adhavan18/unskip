> written before the code. it explains why unskip was built this way. some details changed since; the readme says what exists now.

# unskip

Overnight crew that finds out what a project's skipped tests are hiding, and switches back on the ones that deserve it.

## Why
Skipping a test is meant to be temporary. Nobody goes back. Measured by hand on AlaSQL (commit 9d291bf0, 7.3k stars) before any code was written:
- 207 live skipped tests (a first rough count said 215; 8 of those were inside a comment). Switched on one at a time: 89 pass, 99 fail, 19 did not run on their own.
- Of the 89 that pass, only 32 make any assertion. 57 are hollow.
- 26 of the 99 failures are only missing setup made by an earlier skipped test.
So "it passes now, turn it on" would be wrong 57 times out of 89. The work is judging, not flipping.

## Outcome of every skipped test (exactly one)
| verdict | meaning | who decides | action |
|---|---|---|---|
| revive | passes 5 times out of 5, asserts something, and fails when the code it covers is broken | code | Tirion removes the skip, PR |
| fix | expectation is right and the product code is wrong | Judge proposes, code proves | Tirion fixes product code, test is frozen, PR |
| setup | needs state an earlier skipped test created | code | Tirion restores the setup, assertions frozen, PR |
| hollow | passes but cannot fail | code | report only |
| wrong test | the expected value is itself wrong | Judge | report only, a person decides |
| unfinished | feature was never built | Judge | report only |
| flaky | mixed results over 5 runs | code | report only |
| unproven | anything else, or budget reached | code | report only |

## Crew (Omega)
1. Scout (code step): list skips from the syntax tree, never from text search. Commented-out skips don't count.
2. Runner (code step): baseline file run, then switch on one skip, 5 runs, count assertions, record output.
3. Judge (model, read only): only sees tests that fail. Gets test, output, relevant source and docs. Must answer with a verdict from the table and quote the lines it relied on. A quote that isn't in the file voids the answer.
4. Fixer (Tirion, the only writer): `tirion --prompt` in a fresh git worktree, one skip per worktree.
5. Referee (code step, no model): the proof below. On failure the reason goes back to Tirion, 2 retries, then unproven.
6. Reviewer (model, read only, different prompt, never sees Fixer's reasoning): tries to refuse the diff. Can block, can never approve on its own.
7. Merger (code step): opens the PR, waits for SonarQube on that exact commit, sends gate failures back to Tirion, merges only on green.
8. Reporter (code step): builds the report from the log. No model writes numbers.

## Models
Everything uses the one ChatGPT sign-in that Tirion holds. The Omega agents (Judge, Reviewer) ask through `tirion --prompt` with no write access. No API key, no paid credit. When the plan's limit is reached the crew pauses, says so in the log, and goes on later.

## Proof required before a PR
- the named test runs, and passes 5 times out of 5
- the test's assertions are byte for byte unchanged; only the skip (or setup) moved
- full suite: nothing that passed before fails now
- bug check: break the covered product code in small ways, one at a time; the test must catch at least 1. Also record whether the rest of the suite missed that same bug. That number is the headline.
- diff limits: no new skip, no NOSONAR, no config or CI edits, product diff at most 60 lines

## Crash safety
- one Omega checkpoint per finished step per skip; finished steps never run twice
- side effects (worktree, commit, PR, merge) are idempotent: deterministic branch name, look before creating
- interrupted Tirion run: its process group is killed, worktree is reset to base, step retried once
- log line for every step, append only, UTC time, never rewritten

## Honesty rules
- no sleeps to fill time, no seeded skips, target is an untouched fork of a real project
- the hand-measured numbers above are kept, and the report shows where the crew disagrees
- target project's maintainers are not contacted

## Prior art to credit
FixMe bot (arXiv 2109.02878) on stale debt, mutation testing (Meta ACH, arXiv 2501.12862).

## Stack
Node 22.18+, plain JavaScript ES modules, @future-agi/omega-core, -sdk, -memory (never the @omega scope), node:test. Runs on Linux or WSL.


## How the pieces answer for each other
- Tirion and SonarQube: Tirion writes this repo and every overnight change. Sonar issues on this repo are fixed in visible commits. Gate passes on main.
- Omega: one thread per skipped test, typed handoffs Scout > Runner > Judge > Fixer > Referee > Reviewer > Merger, resume with nothing repeated.
- Together: after each PR the Merger reads that PR's gate and its open issues from SonarQube. Any new issue, not only a red gate, goes back to Tirion as the next prompt. Nothing merges while the gate is not green for that exact commit.
- Every night, not once: it keeps coming back. Each night compares with the last: tests skipped since then come first, and already judged tests run again only when the code or the test changed.
