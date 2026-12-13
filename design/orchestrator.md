# The orchestrator: plan, steps, headless runs, heavy jobs, the cache keeper, token records

Design (R8, R9, R10, R11, R12, D9). Each choice is marked **evidence** (with its source) or **judgement**. Index:
`README.md`. Every `claude` flag and field below was checked against `code.claude.com/docs/en/*.md` on 2026-10-18 by
an agent that fetched the pages; the page is named after each. The engine-side facts (`$.process.run`, origins) are
in `approval.md` §5. The examples use the invented task of `task-files.md`.

## 1. The plan, `plan.md` (R8)

```markdown
---
task: weather/offline-forecast
blocked-by: []
---

### S-1 Keep the last forecast on disk [agent, sonnet, high]
covers: AC-1, AC-2, E-1, E-3
inputs: task, src/forecast/cache.ts
outputs: steps/S-1/report.md, evidence/S-1-cache-sizes.tsv
budget: 100 calls, 40 minutes, 3 USD
brief: steps/S-1/brief.md
verify: npx tsc --noEmit && test -s evidence/S-1-cache-sizes.tsv

### S-2 Unit tests [heavy]
needs: S-1
command: npm test
what: weather unit tests, 4 minutes
max-minutes: 10
outputs: evidence/S-2-tests.xml

### S-3 Review [review]
needs: S-2
covers: all
inputs: task, diff, evidence/
outputs: review.md
```

