# unskip

a night crew of agents that finds out what a project's skipped tests hide, and switches back on the ones that deserve it.

built for the wemakedevs night shift hackathon with [tirion](https://github.com/tirioncode/tirion) ([hackathon link](https://fandf.co/4fYVui1)), sonarqube cloud and [omega](https://github.com/future-agi/omega).

## the problem

many projects have tests that somebody turned off "for now" with `it.skip`. years later nobody knows which of them still work, which describe a real bug and which are junk. finding out means digging through old code, one test at a time. so they stay off.

unskip is for maintainers of javascript projects with a pile like that. they start it in the evening. in the morning they have small merged pull requests, each with its proof, and a list of the tests that need a person.

## what it found

we ran it for a night on [our fork](https://github.com/adhavan18/alasql) of [alasql](https://github.com/AlaSQL/alasql), a sql database for javascript with 207 skipped tests.

### a wrong answer that a skipped test had been hiding

three tables, two joins:

```sql
SELECT one.id, two.id, three.id
FROM one LEFT JOIN two ON one.id = two.id RIGHT JOIN three ON two.id = three.id
```

| | rows |
| --- | --- |
| alasql 4.23.5 | `ABC, ABC, ABC` · `ABC, -, BC` · `ABC, -, C` |
| our fork after the night | `ABC, ABC, ABC` · `-, -, BC` · `-, -, C` |
| sqlite | `ABC, ABC, ABC` · `-, -, BC` · `-, -, C` |

`BC` and `C` have no partner, but alasql puts `ABC` next to them. no error, just wrong rows. alasql's readme lists this kind of join as a known limit and [the issue](https://github.com/AlaSQL/alasql/issues/518) has been open since january 2016. a test for it was in the repository all along, switched off.

the crew switched the test on, found the cause and repaired it in four lines: [pull 66](https://github.com/adhavan18/alasql/pull/66). with the repair taken out again, none of the other 3,380 tests notices. we ran the query above by hand to be sure. two more tests for these joins are still off, because they expect an order of rows that sql does not promise.

### the whole night

| | tests |
| --- | --- |
| switched on and merged | 57 |
| pass but check nothing | 37 |
| not enough proof | 36 |
| the test itself is wrong | 24 |
| for a feature that was never finished | 17 |
| cannot run here | 19 |
| break another test, or need their whole block | 9 |
| **all** | **199** |

- 50 of the 57 only had to be switched on. for 5 the crew restored missing setup. 2 needed a repair of alasql: pull 66, and [pull 57](https://github.com/adhavan18/alasql/pull/57), where a `SEARCH` inside an expression crashed.
- 28 of the 57 run code that no other test runs.
- 171 changes were sent back, 168 by the referee and 3 by the reviewer. sonarqube refused one: pull 57 had 7.4% copied lines, the limit is 3%. the crew cleaned it up and it passed.
- so "it passes, switch it on" would have been wrong again and again: 37 tests pass and check nothing at all.
- together with trials earlier that day the crew merged 65 pull requests in the fork.

[morning report](runs/2026-12-22-long/report.md) · [full log](runs/2026-12-22-long/night.jsonl)

### how the night went

times are indian time, 22 to 23 december. the log has utc.

| | |
| --- | --- |
| 18:51 | start |
| 19:02 | we killed it with `kill -9` to test it. the same command 30 seconds later went on with the three tests it was in. we also updated the crew's code at this restart |
| 21:18 | a real crash. the disk was full and the machine's linux went down |
| 21:33 | we freed space, removed two half-written folders and started it again. it remembered all 119 finished tests |
| 21:42 | we started a small script that keeps the disk from filling up. nobody touched the run after this |
| 22:13 | the model plan's allowance was used up. it waited |
| 01:44 | it went on by itself |
| 02:06 | every test had an answer. from here it looked for newly skipped tests every ten minutes and found none |
| 06:30 | end |

no finished step was done twice and no change was merged twice.

what we changed because of this night: the crew now cleans up after tirion ([16](https://github.com/adhavan18/unskip/pull/16)), does not try again when a test checks nothing (105 of the 171 refusals), and asks sonarqube about the whole branch at the end ([17](https://github.com/adhavan18/unskip/pull/17)). that last one is there because 57 small pull requests were all green and `main` was not: sonarqube skips its rule on copied lines for very small changes, and they added up to 5.2%. we brought `main` back to 2.8% by hand the next morning ([pull 75](https://github.com/adhavan18/alasql/pull/75)).

following this readme on a fresh clone that morning showed one more mistake: every test was refused there, because git counted a linked `node_modules` as a change. our own folder had a rule for that, added by hand. now the crew adds it itself ([19](https://github.com/adhavan18/unskip/pull/19)).

`runs/2026-12-22` is an earlier start of about seven minutes.

## the crew

each one has one job.

| who | job | made of |
| --- | --- | --- |
| scout | finds skipped tests in the syntax tree, so a skip inside a comment does not count | code |
| runner | switches on one test in a copy, runs it three times, counts its assertions | code |
| historian | runs the test against old releases | code |
| judges | two separate readings of a failing test: is the product wrong, is setup missing, or is the test wrong? | omega agent, thinks through tirion, read only |
| fixer | repairs the product or the missing setup | tirion, the only agent that writes code |
| referee | tries to disprove the change | code |
| reviewer | looks for repairs made for this one test only | omega agent, thinks through tirion, read only |
| merger | opens the pull request, waits for sonarqube, merges one at a time | code |
| reporter | writes the morning report from the log | code |

switching on a test that already passes is a one word edit, so plain code does it and only the reviewer asks a model.

## how work is handed over

```
scout ─► runner ─► historian ─┬─ passes ─► switch it on ───────────┐
            │                 └─ fails ──► two judges ─► fixer ────┤
            │                                  │           ▲       ▼
            ▼                                  ▼           │    referee
   hollow, flaky or               wrong, unfinished or     ├─ no ──┤
   cannot run: report             no agreement: report     │       ▼
                                                           ├─ no ─ reviewer
                                                           │       │
                                                           │       ▼
                                                           └─ no ─ sonarqube ─► merge
```

- each skipped test has its own omega workflow and its own case file. a step reads the case, does its job, writes down what it found and names the next step.
- a judge must quote a line that is really in the project. code checks the quote. without one the answer counts as "unproven".
- a fix starts only when both judges give the same answer.
- the fixer gets the failure, the judges' reason and every earlier refusal. it has three tries.
- the reviewer sees the diff, the judges' reason and the referee's result. it does not see the fixer's own explanation.
- sonarqube's failed conditions and open issues go back to tirion as the next task.

### what the referee checks

1. the diff follows the rules. the named test keeps its title and body. any other test file is off limits. at most 60 changed product lines. no new skips, no `NOSONAR`, no lint silencers, no config changes.
2. the project builds and the test passes five times out of five.
3. the rest of the suite loses nothing.
4. for a product repair: with the repair taken out again, the test must fail.
5. for all others: it plants small bugs in the built product, one at a time. the test must notice at least one.

## why these three tools

- **[tirion](https://www.tirioncode.com)** is the part that reads and writes code. it does the repairs, and the judges and the reviewer think through it with no write access. it uses a sign-in you already have, so unskip needs no api key. without it, the crew could only switch on tests that already pass.
- **omega** (`@future-agi/omega-core`) runs the night. it moves each test from step to step and saves a checkpoint after each one. after a crash, the same command goes on from there. it did so twice in the long run, once after a crash we had not planned.
- **[sonarqube cloud](https://sonarcloud.io/project/overview?id=adhavan18_alasql)** decides what may be merged. the gate must pass and the pull request must have no open issues. our tests show that a change works. sonarqube sees things they do not, like the copied code in pull 57.

sonarqube also checks [this repository](https://sonarcloud.io/project/overview?id=adhavan18_unskip).

## install

you need linux or wsl, node 22.18 or newer, git, `bwrap` (bubblewrap), the [github cli](https://cli.github.com) and [tirion](https://github.com/tirioncode/tirion#install).

1. fork alasql on github. set up the fork as a sonarqube cloud project with automatic analysis.
2. get unskip, the fork and bun. bun goes into the folder that `targets/alasql.json` points to:

```sh
git clone https://github.com/adhavan18/unskip && cd unskip
npm ci
git clone https://github.com/<you>/alasql work/alasql
(cd work/alasql && npm install --no-package-lock && npm install --prefix .bun bun)
```

3. in `targets/alasql.json`, set `github` to `<you>/alasql` and `projectKey` to your sonarqube project key. a private sonarqube project also needs `SONAR_TOKEN` in the environment.
4. sign in:

```sh
gh auth login && gh auth setup-git
tirion auth login openai_codex   # or use a claude plan, see below
```

## run

start with one test and no pull request:

```sh
node src/cli.js run --target alasql --night try-1 --limit 1 --dry
```

to use a claude plan instead, sign in to claude code on the same machine, put this in `~/.tirion/config/user-settings.toml` and add `--profile claude-plan --model claude-sonnet-5-6`:

```toml
[provider_profiles.claude-plan]
service = "claude_code"
```

then the whole night. this one opens and merges pull requests in your fork:

```sh
node src/cli.js run --target alasql --night tonight --until 06:30
```

| option | what it does |
| --- | --- |
| `--target` | a name in `targets/` |
| `--night` | the name of this run. the same name again goes on where it stopped |
| `--until 06:30` | when the list is done early, keep looking for newly skipped tests until then. it does not stop work that is still going |
| `--only file:line` | only this test. may be given more than once |
| `--limit n` | only the first n tests of the plan |
| `--dry` | stop before the pull request |
| `--profile name` | which tirion sign-in to use, default `openai_codex` |
| `--model id` | which model tirion uses |

write the report again from the log:

```sh
node src/cli.js report --target alasql --night tonight
```

the log is `runs/<night>/night.jsonl`. `report.html` and `report.md` are next to it. run our own tests with `npm test`.

## when something goes wrong at night

- **crash or reboot:** run the same command again. leftover processes are stopped first.
- **no network:** it waits until the network is back and tries the step again.
- **the plan's allowance is used up:** it writes `paused` to the log, looks again at least every 15 minutes and goes on after the reset.
- **the disk is full:** it stops. it does not check free space first, and inside wsl it cannot see how full the windows drive is. keep 5 gb free.

## safety

- the project's own code runs in a `bwrap` sandbox. it has no network and a nearly empty environment. it can write only to its own checkout and temporary folders. windows drives, `~/.ssh`, `~/.config`, `~/.aws` and the sign-ins of tirion, claude, git and npm are hidden from it. it can still read other files on the machine.
- tirion runs in its own sandbox. `~/.ssh`, `~/.config`, `~/.aws` and `.env` files in the project are hidden from it. it has network and its own sign-in folders, because it has to reach a model.
- a push to `main` or `master` is refused in code. pull requests go only to the repository named in the target file.

## limits

- the full crew has only run on alasql, and alasql is unusual: most projects we looked at have few skipped tests or none. unskip is for the ones with a pile. the finder alone also ran on mathjs: 21 skips, of which 5 pass and check something, 5 check nothing and 11 fail.
- the runner needs bun. a project must run its tests with `bun test` and build to one file.
- it reads javascript skips (`it.skip`, `test.skip`, `describe.skip`, `xit` and similar), no other language.
- everything was merged in our fork. nothing was sent to alasql's maintainers, and they have not accepted anything.
- a failing skipped test is not always a product bug. many are outdated or unfinished.
- we did not discover the join bug. alasql's maintainers know about it. we do not claim that issue 518 is solved, only that the joins in our example are right now.
- pull 57 has a gap that the reviewer saw and let pass: dates in a `SEARCH` result get lost when it is used with `IN`, `ALL` or `EXISTS`. before the repair those queries crashed.
- one test file sets a global option and never resets it. several tests stay off because of that, although the crew found the product bug behind them. it may not change that part of the file, so it asks a person.
- noticing one planted bug shows that a test checks something, not that it checks everything. other tests may notice the same bug. the report counts separately the bugs that only this test noticed.
- both judges use the same model and the same question. they can be wrong together. the reviewer and the fixer share that model too.
- in our fork, sonarqube's automatic scan looks at the commit before the newest one. so the crew pushes the change again as a second commit with the same files, and accepts a scan of either.
- the long run used claude sonnet 5.6 through tirion, on a normal claude pro plan. earlier trials used chatgpt through tirion, until that allowance ran out.

## ai tools used

- **tirion** wrote most modules: scout, runner, planted bugs, diff rules, referee, history, sonarqube and github clients, report. it also does the thinking and the repairs during a run.
- **claude code** did the idea research, the planning and the reviews, and wrote the omega crew (`crew`, `steps`, `night`, `project`, `cli`). it also helped write this readme and edited the demo video.

## license

mit
