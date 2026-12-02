import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { familyOf } from './ladder.mjs';
import { idsOf } from './task.mjs';

// The plan (orchestrator.md §1): front matter (task, blocked-by), then one block per step:
// `### S-n <title> [<kind>[, <model>[, <effort>]]]` and its `key: value` lines. Free to change (R8);
// `check` guards the coverage and the inputs. k run's stop past the top rung appends `[escalate]` to the header and
// writes `failures:`, every failure report of the step (orchestrator.md §2); an older
// plan's `[escalate: fable, xhigh]` still parses, and means the same: stopped, the owner's session decides.
// The front matter's `release: yes` marks a release's plan, the one place `final: yes` steps belong; a step's
// `long: <why>`, `resumable: yes`, `sooner: <why>` and `final: yes` answer the heavy and store-set rules (fastQueue).
// A [heavy] step's `full-rerun: <why>` asks the resource guard to run its job in full past a rule that would refuse a
// full rerun after a failed one; k run hands the why on as job.fullRerun (plugins.md, gulnya/k-run-no-full-rerun AC-1).
// A step's `clean-tree: yes` marks a release step, one whose gates count only for a tree with no tracked change at
// one commit: a run of such steps holds its records out of the tree until its last step finishes (releaseRun,
// lib/held.mjs).

export const KINDS = ['agent', 'heavy', 'review', 'owner', 'sync'];
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
// `task` and `diff` are the two named inputs: the frozen file, and the patch k step start writes.
export const NAMED_INPUTS = ['task', 'diff'];
// A review step (review.md §1) reads exactly the frozen task, the diff from the approved commit and the evidence,
// copied into steps/<step>/in/, and writes its review file, one of its outputs. k plan check and the brief (steps.mjs
// refuseReview) read the same reviewStepProblems, so a plan that passes the check never has its review refused at its
// brief (gulnya/chooser-quality S-17).
export const REVIEW_INPUTS = ['task', 'diff', 'evidence/'];
const REVIEW_FILE = /^review(-\d+)?\.md$/;
export const reviewFileOf = (s) => s.outputs.find((o) => REVIEW_FILE.test(o)) ?? null;
export const reviewStepProblems = (s) => [
  ...s.inputs.filter((i) => !REVIEW_INPUTS.includes(i)).map((i) => `${i} is outside its three inputs (task, diff, evidence/)`),
  ...(reviewFileOf(s) ? [] : ['its outputs name no review file (review.md, review-2.md, ...)']),
];

// A step's id as a plan's header names it (S-1, S-13a, S-14-M1), the one pattern its step folder steps/<id>/ is
// read by too (lib/worktrees.mjs).
export const STEP_ID = 'S-[A-Za-z0-9-]+';
const HEADER = new RegExp(`^###\\s+(${STEP_ID})\\s+(.*?)\\s*\\[([^\\]]*)\\]\\s*(\\[escalate(?::\\s*([^\\]]*))?\\])?\\s*$`);
const FIELD = /^([a-z][a-z-]*):\s*(.*)$/;
const LISTS = ['covers', 'inputs', 'outputs', 'needs', 'failures'];
const TEXTS = ['brief', 'command', 'what', 'device', 'verify', 'tools', 'long', 'sooner', 'full-rerun'];
// A TEXTS field's name on the step: `full-rerun` is `fullRerun`; one that says why may not be empty.
const TEXT_PROP = { 'full-rerun': 'fullRerun' };
const WHYS = ['long', 'sooner', 'full-rerun'];
const YES = ['final', 'resumable', 'clean-tree'];
// A YES field's name on the step: `clean-tree` is `cleanTree`.
const YES_PROP = { 'clean-tree': 'cleanTree' };
const FIELDS = new Set([...LISTS, ...TEXTS, ...YES, 'budget', 'max-minutes', 'expect-minutes']);
const UNIT = { call: 'calls', calls: 'calls', minute: 'minutes', minutes: 'minutes', usd: 'usd' };

const list = (s) => String(s ?? '').replace(/^\[|\]$/g, '').split(',').map((x) => x.trim()).filter(Boolean);

// '100 calls, 40 minutes, 3 USD' → { calls: 100, minutes: 40, usd: 3 }; a part it cannot read is in `bad`.
export function parseBudget(text) {
  const out = {};
  const bad = [];
  for (const part of list(text)) {
    const m = /^(\d+(?:\.\d+)?)\s*([A-Za-z]+)$/.exec(part);
    const unit = m && UNIT[m[2].toLowerCase()];
    if (unit) out[unit] = Number(m[1]);
    else bad.push(part);
  }
  return { ...out, bad };
}

