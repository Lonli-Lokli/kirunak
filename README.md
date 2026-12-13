# kirunak

kirunak (кірунак, "direction") is a task system for a solo developer or a small team building software with AI
coding agents (Claude Code), where the agents do most of the work and one person decides what is wanted and when it
is done.

## What it is

- **An intake that leaves nothing to guess.** A task starts with an interview (`/k-intake`): one question at a time,
  edge cases proposed and ruled in or out, every line of the task tagged with its source (the owner's answer, a
  research link, or a default the owner accepted).
- **Tasks agents cannot rewrite.** The owner approves a task with a command only they can type (`! k approve <id>`).
  From then on a Claude Code hook refuses an agent's edit of it, and a git hook refuses a commit whose task no longer
  matches its approved hash. A change is an amendment the owner approves.
- **A review against every criterion**, by someone who did not do the work, and an owner's checklist of what needs a
  device or a person. A task is done when the owner says so (`/k-done`).
- **A board**: `k list` in the terminal, a generated page (`k board`), and on the phone a brief board, in the chat
  (`/k-board`: the groups, then a group's tasks, then a task's card) or as a private page you open (`/k-board-page`).
  Beside it the heavy queue: `k heavy` (`/k-heavy` in the chat) shows the job holding the lock and each job waiting,
  in the order they will run, with its task, its step, its length and when it should end; `k heavy -- <command>` runs
  a command of your own in that queue, its output as it comes, on macOS, Linux and Windows.
- **Drafts.** An idea for a task that comes up in the middle of other work is kept in git as a draft, not lost in
  scratch files: `k draft new <id> --title "..."` writes the skeleton in `kirunak/drafts/`, `k draft check <id>` holds
  its shape, `k draft drop <id> --why "..."` removes it with the reason in the commit, and `k drafts` lists them. A
  draft is not a task and nothing in it is a ruling. Start the intake from one (`/k-drafts`, or `k intake start <id>
  --from kirunak/drafts/<slug>.md`): it moves into the task's folder as background and the intake asks every line
  again. A fault in something that exists is a bug, never a draft.
- **Bugs.** A fault with a way to see it, the work of a task already accepted included, is a bug in `kirunak/bugs/`:
  `k bug new <id> --title "..." --quad-damage yes|no` writes the skeleton (`--bug-of <task>` names the accepted task,
  `--fix-repo <repo>` where its fix is made), `k bug check <id>` holds its shape, and `k bugs` lists them, a fix ready
  first. The agent that writes one tries its fix on `bug/<slug>`, with a test that fails without it, and never merges
  it. In `/k-bugs` you pick one: **Review & merge** has a fresh session review the fix and merges it into master only
  with no finding (never pushed), closing the bug; **Start fix** starts an intake from it, every proposed answer in
  the first question; **Drop** removes it, the fix branch kept (`k bug drop <id> --why "..."`). A draft that is really
  a bug moves with `k bug from <id> --quad-damage yes|no`. `k waiting`, the board and each new session you start name
  the bugs before the drafts.
- **Quad Damage.** Every bug carries the mark `quad-damage: yes|no`, required: yes when no question waits on your
  choice, the fix is in one repo, and it is no music-engine or real-time audio work; set it to no to keep a bug out.
  Quad Damage, the first row of `/k-bugs` while a marked bug waits (or `k bugs quad-damage` at your own prompt),
  works the bugs marked yes one at a time, unattended: a fresh session fixes each on its branch, a second reviews it,
  and a fix with no finding merges into master, never pushed. A bug it skips or gives up on (a failed fix, a session
  at its limit, a fix refused twice) it sets to no, with the reason under What was found, so the next run does not
  repeat it; set it to yes again once the reason no longer holds. It reads your plan's limits before every session,
  waits for the 5-hour window at 90% (a plan with none never waits) and stops at 98% of the week or on extra usage. `k bugs quad-damage --status`
  says where it is, `--summary` what it did, `--progress <folder> --after <n>` waits for its next progress lines,
  `--dry-run` which bugs it would take; from the mod the session writes a short line in its chat at each change of
  the run's status (a bug started, its fix committed, merged, waiting, a pause) and pushes the summary to your phone
  when the run ends. While a run lives, **Stop Quad Damage** is the first row of `/k-bugs` (or `k bugs quad-damage
  --stop` at your own prompt), with one confirm: it stops the run at once, a wait for the 5-hour window included. The
  session it is in is ended, a merge already under way is let finish, the bug it was on waits with what its branch
  holds, the bugs left are not reached, and the summary says you stopped it. Its row in `/k-bugs` says how many bugs
  it takes: "Quad Damage (2 bugs)".
- **Small commits.** Every commit is measured, and one over size M is refused (below, "Change size").
- Plain files in git, one folder per repo (`kirunak/`), one queue across your repos. No server, no database, no
  dependency beyond Node.

The rest is in `REQUIREMENTS.md` and `design/`.

## Setup

You need Node 22 or later, git and Claude Code, on macOS, Linux or Windows. On Windows, Git for Windows brings the
POSIX shell a step's commands run through (Git Bash, as Claude Code uses it); kirunak needs no PowerShell and no WSL.

1. Put `k` on your PATH:

   ```sh
   git clone <this repository's URL> kirunak
   cd kirunak && npm link
   ```

