import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join, relative as relativePath, sep } from 'node:path';
import { logEvent } from './approval.mjs';
import { runFields } from './cost.mjs';
import { refuse } from './errors.mjs';
import { kirunakHome } from './home.mjs';
import * as keeper from './keeper.mjs';
import { attemptsOf, buildRungFor, modeOf } from './ladder.mjs';
import * as scout from './scout.mjs';
import { fingerprint } from './checkout.mjs';
import { notice, stopNotice, wayBack } from './notice.mjs';
import * as steps from './steps.mjs';
import * as closing from './close.mjs';
import { onStop } from './stop.mjs';
import { budgetOf } from './plan.mjs';
import { admit, register, release, unregister } from '../plugins/machine-guard-pids.mjs';
import { hold, holderLive, letGo, live as liveLease, writeJson } from './lease.mjs';
import { sessionLease } from './wrap.mjs';
import { waitForMemory } from './memory.mjs';
import { stepWindow } from './compact.mjs';
import { alive, groupAlive, killTree, shell } from './os.mjs';
import { failedJob, jobSignature, jobsPath, logLine, newJobs } from '../hooks/escalate-state.mjs';
import { heldMarks, progressText as heldProgress } from './held.mjs';
import { jobLogOf } from './limits.mjs';

// `k run <id> [--once|--watch]` (orchestrator.md §2): a plain Node loop, no model. Each pass reads the files, starts
// every ready step the machine guard admits, and waits; --watch passes every 30 s and ends when nothing runs, no
// step is left undecided for a ps that could not answer, no step waits for a machine slot and nothing but owner steps
// is ready, or when the task stops (an owner's question, a step marked [escalate]). A ready owner step does not stop
// the passes: the watch goes on starting the task's other ready steps, one refused a slot included, and at its end
// reads the plan again and stops with one line and one push naming every owner step still ready, none for one the
// owner finished meanwhile (orchestrator.md §2). A stop for the owner ends with one more line, `kirunak-push:
// <text>`, which the escalation hook of the session that started k run in the background turns into a push to the
// owner's phone (orchestrator.md §2, E-16); a climb k run carries on with prints a plain line and no push.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LATER = { sync: 'slice 5 (boards.md §3)' };
// A path as the records, the lines and the prompts write it: relative, with `/` on every OS.
const relative = (from, to) => relativePath(from, to).split(sep).join('/');