// parsePlan(text) → { front: { task, blockedBy, release }, header, steps: [step], problems: [{ line, problem }] }
// header: the plan's text between the front matter (or the first line, with none) and the first `### `, trimmed,
//         '' when there is none: the planner's rules for every step, which each step's brief quotes.
// step: { id, title, kind, model, effort, escalate: null | { model, effort }, line, covers, inputs, outputs, needs,
//         failures, budget: { calls?, minutes?, usd? }, brief, command, what, device, verify, tools, maxMinutes,
//         expectMinutes, long, sooner, fullRerun, final, resumable, cleanTree } (expectMinutes: the length a [heavy]
//         step's job is expected to take, null when unstated; long, sooner and fullRerun (`full-rerun:`, a [heavy] step's
//         alone): the why, null when unstated; final, resumable and
//         cleanTree (`clean-tree: yes`): booleans)
export function parsePlan(text) {
  const lines = text.replace(/\r/g, '').split('\n');
  const front = { task: null, blockedBy: [], release: false };
  const problems = [];
  const add = (line, problem) => problems.push({ line, problem });
  let i = 0;
  if (lines[0] === '---') {
    for (i = 1; i < lines.length && lines[i] !== '---'; i++) {
      const m = /^([A-Za-z-]+):\s*(.*)$/.exec(lines[i]);
      if (m && m[1] === 'task') front.task = m[2].trim();
      else if (m && m[1] === 'blocked-by') front.blockedBy = list(m[2]);
      else if (m && m[1] === 'release') {
        front.release = m[2].trim() === 'yes';
        if (!front.release) add(i + 1, `release is \`yes\` or left out, not ${m[2].trim() || '(empty)'}`);
      }
    }
    i++;
  }
  const steps = [];
  // The line of each step's `full-rerun:`, for the problem on a step that is not [heavy].
  const fullRerunAt = new Map();
  let above = [];
  let header = '';
  let step = null;
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (above && !line.startsWith('### ')) {
      above.push(line);
      continue;
    }
    if (line.startsWith('### ')) {
      if (above) header = above.join('\n').trim();
      above = null;
      step = null;
      const m = HEADER.exec(line);
      if (!m) {
        add(i + 1, 'a step is `### S-n <title> [<kind>[, <model>[, <effort>]]]`');
        continue;
      }
      const [kind, model, effort, ...extra] = m[3].split(',').map((s) => s.trim());
      if (!KINDS.includes(kind)) add(i + 1, `${m[1]}: unknown kind ${kind || '(none)'}; the kinds are ${KINDS.join(', ')}`);
      if (effort && !EFFORTS.includes(effort)) add(i + 1, `${m[1]}: unknown effort ${effort}; the levels are ${EFFORTS.join(', ')}`);
      if (extra.length) add(i + 1, `${m[1]}: the bracket holds a kind, a model and an effort, no more`);
      if (steps.some((s) => s.id === m[1])) add(i + 1, `${m[1]} is defined twice`);
      let escalate = null;
      if (m[4]) {
        const [em, ee] = list(m[5]);
        escalate = { model: em || null, effort: ee || null };
      }
      step = {
        id: m[1], title: m[2], kind, model: model || null, effort: effort || null, escalate, line: i + 1,
        covers: [], inputs: [], outputs: [], needs: [], failures: [], budget: {}, brief: null, command: null, what: null, device: null, verify: null, tools: null, maxMinutes: null, expectMinutes: null,
        long: null, sooner: null, fullRerun: null, final: false, resumable: false, cleanTree: false,
      };
      steps.push(step);
      continue;
    }
    if (!step || line.trim() === '') continue;
    const f = FIELD.exec(line);
    if (!f || !FIELDS.has(f[1])) {
      add(i + 1, `${step.id}: not a plan field: ${line.trim()}`);
      continue;
    }
    const [, key, value] = f;
    if (LISTS.includes(key)) step[key] = list(value);
    else if (TEXTS.includes(key)) {
      const prop = TEXT_PROP[key] ?? key;
      step[prop] = value.trim();
      if (WHYS.includes(key) && !step[prop]) add(i + 1, `${step.id}: ${key}: says why, \`${key}: <why>\``);
      if (key === 'full-rerun') fullRerunAt.set(step, i + 1);
    } else if (YES.includes(key)) {
      const prop = YES_PROP[key] ?? key;
      step[prop] = value.trim() === 'yes';
      if (!step[prop]) add(i + 1, `${step.id}: ${key} is \`yes\` or left out, not ${value.trim() || '(empty)'}`);
    }
    else if (key === 'max-minutes') {
      step.maxMinutes = Number(value);
      if (!(step.maxMinutes > 0)) add(i + 1, `${step.id}: max-minutes is a number of minutes`);
    } else if (key === 'expect-minutes') {
      step.expectMinutes = Number(value);
      if (!(step.expectMinutes > 0)) add(i + 1, `${step.id}: expect-minutes is a number of minutes`);
    } else {
      const { bad, ...budget } = parseBudget(value);
      step.budget = budget;
      for (const b of bad) add(i + 1, `${step.id}: budget part "${b}" is not <n> calls, <n> minutes or <n> USD`);
    }
  }
  for (const s of steps) {
    for (const n of s.needs) if (!steps.some((x) => x.id === n)) add(s.line, `${s.id} needs ${n}, which the plan does not have`);
    if (s.kind === 'heavy' && !s.command) add(s.line, `${s.id} is a heavy step with no command`);
    // Only a [heavy] step's job reaches the resource guard as the step's own (gulnya/k-run-no-full-rerun).
    if (fullRerunAt.has(s) && s.kind !== 'heavy') add(fullRerunAt.get(s), `${s.id}: full-rerun: is for a [heavy] step, whose job the resource guard may refuse to rerun in full; this is ${/^[aeiou]/.test(s.kind) ? 'an' : 'a'} ${s.kind} step`);
    // A stated length longer than the step's max cannot be kept: refused, as the guard would refuse it at queueing.
    const max = s.maxMinutes > 0 ? s.maxMinutes : s.budget.minutes;
    if (s.expectMinutes > 0 && max > 0 && s.expectMinutes > max) add(s.line, `${s.id}: expect-minutes ${s.expectMinutes} is larger than its max of ${max} minutes`);
    // `tools: all` starts the step with every tool and the MCP servers (gulnya/k-run-step-models AC-4); no other list.
    if (s.tools !== null && s.tools !== 'all') add(s.line, `${s.id}: tools is \`all\` or nothing, not ${s.tools || '(empty)'}`);
  }
  if (above) header = above.join('\n').trim();
  return { front, header, steps, problems };
}