2. Write a **workspace module** in a repo of yours (not in this one): the repos kirunak serves, where the queue file
   lives, and your plugins. A checklist plugin holds the aspects your own rules ask of every change (platforms,
   themes, locales, offline, and so on), each with its sources and the edge cases that went wrong before; with none,
   the intake walks kirunak's default checklist, seven aspects any change can be asked about. Shape:
   `design/plugins.md` §3; the checklist: `design/intake.md` §3.

   ```js
   export default {
     repos: [{ name: 'app', root: '~/code/app' }, { name: 'hub', root: '~/code/hub' }],
     queue: '~/code/hub/kirunak/queue.md',
     plugins: ['./plugins/checklist.mjs'],
   };
   ```

   Commit it with the queue file (one comment line is enough to start).

   A repo's entry may name `localFiles`, paths relative to its root of files git ignores that a build needs (such as
   `local.properties`): a new worktree lacks them, so the review and fix trees kirunak makes get them copied from the
   root (`design/plugins.md` §3).

   Optional `bugs` settings (`design/plugins.md` §3): `reviewModel` and `reviewEffort` for Review & merge,
   `fixModel` (default `opus`) and `fixEffort` for Quad Damage's fixing sessions, `disallowedTools` the tools a
   fixing session and a review start without (default Agent, Artifact, Workflow, AskUserQuestion, Skill,
   ScheduleWakeup, SendFeedback, ReportFindings, ListAgents and ReadNotifications, the ones Claude Code loads whole
   that a session with no person there cannot use; Agent stays off whatever the list; any other tool loads through
   ToolSearch when the session needs it), `heavyLock` the command a heavy test runs behind (with none,
   `k heavy --session <id> -- <command>`), and `limitsLog` a file,
   relative to the module, where Quad Damage appends each limits reading (time, week %, 5-hour %, `quad-damage`),
   beside what your status line writes.

3. Point kirunak at it, wire the hooks and skills, and add the git hook to each repo that will hold tasks:

   ```sh
   k init --workspace ~/code/hub/kirunak/workspace.mjs
   k install
   k install --git ~/code/app
   k doctor
   ```

   `k install` adds a PreToolUse hook and two SessionStart hooks to `~/.claude/settings.json` (keeping yours; one
   says, as a session you start begins, how many bugs wait) and links the `k-intake`, `k-draft`, `k-bug`, `k-done`,
   `k-board-page`, `k-heavy` and `usage-review` skills into `~/.claude/skills/` (`k-board-page` publishes the board as a page,
   below). It also prints one line to add to your status line command, so the cache keeper sees each session's
   context and cache and `k cost` its money, and the rate-limit log gets a line (time, week %, 5-hour %, the session's
   name, when each window resets) whenever a session's reading moves either figure on: a rise, or a new window, never
   an idle session's older reading taking it back, nor a reading a session's status line already showed; it never
   edits your status line itself, and `k doctor` warns until the status line, or a script it names, runs that line. A
   **stale-session hook** on UserPromptSubmit says once, when a prompt comes over 60 minutes after the last call with
   over 150,000 tokens of context (the cache has expired, and the next call writes all of it again), to write the
   handoff (`k handoff <id>`) or start fresh; it never blocks. A **count hook** on PostToolUse, every tool, counts
   each agent's calls apart and tells it at its 75th call to finish the piece in hand and write what is left to a
   handoff file by call 100, and at its 100th to return with its short report and that file's path. In a session
   holding a task, outside a k run step, it counts the calls since the last `k step finish` or `k step fail` (none
   between `k step start` and its end), and at 150 calls or 150,000 tokens of context growth says once to run the
   plan's next step, which it names, with `k run <id>`, or to write the handoff; it never blocks either
   (`design/orchestrator.md` §6).
   It also writes what escalation needs (below): one `<model>-step` agent in `~/.claude/agents/` for every rung of the
   ladder above the lowest, `escalate/config.json` in the state folder, the escalation hook on eight events, and the
   `k-go-on` skill.

   It also sets up the **handover** (`design/orchestrator.md` §5): a session working a task compacts by itself at the
   next step boundary once its context passes the handover size, and kirunak puts the task's files and state back.
   The compact hook goes on PreCompact (`auto|manual`: it holds an automatic compaction while a step the session
   started is running), SessionEnd (`clear`: it hands the task to the session id `/clear` starts) and SessionStart
   (`compact|clear`, four blocks, one per part it puts back: the state, `task.md`, the plan's open steps and the end
   of `progress.md`). The window is set per repo, never in your own settings file: `k install` writes
   `"autoCompactWindow": 183000` (the handover size, 150,000 by default, plus the 33,000 Claude Code compacts under
   the window) into each workspace repo's own `.claude/settings.local.json`, keeping every other key there, and into
   each folder the workspace's `compact.alsoIn` names. A session in a subfolder or a worktree of a repo reads the
   file at the main checkout's root, so that is where it is written. The file is personal: when git does not ignore
   it already, `k install` adds `/.claude/settings.local.json` to the repo's `.git/info/exclude`, and a file git
   tracks is left alone and named. It never overwrites a window that is not its own: a value you set in that file, a
   window in the repo's committed `.claude/settings.json`, a per-model `modelSettings` window and the
   `CLAUDE_CODE_AUTO_COMPACT_WINDOW` variable are each named, with what to change, and `k doctor` fails them until
   you do; inside a `k run` step the variable is k run's own, failed only at a value k run would not set. A
   compaction in the middle of a step waits for the **mid-step limit**, by default 167,000 tokens of context (a
   200,000 window, measured as the least weight); `compact.midStepLimit` sets another number, or `'user'`
   for your own `autoCompactWindow` (the one in `~/.claude/settings.json`, or Claude Code's own point when you set
   none), so it never comes sooner than it does without kirunak. `k install` and `k doctor` name your window, and
   each `modelSettings.<model>.autoCompactWindow` beside it, as yours; neither writes it. A session outside every
   workspace repo keeps your own window, and the hook never holds its compaction. `k run`'s steps keep your own
   window too, through the variable. `compact: { enabled: false }` turns it off, and the
   next `k install` takes its window back out (`design/plugins.md` §3).

   Optional `usage` and `cache` settings (`design/plugins.md` §3): `usage.weekStart` your plan's limit week (default
   Sunday 00:00 UTC), `usage.reviews` the folder your weekly reviews live in, `usage.limitsLog` the rate-limit log,
   `usage.stale` the stale hook's minutes and context, `usage.heavyReport` a command that reports your machine's heavy
   jobs for the week (`<from>` and `<to>` filled in; the usage-review skill runs it); `cache` the values of `promptCacheTtl`,
   `subagentPromptCacheTtl` and `syncClaudeAiSkills` you want in `~/.claude/settings.json` (`null`: absent), one
   `k doctor` line each, failing a difference. kirunak never sets them for you.

   `--print` shows what it would do and writes nothing. A repo that already
   has a pre-commit hook gets the one line to add, printed, instead of a new hook, unless a line of it already runs
   kirunak's hook, by its absolute path or through `$HOME` or `~`; a commented-out line does not count. A repo
   already registered is named so, never registered twice. `--git` also writes a starter
   `.slapignore`, the files left out of a commit's size (R21), when the repo has none: read it, type
   `! k slapignore approve ~/code/app`, and commit it. It writes `kirunak/tasks/.gitignore` too, so raw run output in
   a step's folder (`*.xcresult/`, Gradle's `xml/` and `*Test/` folders, `--profile` HTML, `*.log`, `*.out`) stays out
   of git; a repo with one gets only the lines it lacks, its own kept. Commit it. And unless git already reads
   kirunak's records as LF there, it adds `kirunak/** text eol=lf` to the repo's `.gitattributes`, so a checkout on
   Windows does not turn them CRLF, which `k check` and the approvals refuse. Records a checkout already wrote with CRLF,
   and that hold no change of their own, it rewrites LF. Commit the `.gitattributes`.

