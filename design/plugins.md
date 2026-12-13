# The plugin interface: seams, contracts, loading

Design (D1, D2, D3, R2, R10, R12, R15, R17, R18, R19). Each choice is marked **evidence** (with its source) or
**judgement**. Index: `README.md`.

## 1. Shape of the core

- One Node package (this repo), ESM, no dependencies beyond `node:` modules, tests with `node:test` (R19). Judgement:
  no dependency means installing is a clone, and a hook that runs on every tool call starts fast. The package
  declares `"engines": { "node": ">=22" }` (judgement: ESM and `node:test` are stable there).
- The command is `bin/k.mjs`, reached as `k`: the owner puts it on PATH once (`npm link`, or a link from a directory
  on PATH to `<kirunak>/bin/k.mjs`), so `! k approve weather/x` is short to type (D7). Every verb reads `--json` for
  the front ends.
- The core knows: the task grammar (`task-files.md`), the states, the approval record, the plan and step model, the
  review grammar, the cache keeper, the local board. It knows nothing of any workspace's repos, build tools, locks,
  devices or house rules (D2): those come through the seams below and the workspace config (§3).

## 2. Seams

A seam is a name, a contract (the functions an implementation must have, with their arguments and results) and a
policy (one implementation or many). The core ships a default for every seam it cannot run without; a workspace's
own implementations live in the workspace's repo, beside its config (D2).