// The release run a step belongs to (orchestrator.md §2): the steps marked `clean-tree: yes` next to each other in the
// file, the step's own block among them, as ids in plan order; [] for a step that is not marked.
export function releaseRun(plan, id) {
  const at = plan.steps.findIndex((s) => s.id === id);
  if (at < 0 || !plan.steps[at].cleanTree) return [];
  let from = at;
  let to = at;
  while (from > 0 && plan.steps[from - 1].cleanTree) from--;
  while (to + 1 < plan.steps.length && plan.steps[to + 1].cleanTree) to++;
  return plan.steps.slice(from, to + 1).map((s) => s.id);
}

// Where a step's path is: outputs are in the task folder; an input is in the task folder or the repo.
export function inputPath(p, rel) {
  const inTask = join(p.dir, rel);
  return existsSync(inTask) ? inTask : join(p.root, rel);
}

const produces = (output, input) => output === input || (input.endsWith('/') && output.startsWith(input));

// A step's needs.json is the request of a run still going, which moves to needs-<k>.json as that run ends (steps.mjs
// setAsideNeeds), so an input naming one is gone by the time the step reading it starts, and every start of the task
// is refused (gulnya/k-run-start-error-spins). → the problem, naming the step's newest needs-<k>.json if it has one.
const LIVE_NEEDS = /(?:^|\/)steps\/(S-\d+)\/needs\.json$/;
function liveNeeds(s, input, p) {
  const step = LIVE_NEEDS.exec(input)?.[1];
  if (!step) return null;
  const dir = p && join(p.dir, 'steps', step);
  const ks = dir && existsSync(dir) ? readdirSync(dir).map((f) => /^needs-(\d+)\.json$/.exec(f)?.[1]).filter(Boolean).map(Number) : [];
  const use = ks.length ? `steps/${step}/needs-${Math.max(...ks)}.json` : 'the needs-<k>.json it moves to';
  return `${s.id} input ${input}: a needs.json is ${step}'s request while its run goes on, and it moves to needs-<k>.json when that run ends; name ${use}, or notes.md, which holds the owner's answer`;
}