4. In Claude Code, start your first task with `/k-intake`. When `k check` passes, type `! k approve <id>`.

5. Optional: load the mod, `mods/kirunak/`, so the owner's verbs are slash commands (`/k-approve`, `/k-accept`,
   `/k-hold`, `/k-resume`, `/k-start`) that also work from the phone through Remote Control, with a pane
   (`/kirunak`), a line above the prompt and toasts. Add this checkout as a marketplace, install the mod from it and
   start a new session:

   ```sh
   claude plugin marketplace add ~/code/kirunak
   claude plugin install kirunak@kirunak
   ```

   (Or name its folder in the `env` block of `~/.claude/settings.json`:
   `"CLAUDE_CODE_PLUGIN_DIRS": "~/code/kirunak/mods/kirunak"`.)

   **From the phone**, in Remote Control, the mod gives you these (a command that takes an id opens a dialog of
   touch choices when you type it without one; its list asks one short question, each task or amendment a choice
   with its line under it, and the one you pick shows its details in the next dialog):

   | Type | You get |
   | --- | --- |
   | `/k-list` (`/k-list all`) | the tasks, the queue first, as numbered entries with state, place, title and step |
   | `/k-board` | the board's groups (working on now, queued, done this week and the rest) and how many tasks each holds, at once and without a model turn; tap a group for its tasks, a line each, then a task for its card, or Skip for the brief board as text |
   | `/k-board <id>` | that task's card: its state, step, session, approval and every AC and E with its verdict |
   | `/k-heavy` | the skill: `k heavy`'s two tables, the job holding the lock (Now) and each job waiting in turn (Next), with its task, length or time left, end and step; one model turn |
   | `/k-board-page` | the skill: the board as a private page on claude.ai, a brief row per task that opens its card when tapped; one model turn; it updates the one link it keeps in `$KIRUNAK_HOME/board-artifact.json` |
   | `/k-drafts` | the drafts waiting, in the order they wait (`k drafts move` changes it), a choice each; the one picked shows whole, with Start intake (the session starts the intake from it, its first question every proposed answer of the draft, agreed in one tap or each asked alone), Drop (you type the reason, then confirm) and Back; bugs are not among them |
   | `/k-bugs` | the bugs, a fix ready first, then the oldest, a choice each; the one picked shows whole, with Review & merge when its fix is ready (a fresh session reviews it, and it merges into master only with no finding), Start fix (the session starts an intake from it), Drop (you type the reason, then confirm; the fix branch stays) and Back; while a bug marked `quad-damage: yes` waits, Quad Damage comes first, with how many it takes ("Quad Damage (2 bugs)"), and while its run lives, its line heads the list and the bug it is on has none of these |
   | `/k-approve`, `/k-accept` | what waits for you, each task's id and state, to pick by touch; the one picked shows its title, state and what still blocks it, above a last choice that names the task ("Approve <id>"); a task whose intake started from a bug also offers "Approve and start <id>", which approves it and, once that took, makes it this session's task, its plan started here |
   | `/k-amendments` | the amendments waiting, each one's task, A-n and name, to pick by touch; the one picked shows in full (date, Why, Changes, what blocks it), to approve or decline; `/k-amendments <n>` shows one in full, `/k-approve-amendment <n>` approves it |
   | `/k-hold`, `/k-start` | the tasks you can put on hold or work on, each task's id and state, by touch; the one picked shows its title |
   | `/k-resume` | the tasks on hold, each task's id and state, by touch; the one picked shows its title and state above "Resume <id>", which takes it off hold; `/k-resume <id>` does so at once |
   | `/k-queue` | the queue in order, then the parked tasks, each line numbered by the task's place in the queue with its id, state and title, to pick by touch; the one picked can be moved one place earlier or later, before another task or to the end, parked or put back |

   A tap in these dialogs is your own gesture, like a typed command; `/k-board-page` is the only one of these that
   uses the model, and nothing on a page approves anything (`design/boards.md` §3, `design/approval.md` §5).
   On the phone each choice has its line under it. In the Desktop app the same dialogs are drawn with a head (the
   title, a coloured state chip with its icon and word, the repo and dates), and long parts fold behind Show all;
   Quad Damage's progress lines are drawn there as rows of the same chips (`design/boards.md` §4, "The look").
   The answer of an approve, accept or resume k took starts with what was done ("Approved the amendment A-2 of
   <id>."), ahead of k's state line. After a verb on the task this session works on, or ran the intake of, the
   session takes a turn of its own: it says what you did, or what failed with kirunak's reason, and goes on; a turn
   that cannot start says why under the answer, or once the answer is out in a toast, and in a `no turn` row of
   `dialogs.jsonl` either way; after `/k-start` it starts the work, and
   after Review & merge it watches the review and tells you how it ended; after Quad Damage it writes the run's
   progress lines as they come, then its summary, and pushes the summary to your phone.

   Its commands run `k` only when you typed them (at the terminal, or in Remote Control); any other origin, the
   model included, gets a line saying so and nothing runs (`design/approval.md` §5). That rule is a file of this
   checkout, which the session reloads when it changes, so it guards against mistakes, not against an edit of the
   checkout itself. Load the folder itself, never a copy: the mod runs this checkout's `bin/k.mjs`.
   `npm run test:mod` runs its tests.

The state kirunak keeps on this machine (the pointer, logs, the board) is in `~/.kirunak`, or wherever
`KIRUNAK_HOME` points.

## Change size

Small changes are reviewed better and ship more safely, so every commit is measured and one larger than M is
refused, an agent's or your own. An agent's work then arrives in pieces a person can read in one sitting.

The measure is SLAP, from the lines added plus deleted (L) and the files changed (F), rounded to a whole number:

```text
SLAP = √L × √F_adj        F_adj = F × min(1, (L/F) / 5) + ln(1 + max(0, L/F − 50))
```

The first part of `F_adj` weighs less a file with only a few changed lines (a rename, a sweep across many files); the
second adds weight once the files average more than 50 changed lines (one large file). The tiers: S up to 10, M 11 to
35, L 36 to 70, XL 71 and over.

| The commit | SLAP | Tier |
| --- | --- | --- |
| 10 lines in 1 file | 3 | S |
| 45 lines, one in each of 45 files | 20 | M |
| 120 lines in 4 files | 22 | M |
| 207 lines in 1 file | 35 | M, the most one file can take |
| 210 lines in 1 file | 36 | L, refused |
| 300 lines in 5 files | 47 | L, refused |
| 1,500 lines in 1 file | 111 | XL, refused |

At most M is about 207 changed lines in one file, 250 over 5 files, 126 over 10 and 79 over 20: spreading a change
over more files lowers the limit.

**What counts** is everything the repo's `.slapignore` does not list. It takes gitignore patterns from the repo's
root and names what is not read as code: lock files, build output, generated files, prose such as Markdown, tables.
`k install --git` writes a starter. A file deleted whole is never counted. A binary file the list does not name
refuses the commit, and the message names the pattern to add. Only the owner changes the list: they edit it and type
`! k slapignore approve <repo>`. Until then the git hook refuses a commit with a changed `.slapignore`, and the Claude
Code hook refuses an agent's edit of it.

`k slap --staged` measures what you are about to commit, and `k slap <range>` a stretch of history. Over M, split
the commit: `git restore --staged <file>` takes a file out, `git add -p` stages part of one. The check runs in git's
prepare-commit-msg hook, so `--no-verify` does not skip it; merges, reverts and cherry-picks are not measured,
nor are the records `k approve`, `k accept` and `k hold` commit for their task when the commit holds nothing else,
nor the task folder's records `k step finish` and `k records` commit (`task.md` and the owner's records aside).
A release step (`clean-tree: yes` in `plan.md`) starts only on a tree with no tracked change, and until its release
run's last step finishes kirunak commits nothing and writes nothing git tracks (its progress lines, and the `[escalate]`
of a step that stops for you, wait in `$KIRUNAK_HOME/held/`; `k records <id>` commits them), so a release gate that reads `git status` and `HEAD` sees the tree it checked.