| Seam | Policy | Contract (every function may be async) | Default in core | What a workspace may supply |
| --- | --- | --- | --- | --- |
| `checklist` | many, merged in load order | `aspects(task) → [{ id, title, question, edgeCases: [string], sources: [string], appliesWhen?: (task) → boolean }]` | `checklist-default.mjs`, loaded only while no workspace plugin provides a checklist: seven aspects any change can be asked about (`intake.md` §3); `k intake` still refuses a checklist that gives no aspect | its aspects, from its own rules (`intake.md` §3), in place of the default |
| `storage` | one | `repos() → [{ name, root }]`, `queuePath() → path`, `read(path)`, `write(path, text)`, `exists(path)`, `hash(path) → "sha256:…"`, `commit(root, paths, message, env?) → sha`, `head(root) → sha`, `diff(root, base, head, exclude?) → patch` (leaving out the paths in `exclude`), `changedSince(root, sha, exclude?) → [path]` (likewise) | `storage-git.mjs`: files on disk, git for commit, hash, diff | none needed; the config names the repos (§3) |
| `resourceGuard` | one | `run(job: { session, step?, what, maxMinutes, expectMinutes, pieceMinutes?, fullRerun?, command: [argv], cwd, say?, started?, output? }) → { exitCode, log, refused? }` (`step`: the plan step's id, given by k run for every job it runs for a step; `fullRerun`: given only for a `[heavy]` step whose plan block says `full-rerun: <why>`, that why, which asks the guard to run the job in full past a rule of its own that would refuse a full rerun after a failed one; a guard must accept both, and one with no such rule ignores them; `refused: true`, with `exitCode` 2 and the why in `log`: the guard refused the job before it queued and ran nothing, and k run leaves the step pending, counts no failure, withdraws no sign-off and writes the step's `failure-N.md` as a refusal with that log (gulnya/k-run-no-full-rerun AC-1, AC-2, E-1); `output(chunk, 'stdout' \| 'stderr')`: given by `k heavy -- <command>`, the command's output as it comes; a guard that never calls it has its `log` printed at the end; `expectMinutes`: the length the step stated, or null; a guard may order its queue by it and must accept it; `pieceMinutes`: given only for a job that can resume (a `[heavy]` step's `resumable: yes`, a needs.json heavy job's `resumable: true`), the workspace's `plan.shortMinutes`; a guard may run such a job in pieces that long, each queued on its own with its deadline, the next queued when the job says work is left, and returns once the job ends; it must accept it, and one that runs every job whole changes nothing; `started()`: called once the guard holds the lock, just before the command starts, where k run takes a `[heavy]` step's checkout; a guard that never calls it leaves the one taken before the wait), `status() → { held: {session, what, since, orphan?} \| null, queued: [...] , estimateMinutes }`, `claim(resource, by, why, hours?)`, `release(resource, by)`, `resources() → [{ id, name, state }]`; optional `queue() → { now, first, held, waiting }` for `k heavy`: `now` its clock (ISO), `first` the session served before all or null, `held` null or `{ session, what, since, pid, expectMinutes, maxMinutes, kind, usualMinutes }`, `waiting` `[{ session, what, queuedAt, pid, expectMinutes, maxMinutes, kind, usualMinutes }]` already in the order the guard will serve it, a dead process's job left out (minutes a number or null: the stated length, the max, the guard's usual for the job; `kind` a string or null); the core ranks nothing, and without it `k heavy` says so | `resource-guard-local.mjs`: one job at a time, a lock in the state folder (§4), every job whole (`pieceMinutes` taken, unused); its `queue()` in the order the jobs came, the usual the median of the same `what` | a plugin over a lock and device claims it already has |
| `machineGuard` | one | `limits() → { maxAgents, maxHeavy }`, `running() → [{ pid, task, step, session, since }]` (session and since name a step's run; `since` is its process's start, within seconds) | `machine-guard-pids.mjs`: pid files under the state folder (§4); limits from the config, default `{ maxAgents: 2, maxHeavy: 1 }` | the default, with its own limits |
| `runner` | one | `start(step: { brief, prompt, cwd, sessionId, resume?, model, effort, maxTurns, maxBudgetUsd, permissionMode, allowedTools, disallowedTools, deny?, addDirs, env }) → { pid, sessionId, done: Promise<{ exitCode, result, usage }> }`, `keepAlive(sessionId, cwd, step) → { pid, done: Promise<{ exitCode, result, usage }> }`; `deny` (a review step's, `review.md` §1) is a list of permission deny rules in Claude Code's syntax that the run, and a keep-alive given the same step, may not break, and a run given `deny` starts with auto memory off; `pid` is its wrapper's (`lib/wrap.mjs`), since the orchestrator ends a run with `killTree(pid)` of `lib/os.mjs` (past its time, on a stop, and a dead `k run`'s left-over claude): on macOS and Linux the wrapper leads its own process group, whose signals reach every descendant, and on Windows `taskkill /PID <pid> /T /F` ends it and every process still running under it, and `start` returns it as soon as the process exists, since its start is recorded beside it; `onMessage` in a step, when given, gets each message of the run's stream as it comes (Quad Damage's fixing sessions count their tool calls by it); and, outside the seam and optional, `limits({ cwd, env, timeoutMs }) → { fiveHour: { used, resetsAt } | null, week: { used, resetsAt }, overage }` or `{ error }`, the plan's windows in percent and epoch seconds (`fiveHour` null for a plan with no 5-hour window, gulnya/five-hour-optional), which Quad Damage reads before every session (gulnya/quad-damage AC-9, AC-10): a runner without it gives no reading, and a run stops at its first session | `runner-claude.mjs`: headless `claude -p` (`orchestrator.md` §3) | the default |
| `handoff` | many, merged in load order | `targets({ task, session, cwd }) → [{ where, what }]`, `release({ task, session, cwd }) → [{ resource, line }]` | `handoff-notes.mjs`: the handoff goes to the task's `handoff.md`; releases the session's own kirunak state (its `sessions/` file, the default guard's claims and queue line) | where its sessions keep handoffs, and what else a session holds that must be let go |
| `frontend` | many | `onChange(event)`, `render?(tasks, status) → text` | `board-html.mjs` (D10), `list.mjs` | the phone artifact (a step, D13) and the mod (D14) ship with kirunak (`boards.md`); a workspace may add its own |
| `tracker` | many | `push(task, state)`, `pull() → [{ id, state }]` | none | later: Linear, It's a Plan, GitHub Issues (R18) |
| `sync` | one | `pushTask(id)`, `pullTask(id)`, `watch(cb)` | none | later: the cloud (R17) |
| `prices` | one | `weights(model) → { input, cacheRead, write5m, write1h, output }` | `prices-default.mjs`: per base input token, cache read 0.1, 5-minute write 1.25, 1-hour write 2, output 5; per model against Opus: Sonnet 0.6, Haiku 0.2, Fable 2.5 | its own, when the price list changes or its account pays differently |
| `worktrees` | many, merged in load order | `repos({ ws }) → [path]`, `candidates({ ws, repos, gone? }) → [{ path, remove, why }]`, `buildOutput({ ws }) → [name]` | none: the core removes only the merged branch worktrees of the workspace's repos and the detached ones on the main line or its upstream over 3 days old | more repos to look in, detached worktrees it offers or keeps (a keep from any plugin wins), and the folder names that are build output (`approval.md` §4). `candidates` is asked twice: first with no `gone`, then, once the other worktrees are decided, with `gone`, a Set of the paths removed (or that would be, in a dry run); the second answer decides the detached worktrees it offers, so one only a removed checkout pinned goes in the same sweep. Review & merge takes the first ask before its merge, and removes only the ones kept then and offered with `gone` (`approval.md` §4). A plugin that ignores `gone` answers the same both times |

- Evidence for the cache ratios of the `prices` default: Anthropic's prompt-caching documentation (a cache read at
  0.1 times the base input price, a 5-minute write at 1.25 times, a 1-hour write at 2 times; `prompt-caching.md`).
  Judgement for output 5 and the model multipliers: the API list prices when this was written; they are a seam
  because they change with the price list, and `k doctor` prints the weights in use.
- Judgement: `storage`, `resourceGuard`, `machineGuard`, `runner`, `sync` and `prices` take one implementation,
  because two of them would disagree about one fact (where a file is, who holds the machine). `checklist`,
  `handoff`, `frontend` and `tracker` compose. Loading a second implementation of a one-policy seam is an error that
  names both modules, never a silent override.
- Judgement on the default guard: kirunak must work alone, on a machine with no lock of its own (R10). The default
  keeps `$KIRUNAK_HOME/guard/lock`, a lease (`lib/lease.mjs`, below) whose holder file is `owner.json` (id, session,
  what, pid, job, since; pid is the waiting kirunak process, job the command's wrapper), and a first-in-first-out
  queue file `guard/queue` beside it, one line per waiting process with its id and pid, each waiter holding its own
  lease in `guard/waiting/<id>`. `run` waits its turn and runs the command under the wrapper (`lib/wrap.mjs`), which
  holds the job's lease `guard/jobs/<owner's id>` while it runs, with the job's `maxMinutes` as a deadline: past it,
  the job's tree is killed (`killTree` in `lib/os.mjs`; on macOS and Linux TERM to the wrapper's process group and to
  every descendant, found by parentage before the first signal, whatever its group, then KILL after 10 s to what is
  left; on Windows, at once, `taskkill /PID <pid> /T /F` of the wrapper, which ends what its command started through
  Git Bash too), exit code 124. It releases however the job ends; a kirunak stopped (Ctrl-C, TERM, a closed terminal)
  ends the job's tree first (`lib/stop.mjs`), and one that crashes keeps the lock while its job runs. A pid read from
  a file can name another process by now (pids are reused), and no process's start time is read on any OS: an owner
  or a waiter is alive while its pid answers `process.kill(pid, 0)` and its lease is fresh, so a pid another process
  took since counts as dead within a minute, and a pid this user cannot signal is never kirunak's. A dead waiter's
  line goes, with its lease. A lock whose owner is dead is taken over on the next try, once its job is settled: while
  the job's wrapper still holds the job's lease fresh, that pid is the wrapper, which is ended first; with no such
  lease, a job pid that still answers cannot be told from another process that took it, so it is believed to run,
  never killed on a guess, and waited for, said once: a `wait` line in `guard/log.jsonl` (it has no minutes, so no
  estimate reads it) and the job's `say`, if it has one. While such a job runs, `status()` shows it as `held`, marked
  `orphan`, since it holds the lock for every waiter. An `owner.json` or a queue line written before leases (pid and
  pidStart, no lease) is read by its pid alone until it goes. A holder whose machine slept past a minute and finds the
  lock taken over gives way and ends its job, so two jobs never run at once.
- A lease (`lib/lease.mjs`) is how every lock and registered process of kirunak's is held, the same on every OS: a
  directory made with `mkdir`, which is atomic everywhere, holding one JSON file that names its holder, touched by
  the holder every 5 s on an unref'd timer and stale when untouched for a minute. A stale lease is taken over; a
  takeover and a late renewal each run inside a short mutex beside it, so a holder back from sleep finds its lease
  still its own, and touches it, or another's, and gives way. A lock whose state is a file (k run's run file, the
  machine guard's `running/` files, a bug's review lock, Quad Damage's run file) keeps that file and is held by the
  lease `<file>.lease` beside it. That file is written whole, a temp file renamed into place (`writeJson`), and a new
  one linked into place, which fails while the name exists (`createJson`), so no reader finds it empty or half
  written and of two makers one wins (asilak/kirunak-review-lock-read-empty). Windows refuses a rename over a file a
  reader has open, so the rename is tried again for up to a second. Its holder is alive while its pid answers and
  that lease is fresh, and a file with
  no lease beside it, written before leases, while its pid answers. `claim` and `release` record claims in `guard/claims.json` (resource,
  by, why, until); `resources()` lists what was ever claimed, a held claim with its `by` and `why`. Every job appends one line to `guard/log.jsonl` (what,
  session, minutes, exit code).
- The resource guard's contract carries `estimateMinutes`: the cache keeper (`orchestrator.md` §5) needs an expected
  wait, and only the guard knows the queue. The default estimates from its own log: the median length of the last
  ten jobs with the same `what`, or 15 minutes with no history (judgement; the number is one to check,
  `build-order.md`). A workspace guard estimates from its own history the same way.
- Judgement on `handoff`: the closing skill (`review.md` §4) needs the model to write the handoff, because only the
  session knows what it did; where the handoff goes and what must be released differ by workspace. So the seam
  returns places and instructions to the skill (`where` may be a path or a sentence the model follows, such as "the
  memory directory named in your system prompt") and releases what a plugin can release by itself.

## 3. How plugins are found and loaded

- The **state folder** is `$KIRUNAK_HOME`, default `~/.kirunak/` (§4). Judgement: one variable, so tests, a second
  workspace or a workspace that keeps machine state elsewhere can point it anywhere; a dot folder in the home
  directory by default, because the state is this machine's and no repo's.
- `$KIRUNAK_HOME/workspace` is one line: the absolute path of the **workspace module**. `k init --workspace
  <path>` writes it. Judgement: the pointer keeps the workspace config itself in git, in the workspace's repo.
- The workspace module default-exports the config. An invented example:

```js
export default {
  repos: [{ name: 'weather', root: '~/code/weather', localFiles: ['local.properties'] }, { name: 'hub', root: '~/code/hub' }],
  queue: '~/code/hub/kirunak/queue.md',
  records: [],                        // more of kirunak's records (approval.md §3); a folder ends with a slash
  plugins: ['./plugins/checklist.mjs'],
  machine: { maxAgents: 2, maxHeavy: 1 },  // freeMemoryMB: optional; a heavy job or a session waits while less is free (on Windows, the commit left)
  models: {},                         // per step kind: { model, effort }; empty means Claude Code's own defaults
  budget: { calls: 100, minutes: 40, usd: 3 },
  runner: { permissionMode: 'auto' },
  keeper: { intervalMinutes: 50 },
  baseline: './baseline.json',        // R12; optional
  ladder: [                           // where a failed step goes; these are kirunak's defaults
    { model: 'sonnet' },
    { model: 'opus', effort: 'high', mode: 'build', attempts: 1 },
    { model: 'fable', effort: 'high', mode: 'design', attempts: 1 },
  ],
  builder: { rung: 'opus', tools: ['Read', 'Edit', 'Write', 'Bash'] },  // optional; none by default
  hook: { enabled: true, block: true, repeats: 2, commands: [], jobLog: '~/queue/heavy-jobs.jsonl' },
  compact: { enabled: true, handoverSize: 150000, midStepLimit: 167000, alsoIn: [] },
  kirunakRoot: '~/code/kirunak',      // kirunak's own checkout; optional
  bugs: { reviewModel: 'opus', reviewEffort: 'high', heavyLock: 'lock run --',  // optional
    fixModel: 'opus', fixEffort: 'high', limitsLog: './rate-limits.log' },
  usage: { weekStart: { day: 'sunday', time: '00:00', zone: 'UTC' }, reviews: null, baseline: null,
    limitsLog: '<KIRUNAK_HOME>/rate-limits.log', stale: { minutes: 60, context: 150000 } },
  cache: { promptCacheTtl: '1h', subagentPromptCacheTtl: null, syncClaudeAiSkills: false },  // optional; none by default
  plan: { shortMinutes: 30, storeSet: ['store screenshot', /preview video/i] },  // optional; none by default
};
```

- Every key but `repos` and `queue` is optional and has the default shown, except `models` and `baseline`, which
  default to nothing. Judgement on `models`: which model and effort a kind of step runs on is a cost choice each
  workspace makes, so the core's default is to pass no `--model` and no `--effort` at all (Claude Code's own
  default applies). A workspace sets `models: { agent, review, sync }`, each `{ model, effort }`, and a
  plan line overrides it per step (`orchestrator.md` §1). `models.escalate` is no longer read: `k doctor` names a
  workspace that still sets it.
- **`ladder`** (lib/ladder.mjs; gulnya/enforced-escalation) holds the rungs a step that failed twice climbs, lowest
  first, and nothing else sets a rung's model, effort, attempts or mode. A rung is `{ model, id?, effort?, mode?,
  attempts?, agents?, cacheTtl?, autoCompactWindow? }`. `model` is a lower-case alias (`sonnet`); `id` pins a full model id of that family;
  `effort` is one of low, medium, high, xhigh, max; `mode` is `build` (the default) or `design`; `attempts` is a whole
  number, default 1; `agents` lists the workspace's own agents that stand on the rung (a `music-deep`, say), beside the
  generated `<model>-step`; `cacheTtl` is `5m` or `1h`; `autoCompactWindow` (100,000 to 1,000,000) goes into the rung
  agent's frontmatter, so a long design or review agent keeps its own compaction point instead of the handover
  window it would inherit in a workspace repo (design/orchestrator.md §5 R8.6). Judgement: the list is read in order and no rung is special,
  so no model is named in the code: a workspace with Haiku at the bottom gets a `sonnet-step` agent and its failed
  Haiku steps go to Sonnet. The workspace is refused at load, naming the rung, for an empty list, a repeated model, an
  unknown effort or mode, a rung 1 that names `mode`, `attempts` or `agents` (the lowest rung is the step's own model,
  and its two attempts are `k run`'s), or a design rung with a design rung directly below it (its build run is on the
  rung below, which must build). A design rung's attempt is a design run on its model and a fresh build run on the rung
  below.
- **`builder`** (gulnya/builder-from-ladder) asks `k install` for a `builder` agent, the agent a session hands a build
  step to: `{ rung, tools }`, `rung` the model of the ladder's rung it stands on, `tools` the tools it may use, a
  non-empty list of names. Its model (or the rung's `id`), effort, `autoCompactWindow` and `cacheTtl` are the rung's,
  as a rung agent's are; its tools are the list, written as the frontmatter's `tools` line and named in its body; its
  words are kirunak's, templates/builder-agent.md. Judgement: the tools a build needs are each workspace's choice,
  so kirunak names none, and the model and effort follow the ladder, so a rung's change reaches the builder with no
  hand edit. `k install` writes it as it writes the rung agents (the marker line, a link written through, an unmarked
  file replaced only with `--replace-agents`), and `k doctor` warns when the installed file is not, to the letter,
  what `k install` would write, naming what differs. Without the key, no builder is written and `k doctor` names
  none. The workspace is refused at load when `rung` names no rung, `tools` is not a non-empty list of names without
  commas, or the entry has another key.
- **`localFiles`**, on a repo's entry (optional, none by default), names the files git ignores in that repo that a
  build needs, such as a local SDK path: a new worktree has none of them, so a build there fails before it starts. Each
  is a path relative to the repo's root. Review & merge copies them from the root into the review's tree as it makes
  it, and Quad Damage's brief tells the fixing session to copy them into the fix's tree (the k-bug skill says the same
  for a fix tried by hand): a file the root does not have is skipped, and so is one git tracks or the tree has already,
  so nothing is overwritten. Judgement: which files a build needs and git ignores is each repo's own, so kirunak names
  none. The workspace is refused at load, naming the repo, when `localFiles` is not a list of paths or names one that
  is absolute or leaves the repo.
- **`records`** names more files and folders as kirunak's records (`approval.md` §3, gulnya/kirunak-accept-shared-repo
  AC-5): never part of a task's own change, never blocking `k accept`, and committable naming an accepted task. Each
  is a path like the queue's, made real as the repos' roots are, a folder ending with a slash; one inside a repo counts
  at its path there, in every worktree of that repo, and one outside every repo counts nowhere. The workspace is
  refused at load when `records` is not a list of paths.
- **`hook`** switches the escalation hook (`approval.md` §7): `enabled` (default true; false makes the hook do
  nothing at all), `block` (default true; false keeps the message and sets no block), `repeats` (default 2, the repeat
  after a fix that fires), `commands` (a list of regular-expression strings for more commands to count beyond the
  built-in build and test runners), `jobLog` (default none: a heavy queue's job log of JSON lines, `{ ts, session,
  kind, repo, what, exit, task, step }`, that failed jobs count from whatever launched them, resolved as
  `usage.limitsLog` is; the queue's own `HEAVY_LOCK_HOME` overrides it). `k install` copies the ladder and these keys into `$KIRUNAK_HOME/escalate/
  config.json`, which the hook reads, because the hook imports no workspace module (it runs on every failed Bash
  call). `k doctor` says `hook off` and `block off` when either is false, and that the file disagrees with the module
  or is older than it.
- **`kirunakRoot`** and **`bugs`** serve the bugs list (R29, gulnya/kirunak-bugs). `kirunakRoot` is kirunak's own
  checkout, where a bug with `fix-repo: kirunak` has its fix made and merged; by default the folder above `lib/` of the
  code that runs. `bugs.reviewModel` (default `opus`) and `bugs.reviewEffort` (default none, Claude Code's own) set
  the fresh session `k bug review` runs on a fix's diff; `bugs.heavyLock` is the command its brief and the k-bug skill
  name for a heavy test, the job's command after it, and with none they name kirunak's own
  `k heavy --session <the session's id> -- <command>`, which runs the command through the workspace's `resourceGuard`
  (asilak/kirunak-cross-platform AC-7). Judgement: the machine's resource guard is the workspace's, so kirunak names no
  path of its own.
  `bugs.disallowedTools` is the tools a review and a fixing session start without, each a `--disallowedTools`, and
  neither names `--tools`: by default the 10 that Claude Code loads whole and that a session with no person there
  cannot use (Agent, Artifact, Workflow, AskUserQuestion, Skill, ScheduleWakeup, SendFeedback, ReportFindings,
  ListAgents, ReadNotifications; `HEADLESS_DENIED` in `lib/bug-review.mjs`), Agent added to a workspace's list that
  leaves it out. Every tool Claude Code defers, a new one too, stays loadable through ToolSearch, so a session that
  needs one loads it and no list grows because one bug needed a tool. Judgement: measured on one turn
  (gulnya/headless-tools, its probe of 2026-10-28), every tool made a 23.5k-token start, `--tools` with 8 named 15.4k
  (a tool `--tools` names without ToolSearch loads whole), and these 10 denied 11.4k; the start is re-read on each
  call after it. Each session's cost and first call go into the run's log (`task-files.md` §1), so a Claude Code
  update that loads a new tool whole shows there.
  Quad Damage (R34, gulnya/quad-damage, `task-files.md` §1) reads three more: `bugs.fixModel` (default `opus`, AC-8)
  and `bugs.fixEffort` (default none) set its fixing sessions, whose brief names `bugs.heavyLock` with the session's
  own id (AC-14); `bugs.limitsLog` is the log the plan's readings are appended to before each session (AC-9),
  relative to the workspace module or `~/...`, one tab-separated line a reading as a status line writes it (the time
  in UTC to the second, the week's use and the 5-hour window's in whole percent, the label `quad-damage`, then when
  each window resets, `-` when not known), every reading appended (`lib/limits.mjs`). With no `limitsLog` nothing is
  logged and the run reads the windows all the same. Judgement: a workspace whose status line keeps such a log names
  it, so one file holds every reading.
- **`compact`** sets the handover, the compaction a session working a task makes at a step boundary (`orchestrator.md`
  §5): `enabled` (default true; false makes the compact hook allow every compaction and `k install` take its window
  back out of each repo's file), `handoverSize` (default 150000, the context a session hands over at; `k install`
  writes `handoverSize + 33000` as `autoCompactWindow` into each workspace repo's own `.claude/settings.local.json`,
  since Claude Code compacts 33,000 under the window), `midStepLimit` (default 167000, the context a step is compacted
  at in its middle, a 200,000 window, measured as the least weight; a number sets it for every model, and `'user'`
  takes the user's own `autoCompactWindow` from their settings file instead, read at each compaction, so a compaction
  in the middle of a step never comes sooner than it would without kirunak; `k run`'s steps keep the user's own window
  either way) and `alsoIn` (default empty: more
  folders that get the handover window and count as the workspace's, such as a checkout of a tool the workspace's tasks
  change, each expanded and made real as the repos' roots are). The workspace is refused at load when `enabled` is
  not a boolean, when the window `handoverSize + 33000` is outside autoCompactWindow's range of 100,000 to 1,000,000,
  when `midStepLimit` is neither `'user'` nor a whole number above `handoverSize` (at or under it, a compaction in the
  middle of a step would never wait for the boundary) up to 967,000 (a 1M model's own point), or when `alsoIn` is not
  a list of folders. `k install`
  copies them into `escalate/config.json` as `compact: { enabled, handoverSize, window, midStepLimit, roots }`, `roots`
  the real paths whose local file the window is in, so the hook reads one file. `k doctor` names each value, the limit
  with its window (`167000 (a 200000 window)`), and the user's own window, and fails a user window not above the
  handover size when `midStepLimit` is `'user'` (R7.2).
- **`usage`** sets the weekly usage review (gulnya/k-usage D-2, D-8): `weekStart` (the plan's limit week, a day, an
  `HH:MM` and a time zone; default Sunday 00:00 UTC), which `k usage` reads for its default window; `reviews`, the
  folder the usage-review skill reads the last review and `standing.md` from and writes the new review to (`k usage`
  prints it last); `baseline`, a `quality.tsv` of an earlier week `quality.txt` compares with; `limitsLog`, the
  rate-limit log the status line tracker appends to and the summary reads (else `bugs.limitsLog`, its older name, else
  `<KIRUNAK_HOME>/rate-limits.log`), the tracker only forward within a window whichever session's reading it holds (a
  reading a session's status line already showed moves nothing, so an idle session open across a reset never takes
  the log back) and the summary counting a rise only above the highest point so far in the week, from a new week's
  first line again (gulnya/limits-log-flaps); and `stale`, the
  stale-session hook's `minutes` since the last call and `context` in tokens, both past which it says once to hand
  over or start fresh. Optional `heavyReport` is the workspace's own command reporting its heavy jobs (builds, test
  suites, devices) for a window, `<from>` and `<to>` in it: `k usage` prints it filled in with the week's, as
  `heavy jobs: <command>` before the reviews' line, and the usage-review skill runs it and puts its table in the
  review (niva/android-host-tests-prefs AC-15). Paths resolve against the module or `~/...`. A bad day, time, zone,
  path, number or command is refused at load. `k install` copies `stale` and `limitsLog` into `escalate/config.json`,
  so a change needs `k install` again.
- **`cache`** names the prompt-cache settings `~/.claude/settings.json` should hold (D-6): `promptCacheTtl`,
  `subagentPromptCacheTtl` (strings) and `syncClaudeAiSkills` (a boolean), each a value or `null` for a key that must
  be absent. `k doctor` prints one line for each key named, ok or a failure naming both values; a key not named, and
  a workspace with no `cache` (the default), get no line (E-2). kirunak never writes them. Any other key, or a value
  of another type, is refused at load.
- **`plan`** holds `k plan check`'s heavy and store-set settings (gulnya/fast-heavy-queue, `orchestrator.md` §1):
  `shortMinutes`, the short line a `[heavy]` step's stated length may not pass unless `resumable: yes` or `long:`,
  and `storeSet`, the patterns (a RegExp, or a string read as a case-blind one) that mark, in a step's title, a step making a store set.
  Each is optional, and the rule that reads it is off without it. A `shortMinutes` that is no positive number, or a
  `storeSet` that is no list of patterns, is refused at load. Judgement: the short line and what a store set is are
  each workspace's own, so kirunak names neither.
- A plugin module default-exports `{ name, version, provides: { <seam>: implementation } }`. The core loads the
  workspace, then each plugin in order, validates every `provides` entry against the seam's contract (each named
  function present and a function; unknown seam names refused), applies the policy, and only then runs a verb.
  A plugin that throws on load stops the command with its name and the error. Judgement: the PreToolUse hook fails
  open (`approval.md` §2), because a hook that cannot read its input must not stop every session; the command fails
  closed, because it protects the owner's records.
- `k plugins` lists what is loaded, per seam, with the module path. `k doctor` runs each seam's self-check
  (`storage`: every repo root exists and is a git repo; `resourceGuard`: `status()` answers; `runner`: `claude
  --version` answers; `prices`: prints the weights) and checks that every checklist aspect has a source and an edge
  case.
- Hooks are not plugins. The PreToolUse hook and the git pre-commit hook (`approval.md`) are files in the kirunak
  repo that `k install` wires (`build-order.md`); they find the repo from the path they are given, so they need no
  workspace (`approval.md` §2).

## 4. Machine state, outside git

`$KIRUNAK_HOME` (default `~/.kirunak/`) holds what is this machine's and no repo's:

```
workspace              the pointer (§3)
machine.json           the limits, when the owner overrides the config's
running/<pid>.json     one file per live step process: task, step, session id, since (machineGuard), held by the lease
                       <pid>.json.lease beside it; <k-run-pid>-<n>.json a step admitted and not started yet, the same
sessions/<id>.json     a session's current task and step, context and cache (set by k start and the status line)
sessions/links.jsonl   every k start link and release, append-only: { session, task, since } or { ..., until }
keeper.jsonl           every keep-alive, miss and skip (R11, D9)
events.jsonl           what the front ends show as toasts: build ended, review ready, keep-alive, refusal
freeze.log             every refusal of the PreToolUse hook (approval.md §2)
escalate.log           every fire, block, lift and /k-go-on override of the escalation hook, one JSON line each (approval.md §7)
escalate/              the hook's config.json (written by k install) and its state files per session, pruned after 14 days
compact.log            every PreCompact decision of the compact hook and what SessionStart put back, one JSON line each (orchestrator.md §5)
compact/               the compact hook's state: <session>.json (expect, the first block, the parts' join) and cleared.json (a /clear's handover), pruned after 14 days
slapignore.json        the repos with the git hooks and the owner's approval of each one's .slapignore (change-size.md §4)
guard/                 the default resource guard: lock, queue, claims.json, log.jsonl (§2)
board.html             the generated board (boards.md §2)
board-artifact.json    the phone board's URL (boards.md §3)
bugs/                  Review & merge's locks and sessions (<repo>/<slug>.review.json, <repo>/<slug>/), and
                       Quad Damage's run file quad-damage.json and its runs, quad-damage/<started>/ (task-files.md
                       §1, R29, R34)
```

Judgement: nothing here is a record of a task (those are in git); losing the folder loses nothing but a toast, the
guard's history and the board's URL, and the `.slapignore` approvals, which the owner gives again (`k slapignore
approve --all`) before a commit that carries a `.slapignore` passes.

## 5. Requirements this file satisfies

D1 (§1, §2: a small core, seams, no framework), D2 (§1, §3: a workspace's parts in its own repo, nothing of one in
the core), D3 (§2: a seam at every place a later Linear replacement differs), R2 (`checklist`), R10
(`resourceGuard` with its default, `machineGuard`), R12 (`prices`, `baseline`), R15 (`handoff`), R17 (`storage`,
`sync`), R18 (`tracker`), R19 (§1), R34 (§2 the runner's `limits()`, §3 `bugs`, §4 `bugs/`).