// An agent step on Sonnet proves its work with a `verify:` command k run runs as the step ends (gulnya/k-run-step-models
// AC-2). A task first approved before this day keeps running: its finding is a warning (E-3).
export const VERIFY_SINCE = '2026-11-05';

// The day a task was first approved, YYYY-MM-DD, from its approval record (approval.md §1), or null with none.
function firstApproved(p) {
  let record = null;
  try {
    record = p?.record && existsSync(p.record) ? JSON.parse(readFileSync(p.record, 'utf8')) : null;
  } catch {
    record = null;
  }
  const at = record?.history?.[0]?.approved ?? record?.approved;
  return at ? String(at).slice(0, 10) : null;
}

// The agent steps on Sonnet (the plan line's model, else the workspace's models.agent) with no verify line:
// [{ line, problem, warning? }], each a warning for a task first approved before VERIFY_SINCE.
export function unverified(plan, p, ws) {
  const approved = firstApproved(p);
  const warning = approved !== null && approved < VERIFY_SINCE;
  return plan.steps
    .filter((s) => s.kind === 'agent' && !s.verify && familyOf(s.model || ws?.models?.agent?.model) === 'sonnet')
    .map((s) => ({
      line: s.line,
      problem: `${s.id} is an agent step on Sonnet with no verify line: add \`verify: <command>\`, the check k run runs as it ends${warning ? ` (a warning: ${p.id} was approved before ${VERIFY_SINCE})` : ''}`,
      ...(warning ? { warning: true } : {}),
    }));
}

// checkPlan(plan, parsedTask, p, ws) → [{ line, problem, warning? }]: the grammar's problems, then what `k plan check`
// refuses (orchestrator.md §1): no review step (k accept takes only a review), an AC or E no step covers, a covered id
// the task does not have, an input naming a step's needs.json, an input no earlier step produces and no file in the
// repo matches, a review step with an input outside its three or no review file (reviewStepProblems), an agent step on
// Sonnet with no verify line (unverified), the heavy and store-set rules (fastQueue), a step on Fable that neither designs
// nor reviews (fableRole), and, always as a warning, a [heavy] step's output its command never names
// (unnamedOutputs). One marked `warning` refuses nothing.
export function checkPlan(plan, task, p, ws = null) {
  const problems = [...plan.problems];
  const add = (line, problem) => problems.push({ line, problem });
  if (plan.front.task && p?.id && plan.front.task !== p.id) add(1, `the plan is for ${plan.front.task}, not ${p.id}`);
  if (!plan.steps.length) add(1, 'the plan has no step');
  else if (!plan.steps.some((s) => s.kind === 'review')) add(1, 'the plan has no review step, and k accept needs a review: add a step of kind review (outputs: review.md)');
  const ids = idsOf(task);
  const covered = new Set();
  for (const s of plan.steps) {
    for (const c of s.covers) {
      if (c === 'all') for (const x of ids) covered.add(x);
      else if (!ids.has(c)) add(s.line, `${s.id} covers ${c}, which the task does not have`);
      else covered.add(c);
    }
  }
  for (const x of [...task.sections.ac, ...task.sections.e]) {
    if (x.id && !covered.has(x.id)) add(1, `${x.id} is covered by no step`);
  }
  for (const s of plan.steps) {
    const refused = s.kind === 'review' ? reviewStepProblems(s) : [];
    if (refused.length) add(s.line, `${s.id} is a review: ${refused.join('; ')}`);
    for (const input of s.inputs) {
      const problem = liveNeeds(s, input, p);
      if (problem) add(s.line, problem);
    }
  }
  for (const u of unproduced(plan, p)) {
    if (!LIVE_NEEDS.test(u.input)) add(u.line, `${u.step} input ${u.input}: no earlier step produces it and no file in the repo matches`);
  }
  problems.push(...unverified(plan, p, ws));
  problems.push(...fastQueue(plan, p, ws));
  problems.push(...fableRole(plan, p, ws));
  problems.push(...unnamedOutputs(plan));
  return problems;
}