## Working a task

Until the orchestrator lands (`k run`, slice 2 in `design/build-order.md`), the queue is an order you read and a
task is started by hand, one task per session:

1. `k queue show` lists the approved tasks in order. Only the owner changes it:
   `! k queue move <id> --first` (or `--last`, `--before <id>`, `--after <id>`). A task out of the queue is
   "parked" (`! k queue remove <id>`, or `k approve --no-queue`): it is approved and starts nothing until
   `! k queue add <id>` puts it back; a task in the queue is "queued". With the mod, `/k-queue` does all of this by
   touch.
2. Open a fresh Claude Code session in the task's repo and ask it to work the task by its id. The session runs
   `k start <id>`, which records which task that session is on and changes nothing else.
3. The session keeps its plan and progress beside the task, in `plan.md` and `progress.md`, never in `task.md`.
   `k list` shows the task as in progress once `progress.md` has a line such as `S-1 started`.
4. A change to what the task asks for is an amendment: `k amend new <id> --title "<a few words>"`, then the owner types
   `! k approve <id> --amendment A-n`.
5. The plan's review step writes `review.md` in a fresh conversation, and `k review check <id>` holds it to the
   grammar. `k checklist <id>` then writes `checklist.md` from its `needs device` and `needs owner` rows; only the
   owner ticks them. A review after fixes is a new step and file (`review-2.md`). It also gets the last review that
   counts (`in/last-review.md`) and what changed since its head (`in/since.patch`), beside the whole diff. It still
   writes a row for every line, but may carry a row as `carried from review-<n>: <that row's evidence>`.
   `k review check` takes a carry only for a row that was `met` there, or `needs device` or `needs owner` with an
   item on the checklist, whose task line was not amended, and whose evidence names a path, none of them changed
   since. When the same line is `not met` in two reviews in a row, the next review does not start: the step is
   marked `[escalate]`, and `steps/<step>/repeat.md` holds both rows and your three ways on (amend the line, accept
   a ratio by an amendment, or let one more fix run). `design/review.md` §1 and §2.