- A step is `### S-n <title> [<kind>[, <model>[, <effort>]]]`; kinds: `agent` (a headless run, §3), `heavy` (a job
  through the resource guard, no agent, §4), `review` (an agent run with the reviewer's constraints, `review.md`),
  `owner` (waits for the owner: the orchestrator stops and names what it needs), `sync` (the board artifact,
  `boards.md` §3).
- Model and effort: the plan line's, else the workspace's `models.<kind>` (`plugins.md` §3), else none, so Claude
  Code's own default applies. Judgement: the model is a cost choice the workspace makes, and a plan line names one
  only where a step needs it.
  That is the model of the step's own attempts. After two failures the step runs on the rungs of the workspace's
  `ladder` (§2), each on the model and effort the rung names, whatever the plan line says; the plan line is never
  rewritten for a climb. A review step climbs the same way, always in build mode.
- **Which steps a plan puts on Sonnet** (gulnya/k-run-step-models D-1): a step a check can prove. Three kinds: a
  finished change repeated in another repo (the first repo's commits are the pattern), a scripted measurement (a
  script writes the numbers, the step runs it and files them), and a survey of code (where something is, what calls
  what, written to a file). Design, a review, costly architecture and anything already got wrong stay on the
  workspace's model or above. No new role: the plan line's model puts the step there, and the ladder (§2) takes it
  to Opus when it fails twice. Judgement: Sonnet costs less per call, and a step whose result a command can check
  loses nothing by starting there, since a wrong result fails the check and climbs.
- **`verify: <command>`**: every `agent` step on Sonnet names one (the plan line's model, else the workspace's
  `models.agent`, matched by family). `k plan check` refuses such a step without it, naming the step, and every step
  start runs the same check (gulnya/k-run-step-models AC-2). A task first approved before 2026-11-05 (its approval
  record's first `approved`, so a later amendment changes nothing) gets a warning instead: `k plan check` exits 0 and
  prints `warning, line n: …` after "check passes", and `k run` starts the step (E-3). The command is light (D-2): a
  type check, a lint, a script that reads the step's outputs, a few unit tests that need no build. A check that needs
  a build, a device or a long test run stays the `heavy` step after it, as S-2 above. k run runs it as the step ends
  (§2 `running`). A step on another model may name one too, and it runs the same way.
- **`tools: all`** starts an `agent` or `review` step with every tool and the MCP servers. Without it such a step
  gets only Read, Edit, Write, Bash, Glob, Grep and Skill and no MCP server (§3; gulnya/k-run-step-models AC-4); a
  step with `device:` gets every tool by itself. `all` is the field's only value: any other is a plan problem.
  Judgement: a list per step could leave out the one tool the step needs; one way out keeps the choice to "this step
  needs the web, a device or an MCP server", which the planner knows.
- **Quality is compared in the weekly usage review** (D-3): per step, its failures, its climbs and the review findings
  that name it, Sonnet's steps against Opus's of the same kind. When a kind of step climbs or draws findings more
  often on Sonnet, the owner moves that kind back to Opus by changing the rule above. Measuring each user's own
  transcripts this way waits for `k usage` (gulnya/k-usage; gulnya/k-run-step-models D-4).
- The text between the front matter and the first `### `, the plan's header, is the planner's rules for every step
  (build at the lock, touch only your own files); a step's `what:` line says what that step does and how. Each step's
  brief quotes both (§3), never a review's (gulnya/brief-what-and-header).
- `covers:` names AC and E ids (or `all`). `k plan check <id>` refuses a plan that leaves an AC or E uncovered, names
  an id the task does not have, or has a step whose `inputs:` no earlier step produces and no file in the repo
  matches (R8, R9) or name a step's `needs.json` (only a run still going has one, §2 `failed`; the check names the
  `needs-<k>.json` to use, or `notes.md`, which holds the owner's answer), a plan with no step of kind `review`,
  since `k accept` takes only a review (`review.md` §3), and a review step naming an input but `task`, `diff` and
  `evidence/`, or no review file (`review.md`, `review-2.md`, ...) among its outputs (`review.md` §1): the same
  rule its brief applies, so a plan that passes the check never has its review refused at its brief.
  Every step start runs the same check (`k step start`, `k run`), so a task already running whose plan has no review
  step is refused at its next step, naming the problem, and `k list` shows it blocked (`task-files.md` §4). `task`
  and `diff` are the two named inputs (`task` the frozen file; `diff` the patch from the task's first approval, the
  commit that added its approval record, to HEAD, whatever amendments were approved after it, written by `k step
  start` into `steps/<step>/diff.patch`; gulnya/kirunak-review-base AC-1, AC-2). A review's `diff` holds the task's
  own change only, and a patch per other repo its work is in comes beside it (`review.md` §1); any other step's
  `diff` is the whole repo.
- The plan changes without approval (R8): whoever plans edits it and `k plan check` guards the coverage. Judgement:
  the plan is the model's working document, the task is the owner's contract; keeping the coverage check mechanical
  is what lets the plan stay free.
- `blocked-by:` names other tasks (ids) or the word `owner` with a `Q-n`; a blocked task shows so in `k list`.
- The budget's three numbers are the step's promise: calls (`--max-turns`), minutes (the orchestrator's timeout),
  money (`--max-budget-usd`). Defaults 100, 40, 3, from the workspace's `budget` (`plugins.md` §3). Judgement: 100
  calls is R9's bound, past which an agent's context has grown large and is re-read on every call; 40 minutes keeps a
  step well inside a 1-hour cache; 3 USD at list price is about 120k Opus input tokens with a modest context, enough
  for a bounded step and far under one runaway agent.
- A `[heavy]` step's `max-minutes:` is its job's deadline (the budget's minutes when none is given). An optional
  `expect-minutes:` states how long the job is expected to take, and the planner gives it only when it has a measured
  length of the same job (a past run's minutes); otherwise it leaves it out and the guard reads the max. `k plan
  check` refuses one that is not a positive number or is larger than the step's max. Judgement: a guard that serves
  short jobs first needs an honest length, and a guess is worse than none.
- **Heavy steps last, short, and store sets only in a release** (gulnya/fast-heavy-queue AC-1, AC-2, AC-5, AC-6, E-1).
  The fields: a step's `long: <why it cannot split>`, `resumable: yes` (its job can run in pieces), `full-rerun:
  <why>` (a `[heavy]` step's, beside them: its job asks the resource guard for a full run past a rule that would refuse
  one after a failed run; k run hands the why on as `job.fullRerun`, plugins.md; on a step of another kind it is a plan
  problem, gulnya/k-run-no-full-rerun AC-1), `sooner: <why>`
  (a store set needed before the release) and `final: yes` (a release's last steps), and the front matter's
  `release: yes`, which marks a release's plan. Each flag is `yes` or left out, and `long:` and `sooner:` say why; any
  other value is a plan problem. The workspace's settings (`plugins.md` §3 `plan`): `plan.shortMinutes`, the short
  line in minutes, and `plan.storeSet`, a list of patterns matched against a step's title. A step that makes a store
  set says so in its title; its `what:` is not read, since a step names store sets it only measures at, renders
  beside or leaves alone there (a render at the store set's phone size is review evidence). `k plan check` refuses:
  - a `[heavy]` step H beside a step X that is neither `[heavy]` nor `final: yes`, where neither needs the other
    through any number of `needs:`; the finding names X and says to make H need X, so the heavy work runs after the
    work that does not take its output, as late as the work allows. A test a fix needs still comes before the fix,
    since the fix needs the test, and the heavy run that proves both needs the fix.
  - a `[heavy]` step whose stated length (`expect-minutes:`, else `max-minutes:`, else the budget's minutes) is over
    `plan.shortMinutes`, unless it is `resumable: yes` or says `long:`. With no `plan.shortMinutes` the rule is off.
  - in a plan without `release: yes`, a step matching `plan.storeSet` with no `sooner:`. A capture taken as review
    evidence, a screen the review must see, matches no pattern, so it goes anywhere with no mark: the patterns name
    store screenshots, store sets, feature graphics and preview videos, never the word capture alone. With no
    `plan.storeSet` the rule is off.
  - `final: yes` in a plan without `release: yes`; in a release, a step matching `plan.storeSet` that is neither
    `final: yes` nor `sooner:`, a step that is not final and needs a final step (through any number of `needs:`), and
    a final step with a step that is not final after it in the file.

  For a task first approved before `FAST_QUEUE_SINCE` (lib/plan.mjs, the day these rules reached the main branch),
  each finding is a warning, read from the same first approval as the `verify:` rule's: no running task stops, and
  an amendment brings it under the rules. Judgement: one machine runs one heavy job at a time and serves short ones
  first, so a plan that queues its heavy work early, or in one long piece, holds the line against work that could
  have run before it; and a store set made before the owner agrees with the build is made again.

  **The sign-off** (lib/final.mjs, gulnya/fast-heavy-queue AC-7, AC-8). A final step never starts before the owner
  signs off: until then `stepStates` holds it `pending` ("it waits for the owner's sign-off, k accept"). `k accept`
  on a release whose final steps are not all finished makes every check it makes for a close (the review and its
  head, the checklist, the task's folder), then, instead of done.json, appends and commits to progress.md
  `<time> signed off by the owner: final steps S-x, S-y queued (session <id>[, checklist open: <why>])`, puts the
  task back in the queue when it is not there, and removes no worktree. The task's state is `final` (lib/state.mjs)
  while that line stands, and the final steps run as any other ready step; their history counts from the line on.
  When the last final step finishes (k run's finish or `k step finish`), lib/close.mjs closes the task by the code
  `k accept` closes with (done.json with `signedOff` and `finalSteps`, cost, the session taken out of the worktree
  locks, the merged worktrees removed), `via: sign-off`, with the line's session and checklist reason; a commit
  after the review whose message names `(<id> S-n)`, or is the step's own record (`<id> S-n: ...`), for a final S-n
  never blocks it. A close refused there leaves the task `final`, and the owner's `k accept` closes it. A final
  step's counted failure (not a stop, an owner's stop or an unfinished run) appends `<time> sign-off withdrawn: S-n
  failed`: the task leaves `final` for the state its records give it (reviewed, or awaiting the owner), open for a
  fix, and the owner's next `k accept` signs off again and runs every final step, since the build may have changed.
  A plan with no final steps is accepted at once, as before. `k accept --dry-run` says "would sign off" and `k
  waiting`'s accept row names the final steps the accept would queue.
- **Fable designs and reviews; Opus builds** (gulnya/usage-improve-11-22 AC-14). `k plan check` (lib/plan.mjs
  `fableRole`) refuses a step whose model, the plan line's or else the workspace's `models.<kind>`, is in the fable
  family, unless its kind is `review`, or its kind is `agent` and its title or `what:` names a design or a review (the
  words design or review, in any form). A `[heavy]` step on Fable is refused too. For a task first approved before
  `FABLE_ROLE_SINCE` (lib/plan.mjs, the day the rule reached the main branch) the finding is a warning, read from the
  same first approval as the rules above. Judgement: the owner's rule of 2026-10-13, since building on Fable costs two
  and a half times what Opus does; k usage's fable.txt measures what the Fable steps that pass were for.
- **Release steps: `clean-tree: yes`** (gulnya/step-records-void-release-receipts). A step whose gates count only for
  a tree with no tracked change at one commit (a release's device checks and uploads: gulnya's `ios-smoke.mjs` and
  the legacy gate read `git status --porcelain --untracked-files=no` and `git rev-parse HEAD`) says `clean-tree: yes`,
  `yes` or left out as the other flags. It is its own field, not `final: yes`: that one is the owner's sign-off gate,
  only in a `release: yes` plan and only at its end, while a release's device checks and uploads may come before a
  review and the owner's steps; a final step may say both. The steps marked so that stand next to each other in the
  file are one **release run** (lib/plan.mjs `releaseRun`), whose records §2 holds out of the tree until its last
  step finishes.

## 2. The step lifecycle (R9)

```
pending  →  ready  →  running  →  done
                        │  ↘ waiting-heavy → (heavy job runs, no agent) → running (resumed)
                        │  ↘ waiting-owner
                        └→ failed (exit ≠ 0, missing outputs, verify failed; unfinished: budget, its caps, timeout)
```

- `pending`: an input is missing or a `needs:` step is not done. `ready`: every input exists, every `needs:` is
  done, the task is queued and not on hold. The orchestrator computes both from files each pass; nothing is stored
  but what happened (`progress.md`, `steps/<step>/run-<k>.json`).
- `running`: `k step start <id> S-n` appends to `progress.md`, writes `running/<pid>.json` (machine guard), and
  the runner starts. The process is the only thing alive. When it exits, the orchestrator checks `outputs:`; all
  present and exit 0 → `done` (`k step finish`), else `failed` with the reason. An `agent` step with a `verify:`
  line (§1) runs it first, once its outputs (and a review's grammar) pass: `<shell> -c <command>` in the task's repo,
  limited to the step's budget minutes, the shell `lib/os.mjs`'s `shell()`: `/bin/sh` on macOS and Linux, Git for
  Windows' `bash.exe` on Windows (`CLAUDE_CODE_GIT_BASH_PATH` when set, as Claude Code reads it, else the one beside
  the install `git --exec-path` names); a design run does not. A non-zero exit, a signal, the shell's 126 or 127 (a
  command that cannot run or is not there) or a shell that cannot start fails the step (`its verify command exited 3:
  <command>`, or `could not start …`, on a Windows with no Git Bash `no POSIX shell: install Git for Windows`), and
  the failure report gives the command, its folder, its exit or error and its last 20 lines. The failure is the
  step's own, so the ladder counts it as any other and a Sonnet step climbs to Opus after its second
  (gulnya/k-run-step-models AC-3, E-1). A `k run` that takes a task's lock and finds a step `running` whose run
  record (for a heavy step, its `started` line) names a `k run` that no longer drives the task (it no longer holds
  the task's run file alive, below; a record written before leases, by that `k run`'s pid alone) fails the step: `the
  k run that started it stopped`, a stop's failure the step does not count. Its session runs under the wrapper
  (`lib/wrap.mjs`, `plugins.md` §2), which holds the lease `sessions/<session id>.lease` while the session runs:
  while that lease is alive its pid is still the wrapper, which is ended first, with the session's whole tree, since
  nobody will collect its result. With no such lease (a session started before the wrapper, or its wrapper gone), a
  claude pid of the record or of its `running/` file that still answers cannot be told from another process that
  took the pid, since no process's start time is read: it is believed to run and never killed on a guess, and the
  step is left `running`, said once (`… pid N may still be its claude, so it is believed to run and never killed`),
  for a later `k run` to decide; under `--watch`, for its next pass, which asks again about those steps alone. A step
  started by hand has neither: `k run` names it and leaves it.
- **A release run keeps the tree clean** (lib/held.mjs; §1 `clean-tree: yes`). `k step start` of a release step
  refuses a tree with a tracked change, naming each file, then opens the run's hold, `$KIRUNAK_HOME/held/<key>/`
  (`hold.json`: the task, its folder, the run's steps, the commit it started on; the key, the task folder's real path
  hashed). From then on every `progress.md` line of the task, any step's, goes to the hold's `progress.md`, and no
  finish commits: a step's records and evidence stay on disk, untracked, which the gates do not count. Every reader of
  `progress.md` (the states, k list, k run, the compaction hooks' parts) reads the tree's file and the held lines
  after it, so a session that compacts or a `k run` that restarts between release steps loses nothing. The finish
  of the run's last step (every step of the run's last line `finished`) commits them as one finish would: the
  evidence of every step the hold names, `<id> S-n: the release steps' evidence (S-x, S-y)`, measured by SLAP, then
  the held lines and its `finished` line appended to `progress.md` with those steps' records, `<id> S-n: the release
  steps' records (S-x, S-y)` under `KIRUNAK_RECORDING`; then the hold goes. A release step that fails keeps the hold
  (its `failed` line and `failure-<n>.md` held), so the retry runs on the same clean tree and commit. A run that
  will not finish ends by `k records <id>`, which commits the held lines with the folder's records; `k accept`
  refuses while a hold is open. A step that stops for the owner in the run (past the top rung, a repeated `not met`)
  writes its `[escalate]` and `failures:` into the hold too, `marks.json` (`{ "S-n": [failure reports] }`), never
  into the tree's `plan.md`: every reader of the plan (the step states, k run, k list and the board, `k plan check`,
  the compaction hooks' plan part) reads the tree's file with the held marks on it, and the run's last finish or
  `k records <id>` puts them on `plan.md` in its records commit. The way back from a held mark starts with that
  commit: `k records <id>, then take [escalate] off S-n's header in plan.md, then k run`. Judgement: the gates stay strict and kirunak stays out of their way, rather than
  each gate learning to forgive kirunak's own files.
- `waiting-heavy`: the step's run wrote `steps/S-n/needs.json` (`{ "heavy": { "what", "command": [argv],
  "maxMinutes", "expectMinutes"? }, "then": "resume" }`) and ended its turn. `expectMinutes` is optional, given when
  the agent has a measured length of the same job and left out otherwise; one that is not a positive number or is
  larger than `maxMinutes` is refused as an unreadable needs.json. The orchestrator runs the job (§4), writes
  `steps/S-n/heavy-<k>.json` (exit code, minutes, the report path, the last 60 lines), and resumes the same
  conversation (§3) with the prompt "the job ended; read steps/S-n/heavy-<k>.json and continue". Between the two,
  no process of the step exists (R9), and the cache keeper decides whether to keep its cache warm (§5). The
  conversation resumed is the one the step's `started` line names, with a run record of `k run`. A step started by
  hand has none: `k run` runs its job and says that its session resumes itself, naming `heavy-<k>.json`; it never
  starts a new conversation with only the resume prompt. A question such a step asks the owner stops the task the
  same way, the `needs.json` left for the session that wrote it.
- `waiting-owner`: `needs.json` has `{ "owner": "<question>" }`: the orchestrator stops the task, appends the
  question to `progress.md` and `events.jsonl`, and `k list` shows `awaiting owner`. The owner answers in a session
  (`k intake answer` if it changes the task: then an amendment) or by editing `notes.md`; `k run` resumes. An answer
  may be a new step the waiting one now needs (`needs:` in `plan.md`): while a step it needs is not done, `k run`
  leaves it waiting, says "S-n waits for S-m before it resumes", and resumes it as answered on the first pass after
  every step it needs is done (gulnya/resume-before-needs).
- **Unfinished**: a run that cannot finish within its budget writes `needs.json` as `{ "unfinished": "<what is
  left>" }` and ends its turn (the brief says so). A clean end with no `needs.json` is done, so a run that stopped
  for its budget with failing tests and said so only in its report was marked done and the steps that need it
  started on unfinished work (gulnya/budget-stop-marked-done). The step fails with `unfinished: <what is left>` (a
  failure report, nothing that needs it starts) and resumes at once in its own conversation, `resumed (session …):
  unfinished, half more budget`, its budget's calls, minutes and USD raised by half for every later run of that
  conversation (`budgetOf` is the conversation's total, so a resume without a raise would have almost nothing left).
  Running out of budget means the job was bigger than planned, not that the model was wrong: it is not one of the
  step's own failures and climbs nothing. A run cut off by the budget's own caps before it could write `needs.json`
  takes the same path (gulnya/budget-cap-counts-as-failure): claude's `--max-budget-usd` (`error_max_budget_usd`)
  fails it with `unfinished: cut off by claude's budget cap (error_max_budget_usd)`, its `--max-turns`
  (`error_max_turns`) with `unfinished: cut off by claude's turn cap (error_max_turns)`, and the orchestrator's kill
  at the budget's minutes with `unfinished: no end within the budget's <n> minutes`; the resume's prompt names the cap
  in place of what is left. Stopped unfinished again, the step stops for the owner, marked
  `[escalate]` as past the top rung: "S-n stopped unfinished after its resume with half more budget; the owner
  decides". Kirunak also catches a run that forgets: one that ends cleanly while the last heavy job its conversation
  ran since its `started` line ended non-zero fails with `its last check failed (steps/S-n/heavy-<k>.json)`, an own
  failure; a design run and a review, whose finding may be a failing check, are not held to it.
- `failed` climbs the ladder (gulnya/enforced-escalation; **evidence**: its design, S-2, and the builders' reports).
  The workspace's `ladder` (`plugins.md` §3) is a list of rungs, lowest first; kirunak's default is `sonnet`, then
  `opus` at high effort in build mode, then `fable` at high effort in design mode, one attempt on each rung above the
  lowest. A step's own model is the lowest rung's in effect: it gets two attempts, the second with a fresh
  conversation and the failure's report as an extra input. A `needs.json` the failed run left is moved to
  `steps/S-n/needs-<k>.json` as the run ends (one index for every request, answered or not), and the report names
  it, so the retry never reads it. `k step fail` and `k step finish` move it the same way, and a resume as its claude
  starts, so `needs.json` is only ever the request of a run still going and the name it moves to never changes after:
  a plan input names that one. (A plan line naming S-44's `needs.json` refused every start of niva/themes-zoom-bests
  once its fresh attempt had moved the file; gulnya/k-run-start-error-spins.) After the second failure `k run` goes
  on by itself: the next pass hands the step to the next rung, which runs it as a fresh conversation with every
  failure report of the step as input.
  - **A rung's mode** says who builds. In `build` mode the rung's model does the step. In `design` mode it runs a
    design conversation first, whose one output is `steps/S-n/design-<k>.md` (brief: `steps/S-n/design-brief.md`,
    from `templates/design-brief.md`, design only, no agents, no heavy job), and then a fresh run of the rung directly
    below builds from that design. The two runs are one attempt, and only its end counts. Judgement: the owner's rule
    that the top model designs and reviews and the cheaper one builds, since building on Fable costs two and a half
    times what Opus does.
  - **The rungs run in order**: a Sonnet step goes to Opus, never straight to Fable; a step that began on Opus goes to
    Fable. A step whose Fable-led attempt fails, or a
    heavy step after its second failure, **stops the task for the owner**: `plan.md` marks the step `[escalate]` and
    gets a `failures:` field naming every failure report of the step, and the stop line reads `S-1 failed on every
    rung (sonnet 2, opus 1, fable 1); the owner decides: read steps/S-1/failure-4.md`. Removing the mark retries the
    step on its own rung. An older plan's `[escalate: <model>, <effort>]` mark still parses.
  - **A heavy step that cannot pass on a rerun** gets a fix step first (gulnya/heavy-retry-unchanged,
    gulnya/usage-improve-11-22 AC-9). Each job of a `[heavy]`
    step records in its `heavy-<k>.json` the checkout it started on (`lib/checkout.mjs`): the folder of its command's
    first `cd <dir>` (`~` and `$HOME` expanded, quotes taken off, relative to the task repo's root), its `git rev-parse
    HEAD` and the sha256 of its `git status --porcelain`, `git diff HEAD` and each untracked file's contents (A-1: the
    status alone names files, not contents), all read from the work tree's top folder with kirunak's records left out
    (`kirunak/tasks`, `kirunak/bugs`, `kirunak/drafts`, `kirunak/approvals` and the task's own folder: k run and other
    sessions write them between two jobs), taken when the guard starts the job (its `started`, plugins.md), so a change
    made while the job waited in the queue is in it; `null` with no `cd`, a folder outside a git work tree, or a git
    command that fails. Before a rerun after a failure of its own, `k run`'s pass compares: when that job exited
    other than 0 and 124 and the checkout is the same now, the step does not start: its **fix step** `S-n-F<k>` (k = 1, 2)
    runs instead, one headless session through the runner seam on the workspace's `builder` rung (its model and
    effort; with no builder, `models.agent`'s) with the builder's tools and the step's budget, in the task repo's root.
    Its brief (`steps/S-n-F<k>/brief.md`, `steps.fixBrief`) holds the heavy step's what and command, the failed job's
    exit code, minutes, record, log and failure report, the log's last lines, and the rule: fix what fails, commit, run
    no heavy job, write `steps/S-n-F<k>/report.md`; a failure that needs the owner (a device, an account, a store)
    changes nothing and makes the report's first line `NEEDS-OWNER: <why>`. Its lines in `progress.md` are its own,
    `S-n-F<k> started (<model>, session <id>)` then `finished` or `failed`, so `k usage` counts it to the task. When
    it ends, the step stops as above for the owner when its session failed (`its fix step S-n-F<k> failed (<why>)`),
    when its report says `NEEDS-OWNER` (`needs the owner, its fix step S-n-F<k> says: <why>`), or when the checkout
    is still the failed job's (`<the why below>, and the fix step S-n-F<k> changed nothing`); else its bare `finished`
    line takes back the failure before it, which does not count toward the step's two, and the next pass runs the
    heavy step again. A failure on an unchanged checkout after two fix steps since the step's count last started
    afresh stops it: `failed after two fix steps (S-n-F1, S-n-F2): <the why below>`. A job failing again after a fix
    step changed the checkout is counted as the escalation hook counts a fix that failed (gulnya/usage-improve-12-13
    AC-5): only after a fix step whose last line is a bare `finished` (one k run was stopped in, or that changed
    nothing, is no fix that failed), a `hook fired` line in `escalate.log` with `by: 'k run'`, signed from the guard's
    row in heavy-lock's job log (`hook.jobLog`, or `HEAVY_LOCK_HOME`'s) naming the task and step (its kind, repo and
    what), and the next fix step climbs one rung above the builder's (as far as the top), running as that rung's mode
    says: on a build rung one session there with the builder's tools (`started (opus high, session …, rung opus)`); on
    a design rung a design run there with the narrow tools, its one output `steps/S-n-F<k>/design-<j>.md` (`rung fable
    design`), then a build run on the builder's rung from the fix brief naming that design (`rung fable build on opus
    high`), both under the fix id, either failing stopping the step for the owner. The failure after the last fix step
    is a `repeat after fire` line before the stop, when both fix steps finished. The why is `failed on an
    unchanged checkout (<dir> at <short head>): a rerun would fail the same way`. A new commit, a changed
    status, or a command changed in plan.md since the failed job (its record's command) runs it again; a timeout (exit 124) is always retried; a command with no checkout, and a failure with no job
    (a device not claimed), keep the retry. A job that exits 0 without every output stops in the same pass, with no
    rerun: `its job passed but wrote no <outputs>: a rerun cannot write them; the plan's command or outputs: is
    wrong`, and `k plan check` warns about each `[heavy]` step output its command never names. Judgement: the same
    code fails the same way, and a rerun spent an hour of the one machine's queue to say so (chooser-quality S-3).
  - **The way back** from a stop for the owner is the plan edit: the owner's session takes `[escalate]` off the step's
    header in `plan.md` and starts `k run` (the `escalated` line already started the count afresh). `k run`'s line for
    a step still marked, and the notice of an escalated stop, say so: `take [escalate] off S-1's header in plan.md, then
    k run` (a repeat stop's notice names its `repeat.md`, which holds its three ways on). /k-go-on lifts only a
    session's edit block, and `k resume` only a hold.
  - **A review that would repeat a `not met`** stops the same way, before it starts (gulnya/review-reruns-whole-task
    AC-4, D-4; `review.md` §2). `k run`'s pass, before it admits a ready `review` step, and `k step start` read the
    two latest reviews that count before the file the step writes. When an id is `not met` in both, the step gets
    `[escalate]` in `plan.md` (no `failures:` field: nothing failed), `steps/<step>/repeat.md` (each such id, both
    reviews' rows verbatim, and the owner's three ways on: amend the line, accept a ratio by an amendment, or let one
    more fix run), the progress line `escalated: stopped for the owner, AC-1 not met in review-1 and review-2` and an
    `escalate` event with trigger `repeated not met`. `k run` stops with `S-4 AC-1 not met in review-1 and review-2;
    the owner decides: read steps/S-4/repeat.md`, both rows of each id under it, and the push; `k step start`
    refuses and names the file; `k waiting` and the board show the step stopped, its why the repeat file. The owner's
    session takes the mark off once the owner has chosen. The progress line records the pair of reviews, so that pair
    never stops the step again, and a new pair does. Judgement: two reviews in a row that find the same fault say the
    fix or the line is wrong, and a third review spends a whole review to say so again.
  - **What counts**: a step that exits other than 0, ends without its outputs, times out or overruns its budget. Only
    the step's own failures count: one written because `k run` stopped (`k run was stopped (<signal>)`, or `the k run
    that started it stopped` after a crash) is not one of them (nothing went wrong in the step; a person starts every
    `k run` again, so this does not loop). A stop writes no failure report, its `failed` line the whole record, and
    the attempt after a stop reads the step's last own report, if it has one since the last climb. A review's `not
    met` verdict is the review's result, never a failure. Nor is a stop the owner orders: `k step stop <id> S-n --why`,
    the owner's verb (the freeze hook refuses it from an agent's Bash tool), ends the running step with
    `failed: stopped by the owner: <why>` and `steps/S-n/stop-<k>.md`, which counts nothing and which the next
    attempt's brief names among its inputs to read first (gulnya/escalation-counts-non-work-failures). A progress.md
    written before it reads as it did: a stop given then with `k step fail` stays a failure. `k step fail --why`
    refuses a stop's words, k run's and the owner's: a failure given by hand is the step's own and counts. Nor is a refusal by kirunak's own commit check (its message starts
    `kirunak: `: a binary file `.slapignore` does not list, a frozen file) of a finished step's evidence: the step
    waits for the owner, its `needs.json` and `waiting for the owner:` line naming the refusal, and `k step finish`
    commits it once that is fixed, nothing run again (gulnya/finish-refused-commit-waits).
  - **The record**: `progress.md` gets a line `escalated: to <model> (…)` per climb and the stop line; `events.jsonl`
    gets an `escalate` event per climb or stop (trigger `k run failure count`, the failures, the rung from and to)
    and an `escalated-run` event when each rung's conversation ends, with its tokens and cost; `k board --card` lists
    the climbs. The count is read from `progress.md` on every pass (0.13 ms for 2,000 lines, measured), so it needs no
    state of its own.
  - **Who is told** (`lib/notice.mjs`): a climb tells no one (a line in `k run`'s output and the card). A stop for the
    owner, or a question the owner must answer, shows first in `k waiting` and `k board --brief` as at most three
    lines of at most 80 characters (the title and id, what happened with why, the one thing to do or the folder of
    the reports), and ends `k run` with a last line `kirunak-push: <text>`. A session that started `k run` as a
    background command has the hook hand it that text to send with Claude Code's PushNotification tool. **Judgement**
    (amendment A-1): the push is best effort. S-15 sent five and two never showed, one came two minutes late; delivery
    and what a tap opens are Claude Code's and the phone's. So `k doctor` says when `agentPushNotifEnabled` is not true
    in `settings.json`, and the stop is in `k waiting` whether or not the push arrives.
  - **In a session the same rung rule** is held by the escalation hook (`approval.md` §7), which counts a session's
    repeated build and test failures; inside a `k run` step it stays quiet, because `k run` counts that step itself.
- The orchestrator is `k run <id> [--once|--watch]`: a plain Node loop, no model, run by the owner in a terminal or
  as a background command of their session. `--watch` passes every 30 s and exits when nothing runs, no step is
  left undecided because its claude may still run (above; while that pid answers it waits in view, and Ctrl-C ends
  it), no step waits for a machine slot and nothing but `owner` steps is ready. A ready `owner` step does not stop
  the passes: the watch goes on starting the task's other ready steps as slots free, a step the machine guard
  refused a slot included, and only once it would end does it stop for the owner. Then it reads the plan again and
  prints one stop line and one push naming every `owner` step still ready, in plan order; an `owner` step the owner
  finished meanwhile (`k step finish`) is named in neither, and with none left there is no stop and no push, as the
  push for a question is read again before it is sent. Judgement: an `owner` step blocks only the steps that need
  it, so the rest of the task goes on, and the owner is told once, with everything that waits for them. An owner's
  question (`waiting-owner`) and a step marked `[escalate]` still stop the task at once, as above. A launch that ends in an error leaves its step as it was (a start the plan's gate
  refuses, a resume that throws), so it is tried again only after a wait that doubles from the interval to at most
  ten intervals (30 s, 1, 2, 4, then 5 minutes), and its tenth error in a row stops `k run` for the owner with the
  error and a push; a pass that finds the step started by hand, done or no longer in the plan drops its count. Before
  this a start the gate refused was tried again at once, about 55 times a second for 70 minutes, at a full core
  (`gulnya/k-run-start-error-spins`, niva/themes-zoom-bests S-44, 2026-10-26). Two `k run`s on the machine (two tasks) coordinate only through the machine guard and the queue: the front
  of the queue starts first, up to `maxAgents` running steps (judgement: strict queue order is the one rule the
  owner can predict). One task has one `k run`: it holds `$KIRUNAK_HOME/k-run/<id>.json` (its pid; the id
  URI-encoded, `<repo>%2F<slug>.json`) by the lease beside it (`plugins.md` §2) while it runs, a second refuses and
  names that pid, and a lock whose `k run` is dead, or whose lease went stale (its pid another process's by now), is
  taken over; one written before leases is read by its pid alone. A `k run`
  stopped by Ctrl-C, a TERM or a closed terminal kills every process it started (its steps' runs and keep-alives;
  the guard ends a heavy job), fails each step whose run it killed (`running`) with `k run was stopped (<signal>)`,
  a stop's failure that the step does not count, releases the device claims its steps hold, releases its lock and
  exits with the signal's code. A resume's
  `needs.json` is moved to `needs-<k>.json` only as its claude starts (nothing awaited between the move and the
  spawn), and `progress.md` says `resumed` then, so a step waiting for its job, or whose job has ended and whose
  resume waits for a machine slot, is left `waiting-heavy`, its `needs.json` and `started` line kept: the next
  `k run` runs the job again and resumes the same conversation, as after a crash (the price, one rerun of a finished
  job in that window). A resume of the owner's answer that waits for a slot is left `waiting-owner` the same way.

## 3. The runner: headless `claude -p` (`plugins.md` seam `runner`)

The command `runner-claude.mjs` builds, every flag from `cli-reference.md` and `headless.md` (fetched 2026-10-18):

```
claude -p
  --output-format json
  [--model <opus|sonnet|haiku|fable>]        aliases documented in cli-reference.md / model-config.md; omitted when unset (§1)
  [--effort <low|medium|high|xhigh|max>]     cli-reference.md; CLAUDE_CODE_EFFORT_LEVEL is the env equivalent; omitted when unset
  --permission-mode <mode>                   headless.md: "a run which sets no mode takes the built-in starting mode", so it is set
  --max-turns <calls>                        cli-reference.md ("No limit by default")
  --max-budget-usd <usd>                     cli-reference.md (print mode only)
  --disallowedTools Agent                    cli-reference.md: "A bare tool name removes the matching tools"; sub-agents.md
  [--tools Read,Edit,Write,Bash,Glob,Grep,Skill --strict-mcp-config]   cli-reference.md; omitted for a step with every tool (below)
  --session-id <uuid>                        cli-reference.md ("must be a valid UUID"): the orchestrator mints it, so the record exists before the run
  --add-dir <other workspace repos the step reads>   cli-reference.md; passed again on resume (sessions.md)
  [--resume <session_id>]                    headless.md: `claude -p "..." --resume "$session_id"`
  < steps/S-n/brief.md                       headless.md: piped stdin, capped at 10 MB
```

- Not `--bare`: it "skips hooks, skills, custom commands, subagents, installed plugins, MCP servers and CLAUDE.md"
  and "never reads OAuth or keychain credentials" (headless.md). The steps need the repo's CLAUDE.md, the PreToolUse
  hooks (kirunak's freeze hook and the workspace's own) and the subscription. Judgement, and a number to check: a
  step on the subscription counts against the same plan the workspace's baseline measured, which is what R12
  compares.
- `cwd` is the task's repo root, so CLAUDE.md, `.claude/settings.local.json` and the project hooks apply, as in an
  interactive session.
- The brief is the prompt, not `--append-system-prompt`. Evidence: the cache is a prefix match "scoped to one machine
  and directory" (prompt-caching.md), so every step with the same cwd, settings and system prompt shares Claude
  Code's own opening context (the system prompt, the tools, CLAUDE.md: tens of thousands of tokens) within the
  cache's lifetime; a per-step system prompt would end the shared prefix early. Judgement: keep the system prompt
  identical across steps, put the step in the user message.
- `--disallowedTools Agent` is the default for `agent` steps (R9: one bounded job). A step marked `fanout` in the
  plan allows it with `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS=<maxAgents − running>` and
  `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=1` ("Set 1 to turn nesting off", sub-agents.md), and the machine guard
  counts the step as 1 + that number.
- **The narrow tool list** (gulnya/k-run-step-models AC-4, E-2): an `agent` or `review` step, its review runs
  included, starts with `--tools Read,Edit,Write,Bash,Glob,Grep,Skill` (one comma-joined value, so the variadic flag
  cannot take a later argument) and `--strict-mcp-config` with no `--mcp-config`, so no MCP server loads. A step with
  `device:` or `tools: all` (§1) gets neither flag and so every tool and the workspace's MCP servers. The list has no
  ToolSearch, so a narrow step has no deferred tool either (WebFetch, WebSearch, Monitor): a step that needs one says
  `tools: all`. The run record keeps the list it started with as `kirunak.tools`, and every resume, keep-alive and
  answer of that conversation takes the list from its first record, so a plan line changed meanwhile does not change
  a conversation's tools, as it does not change its model; a record written before this change has no list, and its
  conversation keeps every tool. A session that names no tools (a bug's fixing session, a bug review) gets no
  `--tools` and keeps its MCP servers (gulnya/headless-tools AC-1). Judgement: every tool's definition and every MCP
  server's are read on every call; a step that uses seven tools pays for those seven. Steps with the narrow list
  share one prompt prefix with each other, not with a step that has every tool.
- The environment also carries `KIRUNAK_TASK=<id>` and `KIRUNAK_STEP=S-n`, so the hooks and `k` verbs inside the
  run know the step (used by `k step note`, by the freeze hook's log, and by the token records). Every commit the
  step makes carries a `Task: <id>` trailer from `KIRUNAK_TASK`, written by the prepare-commit-msg hook, so `k accept`
  counts it as the task's own change (`approval.md` §3 and §4, gulnya/kirunak-accept-shared-repo AC-3).
- The result: the JSON result's documented fields `session_id`, `result`, `total_cost_usd` (with a per-model
  breakdown), `usage` ("covers the main agent loop only") with `cache_creation.ephemeral_5m_input_tokens` and
  `ephemeral_1h_input_tokens`, `model_usage` (totals including subagents), `num_turns`, `duration_ms`, `is_error`,
  `subtype`, `permission_denials`, `errors` (headless.md, prompt-caching.md, agent-sdk/typescript.md). The
  orchestrator writes `steps/S-n/run-<k>.json` before the run starts (the session id, and under `kirunak` its own
  pid `krun`, the claude's pid `claude` once it starts, and the start `started`; no process's start time, and a
  record from before that holds `krunStart` is read by that pid alone) and adds the whole object to it when the run ends, with the end and the exit code; §6
  derives the weight from `model_usage`. A record without a result (`kirunak.result: false`) counts no calls and no
  money.
- `--permission-mode` comes from the workspace's `runner.permissionMode`, default `auto` (judgement: a headless step
  should run as the owner's interactive sessions do; a workspace whose sessions use another mode sets it). A
  behaviour to check in slice 2 before trusting it: a step that hits a prompt no one can answer must fail within the
  timeout, not hang. The orchestrator's timeout (budget minutes) kills the session's wrapper and its tree as the
  default guard does (`killTree`, `plugins.md` §2: TERM, then KILL on macOS and Linux, a background job its claude
  started in a group of its own included; `taskkill /T /F` on Windows, what it started through Git Bash included).
- On resume, pass the same `--add-dir`, `--settings`, `--plugin-dir` flags (sessions.md: they are not remembered).
- **The limits reading** (`limits()`, gulnya/quad-damage AC-9, AC-10, outside the seam): `claude -p "reply with the
  word ok" --model haiku --max-turns 1 --output-format stream-json --verbose --tools ''` (`--tools` takes a list, so
  its empty one goes last), in the temporary folder unless `cwd` names one, its process group (on Windows, its
  process) killed after
  `timeoutMs` (default 2 minutes). The reading is the stream's last `rate_limit_event` whose `unifiedWindows` holds
  `seven_day`: `{ fiveHour: { used, resetsAt } | null, week: { used, resetsAt }, overage }`, `used` its
  utilization in percent, `resetsAt` in epoch seconds, `overage` its `isUsingOverage`, `fiveHour` null when it has no
  `five_hour` (a plan with no 5-hour limit, a verified Ultra one, gulnya/five-hour-optional); a turn refused after the
  event still leaves a reading. Else `{ error }`: the login gone (an `authentication_failed`, or "/login" in its
  words), the session failed, no event, or one without `seven_day`. Evidence: a real reading equal to the status line log's line
  three seconds before (gulnya/quad-damage `evidence/S-2-limits.txt`). Not yet recorded: a logged-out session's stream.
- **A step's stream** (`onMessage`, gulnya/quad-damage AC-11): a step given `onMessage` runs with `--output-format
  stream-json --verbose`, each message handed on as it comes, and its result is the stream's last `result` message;
  Quad Damage's fixing sessions count their tool calls by it and see extra usage or a login gone as it happens.

The brief, `steps/S-n/brief.md`, generated by `k step brief <id> S-n` from a template: the step's `what:` line and the
plan's header (§1), quoted from the plan under their own headings, each left out with its heading when the plan has
none; the task's Goal and the exact AC, E and D lines the step covers (quoted from the frozen file); the inputs with their paths; the outputs it
must write; the rules: bounded (about `calls` calls; more, and it writes `needs.json` `unfinished` and stops, §2); read with ranges; no heavy job (write `needs.json` and stop);
no agents; every result as a file under `steps/S-n/` or `evidence/`, and a `report.md` of at most a page, the
last thing written. A design run's brief quotes the same two from the plan. The reviewer's brief differs
(`review.md` §2): it may not read plan.md, and quotes neither.

## 4. Heavy jobs and the machine guard (R10)

- A `heavy` step and a `needs.json` heavy request both go to the resource guard's `run(job)`, with
  `session: 'kirunak:' + id`, so the guard's `status()` shows which task holds the machine. The core's default guard
  (`plugins.md` §2) is a lock in `$KIRUNAK_HOME/guard/`; a workspace that already has a lock supplies a
  `resourceGuard` plugin over it, so kirunak's jobs and the workspace's other sessions take turns in one queue.
- No agent is alive meanwhile (R9): the `claude -p` process has exited before the job starts. The orchestrator
  itself waits in the queue, not a model. The owner's interactive session, if it started `k run` as a background
  command, is woken only when `k run` ends or prints a keep-alive (§5).
- Device claims go through the same seam (`claim`, `release`), named in the plan step (`device: <id>`, an id from
  the guard's `resources()`) and released when the step ends however it ends, a stop of `k run` included (a step
  still in flight, a resume waiting for its slot among them, gives its device back before `k run` exits).
- The machine guard: `running/<pid>.json` per live step process; `limits()` from the workspace (default
  `maxAgents: 2`; judgement: a laptop runs one build beside two headless sessions, not three; a number to check
  against memory pressure on the machine in slice 2). `k run` refuses to start a step past the cap and says who
  runs. `maxHeavy: 1` is the lock itself. Each pid file is held by the lease beside it, which the `k run` that wrote
  it keeps fresh; a pid file whose process is dead, or whose lease went stale (its `k run` gone, or its pid another
  process's by now), is removed on the next pass (as the default guard treats a dead owner), and one written before
  leases is read by its pid alone. Counting and reserving are one step across processes, inside a short mutex
  (`running/.admit`): an admitted step's reservation, `running/<k-run-pid>-<n>.json`, counts as running while that
  `k run` lives and keeps its lease fresh, becomes the run's pid file by a rename when the run starts (a resume takes
  a slot as a start does), and is removed if the step never starts, by the `k run`'s end or its stop.

## 5. The cache keeper (R11, D9)

**What it tracks.** Every live conversation, in `$KIRUNAK_HOME/sessions/<session_id>.json`: the last call's time,
the context size, the TTL and when the cache expires, what the conversation waits for and the expected wait.

- Headless steps: from the run record (the JSON result's `usage` for the context, the run's end time for the last
  call, the TTL from the settings) and from what the step waits for (a heavy job in the guard's queue, with its
  `estimateMinutes`; a `needs:` step; the owner).
- Interactive sessions: from the status line. The status line command receives, on stdin, `session_id`,
  `transcript_path`, `context_window.current_usage` (`input_tokens`, `cache_creation_input_tokens`,
  `cache_read_input_tokens`), `prompt_cache` (`warm`, `ttl`, `expires_at`, `hit_ratio`), `cost.total_cost_usd`
  (statusline.md, fetched 2026-10-18), and runs every `refreshInterval` seconds when one is set (judgement: 30). So
  the user's status line command gains one line, `node <kirunak>/hooks/statusline-track.mjs`, which reads the same
  stdin and writes the session file (`k install --print` prints it with the path); `k doctor` warns, never fails,
  while neither `statusLine`'s command nor a script it names holds that line, and names the line to add
  (gulnya/cost-untracked-sessions AC-3). Evidence that this is the only
  documented source: "No hook receives token usage or context size" (hooks.md); the transcript's per-message
  `usage` is "internal to Claude Code and changes between versions" (sessions.md), so it stays a fallback, marked
  observed.
- A miss, recorded where it is seen: for an interactive session, a `SessionStart` hook with `source: "resume"`
  receives `context_tokens`, `prompt_cache_likely_expired` and `estimated_cache_write_usd` (hooks.md): the hook
  `hooks/kirunak-session.mjs` appends `{ kind: "miss" | "hit", ... }` to `keeper.jsonl`. For a headless step, the
  first resumed call's `cache_creation` against `cache_read_input_tokens` in the run record says which it was; k run
  records it as the resumed run starts, once it holds its machine slot and its device, so a resume that never starts
  records nothing, and the hook records nothing (the step's env carries `KIRUNAK_STEP`, its session file says
  `kind: "headless"`), so a keep-alive or a resume is counted once. A wait for a slot is not kept warm: it is
  recorded once as a `skip` with the guard's reason.

**When it keeps warm.** The rule, with the weights from the `prices` seam (the default: cache read 0.1, 1-hour
write 2, 5-minute write 1.25, `plugins.md` §2):

- A keep-alive costs one read of the context: `0.1 × C` (its own new tokens are tens, negligible against any C over
  10k). A miss costs writing the whole context again on the next call: `2 × C` at the 1-hour price, against the
  `0.1 × C` the hit would have cost, so a miss loses `1.9 × C`.
- Break-even: `(2 − 0.1) / 0.1 = 19` keep-alives. One keep-alive per interval `i` under the TTL ("Each request
  that hits the cache resets the timer", prompt-caching.md) keeps the cache for `19 × i` before the keep-alives have
  cost what one miss would. At `i = 55` minutes that is **17.4 hours**; at 50 minutes, 15.8 hours. R11's "about 17
  hours" checks out at 55-minute intervals. Judgement: use 50 minutes (`keeper.intervalMinutes`), because a
  keep-alive on a loaded machine can start late and a 5-minute margin is too thin; the threshold is then
  `19 × 50 min = 15.8 h`, derived from the prices seam and the interval as `keepWhileWaitUnderMinutes: 950`, so a
  price change moves it.
- Under a 5-minute cache (API key, or a subscription past its plan, prompt-caching.md): write 1.25, break-even
  `(1.25 − 0.1) / 0.1 = 11.5` intervals of 4.5 minutes, **52 minutes**. The keeper reads the TTL per conversation
  and uses the matching number; a keep-alive under 5 minutes every 4.5 minutes is only worth it for a short wait.
- The model multiplier cancels: both sides of the comparison are the same conversation.
- A keep-alive is sent only to a conversation that **will** resume: a heavy job is queued for it, or the input it
  waits for is produced by a step that is ready or running, or the owner's session has a `k run` in the
  background. A conversation that waits for the owner is never kept (the wait is unbounded); it is recorded as
  `skip: owner`.

**How it keeps warm.** For a headless conversation: `claude -p --resume <session_id> --max-turns 1
--output-format json "keep-alive: reply with the word ok"` with the same flags as the step (§3); the run record
goes to `steps/S-n/keep-<k>.json`, so the keep-alive's cost is in the step's total. It goes at
`expires_at − (TTL − interval)`, one per interval: 10 minutes before a 1-hour cache's expiry at the default
`keeper.intervalMinutes` of 50, 30 s before a 5-minute cache's at 4.5. One turn has 5 minutes: a
keep-alive still running then is killed with its tree, and the keeping ends. One that wrote more than it read came
after the expiry, and the next would too: it is recorded as a miss, and the keeping ends with a `skip` saying why.
For the owner's interactive
session: a background command the session itself started, whose end wakes the session: `k keep --session <name>`,
run with the Bash tool's `run_in_background`, ends at that same time when the expected wait justifies it, and
the session's wake-up turn is the keep-alive. Judgement: the keeper never injects a turn into an interactive session
any other way; there is no documented way, and a background command's end is the one wake-up a session already
gets.

**What it records** (`keeper.jsonl`, one line each): `{ ts, session, kind: keepalive | miss | hit | skip,
context, ttl, expectedWaitMin, reason, costWeight }`. `k keeper report` sums keep-alives and misses per task and per
week: the numbers R11 asks for, and the ones to compare with the workspace's baseline (§6).

### The handover: a compaction at the step boundary

A session working a task carries every earlier step in its context, and each call reads all of it again. The
handover lets Claude Code's own automatic compaction do the forgetting, at a moment kirunak chooses: once the context
passes the **handover size**, the session compacts at the next **step boundary** (no step it started is running), and
kirunak puts the task's files and state back. The session stays interactive; nobody types anything. A compaction in
the middle of a step waits for the **mid-step limit**, by default 167,000 tokens of context (a 200,000 window), the
least weight measured: a step whose context passes it is compacted in its middle. The pieces are `hooks/kirunak-compact.mjs` with its rules in `hooks/compact-rules.mjs`
(PreCompact), `hooks/compact-start.mjs` (SessionStart) and `hooks/compact-clear.mjs` (SessionEnd), the agent records
and the turn flag in the escalation hook (`approval.md` §7), and `k install` and `k doctor`. Facts about Claude Code
come from its hooks and settings pages (hooks.md, settings.md on code.claude.com) and from probes of Claude Code
2.1.310; the rest is judgement.

**The numbers.** `SLACK` = 33,000: Claude Code compacts at the window − min(max output, 20,000) − 13,000, and every
model kirunak runs has a max output of at least 20,000, so the threshold `T` is the window − 33,000. `LAG` = 100,000:
the most one request adds past the transcript's last usage (Claude Code checks the request about to go out; the
transcript lags it by the last tool results); in two weeks of real main transcripts (22,509 steps between two usages)
the largest step was 89,288, so the usage review checks the number again against each week's largest. `OVERSHOOT` =
50,000: an agent this far past `T` is having its compactions held by us. `AGENT_FRESH_S` = 300 s: an agent record with
no end counts as running for attribution only when its own transcript was written this recently before the fire
(R3.2). `IDLE_MIN` = 50 minutes: idle compaction fires
after about 54 minutes on the 1-hour cache. `CAP` = 9,500 characters: an additionalContext string over 10,000 is filed
and the model gets a preview instead. `EXPECT_S` = 180 s: how recent PreCompact's `expect`, or the main transcript's
compaction boundary, must be for SessionStart to put the task back (R5.2). `BOUNDARY_WAIT_S` = 5 s: how long a
SessionStart part with no `expect` waits for that boundary, which Claude Code writes after SessionStart starts (70 ms
after, seen live), or for the state part's decision, reading again every 250 ms (R5.2a); with the 8 s `k status` and
`k waiting` are given, the state part ends within 13 s, inside the parts' 20 s timeout. `CLEAR_S` = 120 s: how recent SessionEnd's
`cleared.json` must be for SessionStart `clear` to join the old id (R5.3). `PARTS_S` = 20 s: the parts' timeout, and how
recent the state part's decision must be for the other three parts to take it (R5.2). `PRUNE_DAYS` = 14 days:
`compact/*.json` untouched this long are removed (R5.5). `PROJECT_ROOT` = `main`: which folder's
`.claude/settings.local.json` a session reads (R2.7). The handover size's default, 150,000, was measured on a week of
real sessions as the size with the least total weight read. The mid-step limit's default, 167,000 (a 200,000 window),
was measured on the same week, replayed again with plain windows from 150,000 to 1,000,000 and handovers under
mid-step limits from a 200,000 to a 400,000 window, as the least weight with the task put back: 28.4% under the
500,000 window those sessions had, against 12.1% under with the mid-step limit at that window.

**R1 The step boundary.** progress.md is the only record of a step worked by hand.
- **R1.1** `runningBy(progressText, sessions, dir)` (lib/steps.mjs) lists the steps whose last event line is
  `started` or `resumed`, whose `started` line names `session <id>` with an id in `sessions`, and with no
  `steps/<step>/needs.json` (a step waiting for the owner or a heavy job is paused, not running). A boundary is an
  empty list.
- **R1.2** `sessions` is the session's chain: its own id and every `previous` id in `sessions/<id>.json`, so a step
  started before `/clear` is still this session's.
- **R1.3** A `started` line with no session (by hand) or k run's label never holds this session's compaction.
- **R1.4** A boundary no fire saw: a step finished and the next started in one command (`k step finish … && k step
  start …`), no request between, so no fire finds the list empty. The first block of a fire with the context at least
  `T` (the main's compaction due, whoever fired; an agent's fire below `T` is held with the main's, R3.4, and records
  nothing) is kept in `compact/<session>.json` as `blocked: { at, line }`, its time and the lines progress.md had; a
  later block leaves it. A later fire with a step running is allowed (R4.8a) when a line after those ends a step
  (`finished`, `failed`, `waiting`) and leaves none of the chain running (R1.1), in file order, whatever the minutes
  say (`boundarySince`, lib/steps.mjs); when progress.md has fewer lines now, or was not read at the block, the lines
  stamped after the block's minute count. The record goes with every allow that records `expect` and with the main's
  compaction (SessionStart's state part, R5.2).

**R2 What the hook reads.**
- **R2.1** The context: the main transcript's last assistant entry, `input_tokens + cache_creation_input_tokens +
  cache_read_input_tokens` (the status line's formula), read from the file's tail, 256 KB then four times as much
  each time until a read holds one or reaches the file's start, at most 64 MB (large tool results after it,
  gulnya/compact-ctx-past-tail); none → unknown.
- **R2.2** The lag: the context read is a lower bound on the real one, late by at most `LAG`.
- **R2.3** The model: the last assistant entry's, else the escalation record's.
- **R2.4** The model's window: `sessions/<id>.json` `window` when the status line's tracker wrote it, else a table
  (ids with `[1m]`, and the Haiku, Opus and Sonnet 5.5 and Fable 5.1 ids → 1,000,000; any other → 200,000, the
  documented default, on which the hook holds at most one request).
- **R2.5** The window in force, as Claude Code resolves it: `CLAUDE_CODE_AUTO_COMPACT_WINDOW` beats everything; else
  the first file that sets `modelSettings.<model>.autoCompactWindow` or `autoCompactWindow` (the per-model key wins
  inside a file, the higher file across files): `<root>/.claude/settings.local.json`, a local file an older Claude
  Code left in the starting folder, the starting folder's `.claude/settings.json`, the user's
  `settings.json` (`CLAUDE_CONFIG_DIR`, else `~/.claude`). `windowSetting` returns `{ window, from: { kind, file, key },
  kirunak }`; `kirunak` is true only when a project file set it and the root is one of config.json's `compact.roots`.
  `--settings` and managed settings cannot be seen.
- **R2.6** The threshold `T` = the window, clamped to [100,000, the model's window], − `SLACK`: 150,000 with the
  default handover window of 183,000.
- **R2.7** The project root: Claude Code reads the local file at the repository root for a session started in a
  subfolder, and the main checkout's for a worktree (settings.md), except outside git, at the home folder or when
  the root is not the user's. `projectRoot(cwd)` mirrors it with node:fs alone (a walk up to `.git`; a `.git` file
  naming `<main>/.git/worktrees/<name>`), returning a real path. A probe found the same window from a repo's root, a
  subfolder and a worktree, so `PROJECT_ROOT` is `main`; `k install` writes where the same function says Claude Code
  reads, so the two agree either way.

**R3 Whose compaction it is.** PreCompact names no agent: a subagent's own compaction reaches the hook with the main
session's ids, at the same `T`. Each fire is attributed from what the hook can know.
- **R3.1** The turn flag: the escalation hook writes `turn: { state, at, promptId }` into `escalate/<session>.json`,
  `open` on each main-session UserPromptSubmit, `closed` on Stop.
- **R3.2** The running agents' contexts: for each agent record with no `ended`, the last usage of its own transcript,
  read with its sidechain entries (every entry of an agent's transcript is marked `isSidechain`; the main
  transcript's reading, R2.1, passes over them). A record whose transcript (`<session>/subagents/agent-<id>.jsonl`
  beside the main one) is missing or was last written more than `AGENT_FRESH_S` before the fire is stale, logged as
  `{ id, ctx: null, stale: true }` and never counted: an end that was never written (a record made before
  SubagentStop matched every agent, with no Stop since to mark it ended, R6.5) leaves an old context past `T` that
  would take the main's fire for an agent's. An agent compacts just before a request, which follows a write to its
  transcript, so a running agent's own fire always finds it fresh.
- **R3.3** Attribution, the first row that applies: (1) no turn record → as open; (2) a running agent at least
  `OVERSHOOT` past `T` → an agent's, starving: allow; (3) the turn open and the context more than `LAG` under `T` →
  not the main's; (4) the turn closed less than `IDLE_MIN` ago → not the main's (no request between turns); (5) else
  the main's, and R4 decides.
- **R3.4** What remains: an agent's fire while the main is within `LAG` of `T` mid-step is held with the main's, at
  most `OVERSHOOT` tokens longer; a stale closed turn lets one mid-step compaction through. Both are logged. Never
  holding while any agent runs would break the boundary for every step worked through an agent.

**R4 PreCompact, the rule table** (matcher `auto|manual`), cheapest reads first:
- **R4.1** `KIRUNAK_STEP` set (a `k run` step): exit at once, nothing read or written.
- **R4.2** A manual `/compact`: allow, and record `expect`.
- **R4.3** config.json missing, `compact.enabled: false`, no session id, or anything unreadable: allow (`state
  unreadable`).
- **R4.3a** The window in force is not a workspace root's (the user's own, the variable's or none): allow (`user's
  window`). A session outside every workspace repo (an ordinary chat, a project without kirunak) is never held.
- **R4.4** The context unknown: allow (the limit cannot be bounded).
- **R4.5** Attributed to an agent (R3.3 rows 2-4): allow.
- **R4.6** The context at least the limit, `min(LIMIT, the model's window − SLACK − LAG)`: allow, record `expect`.
  `LIMIT` is `compact.midStepLimit` when a number (by default 167,000), compared with the transcript's context
  directly, so a limit above `T` holds the band between them: on a 1M model with the handover at 150,000, a fire at
  160,000 in the middle of a step is held and one at 167,000 let through. For `'user'` it is the user's own window for
  this model, read live from their file (its `modelSettings.<model>.autoCompactWindow`, else its `autoCompactWindow`,
  else the model's window): on a 1M model with a user window of 500,000 the allow comes with the real context between
  500k and 600k, past the 467k the user's own window compacts at; with no window set the limit is 867,000, so the held
  request is under 967,000. On a 200k model the limit is 67,000, under `T`, and the hook holds at most one request.
- **R4.7** No task in `sessions/<id>.json`: block (a session with no task in a workspace repo compacts at the mid-step
  limit, never at the handover size).
- **R4.7a** No task, and the turn closed by a Stop at least `IDLE_MIN` ago: allow (`idle, no task`), record `expect`;
  Claude Code's idle compaction goes through as without kirunak. A session holding a task keeps R4.8 and R4.9.
- **R4.8** A step of the chain running (R1.1): block, `kirunak: S-n is running; the compaction waits for the step
  boundary`. The reason reaches nobody: a block of an automatic compaction shows nothing and costs no tokens.
- **R4.8a** A step running, but a boundary passed since the first block's record (R1.4): allow (`boundary passed`),
  record `expect`; checked before R4.8's block.
- **R4.9** Otherwise, a boundary: allow, record `expect`.
- **The log.** Every decision is one JSON line of `compact.log`: `{ ts, session, cwd, trigger, ctx, model, window: {
  value, from }, T, limit, turn, agents, steps, decision, row, why }`; the usage review counts its `why`.

**R5 SessionStart after a compaction or `/clear`** (matcher `compact|clear`).
- **R5.1** Four parts, four hook entries (`--part state|task|plan|progress`, `timeout: 20`), since each
  additionalContext string is capped alone; each at most `CAP` characters with a label `kirunak, after a compaction
  (part k of 4): <name>`, cut at a line end with the whole file's path. `task`: task.md whole. `plan`: plan.md's header
  and the blocks of the steps not finished (still too long: the running, paused and ready ones, a paused step being one
  waiting for a heavy job or the owner's answer). `progress`: the end of progress.md. `state`: the task and its title,
  the running steps with their start, `k status --session <id>`, `k waiting`'s rows for the task, the running agents
  (description, type, id, output file, launched, by: the records with no end whose transcript is fresh, R3.2), apart
  from them the quiet ones, one short line each (`no end recorded, quiet since HH:MM`, the transcript's last write in
  local time: finished with no end written, or waiting on a long tool, so kept), a record with no transcript left
  out, the shell tasks of the last Stop, and three sentences telling the
  model it is the same session and to go on from progress.md's last line without starting a step or asking the owner
  again. The entries run in parallel in any order, so no part refers to another's place.
- **R5.2** Only the main session's compaction gets the parts: PreCompact records `expect: { at, why, ctx }` in
  `compact/<session>.json` on every allow it attributes to the main (R4.2, R4.6, R4.7a, R4.8a, R4.9); SessionStart adds
  the parts when `expect` is under 180 s old, else when the main transcript's tail holds a compaction boundary newer
  than its last assistant entry and under 180 s old, else nothing. `expect` is consumed. The state part records the
  boundary's time as `fire.boundaryAt`; the same boundary seen again (an agent compacting within 180 s of a `/compact`
  or an idle compaction, with no request between) is `boundary already put back`, and gets nothing. The four entries run
  in parallel, so only the state part decides: it consumes `expect` (after `/clear`, `cleared.json`) and records its
  decision as `fire` (`joined`); a task, plan or progress part takes a decision under `PARTS_S` (20 s) old as its own,
  and decides as above when there is none. The risk: an agent whose SessionStart comes within 20 s of the main's, its
  own parts running before its state part, gets the three files (the state part, never).
- **R5.2a** SessionStart `compact` runs before Claude Code writes the main transcript's compact_boundary entry (seen
  live: SessionStart at 07:48:58.297, the boundary stamped 07:48:58.367), so a boundary looked for once is never
  found. A part with no `expect`, no `fire` it takes (the state part takes none) and no boundary yet, in a session
  holding a task, reads `compact/<session>.json` and the transcript's tail again every 250 ms for up to
  `BOUNDARY_WAIT_S`; the first to show decides as R5.2 says: a boundary newer than the fire's `EXPECT_S` window is
  the main's compaction (`boundary seen`), and the state part's `fire` is taken by the other three, so no part
  decides before the boundary is written and all four agree. Nothing in that time: `not the main's`, about 5 s
  late. A session with no task waits for nothing, since nothing is put back, and its log says `no task`. A part with
  `expect` waits for nothing either, so the state part records `boundaryAt` only when the boundary is already written.
- **R5.3** After `/clear`: SessionEnd (`clear`, `timeout: 5`) under the old id writes `compact/cleared.json` when its
  sessions file holds a task, and removes it otherwise (after a task is done nothing is put back); SessionStart
  `clear` under the new id, within 120 s and from the same folder, writes `sessions/<new>.json` with the task and the
  chain, marks the old file `clearedTo`, and adds the four parts labelled after `/clear`.
- **R5.4** A manual `/compact` gets the parts as an automatic one (R4.2 records `expect`).
- **R5.5** `compact/*.json` untouched for 14 days are pruned; `compact.log` never.

**R6 The agent records**, kept by the escalation hook in `escalate/<session>.json` `agents`.
- **R6.1** A launch records `description` and `outputFile`; a foreground agent's launch, which fires at its end, is
  recorded ended.
- **R6.2** Every named agent's end is recorded: SubagentStop's matcher is `.+`, which keeps out Claude Code's internal
  agents (their type is empty); which agents lift an escalation block is still the hook's own check.
- **R6.3** The running agents are the records with no `ended`; attribution counts only the fresh ones (R3.2).
- **R6.4** The turn flag (R3.1): UserPromptSubmit without `agent_id` opens it, Stop closes it.
- **R6.5** Stop's `background_tasks` is kept as `tasks: { at, list }`; an agent record older than the snapshot with
  no entry in it is marked ended by the snapshot. Its `shell` entries are the background shell tasks R5.1 lists.
- **R6.6** One writer per file: the escalation hook writes `escalate/<session>.json`, the compact hook writes
  `compact/` and `compact.log`, and `sessions/<id>.json` is written through `updateSession` only. Inside the compact
  hook, the PreCompact hook and SessionStart's state part can write `compact/<session>.json` at once, so each reads,
  changes and writes it under its lock (`<file>.lock`, as the escalation hook's state files); a lock not free within
  about 100 ms skips the write, never the decision.

**R7 The workspace settings** (`plugins.md` §3, `compact`).
- **R7.1** `compact: { enabled: true, handoverSize: 150000, midStepLimit: 167000, alsoIn: [] }`, merged as `hook` is;
  `midStepLimit` is a context (167,000 is a 200,000 window), or `'user'` for the user's own window as a workspace's
  choice; `alsoIn` folders are expanded and made real as the repos' roots are, and count as the workspace's for R4.3a.
- **R7.2** Checked at load: `enabled` a boolean; `handoverSize + SLACK` in [100,000, 1,000,000]; `midStepLimit`
  `'user'` or a whole number above `handoverSize` (at or under it, a compaction in the middle of a step would never
  wait for the boundary) up to 967,000; `alsoIn` a list of folders. For `'user'` the same check is made by `k doctor`,
  where the value is known.
- **R7.3** config.json carries `compact: { enabled, handoverSize, window, midStepLimit, roots }`, `roots` the real paths
  whose local file holds the window (a worktree root's main checkout), so the hook reads one file. `window` is also
  how `k install` knows its own earlier value.
- **R7.4** `k run`'s steps keep their compaction point: a step runs in its repo's root, whose file now sets the
  handover window, so its environment sets `CLAUDE_CODE_AUTO_COMPACT_WINDOW` to the user's own window for the step's
  model, else 1,000,000 (Claude Code cuts it to the model's own window), never `midStepLimit`, which is for interactive
  sessions; none with `enabled: false`.

**R8 `k install` and `k doctor`.**
- **R8.1** The wiring, in the user's settings file as kirunak's other hooks: PreCompact `auto|manual` (`timeout: 10`),
  SessionEnd `clear` (`timeout: 5`), SessionStart `compact|clear` as four blocks, one per part (`timeout: 20`), each
  recognised by its own command pattern, so one part's block is never taken for another's. A block of its own whose
  command, matcher or timeout differs from these is rewritten to them, the note naming the timeout found and the new
  one (gulnya/kirunak-install-hook-timeouts), as every block k install wires is. They run in every session;
  R4.3a keeps them quiet outside the workspace.
- **R8.2** The window per root: `handoverSize + SLACK` into `<projectRoot(root)>/.claude/settings.local.json` for each
  repo and `alsoIn` folder, after checking everything. A file git tracks is named and not written (a window there would
  be committed). A file that is not a JSON object is named and skipped; the others still get theirs. Then the first
  case that matches: (a) no window in the local file and none in the shared `.claude/settings.json` → written, every
  other key and the file's indent kept, `.claude` made when missing; (b) already the handover window → nothing;
  (c) kirunak's earlier window (config.json's `compact.window`) → replaced; (d) any other value, the user's own → kept
  and named; (e) a window in the committed shared file and none in the local one → nothing written, named (a local
  key would silently beat the repo's). Beside them, (f) a `modelSettings.<model>.autoCompactWindow` in the local file
  is named (it beats the handover window for that model), and (g) `CLAUDE_CODE_AUTO_COMPACT_WINDOW` in the shell or in
  a settings file's `env` is named (it beats every setting); inside a `k run` step (`KIRUNAK_TASK` and `KIRUNAK_STEP`
  set) the shell's is named as k run's own (R7.4), and `k doctor` fails it only at a value other than the window k run
  sets for the model the step runs on, naming both; a step whose task or step is gone reads as outside one
  (gulnya/kirunak-doctor-in-step). With `enabled: false`, kirunak's own window is removed
  and any other kept. Then, when git does not ignore the file (`git check-ignore`), `/.claude/settings.local.json` is
  added to the repo's own excludes file (`git rev-parse --git-path info/exclude`, shared with its worktrees); never
  the committed `.gitignore` and never the global excludes file, which is Claude Code's. The user's settings file is
  never written for the window; its `autoCompactWindow` holds outside the workspace repos and in `k run`'s steps
  (R7.4), and is the mid-step limit too when `midStepLimit` is `'user'`: `k install` names it and each
  `modelSettings.<model>.autoCompactWindow` there as the user's, kept, in the lines `k doctor` prints (R8.3). Before
  `k init`, no roots: the line says the next `k install` writes them.
- **R8.3** `k doctor`: `compact (<module> | kirunak's defaults): handover size, window, mid-step limit`, a number named
  with its window (`167000 (a 200000 window)`) and noting a user window under that window, `'user'` with the user's
  own window and its per-model values, failing one not above the handover size (R7.2); the compact hook's wiring, failing a block whose matcher or
  timeout is not R8.1's (naming both timeouts, as the escalation hook's line does with its 10 s); per root
  the window, ignored by git, or the case that keeps it out (failing until the user acts); the user's own window,
  named and never failed; `here`, the window a session started in this folder gets and from where, and that outside
  the roots the hook never blocks; and the window of this session's model, failing a model not in R2.4's table.
- **R8.4** These docs: the install section of README.md, `plugins.md` §3 and this section.
- **R8.5** Undoing it: nothing of the user's changes, so nothing needs restoring; `compact.enabled: false` and
  `k install` take kirunak's window back out of every root.
- **R8.6** Agents inherit their session's compaction window, so in a workspace repo an agent compacts near the
  handover size too. A ladder rung's `autoCompactWindow` (design/plugins.md §3) goes into that rung agent's
  frontmatter, which beats the inherited window: a long design or review agent keeps its own point. A workspace's
  own agents set the same key in their own frontmatter.

## 6. Token records (R12)

- Every run record (`run-<k>.json`, `keep-<k>.json`) carries the result's `model_usage`; `k cost <id>` folds them
  with the `prices` seam: `weight = Σ_model mult(model) × (input + 1.25 × cw5m + 2 × cw1h + 0.1 × cr + 5 × out)`
  with the default weights, in units of one base input token of the reference model. It prints per step and per
  task: weight, `total_cost_usd` (list price, client-side, cost-tracking.md), calls (`num_turns`), misses, and the
  median context per call.
- **The run records stay out of git; their numbers go into `done.json`, and `cost.md` is generated from them.**
  `run-<k>.json` and `keep-<k>.json` are read on disk while the task runs (`k run`'s resumes and stopped runs, `k
  cost`), and a run's record is complete only after its step's `k step finish`, so nothing commits them: the step
  folder's `.gitignore` leaves them out, with a heavy job's `heavy-<k>.json` and its whole log (the owner, 2026-10-19),
  beside a review's copies (`review.md` §1); numbered names only, so a step's own `run-summary.json` is the step's. `k
  accept` records the task's cost in `done.json` as `cost`: per step and in total the weight, USD, calls, runs and
  median context (tokens to whole numbers, USD to four places), with the keeper's counts and the baseline's comparisons,
  or `{ "error": why }` when they cannot be read, which never stops the accept. It commits `cost.md` with it, rendered
  from those numbers alone (`lib/cost-md.mjs`), so a later change of prices or baseline never changes it (the owner,
  2026-10-19: "Json is not human friendly at all", then "Can we make it generated? We know rules"). `k cost <id>
  --write` writes it again; the git hook refuses a `cost.md` that is not that rendering (`approval.md` §3), and the
  freeze hook a hand edit (§2).
- **The baseline is the workspace's.** A workspace that wants R12's comparison supplies `baseline` in its config
  (`plugins.md` §3): a JSON file it measured before kirunak, in the same weight unit:

```json
{
  "period": { "from": "2026-09-01", "to": "2026-09-14" },
  "contextPerCall": { "median": 150000, "p90": 400000 },
  "over": { "threshold": 300000, "share": 0.2 },
  "weightPerRepoDay": { "weather": 9.5e6 },
  "missRate": 0.05
}
```

  (the numbers are invented). Judgement: a baseline measured from past transcripts usually has no per-task number,
  only per call and per period, so `k cost --baseline` prints only comparisons that exist: the median and p90 context
  per call of the task's steps against the baseline's; the share of calls over the threshold; the task's weight
  against the baseline's weight in the same repo over the same number of working days; keep-alives and misses
  against the miss rate. Honest numbers that exist, rather than a per-task figure the baseline cannot give. With no
  baseline, `k cost` prints the task's own numbers only.
- The interactive session's own usage for a task (the intake, the owner's turns) comes from the status line's
  `cost.total_cost_usd` and `context_window` per session file, summed by `k cost` for sessions whose
  `sessions/<id>.json` names the task (`k start <id>` sets it, `boards.md` §4). Only the tracker writes that cost, so
  a session file without one was never measured: `done.json` keeps how many held one (`interactive.tracked`), and
  `k cost` and `cost.md` say `cost not tracked (the status line does not run kirunak's tracker)` when none did and
  `<n> of them not tracked` beside the money when some did not, never `0.00 USD` for an unknown
  (gulnya/cost-untracked-sessions AC-1, AC-2). A `done.json` written before `tracked` renders as it was committed.
- `k usage` joins a session's calls to its task by the same link, read from the log as well as from the live file:
  `k start` appends `{ session, task, since }` to `sessions/links.jsonl`, a /clear's carry does the same for the new
  id, and the release appends `{ session, task, until }` before it deletes `sessions/<id>.json`. A hold runs from its
  `since` to its `until`, the latest `since` winning, and a call after the release is in no task; a line that cannot
  be read is skipped and counted on `tasks.txt`'s first line (lib/links.mjs; gulnya/usage-improve-11-22 AC-1, AC-2,
  E-1, E-2).
  A step holds the session only while it runs, whatever task it is of: after another task's step the session's calls
  count to its own link's task again, and only a session no link holds falls back to the task of the step it last
  started (lib/usage/tasks.mjs's `joinOf`; gulnya/usage-improve-11-22 AC-4, AC-5, D-1).
- An agent is told to hand over before it grows long: `hooks/kirunak-count.mjs`, which `k install` wires on
  PostToolUse with no matcher (every tool call is a call) and `k doctor` reads, counts each agent of a session apart
  (the input's `agent_id`) in `<KIRUNAK_HOME>/counts/<session>.json`. At the agent's 75th call it adds "About 25 calls
  are left for this agent: finish the piece in hand, and write what is left to a handoff file by call 100.", at its
  100th "Return now with the short report and the handoff file's path.", each once, as `additionalContext`. A main
  session's call gets no agent notice. It never blocks and fails open: input it cannot read or a count file it cannot
  write lets the call through silent (gulnya/usage-improve-11-22 AC-15).
- Work in the task's own session moves into steps: the same hook, in a main session that holds a task (its session
  file's `task`) and is not a k run step (no `KIRUNAK_STEP`), counts a stretch outside any step. A Bash call running
  `k step start` begins a step, whose calls are not counted; one running `k step finish` or `k step fail` ends it and
  starts a new stretch. A stretch counts its calls and its context growth (the transcript tail's last call's context
  minus the stretch's first call's), kept in the count file's `main`. At 150 calls or 150,000 tokens of growth, once
  per stretch, it adds a notice naming the plan's next step (the first ready one, else the first not finished, read
  through lib/held.mjs, lib/plan.mjs and lib/steps.mjs's `stepStates` only then) and `k run <id>`, and offering `k
  handoff <id>` and a fresh session; a plan it cannot read gives the notice without a step. A session holding no task
  counts nothing (gulnya/usage-improve-11-22 AC-12).

## 7. Requirements this file satisfies

R8 (§1), R9 (§1 inputs, §2 including the ladder, §3 `--disallowedTools Agent`), R10 (§4), R11 and D9 (§5, with the
handover, its rules R1.1 to R8.6), R12 (§6), R31 (§3, `KIRUNAK_TASK` for a step's `Task:` trailer),
R34 (§3, the limits reading and a step's stream).