// Fable designs and reviews; Opus builds (gulnya/usage-improve-11-22 AC-14, the owner's rule of 2026-10-13: building on
// Fable costs two and a half times as much). The rule refuses in a task first approved on or after this day; for one
// approved before, it is a warning, so no running task stops: the day it reached master.
export const FABLE_ROLE_SINCE = '2026-11-23';
// A design or a review, in any form of the word (designs, redesign, reviewed, reviewer).
const DESIGN_OR_REVIEW = /design|review/i;

// fableRole(plan, p, ws) → [{ line, problem, warning? }] (orchestrator.md §1): a step whose model (the plan line's, else
// the workspace's models.<kind>, as k run reads it) is in the fable family, unless its kind is review, or its kind is
// agent and its title or what: names a design or a review. A [heavy] step on Fable is refused too: its job is no design.
export function fableRole(plan, p, ws) {
  const approved = firstApproved(p);
  const warning = approved !== null && approved < FABLE_ROLE_SINCE;
  const designs = (s) => s.kind === 'review' || (s.kind === 'agent' && DESIGN_OR_REVIEW.test(`${s.title} ${s.what ?? ''}`));
  return plan.steps
    .filter((s) => familyOf(s.model || ws?.models?.[s.kind]?.model) === 'fable' && !designs(s))
    .map((s) => ({
      line: s.line,
      problem: `${s.id} is a step on Fable that is neither a design nor a review: Fable designs and reviews, and Opus builds; put the step on Opus, or name the design or the review it is in its title or what:${warning ? ` (a warning: ${p.id} was approved before ${FABLE_ROLE_SINCE})` : ''}`,
      ...(warning ? { warning: true } : {}),
    }));
}

// The heavy and store-set rules (gulnya/fast-heavy-queue AC-1, AC-2, AC-5, AC-6, E-1) refuse in a task first approved
// on or after this day; for one approved before, each is a warning, so no running task stops: the day they reached master.
export const FAST_QUEUE_SINCE = '2026-11-16';

// Every step a step needs, through the needs of those, as a Set of ids.
function needsOf(plan) {
  const byId = new Map(plan.steps.map((s) => [s.id, s]));
  const memo = new Map();
  const walk = (id, seen = new Set()) => {
    if (memo.has(id)) return memo.get(id);
    const out = new Set();
    for (const n of byId.get(id)?.needs ?? []) {
      if (seen.has(n)) continue;
      out.add(n);
      for (const x of walk(n, new Set([...seen, id]))) out.add(x);
    }
    memo.set(id, out);
    return out;
  };
  return (id) => walk(id);
}

// A store-set pattern from the workspace: a RegExp as it is, a string as a case-blind RegExp.
const patternOf = (x) => (x instanceof RegExp ? x : new RegExp(String(x), 'i'));
// A step's budget: the step's own, over the workspace's, over the defaults. k run gives a step these calls, minutes and
// dollars, and queues a heavy step that states no length at these minutes.
export const budgetOf = (ws, s) => ({ calls: 100, minutes: 40, usd: 3, ...ws?.budget, ...s.budget });
// The step's length as k run queues it: expect-minutes, else max-minutes, else its budget's minutes (budgetOf), so a
// heavy step that states no length is judged at the minutes k run gives it.
export const statedMinutes = (s, ws) => s.expectMinutes ?? s.maxMinutes ?? budgetOf(ws, s).minutes;