6. When the owner judges the task done, `/k-done` in that session: it commits the task folder's records with
   `k records <id>` (`--dry-run` lists them first; `<file>...` narrows it to those files, as the handoff written
   after the accept, `k records <id> handoff.md`), and the owner types `! k accept <id>` (with the
   mod, `/k-accept <id>`, also from the phone; `/k-accept` alone lists what waits for you to accept, the one you
   pick showing what still blocks it, and `/k-accept 1` takes the first). It refuses
   unless the latest review passes `k review check` and its review step finished, refuses a `not met` verdict and a
   task with no review, refuses while a file of the task's folder is uncommitted (a deletion too, named as deleted),
   and refuses while a checklist item is unticked; the owner may accept with checklist items
   open by adding `--checklist-open "<why>"`, which is recorded and never waives a `not met` verdict. It also refuses
   when the task's own work changed after the review: a later commit to a file the task's own commits touched, or one
   that names the task; and when its work in another repo changed after the head the review saw there, that file
   named `<repo>:<path>`. Other work committed in the repo, and kirunak's own records (task folders, drafts,
   approvals, the queue), never do. The refusal, `k waiting` and `/k-accept` name each such file with its commit and
   the task that commit names, and the way out is a new review. Once the task is accepted, the git hook refuses a
   commit that names it unless it touches only kirunak's records: new work on it is a new task.
   A release (`release: yes`) with `final: yes` steps not finished is signed off instead of closed: after the same
   checks, `k accept` writes `<time> signed off by the owner: final steps S-x, S-y queued (session <id>)` to
   progress.md, the task's state becomes `final`, and `k run` starts the final steps, which never start before the
   sign-off. When the last one finishes, kirunak closes the task as `k accept` does (done.json, cost, the merged
   worktrees), with the session the sign-off names; a final step's own commits never block that close. A final step
   that fails withdraws the sign-off (`sign-off withdrawn: S-n failed`), the release is open for a fix, and the next
   `k accept` runs every final step again. `k accept --dry-run`, `k waiting` and `/k-accept` say when an accept will
   queue final steps; a task with no final steps is accepted at once.
   A release's review before the sign-off rates a row a final step covers `needs owner`, naming that step, never
   `not met` for the run that waits on the sign-off: its brief lists those rows (gulnya/release-review-final-rows).

### Closing a task

Only the owner says a task is done, and only the owner's `k accept` records it. The `k-done` skill (`/k-done`) takes
the session through the close in this order: the task folder's records committed, a look at what the acceptance
removes, the owner's `k accept`, then the handoff and its own commit. The session never runs `k accept` itself.