// A step's `verify:` command (gulnya/k-run-step-models AC-3), run by lib/os.mjs's shell() in the task's repo as the
// step's agent ends, at most `minutes` long. → { ok, why, detail }: a non-zero exit, a signal or a command that cannot
// start (E-1) is not ok, `why` the failure's one line and `detail` the command, its exit or error and its output's last
// lines.
export const VERIFY_TAIL = 20;
export function verifyStep(command, cwd, minutes = 40) {
  return new Promise((resolve) => {
    let out = '';
    let error = null;
    let child;
    const end = (exitCode, signal) => {
      clearTimeout(timer);
      const tail = out.replace(/\s+$/, '').split('\n').slice(-VERIFY_TAIL).join('\n');
      // sh says 126 (cannot run) or 127 (not found) for a command that cannot start; a spawn error says it itself.
      const unstartable = error || exitCode === 126 || exitCode === 127;
      const how = error ? `could not start: ${error.message}` : signal ? `was stopped by ${signal}` : `exited ${exitCode}`;
      if (!error && !signal && exitCode === 0) return resolve({ ok: true, why: null, detail: '' });
      const why = `its verify command ${unstartable && !error ? `could not start (exit ${exitCode})` : how}: ${command}`;
      const detail = [`The verify command: \`${command}\`, in ${cwd}.`, `It ${how}.`, tail ? `Its last lines:\n\n\`\`\`\n${tail}\n\`\`\`` : 'It printed nothing.'].join('\n\n');
      resolve({ ok: false, why, detail });
    };
    const timer = setTimeout(() => child?.pid && killTree(child.pid), minutes * 60_000);
    try {
      child = spawn(shell(), ['-c', command], { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      error = e;
      return end(null, null);
    }
    const take = (b) => {
      out = (out + b).slice(-64_000);
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.on('error', (e) => {
      error = e;
    });
    child.on('close', (code, signal) => end(code, error ? null : signal));
  });
}

// A launch that ends in 'error' left its step as it was (refused before it ran, or a resume that threw), so the next
// pass would start it again at once: --watch did so about 55 times a second for 70 minutes, at a full core, with
// nothing in progress.md (gulnya/k-run-start-error-spins). It is tried again only after a wait that doubles from the
// interval to at most RETRY_CAP intervals, and its START_TRIES-th error in a row stops k run for the owner.
export const START_TRIES = 10;
const RETRY_CAP = 10;
export const retryWait = (tries, intervalMs) => intervalMs * Math.min(2 ** (tries - 1), RETRY_CAP);
// The states a pass launches a step from; one in any other (started by hand, done, pending) has no next try.
const STARTED_BY_A_PASS = new Set(['ready', 'failed', 'waiting-heavy', 'waiting-owner']);

// The plan line's model and effort, else the workspace's models.<kind>, else none (Claude Code's own default): in
// lib/steps.mjs, whose ladder rules read it (orchestrator.md §2).
export const modelOf = steps.modelOf;

export { budgetOf };

// The calls, money and tokens a conversation has used: its results' turns and tokens add up (lib/cost.mjs reads
// them); its cost is its latest result's. A record without a result adds nothing.
export function usedBy(p, step, sessionId) {
  const dir = steps.stepDir(p, step);
  let turns = 0;
  let usd = 0;
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  for (const f of readdirSync(dir).filter((x) => /^run-\d+\.json$/.test(x))) {
    const r = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    if (r.session_id !== sessionId) continue;
    turns += Number(r.num_turns) || 0;
    usd = Math.max(usd, Number(r.total_cost_usd) || 0);
    for (const k of Object.keys(tokens)) tokens[k] += runFields(r).usage[k];
  }
  return { turns, usd, tokens };
}

// The run's end, or the budget's minutes, or the abort of `abort` (an AbortSignal, the owner's stop of Quad Damage):
// then its process tree is killed (TERM, then KILL) and it failed, timedOut or stopped.
export async function timed(handle, minutes, abort = null) {
  let timer;
  let off = null;
  const late = new Promise((r) => (timer = setTimeout(() => r('late'), minutes * 60000)));
  const stopped = new Promise((r) => {
    if (!abort) return;
    if (abort.aborted) return r('stopped');
    const on = () => r('stopped');
    abort.addEventListener('abort', on, { once: true });
    off = () => abort.removeEventListener('abort', on);
  });
  const first = await Promise.race([handle.done, late, stopped]);
  clearTimeout(timer);
  off?.();
  if (first !== 'late' && first !== 'stopped') return first;
  if (handle.pid) await killTree(handle.pid);
  const after = await Promise.race([handle.done, new Promise((r) => (timer = setTimeout(() => r({}), 15000)))]);
  clearTimeout(timer);
  return first === 'stopped' ? { ...after, exitCode: 143, stopped: true } : { ...after, exitCode: 124, timedOut: true };
}

const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
};

// One k run per task, or two would run its heavy job twice: k-run/<id>.json (the id URI-encoded) under $KIRUNAK_HOME
// holds the pid of the k run that drives it, written inside a short mkdir mutex, and is held by the lease beside it
// (lib/lease.mjs). A lock whose k run is dead, or whose lease went stale (its pid another process's by now), is taken
// over; one written before leases is read by its pid (E-4). → release().
export const runFileOf = (ws, id) => join(ws.home || kirunakHome(), 'k-run', `${encodeURIComponent(id)}.json`);
export async function lockTask(ws, id, say = () => {}) {
  const path = runFileOf(ws, id);
  mkdirSync(dirname(path), { recursive: true });
  const mutex = `${path}.take`;
  for (;;) {
    try {
      mkdirSync(mutex);
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try {
        if (Date.now() - statSync(mutex).mtimeMs > 5000) rmSync(mutex, { recursive: true, force: true });
      } catch {}
      await sleep(10);
    }
  }
  try {
    const held = readJson(path);
    if (held?.pid && holderLive(path, held.pid)) throw refuse(`${id} has a k run already (pid ${held.pid}): one k run drives a task at a time`);
    writeJson(path, { pid: process.pid, task: id, since: new Date().toISOString() });
    hold(path);
    if (held?.pid && held.pid !== process.pid) say(`took over the lock of k run ${held.pid}, which no longer runs`);
  } finally {
    rmSync(mutex, { recursive: true, force: true });
  }
  return () => {
    if (readJson(path)?.pid !== process.pid) return;
    letGo(path);
    rmSync(path, { force: true });
  };
}

// Whether the k run `krun` that started a step still drives this task: it holds the task's run file and is alive
// there. A step recorded before leases (krunStart) is read by its k run's pid alone (E-4).
function runsTask(ws, id, krun, krunStart) {
  if (!krun) return false;
  const path = runFileOf(ws, id);
  if (readJson(path)?.pid === krun) return holderLive(path, krun);
  return !!krunStart && alive(krun);
}

// A run cut off by one of the budget's own caps (gulnya/budget-cap-counts-as-failure): claude's --max-budget-usd or
// --max-turns, or k's kill at the budget's minutes. The step never got to write needs.json `unfinished`, but the job
// was bigger than planned all the same, so it takes the unfinished path, not a failure of its model.
const CAPS = { error_max_budget_usd: "claude's budget cap", error_max_turns: "claude's turn cap" };
export function capOf(o, minutes) {
  if (o.timedOut) return `no end within the budget's ${minutes} minutes`;
  const cap = CAPS[o.result?.subtype];
  return cap ? `cut off by ${cap} (${o.result.subtype})` : null;
}

export function failureOf(o, minutes) {
  if (o.timedOut) return `no end within the budget's ${minutes} minutes`;
  const sub = o.result?.subtype && o.result.subtype !== 'success' ? ` (${o.result.subtype})` : '';
  if (o.exitCode !== 0) return `exit ${o.exitCode}${sub}`;
  if (!o.result) return 'no JSON result';
  if (o.result.is_error) return `the run ended in error (${o.result.subtype || 'is_error'})`;
  return null;
}

export async function run({ ws, id, watch = false, intervalMs = 30000, out = () => {}, clock = keeper.CLOCK, keepAliveMinutes = keeper.KEEP_ALIVE_MINUTES }) {
  const first = steps.load(ws, id);
  const problems = steps.gate(first);
  if (problems.length) throw refuse(`${id} cannot run:\n${problems.map((x) => `  ${x}`).join('\n')}`);
  const { p } = first;
  const session = `kirunak:${id}`;
  const inflight = new Map();
  const ended = {};
  // The machine slots this k run was admitted to and has not started a run in: given back however the step ends.
  const slots = new Set();
  const take = (slot) => (slots.add(slot), slot);
  const free = (slot) => {
    if (!slot?.held) return;
    slot.held = false;
    slots.delete(slot);
    release(ws, slot);
  };
  let stop = null;
  // The owner steps the last pass found ready, in plan order: k run stops for them only once no step of its own is left
  // running, so a step that becomes ready meanwhile, earlier in the plan or later, still starts
  // (gulnya/run-stops-at-ready-owner-step), and they go in one stop line and one push (gulnya/owner-step-halts-watch E-1).
  let ownerSteps = [];
  // The push of a stop for the owner: the ladder spent, a step marked [escalate], a question waiting for the owner or
  // an owner step; a task the owner parked has none.
  let push = null;
  let parked = false;
  let refused = [];
  let firstPass = true;
  // The steps waiting for the owner that the first pass found with a need not done: each resumes, as answered, once
  // every step it needs is done.
  const afterNeeds = new Set();
  // The launches that ended in 'error' in a row, step → { tries, why, next }: cleared by a launch that ends otherwise,
  // or by a pass that finds the step in a state no pass starts. While one is held, --watch goes on.
  const errors = new Map();
  const say = (line) => out(`${id} ${line}`);
  // A step's finish; a release's last final step to pass closes the task (close.mjs), and a close refused says why
  // and leaves the task final, for the owner's k accept to close.
  const finishStep = async (s) => {
    const r = steps.finish({ ws, id, step: s.id });
    if (r.state !== 'done') return r;
    try {
      if (await closing.closeIfFinal({ ws, id, step: s.id })) say('done: its final steps passed');
    } catch (e) {
      say(`${s.id} finished, but the close refused: ${e.message}`);
    }
    return r;
  };
  // Records the push of a stop for the owner and returns its stop line: for a step k waiting shows as stopped for the
  // owner (E-15), the words it shows there, on one line with the task's title (R7.1); else the words given.
  const title = first.task.front.title;
  const forOwner = (line, step, words = null) => {
    const shown = step && steps.stopsOf(ws, p).find((x) => x.step === step);
    push = words ?? (shown ? stopNotice({ title, id }, shown) : notice({ title, id, step, what: 'stopped for you', next: 'k waiting says why' })).one;
    return line;
  };
  const unlock = await lockTask(ws, id, say);
  // Every process this k run started and has not seen end, a step's run or a keep-alive: pid → step.
  const handles = new Map();
  // The devices its steps hold: step → device, released by the step's end or by a stop.
  const claimed = new Map();
  let stopping = null;
  // Once k run is stopped nothing new starts, and no step's end is written but the stop's own line.
  const halt = () => {
    if (stopping) throw new Error(steps.STOPPED.bySignal(stopping));
  };
  // Ctrl-C, a TERM or a closed terminal: every process of this k run is killed and unregistered (the guard ends a
  // heavy job itself), a step in flight fails only while it runs (a stop's failure, not one of its own), one waiting
  // for its job, or whose resume waits for a slot, keeps its request and conversation for the next k run, every device
  // its steps hold is released, and the lock goes; then the stop module exits.
  const offStop = onStop(async (signal) => {
    stopping = signal;
    const flying = [...inflight.keys()];
    const pids = [...handles.keys()];
    try {
      await Promise.all(pids.map((pid) => killTree(pid)));
      for (const pid of pids) unregister(ws, pid);
      [...slots].forEach(free);
      for (const [step, device] of claimed) {
        try {
          await ws.seams.resourceGuard.release(device, session);
        } catch (e) {
          say(`${step}: ${e.message}`);
        }
      }
      for (const step of flying) {
        try {
          const { state } = steps.load(ws, id).states.get(step);
          if (state === 'running') steps.fail({ ws, id, step, why: steps.STOPPED.bySignal(signal) });
          else if (state === 'waiting-heavy') say(`${step} waits for its job again: the next k run runs it`);
          else if (state === 'waiting-owner') say(`${step} still waits for the owner: the next k run resumes it`);
        } catch (e) {
          say(`${step}: ${e.message}`);
        }
      }
    } finally {
      unlock();
    }
  });

  // needs.json moved aside to needs-<k>.json, one index for every request, so nothing reads a request twice: a
  // failed run's is kept for the record and a retry starts without it; a resume's goes as its claude starts.
  // → its path, or null when there is none.
  const setAside = (s) => steps.setAsideNeeds(p, s.id);

  // The memory a heavy job or a session starts with (asilak/kirunak-cross-platform AC-11): below the workspace's
  // machine.freeMemoryMB it waits; with none set this k run says once what is free.
  let memoryTold = false;
  const enoughMemory = async (s) => {
    await waitForMemory(ws, { say: (line) => say(`${s.id} ${line}`), sleep, everyMs: intervalMs, line: !memoryTold });
    memoryTold = true;
    halt();
  };

  async function heavyJob(s, job) {
    halt();
    await enoughMemory(s);
    const t0 = Date.now();
    // A job that can resume (a [heavy] step's `resumable: yes`, a needs.json heavy job's `resumable: true`) reaches the
    // guard as pieceMinutes, the workspace's plan.shortMinutes: a guard that runs jobs in pieces runs it in pieces that
    // long (plugins.md); with no plan.shortMinutes it runs whole.
    const pieceMinutes = job.resumable === true ? ws.plan?.shortMinutes ?? null : null;
    // The guard's label carries the step, so the lock's status reads `kirunak:<task id>` and `<step>: <what>`; the job
    // names the step's id as `step`, and a [heavy] step's `full-rerun: <why>` as `fullRerun` (plugins.md,
    // gulnya/k-run-no-full-rerun AC-1).
    const r = await ws.seams.resourceGuard.run({ session, step: s.id, what: `${s.id}: ${job.what}`, maxMinutes: job.maxMinutes, expectMinutes: job.expectMinutes ?? null, ...(pieceMinutes ? { pieceMinutes } : {}), ...(job.fullRerun ? { fullRerun: job.fullRerun } : {}), command: job.command, cwd: p.root, say: (line) => say(`${s.id} ${line}`), ...(job.started ? { started: job.started } : {}) });
    halt();
    const minutes = Math.round(((Date.now() - t0) / 60000) * 100) / 100;
    const saved = steps.saveHeavy(p, s.id, { ...job, exitCode: r.exitCode, minutes, log: r.log, ...(r.refused === true ? { refused: true } : {}) });
    logEvent(ws, { time: new Date().toISOString(), kind: 'build-ended', task: id, step: s.id, what: job.what, exitCode: r.exitCode, minutes });
    return { r, saved };
  }

  // The flags a step's runs and keep-alives share (orchestrator.md §3: a resume does not remember them); a review's
  // deny the implementer's account (review.md §1).
  // The model is the one the step's attempt runs on: its own, or its rung's once it climbed.
  // The tools are the ones the conversation started with (steps.toolsFor, gulnya/k-run-step-models AC-4, E-2).
  const flagsOf = (s, sessionId) => {
    const t = steps.load(ws, id);
    const on = steps.attemptModel(ws, s, t.progress);
    // The step compacts where it did before the handover (orchestrator.md §5, R7.4), its repo's own window aside.
    const window = stepWindow({ ws, model: on.model ?? null });
    return {
      ...on, permissionMode: ws.runner?.permissionMode || 'auto', disallowedTools: ['Agent'], addDirs: [], tools: steps.toolsFor(p, s, sessionId),
      ...(s.kind === 'review' ? { deny: steps.reviewDeny(t, s.id) } : {}),
      env: { KIRUNAK_TASK: id, KIRUNAK_STEP: s.id, ...(window ? { CLAUDE_CODE_AUTO_COMPACT_WINDOW: String(window) } : {}) },
    };
  };

  // A heavy job while the step's conversation waits, no process of it alive: the keeper keeps its cache warm
  // meanwhile, from the guard's estimate of the job's end (orchestrator.md §5).
  async function heavyWarm(s, sessionId, job) {
    const pending = heavyJob(s, job);
    await keeper.keepWarm({
      ws, session: sessionId, until: pending, clock, out: say, deadlineMinutes: keepAliveMinutes,
      expectedWait: async (now) => {
        const st = await ws.seams.resourceGuard.status();
        return keeper.jobWait(st, [session], now) ?? st.estimateMinutes ?? null;
      },
      keepAlive: () => {
        halt();
        const h = ws.seams.runner.keepAlive(sessionId, p.root, flagsOf(s, sessionId));
        if (h.pid) handles.set(h.pid, s.id);
        return { pid: h.pid, done: h.done.then((r) => (handles.delete(h.pid), r?.result && steps.saveKeep(p, s.id, r.result), r)) };
      },
    }).catch((e) => say(`${s.id}: the keeper stopped: ${e.message}`));
    return pending;
  }

  // A rung run's end in events.jsonl (orchestrator.md §2, AC-21): its rung, its phase, whether it passed, and the
  // tokens and cost of its conversation from the run records, the newest named.
  function rungRunEnded(s, { rung, phase, passed, sessionId, record }) {
    if (!rung) return;
    const { usd, tokens } = usedBy(p, s.id, sessionId);
    logEvent(ws, {
      time: new Date().toISOString(), kind: 'escalated-run', task: id, step: s.id, rung: { model: rung.model, effort: rung.effort ?? null, mode: steps.modeFor(s, rung) },
      phase, passed, tokens, costUsd: usd, record: relative(p.dir, record.path),
    });
  }

  // One conversation of an agent step, from its start or a resume, through its heavy jobs, to its end. A resume of
  // the owner's answer (`answered`) names the request in its prompt once it is set aside. On a rung
  // (orchestrator.md §2) its end is an event; a design run's one output is its `design` file, in place of the step's
  // outputs, and once it is written the run ends `designed`, the step still running for its build run.
  // A run that stops unfinished (needs.json `unfinished`) fails, so nothing that needs the step starts, and resumes
  // once with half more budget, which its later runs keep; stopped unfinished again, the step stops for the owner,
  // marked [escalate], climbing nothing. A clean end whose last heavy job failed is not done (gulnya/budget-stop-marked-done).
  async function converse(s, { sessionId, prompt, resume, slot, answered = false, rung = null, phase = 'build', design = null }) {
    const progressText = () => heldProgress(p.dir) ?? '';
    let resumedFor = null;
    for (;;) {
      const budget = steps.unfinishedOf(progressText(), s.id) ? steps.raised(budgetOf(ws, s)) : budgetOf(ws, s);
      // A resume takes a slot as a start does: admitted and reserved at once, until its run is registered.
      if (!slot?.held) {
        let a;
        let waited = false;
        while (!(a = await admit(ws, ws.seams.machineGuard, { task: id, step: s.id })).ok) {
          if (resume && !waited) keeper.atSlotWait(ws, sessionId, a.why, clock.now());
          waited = true;
          await sleep(intervalMs);
        }
        slot = take(a.slot);
      }
      await enoughMemory(s);
      const used = resume ? usedBy(p, s.id, sessionId) : { turns: 0, usd: 0 };
      let record;
      let handle;
      try {
        halt();
        if (resume) {
          // A resume's hit or miss is its first call's: recorded once it has its slot and its device, as it starts.
          await keeper.atResume(ws, sessionId, clock.now());
          halt();
          // Its request goes aside only now, nothing awaited between here and the spawn: a stop or a crash before
          // leaves the step waiting, and the next k run runs the job again (or reads the answer) and resumes.
          const asked = setAside(s);
          if (answered) prompt = `the owner has answered the question of ${relative(p.root, asked)}; read ${p.rel('notes.md')} and any new amendment, then continue`;
          steps.note(p, s.id, `resumed (session ${sessionId})${answered ? ': the owner answered' : resumedFor ? `: ${resumedFor}` : ''}`);
          [answered, resumedFor] = [false, null];
        }
        const flags = flagsOf(s, sessionId);
        record = steps.runRecord(p, s.id, sessionId, undefined, flags.tools);
        handle = await ws.seams.runner.start({
          ...flags, brief: prompt, prompt, cwd: p.root, sessionId, resume,
          maxTurns: Math.max(1, budget.calls - used.turns), maxBudgetUsd: Math.max(0.01, Math.round((budget.usd - used.usd) * 100) / 100),
        });
        if (handle.pid) {
          handles.set(handle.pid, s.id);
          register(ws, handle.pid, { task: id, step: s.id, session: handle.sessionId || sessionId }, slot);
          if (stopping) killTree(handle.pid);
        }
      } finally {
        free(slot);
      }
      record.started(handle.pid);
      const o = await timed(handle, budget.minutes);
      handles.delete(handle.pid);
      if (handle.pid) unregister(ws, handle.pid);
      record.ended(o);
      halt();
      const needs = steps.readNeeds(steps.stepDir(p, s.id));
      const cap = capOf(o, budget.minutes);
      let why = cap ? null : failureOf(o, budget.minutes) || needs?.error || null;
      const wait = (waitsFor) => o.result && keeper.track(ws, { session: sessionId, task: id, step: s.id, result: o.result, end: clock.now(), waitsFor, willResume: waitsFor === 'heavy', expectedWaitMin: null });
      if (!why && !cap && needs?.heavy) {
        steps.note(p, s.id, `waiting for a heavy job: ${needs.heavy.what}`);
        wait('heavy');
        const { saved } = await heavyWarm(s, sessionId, needs.heavy);
        steps.note(p, s.id, `heavy job ended: exit ${saved.record.exitCode} after ${saved.record.minutes} min (${relative(p.dir, saved.path)})`);
        [prompt, resume] = [`the job ended; read ${relative(p.root, saved.path)} and continue`, sessionId];
        continue;
      }
      if (!why && !cap && needs?.owner) {
        steps.note(p, s.id, `waiting for the owner: ${needs.owner}`);
        logEvent(ws, { time: new Date().toISOString(), kind: 'awaiting owner', task: id, step: s.id, question: needs.owner });
        if (wait('owner')) await keeper.judge(ws, sessionId, clock.now());
        return 'waiting-owner';
      }
      keeper.forget(ws, sessionId);
      if (!why && (cap || needs?.unfinished)) {
        const again = steps.unfinishedOf(progressText(), s.id) > 0;
        const left = cap || needs.unfinished;
        const detail = [`Session ${sessionId}.`, cap && needs?.unfinished ? `Its needs.json said what is left: ${needs.unfinished}` : '', o.result?.result ? `The run's last message:\n\n${o.result.result}` : ''].filter(Boolean).join('\n\n');
        const { report } = steps.fail({ ws, id, step: s.id, why: `${steps.UNFINISHED}${left}`, detail });
        if (again) {
          rungRunEnded(s, { rung, phase, passed: false, sessionId, record });
          const { why: stopped } = steps.escalate({ ws, id, step: s.id, because: 'stopped unfinished after its resume with half more budget' });
          stop = forOwner(`${s.id} ${stopped}; the owner decides: read ${relative(p.dir, report)}`, s.id);
          return 'escalated';
        }
        resumedFor = 'unfinished, half more budget';
        const raise = 'your budget is raised by half for this one resume: finish what is left';
        const after = 'then write every output and the report; if it still cannot be finished, write needs.json as before and end your turn';
        prompt = cap
          ? `${cap.replace(/^cut off by /, '')} cut your run off; ${raise}${needs?.unfinished ? ` (${needs.unfinished})` : ''}, ${after.replace('as before', '`{ "unfinished": "<what is left>" }`')}`
          : `${raise} (${needs.unfinished}), ${after}`;
        resume = sessionId;
        continue;
      }
      // A clean end after a failed check is not done (a review's check may fail: its finding is its output).
      const check = why || design || s.kind === 'review' ? null : steps.lastCheckOf(progressText(), s.id);
      if (check && check.exitCode !== 0) why = `its last check failed (${check.record})`;
      const missing = why ? [] : design ? [design].filter((d) => !existsSync(join(p.dir, d))) : steps.missingOutputs(p, s);
      if (missing.length) why = `missing outputs: ${missing.join(', ')}`;
      // A review's output check is its grammar (review.md §2): a review that fails it fails the step.
      const grammar = why ? [] : steps.outputCheck(ws, id, s);
      if (grammar.length) why = `${steps.reviewFileOf(s)} fails k review check (${grammar.length} problem${grammar.length > 1 ? 's' : ''})`;
      // An agent step's verify command proves its work as it ends, before it counts done: its failure is the step's
      // (gulnya/k-run-step-models AC-3, E-1), counted by the ladder as any other.
      let verified = null;
      if (!why && !design && s.kind === 'agent' && s.verify) {
        verified = await verifyStep(s.verify, p.root, budget.minutes);
        if (!verified.ok) why = verified.why;
      }
      if (why) {
        const aside = setAside(s);
        const detail = [
          `Exit code ${o.exitCode}, session ${sessionId}.`,
          aside ? `Its needs.json is now ${relative(p.root, aside)}; a retry starts without it.` : '',
          grammar.length ? `k review check:\n\n${grammar.map((x) => `- ${x}`).join('\n')}` : '',
          verified && !verified.ok ? verified.detail : '',
          o.result?.result ? `The run's last message:\n\n${o.result.result}` : '',
        ].filter(Boolean).join('\n\n');
        steps.fail({ ws, id, step: s.id, why, detail });
        rungRunEnded(s, { rung, phase, passed: false, sessionId, record });
        return 'failed';
      }
      // A finish kirunak's own commit check refused waits for the owner, as a question does (gulnya/finish-refused-commit-waits).
      const finished = design ? null : await finishStep(s);
      rungRunEnded(s, { rung, phase, passed: true, sessionId, record });
      return design ? 'designed' : finished.state;
    }
  }

  // A fresh conversation: a step's first run, its own retry, which reads the newest failure report, or a run of an
  // attempt on the rung it climbed to, which reads every report (orchestrator.md §2). Its `started` line names the
  // rung and the run (R2.7): `rung opus`; a design run's `rung fable design`, on the rung's model; a design attempt's
  // build run's `rung fable build on opus high`, on the rung that builds it, which a build run that follows its design
  // run writes by itself, the step running already.
  // An [agent] step's run on a rung that builds (its own rung, the one it climbed to, or the rung that builds a design)
  // is briefed with the scout's pointers (gulnya/usage-improve-12-13 AC-6); a design run, a review and a step on a rung
  // that designs run no scout.
  async function fresh(s, retry, slot = null) {
    const rung = retry?.rung ?? null;
    const designing = rung && retry.phase === 'design';
    const builder = rung && retry.design ? buildRungFor(steps.ladderOf(ws), rung) ?? rung : rung;
    const sessionId = randomUUID();
    const builds = !designing && s.kind === 'agent' && modeOf(builder ?? steps.ranOn(ws, p, s).rung) === 'build';
    const pointers = builds ? await scoutFor(s.id, s.id, { title: s.title, what: s.what }) : null;
    const b = await steps.brief({ ws, id, step: s.id, retry, session: sessionId, pointers });
    const { model, effort } = builder ? { model: builder.model, effort: builder.effort ?? null } : modelOf(ws, s);
    const on = [model, effort].filter(Boolean).join(' ') || 'default model';
    const run = !rung ? '' : designing ? `, rung ${rung.model} design` : retry.design ? `, rung ${rung.model} build on ${on}` : `, rung ${rung.model}`;
    const label = `${on}, session ${sessionId}${run}`;
    halt();
    // A request left by a run that failed or was stopped belongs to that run, not to this fresh conversation.
    setAside(s);
    if (steps.historyOf(steps.load(ws, id).progress, s.id).last === 'started') steps.note(p, s.id, `started (${label})`);
    else await steps.start({ ws, id, step: s.id, session: sessionId, label });
    return converse(s, { sessionId, prompt: b.text, resume: null, slot, rung, phase: designing ? 'design' : 'build', design: designing ? b.design : null });
  }

  // A design attempt's build run (R2.4 b): a fresh conversation on the rung below the design rung, its brief naming
  // the design first, then every failure report since the step's count started.
  function buildRun(s, design, slot = null) {
    const t = steps.load(ws, id);
    const retry = { ...steps.retryOf(ws, p, s, steps.historyOf(t.progress, s.id)), phase: 'build', design };
    const by = buildRungFor(steps.ladderOf(ws), retry.rung) ?? retry.rung;
    say(`${s.id} builds ${design} on ${[by.model, by.effort].filter(Boolean).join(' ')}`);
    return fresh(s, retry, slot);
  }

  // A step's attempt where it stands: on a design rung its design run, then its build run (one attempt: either
  // failing fails it); a design attempt whose build run was stopped starts again at its build run; anywhere else one
  // fresh conversation.
  const attemptStep = (s, st, slot) => withDevice(s, async () => {
    const retry = st.retry;
    if (retry?.rung && retry.phase === 'design') {
      const r = await fresh(s, retry, slot);
      return r === 'designed' ? buildRun(s, designOf(s)) : r;
    }
    if (retry?.rung && retry.design) return buildRun(s, retry.design, slot);
    return fresh(s, retry, slot);
  });

  // The scout before a build run of `step` (gulnya/usage-improve-12-13 AC-6), for the step `owner` (the [heavy] step of
  // a fix step): the step's steps/<step>/pointers.md when it has one (a retry, a resume, the build run after a design),
  // else one headless session on the scout agent's model, effort and tools (lib/scout.mjs: its agent file, read now) in
  // the task repo's root, with the scout's small budget, recorded as steps/<step>/scout-<k>.json, so k cost and k usage
  // count it to the step. Its answer goes to pointers.md, or `none found` and why: no agent file (and no run), an empty
  // answer, a failure, a timeout, a runner that throws. It never fails the step. → pointers.md's text
  async function scoutFor(step, owner, ask) {
    const dir = steps.stepDir(p, step);
    const had = scout.readPointers(dir);
    if (had) return had;
    const path = scout.agentPathOf(ws);
    const agent = scout.readAgent(path);
    if (!agent) return scout.writePointers(dir, scout.noneFound(`no scout agent (${path})`));
    const budget = scout.scoutBudgetOf(ws);
    const sessionId = randomUUID();
    const prompt = scout.scoutPrompt(agent, ask);
    halt();
    let o;
    try {
      const record = steps.runRecord(p, step, sessionId, undefined, agent.tools, 'scout');
      const handle = await ws.seams.runner.start({
        model: agent.model, effort: agent.effort, permissionMode: ws.runner?.permissionMode || 'auto', disallowedTools: ['Agent'], addDirs: [], tools: agent.tools,
        env: { KIRUNAK_TASK: id, KIRUNAK_STEP: step, KIRUNAK_SCOUT: '1' }, brief: prompt, prompt, cwd: p.root, sessionId, resume: null, maxTurns: budget.calls,
      });
      if (handle.pid) {
        handles.set(handle.pid, owner);
        register(ws, handle.pid, { task: id, step, session: handle.sessionId || sessionId });
        if (stopping) killTree(handle.pid);
      }
      record.started(handle.pid);
      o = await timed(handle, budget.minutes);
      if (handle.pid) {
        handles.delete(handle.pid);
        unregister(ws, handle.pid);
      }
      record.ended(o);
    } catch (e) {
      halt();
      return scout.writePointers(dir, scout.noneFound(`the scout could not run (${steps.reasonOf(e.message)})`));
    }
    halt();
    const failed = o.timedOut ? null : failureOf(o, budget.minutes);
    const answer = typeof o.result?.result === 'string' ? o.result.result.trim() : '';
    const why = o.timedOut ? `the scout had no end within ${budget.minutes} minutes` : failed ? `the scout failed (${failed})` : !answer ? 'the scout answered nothing' : null;
    if (why) say(`${step}: no pointers, ${why}`);
    return scout.writePointers(dir, why ? scout.noneFound(why) : answer);
  }

  // The design file a design run writes: the one its brief names last (steps/S-n/design-brief.md, R2.4).
  const designOf = (s) => {
    const names = readFileSync(join(steps.stepDir(p, s.id), 'design-brief.md'), 'utf8').match(/design-\d+\.md/g) || [];
    return names.length ? `steps/${s.id}/${names.at(-1)}` : null;
  };

  // A resume of a conversation k run started, after its heavy job or the owner's answer: on the rung and in the run its
  // `started` line names (R2.7), so a build run stays on its build model and a design run's checks its design file,
  // then goes on to its build run.
  const RUN_LABEL = /, rung (\S+)( design| build on [^)]*)?\)$/;
  async function resumeStep(s, opts) {
    const started = steps.events(steps.load(ws, id).progress).filter((e) => e.step === s.id && e.verb === 'started').at(-1)?.rest || '';
    const m = RUN_LABEL.exec(started);
    const rung = m ? steps.ladderOf(ws).find((r) => r.model === m[1]) ?? { model: m[1] } : null;
    const design = m?.[2] === ' design' ? designOf(s) : null;
    const r = await converse(s, { ...opts, resume: opts.sessionId, rung, phase: design ? 'design' : 'build', design });
    return r === 'designed' ? buildRun(s, design) : r;
  }

  // A [heavy] step's job records the checkout it starts on (lib/checkout.mjs, gulnya/heavy-retry-unchanged D-1), which
  // the pass compares before a rerun: taken when the guard starts the job (its `started`, plugins.md), so what changed
  // while it waited in the queue is in it, or before the wait under a guard that never calls it. A job that passed but wrote not every output fails, and stops for the owner at
  // once, with no rerun (AC-5): a rerun cannot write them.
  const heavyStep = (s) => withDevice(s, async () => {
    const what = s.what || s.title;
    halt();
    await steps.start({ ws, id, step: s.id, label: `heavy: ${what}, k run ${process.pid}` });
    let sh;
    try {
      sh = shell();
    } catch (e) {
      steps.fail({ ws, id, step: s.id, why: e.message, detail: `Its command, \`${s.command}\`, runs through a POSIX shell, and this machine has none.` });
      return 'failed';
    }
    const take = () => fingerprint(s.command, p.root, p.dir);
    const job = { what, command: [sh, '-c', s.command], maxMinutes: s.maxMinutes || budgetOf(ws, s).minutes, expectMinutes: s.expectMinutes ?? null, ...(s.resumable ? { resumable: true } : {}), ...(s.fullRerun ? { fullRerun: s.fullRerun } : {}), checkout: take() };
    job.started = () => (job.checkout = take());
    const { r, saved } = await heavyJob(s, job);
    // A job the guard refused before it queued ran nothing (gulnya/k-run-no-full-rerun AC-2, E-1): the step fails as
    // a refusal, which counts no failure and withdraws no sign-off, its failure report the guard's log, and stays
    // pending until the next k run.
    if (r.refused === true) {
      const said = String(r.log ?? '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || `exit ${r.exitCode}`;
      const why = said.length > 300 ? `${said.slice(0, 299)}…` : said;
      steps.fail({ ws, id, step: s.id, why: `${steps.REFUSED}${why}`, detail: `The guard's log (${saved.record.report}):\n\n${String(r.log ?? '').trim()}` });
      say(`${s.id} was refused by the resource guard: ${why}; it stays pending, and the next k run tries it again${s.fullRerun ? '' : ' (a `full-rerun: <why>` line in its plan block asks for a full run)'}`);
      return 'refused';
    }
    const missing = steps.missingOutputs(p, s);
    const why = saved.record.exitCode !== 0 ? `exit ${saved.record.exitCode}` : missing.length ? `missing outputs: ${missing.join(', ')}` : null;
    if (why) {
      const { report } = steps.fail({ ws, id, step: s.id, why, detail: `The log: ${saved.record.report}` });
      if (saved.record.exitCode !== 0) return 'failed';
      const { why: stopped } = steps.escalate({ ws, id, step: s.id, because: steps.missingWhy(missing) });
      stop = forOwner(`${s.id} ${stopped}; the owner decides: read ${relative(p.dir, report)}`, s.id);
      return 'escalated';
    }
    return (await finishStep(s)).state;
  });

  // A [heavy] step's fix step S-n-F<k> (gulnya/usage-improve-11-22 AC-9, orchestrator.md §2): after its job failed on
  // an unchanged checkout, one headless session on the workspace's builder rung, with its tools and the step's budget,
  // in the task repo's root, briefed with the job's record (steps.fixBrief). Its own lines in progress.md, `started`
  // then `finished` or `failed`, count it to the task. When it ends, the step stops for the owner if its session
  // failed, if its report's first line is `NEEDS-OWNER: <why>`, or if the checkout is still the failed job's; else its
  // bare `finished` takes back the step's failure (steps.historyOf), and the next pass runs the heavy step again.
  // A fix step after one that finished (it changed the checkout, and the job failed again) is a fix that failed
  // (gulnya/usage-improve-12-13 AC-5): k run logs `hook fired` (countAgain) and the fix step climbs one rung, running
  // as the rung's mode says (steps.fixRunOf): on a design rung a design run there (steps.fixDesignBrief, its one output
  // the design) and then a build run as the builder, from the fix brief naming that design, both under the fix id;
  // either failing stops the step for the owner. A fix step after one k run was stopped in climbs nothing.
  async function fixStep(s, k, because, slot) {
    const fid = steps.fixId(s.id, k);
    const again = k > 1 && steps.fixFinished(heldProgress(p.dir) ?? '', s.id, k - 1);
    const on = steps.fixRunOf(ws, again ? k : 1);
    const budget = budgetOf(ws, s);
    const labelOf = (m) => [m.model, m.effort].filter(Boolean).join(' ') || 'default model';
    let record = null;
    let report = null;
    let fired = !again;
    // One headless session of the fix step: its `started` line (the fire logged right after it, once, so a restart
    // cannot log it twice), its run record, machine slot and timed end.
    async function session(m, b, run, held) {
      const sessionId = randomUUID();
      const window = stepWindow({ ws, model: m.model ?? null });
      let handle;
      try {
        halt();
        steps.note(p, fid, `started (${labelOf(m)}, session ${sessionId}${run})`);
        if (!fired) {
          fired = true;
          countAgain(s, k - 1, on, 'hook fired');
        }
        record = steps.runRecord(p, fid, sessionId, undefined, m.tools);
        handle = await ws.seams.runner.start({
          model: m.model, effort: m.effort, permissionMode: ws.runner?.permissionMode || 'auto', disallowedTools: ['Agent'], addDirs: [], tools: m.tools,
          env: { KIRUNAK_TASK: id, KIRUNAK_STEP: fid, ...(window ? { CLAUDE_CODE_AUTO_COMPACT_WINDOW: String(window) } : {}) },
          brief: b.text, prompt: b.text, cwd: p.root, sessionId, resume: null, maxTurns: budget.calls, maxBudgetUsd: budget.usd,
        });
        if (handle.pid) {
          handles.set(handle.pid, s.id);
          register(ws, handle.pid, { task: id, step: fid, session: handle.sessionId || sessionId }, held);
          if (stopping) killTree(handle.pid);
        }
      } finally {
        free(held);
      }
      record.started(handle.pid);
      const o = await timed(handle, budget.minutes);
      handles.delete(handle.pid);
      if (handle.pid) unregister(ws, handle.pid);
      record.ended(o);
      halt();
      return { o, sessionId };
    }
    const stopFor = (because2, line) => {
      steps.note(p, fid, line);
      const { why, last } = steps.escalate({ ws, id, step: s.id, because: because2 });
      const readThis = report ?? last ?? relative(p.dir, record.path);
      stop = forOwner(`${s.id} ${why}; the owner decides: read ${readThis}`, s.id);
      return 'escalated';
    };
    // rungRunEnded reads the step's id and kind alone: the fix step's rung runs are its own.
    const fixRung = { id: fid, kind: 'agent' };
    let design = null;
    if (on.design) {
      const d = steps.fixDesignBrief(steps.load(ws, id), s, k, because);
      const { o, sessionId } = await session(on.design, d, `, rung ${on.rung.model} design`, slot);
      // The build run takes no slot of its own, as an agent step's build run (buildRun) starts on none.
      slot = null;
      const failed = capOf(o, budget.minutes) || failureOf(o, budget.minutes)
        || (existsSync(join(p.dir, d.design)) ? null : `missing outputs: ${d.design}`);
      rungRunEnded(fixRung, { rung: on.rung, phase: 'design', passed: !failed, sessionId, record });
      if (failed) return stopFor(`its fix step ${fid}'s design run failed (${failed})`, `failed: ${failed}`);
      report = d.design;
      const owner = steps.fixNeedsOwner(p, d.design);
      if (owner) return stopFor(`needs the owner, its fix step ${fid}'s design says: ${owner}`, 'finished: NEEDS-OWNER');
      design = d.design;
    }
    // The fix's build run is briefed with the scout's pointers (gulnya/usage-improve-12-13 AC-6), asked with the job's
    // command and its log's tail; its design run is not.
    const job = steps.lastHeavy(p, s.id);
    const tail = [`The job: ${s.command}`, `It failed: ${because}`, ...(job?.lastLines?.length ? ['Its log ends:', ...job.lastLines.slice(-20)] : [])].join('\n');
    const pointers = await scoutFor(fid, s.id, { title: `make ${s.id}'s heavy job pass`, what: s.what, more: tail });
    const b = steps.fixBrief(steps.load(ws, id), s, k, because, design, pointers);
    const run = !on.rung ? '' : design ? `, rung ${on.rung.model} build on ${labelOf(on)}` : `, rung ${on.rung.model}`;
    const { o, sessionId } = await session(on, b, run, slot);
    report = existsSync(join(p.dir, b.report)) ? b.report : report;
    const failed = capOf(o, budget.minutes) || failureOf(o, budget.minutes);
    const owner = !failed && existsSync(join(p.dir, b.report)) && steps.fixNeedsOwner(p, b.report);
    const changed = !failed && !owner && steps.fixChanged(steps.load(ws, id), s);
    if (on.rung) rungRunEnded(fixRung, { rung: on.rung, phase: 'build', passed: changed, sessionId, record });
    if (failed) return stopFor(`its fix step ${fid} failed (${failed})`, `failed: ${failed}`);
    if (owner) return stopFor(`needs the owner, its fix step ${fid} says: ${owner}`, 'finished: NEEDS-OWNER');
    if (!changed) return stopFor(`${because}, and the fix step ${fid} changed nothing`, 'finished: changed nothing');
    steps.note(p, fid, 'finished');
    return 'fixed';
  }

  // A [heavy] step's job failing again after its fix step k changed the checkout (gulnya/usage-improve-12-13 AC-5),
  // counted as the escalation hook counts a fix that failed: one line in escalate.log, the hook's form (escalations.txt),
  // `by: 'k run'`, its `count` the fix steps that failed, under the job's signature. The job is the guard's row in
  // heavy-lock's job log naming this task and step (its kind, repo and what, as the hook signs a job); with none, the
  // step's what alone. The first is `hook fired` and sends the next fix step one rung up (fixRunOf); a failure after
  // the last fix step is `repeat after fire`.
  // `on` is the fix step's run (steps.fixRunOf): the rung climbed from, and to. The log is the workspace's
  // `hook.jobLog`, or HEAVY_LOCK_HOME's (escalate-state.mjs jobsPath); with none, the step's what signs the line.
  function countAgain(s, fixes, on, trigger) {
    const what = s.what || s.title;
    const row = newJobs({}, jobsPath({ hook: { jobLog: jobLogOf(ws) } }), session)
      .filter((r) => r.task === id && r.step === s.id && failedJob(r)).at(-1);
    const sig = jobSignature(row ?? { kind: null, repo: null, what });
    logLine(keeper.homeOf(ws), {
      time: new Date().toISOString(), session, agent: null, agentType: null, task: id, step: s.id, trigger, by: 'k run',
      rung: { from: on.from ?? on.model ?? null, to: on.rung?.model ?? null, agents: [] }, signature: { kind: sig.kind, label: sig.label, hash: sig.hash },
      count: fixes, liftedBy: null,
    });
  }

  // A plan step's `device:` is claimed for the step and released however it ends, a stop of k run included.
  async function withDevice(s, fn) {
    if (!s.device) return fn();
    await ws.seams.resourceGuard.claim(s.device, session, `${id} ${s.id}`);
    claimed.set(s.id, s.device);
    try {
      return await fn();
    } finally {
      claimed.delete(s.id);
      await ws.seams.resourceGuard.release(s.device, session);
    }
  }

  // A step a dead k run left `running` fails with a stop's failure, which is not one of its own, so it is retried. One
  // started by hand is left. The k run is gone once it no longer holds the task's run file alive (runsTask). Its
  // session's wrapper, while it holds the session's lease alive (lib/wrap.mjs), is ended first: the lease tells that
  // pid is still the wrapper (asilak/kirunak-cross-platform AC-6). With no such lease (a session started before the
  // wrapper, or its wrapper gone), its claude, by the record or a running/ file, is not killed: no start time is read
  // (AC-5), so kirunak cannot tell that pid is still that claude, and a process it cannot tell about is believed to
  // run and never killed on a guess (E-5). While such a pid runs the step is left running as it is, for a later k run
  // to decide or, under --watch, a later pass: the steps left so are returned, and `only` asks about those alone,
  // saying so once a step. A heavy step's job is the guard's, which decides the same way.
  const toldUnknown = new Set();
  async function orphans(only = null) {
    const t = steps.load(ws, id);
    const left = new Set();
    for (const s of t.plan.steps) {
      if (only && !only.has(s.id)) continue;
      if (t.states.get(s.id).state !== 'running') continue;
      const { krun, krunStart, rec } = steps.startedBy(t, s);
      if (!krun) say(`${s.id} is running by hand`);
      else if (runsTask(ws, id, krun, krunStart)) say(`${s.id} is running under pid ${krun}`);
      else {
        const listed = !rec ? [] : (await ws.seams.machineGuard.running()).filter((g) => g.task === id && g.step === s.id && g.session === rec.session_id);
        const wrapper = rec?.session_id ? liveLease(sessionLease(keeper.homeOf(ws), rec.session_id)) : null;
        if (wrapper) await killTree(wrapper.holder.pid);
        const pids = [...new Set([rec?.kirunak.claude, ...listed.map((g) => g.pid)].filter((p) => Number.isInteger(p) && p > 0))];
        const live = wrapper ? [] : pids.filter((pid) => groupAlive(pid) || alive(pid));
        if (live.length) {
          left.add(s.id);
          if (!toldUnknown.has(s.id)) say(`${s.id} is left running: the k run that started it (pid ${krun}) stopped, but pid ${live.join(', ')} may still be its claude, so it is believed to run and never killed`);
          toldUnknown.add(s.id);
          continue;
        }
        // Every listed file is this step's, whoever holds its pid now.
        for (const pid of new Set(listed.map((g) => g.pid))) unregister(ws, pid);
        steps.fail({ ws, id, step: s.id, why: steps.STOPPED.orphan });
        say(`${s.id} failed: the k run that started it (pid ${krun}) stopped${wrapper ? `, and its session (pid ${wrapper.holder.pid}) was ended` : ''}`);
      }
    }
    return left;
  }

  const launch = (s, fn, slot = null) => {
    say(`${s.id} starts`);
    let why = null;
    const run = fn()
      .catch((e) => {
        say(`${s.id}: ${e.message}`);
        if (stopping) return 'stopped';
        // A runner or a guard that throws after the step started must not leave it looking like it runs.
        const t = steps.load(ws, id);
        if (steps.historyOf(t.progress, s.id).last !== 'started') {
          why = steps.reasonOf(e.message);
          return 'error';
        }
        steps.fail({ ws, id, step: s.id, why: `kirunak stopped the step: ${e.message}` });
        return 'failed';
      })
      .then((r) => {
        free(slot);
        ended[s.id] = r;
        inflight.delete(s.id);
        say(`${s.id} ${r}`);
        if (r !== 'error') {
          errors.delete(s.id);
          return;
        }
        const tries = (errors.get(s.id)?.tries ?? 0) + 1;
        if (tries >= START_TRIES) {
          errors.delete(s.id);
          stop = forOwner(`${s.id} could not start ${tries} times in a row: ${why}`, null, notice({ title, id, step: s.id, what: `could not start ${tries} times in a row`, why, next: `once it is fixed: k run ${id}` }).one);
          return;
        }
        const wait = retryWait(tries, intervalMs);
        errors.set(s.id, { tries, why, next: Date.now() + wait });
        if (watch) say(`${s.id} is tried again in ${Math.round(wait / 1000)} s (${tries} of ${START_TRIES} starts ended in an error)`);
      });
    inflight.set(s.id, run);
  };

  // The stop line and the push for the owner steps left, in plan order: one reads as it always did; more name each
  // (gulnya/owner-step-halts-watch AC-2, E-1).
  const ownerStop = (left) => {
    const what = (s) => `${s.title}${s.outputs.length ? ` (it needs ${s.outputs.join(', ')})` : ''}`;
    if (left.length === 1) {
      const [s] = left;
      return [`${s.id} waits for the owner: ${what(s)}`, null, notice({ title, id, step: s.id, what: `is yours: ${what(s)}`, next: `once it is done: k step finish ${id} ${s.id}` }).one];
    }
    const ids = left.map((s) => s.id);
    const named = `${ids.slice(0, -1).join(', ')} and ${ids.at(-1)}`;
    const each = left.map((s) => `${s.id} ${what(s)}`).join('; ');
    return [`${named} wait for the owner: ${each}`, null, notice({ title, id, step: named, what: `are yours: ${each}`, next: `once each is done: k step finish ${id} <step>` }).one];
  };

  async function pass() {
    refused = [];
    ownerSteps = [];
    // Parked while k run --watch went on: the steps running end as they will, and no other starts (AC-16). The owner
    // parked it, so no push tells them so (E-16: a push is for a stop for them); the stop line names k queue add.
    if (!steps.queued(ws, id)) {
      stop = steps.PARKED(id);
      parked = true;
      return;
    }
    const t = steps.load(ws, id);
    for (const step of errors.keys()) if (!STARTED_BY_A_PASS.has(t.states.get(step)?.state)) errors.delete(step);
    for (const s of t.plan.steps) {
      if (stop || stopping) break;
      if (inflight.has(s.id)) continue;
      if (Date.now() < (errors.get(s.id)?.next ?? 0)) continue;
      let st = t.states.get(s.id);
      // A [heavy] step whose last job the guard refused is tried once more by each k run, on its first pass: what made
      // the guard refuse may have passed, or the plan may now say `full-rerun:` (gulnya/k-run-no-full-rerun AC-2).
      if (st.state === 'pending' && st.refused && firstPass && s.kind === 'heavy') st = { state: 'ready', retry: null };
      // A step that failed as often as it may where it stands climbs one rung, and its attempt there starts in this
      // pass (orchestrator.md §2), an event and one plain line (R3.1, R2.8: nothing for the owner, E-17); past the top
      // rung, or a heavy step's second failure, stops the task for the owner with R2.7's line.
      if (st.state === 'failed') {
        const { to, from, failures } = steps.climb({ ws, id, step: s.id });
        if (to) {
          const attempts = attemptsOf(to);
          logEvent(ws, {
            time: new Date().toISOString(), kind: 'escalate', trigger: 'k run failure count', task: id, step: s.id, failures,
            from: { model: from }, to: { model: to.model, effort: to.effort ?? null, mode: steps.modeFor(s, to), attempt: 1 },
          });
          say(`${s.id} climbs to ${to.model}${to.effort ? ` (${to.effort})` : ''}: attempt 1 of ${attempts}`);
          st = steps.load(ws, id).states.get(s.id);
        } else {
          const { why, last } = steps.escalate({ ws, id, step: s.id });
          stop = forOwner(`${s.id} ${why}; the owner decides${last ? `: read ${last}` : ''}`, s.id);
          continue;
        }
      }
      if (st.state === 'escalated') {
        // A mark a release run holds out of the tree (lib/held.mjs) is committed into plan.md by k records first.
        const held = s.id in (heldMarks(p.dir) ?? {});
        const where = held ? 'in plan.md, held out of the tree while its release run holds its records' : 'in plan.md';
        stop = forOwner(`${s.id} is marked [escalate] ${where}: the owner's session decides; to run it again, ${wayBack(s.id, held ? id : null)}`, s.id);
      }
      // A waiting step resumes the conversation its `started` line names and k run ran; one started by hand has none,
      // and its own session resumes itself, so no claude starts here with nothing but the resume prompt.
      else if (st.state === 'waiting-owner' && !steps.startedBy(t, s).rec) stop = forOwner(`${s.id} was started by hand: its session resumes itself; its question is ${relative(p.dir, join(steps.stepDir(p, s.id), 'needs.json'))}`, s.id);
      // The owner's answer may be a new step the waiting one now needs: it resumes as answered on the first pass after
      // every step it needs is done, and waits till then (gulnya/resume-before-needs).
      else if (st.state === 'waiting-owner' && !firstPass && !afterNeeds.has(s.id)) stop = forOwner(`${s.id} waits for the owner: ${st.needs.owner}`, s.id);
      else if (st.state === 'waiting-owner') {
        const waits = s.needs.filter((n) => t.states.get(n)?.state !== 'done');
        if (waits.length) {
          if (!afterNeeds.has(s.id)) say(`${s.id} waits for ${waits.join(', ')} before it resumes`);
          afterNeeds.add(s.id);
          continue;
        }
        afterNeeds.delete(s.id);
        const sid = steps.startedBy(t, s).rec.session_id;
        launch(s, () => withDevice(s, () => resumeStep(s, { sessionId: sid, answered: true })));
      } else if (st.state === 'waiting-heavy') {
        const { rec } = steps.startedBy(t, s);
        const sid = rec?.session_id ?? null;
        launch(s, async () => {
          // A k run that ended while the job was asked for: the conversation is tracked from its record.
          if (sid && steps.hasResult(rec) && !keeper.readSession(keeper.homeOf(ws), sid)) keeper.track(ws, { session: sid, task: id, step: s.id, result: rec, end: new Date(rec.kirunak.ended), waitsFor: 'heavy', willResume: true });
          const { saved } = await (sid ? heavyWarm(s, sid, st.needs.heavy) : heavyJob(s, st.needs.heavy));
          const record = relative(p.dir, saved.path);
          const ended = `heavy job ended: exit ${saved.record.exitCode} after ${saved.record.minutes} min (${record})`;
          if (!sid) {
            setAside(s);
            steps.note(p, s.id, `${ended}; started by hand, its session resumes itself`);
            say(`${s.id} was started by hand: its session resumes itself; the job's record is ${record}`);
            return 'started by hand';
          }
          steps.note(p, s.id, ended);
          return withDevice(s, () => resumeStep(s, { sessionId: sid, prompt: `the job ended; read ${relative(p.root, saved.path)} and continue` }));
        });
      } else if (st.state !== 'ready') continue;
      else if (s.kind === 'owner') ownerSteps.push(s);
      else if (LATER[s.kind]) stop = `${s.id} is a ${s.kind} step, which comes with ${LATER[s.kind]}`;
      else if (s.kind === 'heavy') {
        // A rerun after its job failed on a checkout that is still the same would fail the same way
        // (gulnya/heavy-retry-unchanged AC-1 to AC-3): its fix step runs first, then the heavy step again
        // (gulnya/usage-improve-11-22 AC-9); after two fix steps it stops for the owner.
        const because = steps.unchangedFailure(t, s);
        if (because) {
          const k = steps.fixStepsOf(t.progress, s.id) + 1;
          if (k > steps.FIX_STEPS) {
            // Logged only when both fix steps changed the checkout: a fix step k run was stopped in is no fix that failed.
            const both = Array.from({ length: steps.FIX_STEPS }, (_, i) => steps.fixFinished(t.progress, s.id, i + 1)).every(Boolean);
            if (both) countAgain(s, steps.FIX_STEPS, steps.fixRunOf(ws, steps.FIX_STEPS), 'repeat after fire');
            const done = Array.from({ length: steps.FIX_STEPS }, (_, i) => steps.fixId(s.id, i + 1)).join(', ');
            const { why, last } = steps.escalate({ ws, id, step: s.id, because: `failed after two fix steps (${done}): ${because}` });
            stop = forOwner(`${s.id} ${why}; the owner decides${last ? `: read ${last}` : ''}`, s.id);
            continue;
          }
          const a = await admit(ws, ws.seams.machineGuard, { task: id, step: steps.fixId(s.id, k) });
          if (!a.ok) {
            refused.push(`${steps.fixId(s.id, k)} waits for the machine: ${a.why}`);
            continue;
          }
          const slot = take(a.slot);
          say(`${s.id} failed on an unchanged checkout: its fix step ${steps.fixId(s.id, k)} runs first`);
          launch(s, () => fixStep(s, k, because, slot), slot);
          continue;
        }
        launch(s, () => heavyStep(s));
      }
      else {
        // A review whose two latest counting reviews have the same id not met stops for the owner instead of starting
        // (review-reruns-whole-task AC-4): the line, both reviews' rows for each such id, and the push.
        const repeat = s.kind === 'review' && steps.repeatStop({ ws, id, step: s.id });
        if (repeat) {
          const rows = repeat.rows.flatMap((r) => [`  ${repeat.a.review}: ${r.a}`, `  ${repeat.b.review}: ${r.b}`]);
          stop = forOwner([`${s.id} ${repeat.why}; the owner decides: read ${repeat.file}`, ...rows].join('\n'), s.id);
          continue;
        }
        const a = await admit(ws, ws.seams.machineGuard, { task: id, step: s.id });
        if (!a.ok) {
          refused.push(`${s.id} waits for the machine: ${a.why}`);
          continue;
        }
        const slot = take(a.slot);
        launch(s, () => attemptStep(s, st, slot), slot);
      }
    }
    firstPass = false;
  }

  try {
    let undecided = await orphans();
    await pass();
    if (watch) {
      // A step left running because ps could not answer keeps the watch alive, and each pass asks about it again; so
      // does a step waiting for its next try after an error.
      while (inflight.size || (undecided.size && !stopping) || (!stop && (refused.length || errors.size))) {
        let tick;
        await Promise.race([...inflight.values(), new Promise((r) => (tick = setTimeout(r, intervalMs)))]);
        clearTimeout(tick);
        if (undecided.size && !stopping) undecided = await orphans(undecided);
        if (!stop) await pass();
      }
    }
    await Promise.all(inflight.values());
    if (!stop && !stopping && ownerSteps.length) {
      // The states read again at the end, as the push for a question is: an owner step the owner finished meanwhile is
      // named nowhere, and with none left there is no stop and no push (gulnya/owner-step-halts-watch AC-3, D-4).
      const now = steps.load(ws, id).states;
      const left = ownerSteps.filter((s) => now.get(s.id)?.state === 'ready');
      if (left.length) stop = forOwner(...ownerStop(left));
    }
    // Stopped: the steps it stopped end here first, and the stop module ends the process once its callbacks are done.
    if (stopping) await new Promise(() => {});
  } finally {
    offStop();
    [...slots].forEach(free);
    unlock();
  }
  const states = steps.load(ws, id).states;
  for (const r of refused) say(r);
  if (stop) say(`stopped: ${stop}`);
  // A k run --once ends without a pass to stop it at a question asked in this run, which waits for the owner all
  // the same, unless the owner parked the task. The push is the last line, for the escalation hook to find in the
  // output's tail.
  const asked = Object.keys(ended).find((step) => ended[step] === 'waiting-owner' && states.get(step)?.state === 'waiting-owner');
  if (!push && !parked && asked) forOwner(null, asked);
  if (push) out(`kirunak-push: ${push}`);
  return { ended, stopped: stop, push, refused, states: Object.fromEntries([...states].map(([k, v]) => [k, v.state])) };
}