// fastQueue(plan, p, ws) → [{ line, problem, warning? }] (orchestrator.md §1):
// - AC-1: a [heavy] step H beside a step X, neither heavy nor final, that neither needs H nor is needed by H, through
//   any number of needs: H is to need X, so heavy work runs after the work that does not take its output. A test a fix
//   needs stays before the fix, since the fix needs it.
// - AC-2: a [heavy] step stated longer than the workspace's plan.shortMinutes, neither `resumable: yes` nor `long:`;
//   one that states no length is judged at its budget's minutes (statedMinutes), as k run queues it.
// - AC-5: outside a release, a step whose title matches the workspace's plan.storeSet, with no `sooner:`. A capture
//   taken as review evidence matches no pattern (E-1), so it goes anywhere. The title alone: a what: line names store
//   sets it only measures at, renders beside or leaves alone, and those are no store set.
// - AC-6: `final: yes` outside a release; in a release, a store-set step neither final nor sooner, a step that is not
//   final and needs a final one, and a final step with a step that is not final after it.
// With no plan.shortMinutes, AC-2 is off; with no plan.storeSet, AC-5 and AC-6's store-set line are off.
export function fastQueue(plan, p, ws) {
  const approved = firstApproved(p);
  const warning = approved !== null && approved < FAST_QUEUE_SINCE;
  const out = [];
  const add = (line, problem) => out.push({
    line,
    problem: `${problem}${warning ? ` (a warning: ${p.id} was approved before ${FAST_QUEUE_SINCE})` : ''}`,
    ...(warning ? { warning: true } : {}),
  });
  const needs = needsOf(plan);
  const release = plan.front.release;
  const short = ws?.plan?.shortMinutes;
  const patterns = (ws?.plan?.storeSet ?? []).map(patternOf);
  const storeSet = (s) => patterns.some((r) => r.test(s.title));
  for (const h of plan.steps.filter((s) => s.kind === 'heavy')) {
    const beside = plan.steps.filter((x) => x !== h && x.kind !== 'heavy' && !x.final && !needs(h.id).has(x.id) && !needs(x.id).has(h.id));
    if (beside.length) {
      const ids = beside.map((x) => x.id).join(', ');
      add(h.line, `${h.id} is a heavy step beside ${ids}, which neither ${beside.length > 1 ? 'need' : 'needs'} it nor ${beside.length > 1 ? 'are' : 'is'} needed by it: make ${h.id} need ${ids}, so the heavy work runs after the work that does not take its output`);
    }
    const minutes = statedMinutes(h, ws);
    if (short > 0 && minutes > short && !h.resumable && !h.long) {
      add(h.line, `${h.id} is a heavy step of ${minutes} minutes, over the short line of ${short}: split it into steps of ${short} minutes or less, mark it \`resumable: yes\` when its job can run in pieces, or add \`long: <why it cannot split>\``);
    }
  }
  for (const s of plan.steps) {
    if (s.final && !release) add(s.line, `${s.id} is \`final: yes\` in a plan that is no release: final steps belong to a release's plan, its front matter \`release: yes\`; drop the mark`);
    if (patterns.length && storeSet(s) && !s.sooner && !(release && s.final)) {
      add(s.line, release
        ? `${s.id} makes a store set: mark it \`final: yes\`, so it runs once the stories the release ships are accepted, or add \`sooner: <why>\``
        : `${s.id} makes a store set in a plan that is no release: store sets are made once, by a release's final steps; drop the step, or add \`sooner: <why it is needed now>\``);
    }
    if (release && !s.final) {
      const finals = [...needs(s.id)].filter((id) => plan.steps.find((x) => x.id === id)?.final);
      if (finals.length) add(s.line, `${s.id} is not final but needs the final step${finals.length > 1 ? 's' : ''} ${finals.join(', ')}: mark it \`final: yes\`, or drop the need`);
    }
  }
  if (release) {
    plan.steps.forEach((s, n) => {
      const after = plan.steps.slice(n + 1).filter((x) => !x.final);
      if (s.final && after.length) add(s.line, `${s.id} is a final step with ${after.map((x) => x.id).join(', ')} after it, not final: move the final steps to the end of the plan`);
    });
  }
  return out;
}

// The outputs of a [heavy] step whose path, as written under `outputs:`, its command does not contain (gulnya/
// heavy-retry-unchanged AC-6): each a warning, since a job that passes without writing one fails "missing outputs" and
// stops for the owner, and a rerun cannot write it. A command may write it by another name, so it refuses nothing.
export function unnamedOutputs(plan) {
  return plan.steps
    .filter((s) => s.kind === 'heavy' && s.command)
    .flatMap((s) => s.outputs.filter((o) => !s.command.includes(o)).map((o) => ({
      line: s.line,
      problem: `${s.id}'s command never names ${o}: k run fails the step "missing outputs" after its job passes`,
      warning: true,
    })));
}

// The inputs no earlier step produces and no file in the task folder or the repo matches: [{ step, input, line }].
export function unproduced(plan, p) {
  const out = [];
  plan.steps.forEach((s, n) => {
    const earlier = plan.steps.slice(0, n).flatMap((x) => x.outputs);
    for (const input of s.inputs) {
      if (NAMED_INPUTS.includes(input) || earlier.some((o) => produces(o, input))) continue;
      if (!p || !existsSync(inputPath(p, input))) out.push({ step: s.id, input, line: s.line });
    }
  });
  return out;
}