```mermaid
flowchart TD
  owner["The owner says the task is done (/k-done)"] --> list["k records #lt;id#gt; #45;#45;dry-run lists the folder's changed, new and deleted files; nothing is written"]
  list --> commit["k records #lt;id#gt; commits them in one commit of those paths (task.md, done.json and cost.md aside)"]
  commit --> hook{"A git hook refused it?"}
  hook -- "yes: nothing was committed" --> fixHook["Fix what the hook named"]
  fixHook --> owner
  hook -- "no, or nothing to commit" --> trees["k worktrees #45;#45;closing #lt;id#gt; shows the worktrees the acceptance removes; the owner saves what they still need"]
  trees --> dry["k accept #lt;id#gt; #45;#45;dry-run makes every check and writes nothing"]
  dry --> accept["The owner types ! k accept #lt;id#gt; (or /k-accept #lt;id#gt;)"]
  accept --> took{"Accepted?"}
  took -- "refused: it names what blocks it" --> clear["Clear that (the table below), then run /k-done again"]
  clear --> owner
  took -- "yes" --> done["done.json committed; the closed work's worktrees removed"]
  done --> handoff["k handoff #lt;id#gt; #45;#45;json; the handoff written, then k records #lt;id#gt; handoff.md commits it alone"]
  handoff --> fresh["The owner types /clear and the next task starts fresh"]
  bare["The owner types ! k accept #lt;id#gt; with no /k-done, the folder already committed"] --> took2{"Accepted?"}
  took2 -- "yes" --> bareDone["done.json committed and worktrees removed, but no handoff is written"]
  took2 -- "refused" --> clear
```

k-done may run again as often as it takes. Each kirunak command before the acceptance writes nothing or commits only
the folder's records, and `k records` with nothing left prints `nothing to commit`, so a second run picks up where the
refusal left off. The task is done only when `k accept` succeeds and the folder's `done.json` is committed. The owner
may also type `k accept` without k-done: when the folder is committed and every check passes, the task closes, but no
handoff is written. A refusal or `--dry-run` removes no worktree.

`k accept` makes its checks in this order and stops at the first that fails; `k accept --dry-run` and `k waiting`
name the same refusal.

```mermaid
flowchart TD
  start["k accept #lt;id#gt;"] --> c1{"Its done.json already committed?"}
  c1 -- "yes" --> r1["Refused: already accepted"]
  c1 -- "no" --> c2{"task.md approved and unchanged since?"}
  c2 -- "no" --> r2["Refused: never approved, or stale"]
  c2 -- "yes" --> c3{"A release signed off with final steps unfinished?"}
  c3 -- "yes" --> r3["Refused: it closes by itself once they pass"]
  c3 -- "no" --> c4{"A latest review?"}
  c4 -- "no" --> r4["Refused: no review"]
  c4 -- "yes" --> c5{"It passes k review check, and a finished review step wrote it as it stands?"}
  c5 -- "no" --> r5["Refused: not a review k accept takes"]
  c5 -- "yes" --> c6{"Its verdict is not met?"}
  c6 -- "yes" --> r6["Refused: a not met verdict"]
  c6 -- "no" --> c6b{"Every repos.md line names a repo, branch or range kirunak can read?"}
  c6b -- "no" --> r6b["Refused: each such line named"]
  c6b -- "yes" --> c7{"The task's work changed after the review's head?"}
  c7 -- "yes" --> r7["Refused: each such file named with its commit"]
  c7 -- "no" --> c8{"A file of the folder uncommitted, new or deleted?"}
  c8 -- "yes" --> r8["Refused: each such file named"]
  c8 -- "no" --> c9{"A checklist item unticked or not written yet, and no #45;#45;checklist-open?"}
  c9 -- "yes" --> r9["Refused: each item named"]
  c9 -- "no" --> c10{"A git hook refused the commit of done.json and cost.md?"}
  c10 -- "yes" --> r10["Refused: the hook's message shown, both files put back"]
  c10 -- "no" --> ok["Accepted: done.json committed (a release with final steps not yet signed off is signed off instead)"]
```

