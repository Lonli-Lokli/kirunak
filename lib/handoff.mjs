import { existsSync, readFileSync } from 'node:fs';
import { refuse, usage } from './errors.mjs';
import { kirunakHome } from './home.mjs';
import { sessionPath, updateSession } from './keeper.mjs';
import { progressText } from './held.mjs';
import { appendLink } from './links.mjs';
import { events, note } from './steps.mjs';
import { parseTask } from './task.mjs';
import { taskPaths } from './workspace.mjs';

// Closing (review.md §4) and a session's current task (boards.md §4).

const SESSION = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function checkSession(session, required) {
  if (session === undefined || session === null || session === '') {
    if (required) throw usage('a session id is needed: --session <id>');
    return;
  }
  if (!SESSION.test(session)) throw usage(`not a session id: ${session}`);
}

function knownTask(ws, id) {
  const p = taskPaths(ws, id);
  if (!existsSync(p.task)) throw refuse(`unknown task ${id}: ${p.task} does not exist`);
  return p;
}

// The `task` every handoff implementation receives: the task's paths, with its title.
function taskOf(p) {
  const title = parseTask(readFileSync(p.task, 'utf8')).front.title || p.slug;
  return { ...p, title };
}

// handoff({ ws, id, session, cwd }) → { targets: [{ where, what }], released: [{ resource, line }] }.
// Every loaded `handoff` implementation in load order (the core's default first): all targets, then all releases.
export async function handoff({ ws, id, session, cwd = process.cwd() }) {
  checkSession(session, false);
  const task = taskOf(knownTask(ws, id));
  const impls = ws.seams?.handoff || [];
  const targets = [];
  const released = [];
  for (const impl of impls) targets.push(...((await impl.targets({ task, session, cwd })) || []));
  for (const impl of impls) released.push(...((await impl.release({ task, session, cwd })) || []));
  return { targets, released };
}

// The steps of the task running as `session` takes it over, for which k start writes `S-n resumed (session <it>)`
// (gulnya/usage-improve-12-13 AC-1): a step whose last started or resumed line has no finished, failed or escalated
// after it, in the order the steps first appear in progress.md, unless that running line names `session` already (a
// line naming none, such as "started (agent, opus)", goes on with the session before). k run's headless sessions are
// never k started, so its own resume lines are untouched.
export function resumesOf(ws, id, session) {
  const p = knownTask(ws, id);
  const running = new Map();
  for (const e of events(progressText(p.dir, ws.home || kirunakHome()))) {
    if (e.verb === 'started' || e.verb === 'resumed') {
      const named = /\bsession ([A-Za-z0-9._-]+)/.exec(e.rest)?.[1] ?? null;
      const was = running.get(e.step);
      running.set(e.step, named ?? was ?? null);
    } else if (e.verb === 'finished' || e.verb === 'failed' || e.verb === 'escalated') running.set(e.step, undefined);
  }
  return [...running].filter(([, named]) => named !== undefined && named !== session).map(([step]) => step);
}

// start({ ws, id, session, now }) sets { task, step: null, since } in <home>/sessions/<session>.json, keeping what the
// status line's tracker wrote there (the cache keeper's fields), and appends { session, task, since } to
// <home>/sessions/links.jsonl, the log k usage reads after the release has deleted the file (lib/links.mjs). For each
// step running then (resumesOf) it writes `S-n resumed (session <session>)` in progress.md: `resumed`, the steps.
export function start({ ws, id, session, now = new Date() }) {
  checkSession(session, true);
  const p = knownTask(ws, id);
  const home = ws.home || kirunakHome();
  const resumed = resumesOf(ws, id, session);
  const record = { task: id, step: null, since: now.toISOString() };
  updateSession(home, session, record);
  appendLink(home, { session, task: id, since: record.since });
  for (const step of resumed) note(p, step, `resumed (session ${session})`, now);
  return { path: sessionPath(home, session), ...record, resumed };
}