| Refusal | What clears it |
| --- | --- |
| Already accepted | Nothing: the task is done, and new work on it is a new task. |
| Never approved | The owner's `! k approve <id>`. |
| `task.md` stale (changed since its approval) | Put `task.md` back as it was approved; a change goes through an amendment. |
| A release signed off, its final steps not finished | Nothing to type: kirunak closes it once they pass. |
| No review | Add a review step to `plan.md` and run it. |
| The review fails `k review check`, its step has not finished, or it was changed after its step finished | Let the review step finish, or run a new review (a review step whose output is the next `review-<n>.md`). |
| The verdict is `not met` | Amend the task (`k amend new <id> --title "<a few words>"`) and review again, or run a new review. No flag waives it. |
| `repos.md` names a repo, branch or range kirunak cannot read | Fix or remove the line it names, then accept again. |
| The task's work changed after the review's head (a later commit to a file the task's own commits touched, or one naming the task; in another repo, after the head the review saw there) | Run a new review. No flag waives it. |
| A file of the task's folder uncommitted, new or deleted | `k records <id>` commits them; raw output moves out (into evidence/, or a rule in `kirunak/tasks/.gitignore`) or is deleted. |
| A checklist item unticked, or a review row with no item yet | `k checklist <id>` writes the missing items and the owner ticks them, or the owner accepts with `--checklist-open "<why>"`, recorded with the items it leaves open; an empty reason is refused before any check. |
| A git hook refused the accept's own commit of `done.json` and `cost.md` | Both files are put back as they were: fix what the hook named, then accept again. |

### Cheaper steps: `verify:` and `tools: all`

A plan puts a step on Sonnet when a check can prove its work: a finished change repeated in another repo, a scripted
measurement, or a survey of code. Such a step names a light command in a `verify:` line:

```markdown
### S-4 The same fix in the web repo [agent, sonnet]
verify: npm run lint && node --test test/cache.test.mjs
```

`k run` runs the command in the task's repo as the step ends. If it exits non-zero or cannot start, the step fails,
and the failure report has the command's last lines. That failure counts like any other, so a step that fails twice
on Sonnet goes up to Opus. `k plan check` refuses an agent step on Sonnet that has no `verify:` line. A task approved
before 2026-11-05 gets a warning instead and keeps running. Keep the command light, such as a type check, a lint or a
few tests that need no build. A check that needs a build or a device stays a `heavy` step after it.

Agent and review steps start with only Read, Edit, Write, Bash, Glob, Grep and Skill, and no MCP servers, so each call
carries fewer tool definitions. A step that needs more (the web, an MCP server, a deferred tool) says `tools: all`.
A step with `device:` gets every tool without it. A resumed step keeps the tools it started with. The weekly usage
review compares Sonnet's steps with Opus's: their failures, climbs and review findings. If one kind of step does
worse on Sonnet, move it back to Opus. `design/orchestrator.md` §1 to §3.

Before a step that builds, `k run` runs the scout once. That covers an agent step on a rung that builds, the build
run after a design, and a `[heavy]` step's fix step. The scout is a small headless session, at most 15 calls and 3
minutes. It takes the model, effort and tools of Claude Code's own `agents/scout.md` and is asked which files and
lines the step's `what:` will touch. A fix step's scout also gets the job's command and the end of its log. The
answer goes into `steps/S-n/pointers.md` and into the brief as a `## Pointers` section. When nothing comes back, the
section says `none found` and why: no agent file (no scout runs then), an empty answer, a failure or a timeout. The
scout never fails the step. A retry, a resume or a later run of the same step reads `pointers.md` again and starts no
second scout. A review, a design run and a step on a rung that only designs run none. The scout's run is recorded as
`steps/S-n/scout-<k>.json`, so `k cost` and `k usage` count its session under the step. The workspace's `scout`
(`agent`, `calls`, `minutes`) can change the agent file and the budget.

### Escalation: a step that keeps failing goes one model up

kirunak counts failures and hands a step up a **ladder** of models; a session's own opinion of its depth is not the
trigger. It is on by default, installed by `k install`, and the design is `design/orchestrator.md` §2, `design/plugins.md`
§3 and `design/approval.md` §7.

**The default ladder.** A step runs on its own model (Sonnet, or what its plan line names). After its second failure
`k run` goes on without you and hands it to the next rung, one at a time:

| Rung | Effort | What it does | Attempts |
| --- | --- | --- | --- |
| `sonnet` | the step's own | the step's own two attempts | 2, as always |
| `opus` | high | designs and builds the step | 1 |
| `fable` | high | designs the step; a fresh Opus run, at high, builds from the design | 1 |

A Sonnet step that fails on Opus climbs once more, to Fable; if the Fable-led attempt fails, the task stops for you
with every failure report of the step named in `plan.md`. Nothing ever goes from Sonnet straight to Fable.

**Changing it.** The workspace module takes a `ladder`, a list of rungs, lowest first. A rung is `{ model, effort,
mode, attempts, agents }`: `mode` is `build` (this model does the step) or `design` (this model designs it and the rung
below builds from the design, so a design rung needs a build rung directly under it), `attempts` is how many tries the
rung gets, `agents` names your own agents that stand on the rung besides the generated one, and `id` pins a model id.
The lowest rung names only its model. Put Haiku at the bottom and `k install` writes a `sonnet-step` agent, and failed
Haiku steps go to Sonnet. Nothing else sets the ladder: `models.escalate` is no longer read. Shape and refusals:
`design/plugins.md` §3.

**What `k run` counts.** A step that exits other than 0, ends without its outputs, times out or overruns its budget
has failed. A stop (you killed `k run`, or the `k run` that started the step is gone) never counts, and a review's
`not met` verdict is the review's result, not a failure. The record is in `progress.md` (a line per climb and per
stop), `plan.md` (the stopped step is marked `[escalate]` and gets a `failures:` field listing every report), and
`events.jsonl` (each climb with its trigger, and each rung's run with its tokens and cost). A climb the ladder carries
on with sends you nothing; a stop shows first in `k waiting` and `k board --brief`, with the title, the reason and the
way back (take `[escalate]` off the step's header in `plan.md`, then `k run`; /k-go-on and `k resume` do not lift
it), and a `k run` that a session started in the background ends with a line that session sends as
a push. A `[heavy]` step is not rerun when a rerun cannot pass: when its job failed (other than a timeout, exit 124)
and the checkout its command `cd`s into has the same commit and status, or when its job passed without writing its
outputs, it stops for you at once; `k plan check` warns about an output the command never names. A job your resource
guard refuses before it queues (a guard may refuse to rerun a long failed job in full) ran nothing, so it counts no
failure and withdraws no sign-off: the step stays pending, its `failure-N.md` holds the guard's log, and the next
`k run` tries it again. A `[heavy]` step's `full-rerun: <why>` line hands the guard that why, asking for a full run.

**The hook.** In an interactive session the escalation hook counts a build or test command (also through
`heavy-lock.mjs`) that fails again on the same test or error after the session edited something in between; a test
written red and then fixed is not counted, a failed edit is not an edit, and a runner's log cut short before its failure
line counts nothing. On the second such repeat it fires, once, with a message of three lines naming the task: a Sonnet
session is told to hand the step to `opus-step`, an Opus session to `fable-step`, a Fable session to stop and say what
is missing. The hook prints nothing in any other call, stays quiet inside a `k run` step (which counts its own), and
adds a few milliseconds to a tool call. A subagent is counted apart and is told to return to its caller marked
`NEEDS-OPUS` or `NEEDS-FABLE`.

**The block.** After the hook has fired, the next failure of the same test blocks Edit, Write, MultiEdit and
NotebookEdit in that session, and only those, so the session can still read, run tests and launch the agent, and a
write through the shell (`sed -i`, `cat >`) is not refused: the block guards against a mistake, not against a
deliberate way round it. Only an agent one rung up lifts it: `fable-step` in an Opus session, and for a block a
subagent's failure set, one rung above the subagent's model, so `opus-step` lifts a Sonnet builder's block. It lifts
only when it ran as that rung (a model of the rung's family, an effort not below the rung's) and finished its run (a
hand-back or a final message, not interrupted); otherwise `escalate.log` records `lift refused` and why. The agent the
session launched after the warning counts too: if it already finished when the block comes, the step failed on that
rung as well, and the block names the rung above (at the top, your `/k-go-on`). Or you can lift it: type `/k-go-on`
in the session, at the terminal or from the phone over Remote Control, which also clears the failures counted so far.
It is yours alone: the skill is closed to the model, a Skill call of it is refused, the hook counts it only when it
arrives as your prompt, and in a `claude` run that another claude started it lifts nothing. A shell command that runs
the hook's scripts is refused as well, since the hook's events come from Claude Code.

**Switches.** In the workspace module, `hook: { enabled, block, repeats, commands, jobLog }`: `enabled: false` turns
the hook off, `block: false` turns the block off and keeps the message, `repeats` is the repeat that fires (2),
`commands` is a list of regular expressions for more commands to count beyond the usual test and build runners, and
`jobLog` is a heavy queue's job log that failed jobs count from, however they were launched (none by default). `k doctor` says
when the hook or the block is off. Every fire, block, lift, refused lift and override is a line in `escalate.log` in
the state folder, with the trigger, the rung and the signature counted. The hook's state files take a lock, so two
hook calls at one instant do not lose a block or a lift.

**What `k install` and `k doctor` do for it.** `k install` writes `~/.claude/agents/<model>-step.md` from the ladder
(model and effort of the rung), through a link when the file is one, and refuses an agent file it did not write unless
you pass `--replace-agents`. `k doctor` names every rung agent, and every `modelSettings` entry in `settings.json`,
whose model or effort disagrees with the ladder; a Fable entry with any effort; a missing hook event or
`escalate/config.json`; and a push that is off. The push is best effort: the session sends it with Claude Code's
PushNotification tool when `agentPushNotifEnabled` is true in `settings.json`, whether it reaches the phone and what a
tap opens are Claude Code's, and every stop shows in `k waiting` and `k board --brief` regardless.

### Where the week's usage went

`k usage` measures the last finished limit week (`usage.weekStart`; `--from`, `--to` and `--out` for another window)
from every Claude Code transcript on this machine and writes it to `<KIRUNAK_HOME>/usage/<date>/`: `calls.jsonl`
(every call, and a mark for each command, skill or k or git command that says what a session turned to), `report.txt` (with every agent past 100 calls: its type, calls, weight, task and step), `ttl.txt` (the
week under a 5-minute and a 1-hour cache), `carry.txt`, `writes.txt`, `escalations.txt` (with the steps stopped for
the owner by reason and by task, each task once however many worktrees it has), `quality.txt` and `.tsv`, `compact.txt`, `replay.txt` and `.tsv` (the handover replayed, and the headless `k run` sessions replayed at kirunak's own 183,000 window beside today's 500,000: their count, both weights and the difference; it sets no window),
`fable.txt` (each Fable step and agent: its weight, calls, first context, whether it designed, reviewed or took an
escalation, a `fable-step` agent counted an escalation only after a climb of its step or session in the hour before it,
and whether its design was redone), `summary.txt`, and `tasks.txt` and `.tsv` (each task's and step's weight, heaviest first, "no task" last, a task's "no step" weight split by what its session was doing: intake, review and merge, k-done, a step's follow-up, other, each kind and "no task" naming its three heaviest sessions). It prints
the summary, the tasks and the review folder. A transcript cut short or unreadable is skipped and counted. The
`usage-review` skill (`/usage-review`) runs it once a week, compares with the last review in `usage.reviews`, answers
that folder's `standing.md` and writes the new review there.

MIT licence: `LICENSE`.
