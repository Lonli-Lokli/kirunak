import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { accept, hashBytes } from '../lib/approval.mjs';
import { run } from '../lib/run.mjs';
import * as steps from '../lib/steps.mjs';
import { costMarkdown } from '../lib/cost-md.mjs';
import { shFolder } from '../lib/os.mjs';
import { approvedWorkspace, events, k, reviewsRan, sh, sleeper, tempDir } from './helpers.mjs';

// Claude Code's settings folder of this file: empty, so no scout agent of this machine's runs before its agent steps
// (gulnya/usage-improve-12-13 AC-6) and each run here is the step's own.
process.env.CLAUDE_CONFIG_DIR = tempDir('kirunak-review-step-config-');

const PLAN = `---
task: weather/offline-forecast
blocked-by: []
---

### S-1 Keep the last forecast on disk [agent]
covers: AC-1, AC-2, AC-3, E-1
inputs: task, docs/offline.md
outputs: steps/S-1/report.md, evidence/S-1-cache-sizes.tsv

### S-2 Review [review]
needs: S-1
covers: all
inputs: task, diff, evidence/
outputs: review.md
`;

const NO_SESSION = { CLAUDE_CODE_SESSION_ID: '' };
// The task's first approval, where a review's diff starts: the base its review names (kirunak-review-base AC-4).
const approvedAt = (w) => sh(w.weather, 'git', ['log', '--diff-filter=A', '--format=%h', '--', 'kirunak/approvals/offline-forecast.json']).trim();
const put = (w, rel, text = 'x') => {
  mkdirSync(join(w.p.dir, rel, '..'), { recursive: true });
  writeFileSync(join(w.p.dir, rel), text);
};

// The invented task with S-1 done, its report and evidence written, and notes beside them.
async function implemented(plan = PLAN) {
  const w = await approvedWorkspace(plan);
  assert.equal(k(w.home, ['step', 'start', w.id, 'S-1', '--session', 'impl-1']).status, 0);
  put(w, 'steps/S-1/report.md', 'the implementer says it all works');
  put(w, 'evidence/S-1-cache-sizes.tsv', 'days\tbytes\n3\t2048\n');
  put(w, 'notes.md', 'a dead end');
  assert.equal(k(w.home, ['step', 'finish', w.id, 'S-1']).status, 0);
  return w;
}

test('a review step refuses an input outside the three, an output with no review file, and a start with no session', async () => {
  // The wide plan is written once S-1 is done: k plan check refuses it too, and its gate would stop S-1's start.
  const w = await implemented();
  writeFileSync(join(w.p.dir, 'plan.md'), PLAN.replace('inputs: task, diff, evidence/', 'inputs: task, diff, evidence/, steps/S-1/report.md'));
  const outside = /S-2 is a review: steps\/S-1\/report\.md is outside its three inputs \(task, diff, evidence\/\)/;
  assert.match(k(w.home, ['step', 'brief', w.id, 'S-2']).stderr, outside);
  assert.match(k(w.home, ['step', 'start', w.id, 'S-2', '--session', 'rev-1']).stderr, outside);
  writeFileSync(join(w.p.dir, 'plan.md'), PLAN.replace('outputs: review.md', 'outputs: steps/S-2/notes.md'));
  assert.match(k(w.home, ['step', 'brief', w.id, 'S-2']).stderr, /S-2 is a review: its outputs name no review file/);
  writeFileSync(join(w.p.dir, 'plan.md'), PLAN);
  const r = k(w.home, ['step', 'start', w.id, 'S-2'], NO_SESSION);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /S-2 is a review: it runs in a fresh conversation, so it starts with its --session/);
  assert.match(k(w.home, ['step', 'start', w.id, 'S-2', '--session', 'impl-1']).stderr, /session impl-1 is S-1's/);
  assert.equal(k(w.home, ['step', 'start', w.id, 'S-2', '--session', 'rev-1']).status, 0);
  assert.deepEqual(readdirSync(join(w.p.dir, 'steps', 'S-2', 'in')).sort(), ['diff.patch', 'evidence', 'task.md'], 'a start with no brief copies the inputs');
});

test('the review brief copies the three inputs into in/ and names only that folder', async () => {
  const w = await implemented();
  writeFileSync(join(w.weather, 'docs', 'offline.md'), 'the cache keeps three days\n');
  sh(w.weather, 'git', ['commit', '-qam', 'the work']);
  const r = k(w.home, ['step', 'brief', w.id, 'S-2', '--session', 'rev-1']);
  assert.equal(r.status, 0, r.stderr);
  const dir = join(w.p.dir, 'steps', 'S-2');
  assert.deepEqual(readdirSync(join(dir, 'in')).sort(), ['diff.patch', 'evidence', 'task.md']);
  assert.equal(readFileSync(join(dir, 'in', 'task.md'), 'utf8'), readFileSync(w.p.task, 'utf8'));
  assert.deepEqual(readdirSync(join(dir, 'in', 'evidence')), ['S-1-cache-sizes.tsv']);
  const patch = readFileSync(join(dir, 'in', 'diff.patch'), 'utf8');
  assert.match(patch, /\+the cache keeps three days/);
  assert.equal(patch, readFileSync(join(dir, 'diff.patch'), 'utf8'));
  const untracked = sh(w.weather, 'git', ['status', '--porcelain', '--untracked-files=all', '--', dir]);
  assert.doesNotMatch(untracked, /\/in\/|diff\.patch|\.gitignore/, 'the copies stay out of git');
  assert.match(untracked, /steps\/S-2\/brief\.md/, 'the step\'s own files do not');

  const text = readFileSync(join(dir, 'brief.md'), 'utf8');
  const task = readFileSync(w.p.task, 'utf8').split('\n');
  for (const id of ['AC-1', 'AC-2', 'AC-3', 'E-1', 'O-1']) assert.ok(text.includes(task.find((l) => l.startsWith(`- ${id} `))), `${id} verbatim`);
  assert.ok(!text.includes('- D-1 '), 'the decisions are not the reviewer\'s lines');
  const head = sh(w.weather, 'git', ['rev-parse', '--short', 'HEAD']).trim();
  const base = approvedAt(w);
  for (const s of ['`kirunak/tasks/offline-forecast/steps/S-2/in/task.md`', '`kirunak/tasks/offline-forecast/steps/S-2/in/diff.patch`',
    '`kirunak/tasks/offline-forecast/steps/S-2/in/evidence/`', 'Write `kirunak/tasks/offline-forecast/review.md`', `task: ${w.id}`, `head: ${head}`,
    `base: ${base}`, 'session: rev-1', 'never guess', '`needs device` or `needs owner`', 'k review check weather/offline-forecast']) {
    assert.ok(text.includes(s), s);
  }
  assert.doesNotMatch(text, /steps\/S-1|offline-forecast\/notes\.md|offline-forecast\/progress\.md|offline-forecast\/plan\.md|\{\{/);

  // A retry's failure report is copied in beside them, and in/ is written afresh.
  put(w, 'steps/S-2/failure-1.md', '# failed');
  await steps.brief({ ws: w.ws, id: w.id, step: 'S-2', extraInputs: ['kirunak/tasks/offline-forecast/steps/S-2/failure-1.md'] });
  assert.deepEqual(readdirSync(join(dir, 'in')).sort(), ['diff.patch', 'evidence', 'failure-1.md', 'task.md']);
  assert.match(readFileSync(join(dir, 'brief.md'), 'utf8'), /`kirunak\/tasks\/offline-forecast\/steps\/S-2\/in\/failure-1\.md`: the last attempt failed/);
});

test('a review\'s diff leaves out the task folder: committed notes, a step\'s report and progress are not in in/diff.patch', async () => {
  const w = await implemented();
  writeFileSync(join(w.weather, 'docs', 'offline.md'), 'the cache keeps three days\n');
  sh(w.weather, 'git', ['add', '-A']);
  sh(w.weather, 'git', ['commit', '-qm', 'the work and the implementer\'s account']);
  // S-1's finish committed its report and progress.md, this commit the notes (gulnya/close-leaves-untracked-step-files).
  const committed = sh(w.weather, 'git', ['ls-files', '--', 'kirunak/tasks/offline-forecast']);
  for (const f of ['notes.md', 'steps/S-1/report.md', 'progress.md']) assert.ok(committed.includes(`kirunak/tasks/offline-forecast/${f}`), f);
  assert.equal(sh(w.weather, 'git', ['status', '--porcelain', '--', 'kirunak/tasks/offline-forecast']), '');
  assert.equal(k(w.home, ['step', 'brief', w.id, 'S-2', '--session', 'rev-1']).status, 0);
  const patch = readFileSync(join(w.p.dir, 'steps', 'S-2', 'in', 'diff.patch'), 'utf8');
  assert.match(patch, /\+the cache keeps three days/);
  assert.doesNotMatch(patch, /a dead end|the implementer says it all works|S-1 started|kirunak\/tasks\/offline-forecast/);
});

test('a review step finishes only when its review passes k review check', async () => {
  const w = await implemented();
  assert.equal(k(w.home, ['step', 'start', w.id, 'S-2', '--session', 'rev-1']).status, 0);
  const head = sh(w.weather, 'git', ['rev-parse', '--short', 'HEAD']).trim();
  const rows = ['AC-1', 'AC-2', 'AC-3', 'E-1'].map((id) => `| ${id} | met | file docs/offline.md:1 |`);
  const review = (r) => `---\ntask: ${w.id}\nhead: ${head}\nbase: ${approvedAt(w)}\n---\n\n| id | verdict | evidence |\n| --- | --- | --- |\n${r.join('\n')}\n\nverdict: met\n`;
  put(w, 'review.md', review(rows.slice(1)));
  const bad = k(w.home, ['step', 'finish', w.id, 'S-2']);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /S-2: review\.md fails k review check:\n {2}line 7: AC-1 has no row: one row per AC and E\n$/);
  const ready = () => events(w.home).filter((l) => l.kind === 'review-ready');
  assert.deepEqual(ready(), [], 'neither the implementer\'s finish nor a refused one says a review is ready');
  put(w, 'review.md', review(rows));
  assert.equal(k(w.home, ['step', 'finish', w.id, 'S-2']).status, 0);
  assert.equal(steps.load(w.ws, w.id).states.get('S-2').state, 'done');
  assert.deepEqual(ready().map(({ time, ...e }) => e), [{ kind: 'review-ready', task: w.id, step: 'S-2', file: 'review.md' }], 'the mod toasts it');
});

test('a review step finishes with its file\'s hash; k accept and k checklist take the review only as it was then', async () => {
  const w = await implemented();
  assert.equal(k(w.home, ['step', 'start', w.id, 'S-2', '--session', 'rev-1']).status, 0);
  const head = sh(w.weather, 'git', ['rev-parse', '--short', 'HEAD']).trim();
  const rows = ['AC-1', 'AC-2', 'AC-3', 'E-1'].map((id) => `| ${id} | met | file docs/offline.md:1 |`).join('\n');
  const text = `---\ntask: ${w.id}\nhead: ${head}\nbase: ${approvedAt(w)}\n---\n\n| id | verdict | evidence |\n| --- | --- | --- |\n${rows}\n\nverdict: met\n`;
  put(w, 'review.md', text);
  assert.equal(k(w.home, ['step', 'finish', w.id, 'S-2']).status, 0);
  const progress = readFileSync(join(w.p.dir, 'progress.md'), 'utf8');
  assert.match(progress, new RegExp(`S-2 finished \\(review\\.md ${hashBytes(Buffer.from(text))}\\)\n$`));
  // Edited after: still in the grammar, but not the file its step wrote.
  put(w, 'review.md', text.replace('| E-1 | met | file docs/offline.md:1 |', '| E-1 | met | file docs/offline.md:1, read again |'));
  const changed = /review\.md was changed after S-2, its review step, finished: run a new review \(a review step whose output is review-2\.md\)$/;
  assert.throws(() => accept({ ws: w.ws, id: w.id, checklistOpen: 'nothing to check' }), changed);
  assert.match(k(w.home, ['checklist', w.id]).stderr.trim(), changed);
  // A finished line with no hash proves nothing either.
  put(w, 'review.md', text);
  writeFileSync(join(w.p.dir, 'progress.md'), progress.replace(/ \(review\.md sha256:[0-9a-f]+\)/, ''));
  assert.throws(() => accept({ ws: w.ws, id: w.id }), /S-2 finished without recording review\.md's hash, so nothing shows the file is as it wrote it: run a new review/);
  writeFileSync(join(w.p.dir, 'progress.md'), progress);
  // A baseline that does not parse: the cost says so, and the accept goes on.
  writeFileSync(join(w.hub, 'kirunak', 'baseline.json'), '{ not json');
  const module = join(w.hub, 'kirunak', 'workspace.mjs');
  writeFileSync(module, readFileSync(module, 'utf8').replace("plugins: ['./plugins/checklist.mjs'],", "plugins: ['./plugins/checklist.mjs'],\n  baseline: './baseline.json',"));
  // The task's files committed, as a real task's are: k accept refuses one git does not hold as it stands
  // (gulnya/close-leaves-untracked-step-files AC-1).
  sh(w.weather, 'git', ['add', '-A', '--', w.p.rel('')]);
  sh(w.weather, 'git', ['commit', '-q', '-m', `kirunak: ${w.id}'s plan, notes and review`]);
  const r = k(w.home, ['accept', w.id]);
  assert.equal(r.status, 0, r.stderr);
  // The accept commits done.json and cost.md, k cost's numbers; the steps' copies stay out of git.
  assert.deepEqual(sh(w.weather, 'git', ['show', '--name-only', '--format=', 'HEAD']).trim().split('\n').sort(), [w.p.rel('cost.md'), w.p.rel('done.json')]);
  const done = JSON.parse(readFileSync(join(w.p.dir, 'done.json'), 'utf8'));
  assert.match(done.cost.error, /JSON/);
  const md = readFileSync(join(w.p.dir, 'cost.md'), 'utf8');
  assert.equal(md, costMarkdown(w.id, done.cost));
  assert.match(md, /^# Cost of weather\/offline-forecast\n\nThe cost could not be read when the task was accepted: .*JSON/);
  // cost.md is generated: a hand edit is undone by k cost --write.
  writeFileSync(join(w.p.dir, 'cost.md'), 'edited by hand\n');
  const again = k(w.home, ['cost', w.id, '--write']);
  assert.equal(again.status, 0, again.stderr);
  assert.equal(readFileSync(join(w.p.dir, 'cost.md'), 'utf8'), md);
  assert.doesNotMatch(sh(w.weather, 'git', ['status', '--porcelain', '--untracked-files=all']), /\/in\/|diff\.patch|\.gitignore/);
});

test('a step folder keeps its run, keep-alive and heavy job records out of git, and a file of the step\'s own in', async () => {
  const w = await implemented();
  steps.runRecord(w.p, 'S-1', 'impl-1').ended({ exitCode: 0, result: { type: 'result', session_id: 'impl-1' } });
  steps.saveKeep(w.p, 'S-1', { type: 'result', session_id: 'impl-1' });
  steps.saveHeavy(w.p, 'S-1', { what: 'unit tests', command: ['npm', 'test'], exitCode: 0, minutes: 1, log: 'ok\n' });
  const dir = join(w.p.dir, 'steps', 'S-1');
  writeFileSync(join(dir, 'run-notes.json'), '{}\n');
  const files = readdirSync(dir);
  for (const re of [/^run-\d+\.json$/, /^keep-\d+\.json$/, /^heavy-\d+\.json$/, /^heavy-\d+\.log$/]) assert.ok(files.some((f) => re.test(f)), `${re} in ${files.join(' ')}`);
  const status = sh(w.weather, 'git', ['status', '--porcelain', '--untracked-files=all', '--', dir]);
  assert.doesNotMatch(status, /run-\d|keep-|heavy-|\.gitignore/);
  assert.match(status, /steps\/S-1\/run-notes\.json/, 'only numbered records are kirunak\'s');
});

test('k run runs a review in a fresh conversation on models.review, denied the implementer\'s account; a review that fails the grammar fails, and the retry reads why', async () => {
  const w = await approvedWorkspace(PLAN);
  w.ws.models = { review: { model: 'opus', effort: 'high' } };
  const head = sh(w.weather, 'git', ['rev-parse', '--short', 'HEAD']).trim();
  const rows = ['AC-1', 'AC-2', 'AC-3', 'E-1'].map((id) => `| ${id} | met | file docs/offline.md:1 |`);
  const review = (r) => `---\ntask: ${w.id}\nhead: ${head}\nbase: ${approvedAt(w)}\n---\n\n| id | verdict | evidence |\n| --- | --- | --- |\n${r.join('\n')}\n\nverdict: met\n`;
  const calls = [];
  w.ws.seams.runner = {
    start(step) {
      const n = calls.push(step);
      const child = sleeper(0.05, { detached: true });
      const done = new Promise((resolve) => child.on('exit', () => {
        if (step.env.KIRUNAK_STEP === 'S-1') for (const o of ['steps/S-1/report.md', 'evidence/S-1-cache-sizes.tsv']) put(w, o);
        else put(w, 'review.md', review(n === 2 ? rows.slice(1) : rows));
        resolve({ exitCode: 0, result: { type: 'result', subtype: 'success', is_error: false, num_turns: 2, session_id: step.sessionId, total_cost_usd: 0.1 } });
      }));
      return { pid: child.pid, sessionId: step.sessionId, done };
    },
    keepAlive: () => null,
  };
  const r = await run({ ws: w.ws, id: w.id, watch: true, intervalMs: 20 });
  assert.deepEqual(r.states, { 'S-1': 'done', 'S-2': 'done' });
  assert.equal(calls.length, 3);
  const [impl, first, retry] = calls;
  assert.deepEqual([impl.model, first.model, first.effort, retry.model], [null, 'opus', 'high', 'opus']);
  for (const c of [first, retry]) {
    assert.equal(c.resume, null);
    assert.notEqual(c.sessionId, impl.sessionId);
    assert.deepEqual(c.addDirs, []);
    assert.match(c.prompt, /^# weather\/offline-forecast S-2: Review\n/);
    assert.ok(c.prompt.includes(`session: ${c.sessionId}`));
  }
  assert.notEqual(first.sessionId, retry.sessionId);
  // The review may not read the task's progress, notes or plan, another step's folder, or the transcripts; its own
  // folder and in/ stay readable. The implementing step runs without deny rules.
  assert.equal(impl.deny, undefined);
  // The implementing step and the review start with the narrow tool list (gulnya/k-run-step-models AC-4).
  for (const c of calls) assert.deepEqual(c.tools, ['Read', 'Edit', 'Write', 'Bash', 'Glob', 'Grep', 'Skill']);
  // On Windows Claude Code reads D:\x as /d/x before it matches a rule.
  const S1 = shFolder(join(w.p.dir, 'steps', 'S-1'));
  const deny = [
    ...['progress.md', 'notes.md', 'plan.md'].map((f) => `Read(/${shFolder(join(w.p.dir, f))})`),
    `Read(/${S1})`, `Read(/${S1}/**)`, 'Read(~/.claude/projects)', 'Read(~/.claude/projects/**)',
  ];
  for (const c of [first, retry]) {
    assert.deepEqual(c.deny, deny);
    assert.ok(c.deny.filter((r) => !r.startsWith('Read(~/')).every((r) => r.startsWith('Read(//')), 'absolute paths only');
    assert.equal(c.deny.some((r) => r.includes('/steps/S-2')), false, 'its own folder stays readable');
  }
  const dir = join(w.p.dir, 'steps', 'S-2');
  const failure = readFileSync(join(dir, 'failure-1.md'), 'utf8');
  assert.match(failure, /S-2 failed\n\n.*: review\.md fails k review check \(1 problem\)\n\nExit code 0, session .*\n\nk review check:\n\n- line 7: AC-1 has no row: one row per AC and E\n$/);
  assert.match(retry.prompt, /`kirunak\/tasks\/offline-forecast\/steps\/S-2\/in\/failure-1\.md`: the last attempt failed/);
  assert.equal(readFileSync(join(dir, 'in', 'failure-1.md'), 'utf8'), failure);
});

test('a review that fails k review check twice climbs in build mode; its `not met` verdict is its result: it finishes and climbs no further (E-4)', async () => {
  const w = await approvedWorkspace(PLAN);
  const head = sh(w.weather, 'git', ['rev-parse', '--short', 'HEAD']).trim();
  const rows = ['AC-1', 'AC-2', 'AC-3', 'E-1'].map((id) => `| ${id} | not met | file docs/offline.md:1 |`);
  const review = (r) => `---\ntask: ${w.id}\nhead: ${head}\nbase: ${approvedAt(w)}\n---\n\n| id | verdict | evidence |\n| --- | --- | --- |\n${r.join('\n')}\n\nverdict: not met (AC-1, AC-2, AC-3, E-1)\n`;
  const calls = [];
  w.ws.seams.runner = {
    start(step) {
      const n = calls.push(step);
      const child = sleeper(0.05, { detached: true });
      const done = new Promise((resolve) => child.on('exit', () => {
        if (step.env.KIRUNAK_STEP === 'S-1') for (const o of ['steps/S-1/report.md', 'evidence/S-1-cache-sizes.tsv']) put(w, o);
        else put(w, 'review.md', review(n <= 3 ? rows.slice(1) : rows));
        resolve({ exitCode: 0, result: { type: 'result', subtype: 'success', is_error: false, num_turns: 2, session_id: step.sessionId, total_cost_usd: 0.1 } });
      }));
      return { pid: child.pid, sessionId: step.sessionId, done };
    },
    keepAlive: () => null,
  };
  const r = await run({ ws: w.ws, id: w.id, watch: true, intervalMs: 20 });
  assert.deepEqual(r.states, { 'S-1': 'done', 'S-2': 'done' });
  assert.equal(r.stopped, null);
  assert.deepEqual(calls.map((c) => [c.env.KIRUNAK_STEP, c.model, c.effort]), [['S-1', null, null], ['S-2', null, null], ['S-2', null, null], ['S-2', 'opus', 'high']]);
  assert.match(calls[3].prompt, /^# weather\/offline-forecast S-2: Review\n/);
  const progress = readFileSync(join(w.p.dir, 'progress.md'), 'utf8');
  assert.match(progress, /S-2 escalated: to opus \(high, build\) after 2 failures on sonnet\n.*S-2 started \(opus high, session [0-9a-f-]{36}, rung opus\)\n.*S-2 finished \(review\.md sha256:[0-9a-f]{64}\)\n$/);
  assert.ok(!/escalated: to fable|\[escalate\]/.test(progress + readFileSync(join(w.p.dir, 'plan.md'), 'utf8')));
});

test('an output check that throws fails the step, so the retry and [escalate] apply, never leaving it running', async () => {
  const w = await approvedWorkspace(PLAN);
  w.ws.seams.runner = {
    start(step) {
      const child = sleeper(0.05, { detached: true });
      const done = new Promise((resolve) => child.on('exit', () => {
        if (step.env.KIRUNAK_STEP === 'S-1') for (const o of ['steps/S-1/report.md', 'evidence/S-1-cache-sizes.tsv']) put(w, o);
        else mkdirSync(join(w.p.dir, 'review.md'), { recursive: true });
        resolve({ exitCode: 0, result: { type: 'result', subtype: 'success', is_error: false, num_turns: 2, session_id: step.sessionId, total_cost_usd: 0.1 } });
      }));
      return { pid: child.pid, sessionId: step.sessionId, done };
    },
    keepAlive: () => null,
  };
  const r = await run({ ws: w.ws, id: w.id, watch: true, intervalMs: 20 });
  assert.equal(r.stopped, 'S-2 failed on every rung (sonnet 2, opus 1, fable 1); the owner decides: read steps/S-2/failure-4.md');
  assert.match(readFileSync(join(w.p.dir, 'plan.md'), 'utf8'), /^### S-2 Review \[review\] \[escalate\]$/m);
  const progress = readFileSync(join(w.p.dir, 'progress.md'), 'utf8');
  // Its own two attempts, then one on each rung above, in build mode: a review is not built from a design.
  assert.equal((progress.match(/S-2 failed: kirunak stopped the step: EISDIR/g) || []).length, 4);
  assert.match(progress, /S-2 escalated: to fable \(high, build\) after 1 failure on opus\n/);
  assert.ok(!/S-2 finished/.test(progress));
});

// A review that follows a review (gulnya/review-reruns-whole-task): the last review that counts and what changed since
// it, in in/ and given.json, the brief's section on carrying a row (AC-1); none for a first review (E-1) or one that
// follows a review that does not count or whose head is gone (E-3); the sweep rule in every brief (AC-3).
const RERUN = `${PLAN}
### S-3 Review again [review]
needs: S-2
covers: all
inputs: task, diff, evidence/
outputs: review-2.md
`;
const headOf = (dir, ref = 'HEAD') => sh(dir, 'git', ['rev-parse', '--short', ref]).trim();
function work(dir, path, text, message) {
  mkdirSync(join(dir, path, '..'), { recursive: true });
  writeFileSync(join(dir, path), text);
  sh(dir, 'git', ['add', '--', path]);
  sh(dir, 'git', ['commit', '-qm', message, '--', path]);
  return headOf(dir);
}
const reviewText = (w, head, rows = ['AC-1', 'AC-2', 'AC-3', 'E-1']) =>
  `---\ntask: ${w.id}\nhead: ${head}\nbase: ${approvedAt(w)}\n---\n\n| id | verdict | evidence |\n| --- | --- | --- |\n${rows.map((id) => `| ${id} | met | file docs/offline.md:1 |`).join('\n')}\n\nverdict: met\n`;
const givenOf = (w, step) => JSON.parse(readFileSync(join(w.p.dir, 'steps', step, 'given.json'), 'utf8'));
const SWEEP = ['every place the same fault holds that you can find: the same element in\n  each theme, on each ground, screen, platform and locale. It says where you looked',
  'It names the files it concerns,\n  so a later review can carry it'];

test('a first review is whole: no last review, no since patch, no section, given.json\'s last is null; its brief holds the sweep rule (E-1, AC-3)', async () => {
  const w = await implemented(RERUN);
  work(w.weather, 'docs/offline.md', 'the cache keeps three days\n', `docs/offline.md (${w.id} S-1)`);
  const { text } = await steps.brief({ ws: w.ws, id: w.id, step: 'S-2', session: 'rev-1' });
  assert.deepEqual(readdirSync(join(w.p.dir, 'steps', 'S-2', 'in')).sort(), ['diff.patch', 'evidence', 'task.md']);
  assert.equal(givenOf(w, 'S-2').last, null);
  assert.doesNotMatch(text, /last-review\.md|since\.patch|A review that follows|carried from/);
  for (const s of SWEEP) assert.ok(text.includes(s), s);
});

test('a review that follows a review gets that review verbatim and the since patch, here and in another repo; given.json records the last; the brief names both and the carry rule (AC-1, AC-3)', async () => {
  const w = await implemented(RERUN);
  work(w.weather, 'docs/offline.md', 'the cache keeps three days\n', `docs/offline.md (${w.id} S-1)`);
  work(w.hub, 'tools/cache.txt', 'cache\n', `tools/cache.txt (${w.id} S-1)`);
  assert.equal(k(w.home, ['step', 'start', w.id, 'S-2', '--session', 'rev-1']).status, 0);
  const seen = headOf(w.weather);
  const hubSeen = headOf(w.hub);
  assert.equal(givenOf(w, 'S-2').repos[0].head, hubSeen);
  const first = reviewText(w, seen);
  put(w, 'review.md', first);
  const r = k(w.home, ['step', 'finish', w.id, 'S-2']);
  assert.equal(r.status, 0, r.stderr);

  work(w.weather, 'docs/offline.md', 'the cache keeps three days\nand a week on a tablet\n', `docs/offline.md: a week (${w.id} S-1)`);
  work(w.hub, 'tools/cache.txt', 'cache\nevicted after a week\n', `tools/cache.txt: eviction (${w.id} S-1)`);
  const head = headOf(w.weather);
  const { text } = await steps.brief({ ws: w.ws, id: w.id, step: 'S-3', session: 'rev-2' });
  const inDir = join(w.p.dir, 'steps', 'S-3', 'in');
  assert.deepEqual(readdirSync(inDir).sort(), ['diff.patch', 'evidence', 'last-review.md', 'repos', 'since.patch', 'task.md']);
  assert.equal(readFileSync(join(inDir, 'last-review.md'), 'utf8'), first, 'the last review verbatim');
  const since = readFileSync(join(inDir, 'since.patch'), 'utf8');
  assert.match(since, /^ the cache keeps three days\n\+and a week on a tablet$/m, 'from the last review\'s head');
  assert.doesNotMatch(since, /^\+the cache keeps three days$/m);
  assert.match(readFileSync(join(inDir, 'diff.patch'), 'utf8'), /^\+the cache keeps three days$/m, 'the whole diff stays (D-1)');
  assert.deepEqual(readdirSync(join(inDir, 'repos')).sort(), ['hub.patch', 'hub.since.patch']);
  const hubSince = readFileSync(join(inDir, 'repos', 'hub.since.patch'), 'utf8');
  assert.match(hubSince, /^ cache\n\+evicted after a week$/m);
  assert.doesNotMatch(hubSince, /^\+cache$/m);
  assert.deepEqual(givenOf(w, 'S-3').last, { file: 'review.md', review: 'review-1', head: seen, repos: { hub: hubSeen } });

  const rel = 'kirunak/tasks/offline-forecast/steps/S-3/in';
  for (const s of [`\`${rel}/last-review.md\`: review-1 (\`review.md\`), the last review of this task that counts`,
    `\`${rel}/since.patch\`: the same files as \`diff.patch\`, from review-1's head ${seen} to head ${head}`,
    `\`${rel}/repos/hub.since.patch\`: the same files in hub, from ${hubSeen}, the head the last review saw there`,
    '## A review that follows review-1', 'Still write a row for every AC and E', '`carried from review-1: `',
    'kirunak/tasks/offline-forecast/checklist.md', `git diff --name-only ${seen} ${head}`,
    `git diff ${seen} ${head} -- kirunak/tasks/offline-forecast/task.md`, 'every row whose evidence names no path',
    '`k review check` refuses a carry that breaks this rule', ...SWEEP]) {
    assert.ok(text.includes(s), s);
  }
  assert.doesNotMatch(text, /\{\{/);
});

test('a review that follows one gets the own repo\'s branch since the head its step recorded there, as another repo\'s (gulnya/review-own-repo-branch)', async () => {
  const w = await implemented(RERUN);
  work(w.weather, 'docs/offline.md', 'the cache keeps three days\n', `docs/offline.md (${w.id} S-1)`);
  sh(w.weather, 'git', ['checkout', '-qb', 'task/offline-forecast']);
  const branchSeen = work(w.weather, 'src/cache.txt', 'cache\n', `src/cache.txt (${w.id} S-1)`);
  sh(w.weather, 'git', ['checkout', '-q', 'master']);
  assert.equal(k(w.home, ['step', 'start', w.id, 'S-2', '--session', 'rev-1']).status, 0);
  assert.equal(givenOf(w, 'S-2').own.head, branchSeen);
  put(w, 'review.md', reviewText(w, headOf(w.weather)));
  assert.equal(k(w.home, ['step', 'finish', w.id, 'S-2']).status, 0);
  sh(w.weather, 'git', ['checkout', '-q', 'task/offline-forecast']);
  work(w.weather, 'src/cache.txt', 'cache\nevicted after a week\n', `src/cache.txt: eviction (${w.id} S-1)`);
  sh(w.weather, 'git', ['checkout', '-q', 'master']);
  const { text } = await steps.brief({ ws: w.ws, id: w.id, step: 'S-3', session: 'rev-2' });
  const inDir = join(w.p.dir, 'steps', 'S-3', 'in');
  assert.deepEqual(readdirSync(join(inDir, 'repos')).sort(), ['weather.patch', 'weather.since.patch']);
  const since = readFileSync(join(inDir, 'repos', 'weather.since.patch'), 'utf8');
  assert.match(since, /^ cache\n\+evicted after a week$/m);
  assert.doesNotMatch(since, /^\+cache$/m);
  assert.ok(text.includes(`\`kirunak/tasks/offline-forecast/steps/S-3/in/repos/weather.since.patch\`: the same files in weather, from ${branchSeen}, the head the last review saw there`), text);
});

test('a review follows only a review that counts and whose head is still behind: a failed grammar, an edit after its step, or a rebase give a whole review (E-3)', async () => {
  const w = await implemented(RERUN);
  work(w.weather, 'docs/offline.md', 'the cache keeps three days\n', `docs/offline.md (${w.id} S-1)`);
  const seen = headOf(w.weather);
  const whole = async (why) => {
    const { text } = await steps.brief({ ws: w.ws, id: w.id, step: 'S-3', session: 'rev-2' });
    assert.ok(!readdirSync(join(w.p.dir, 'steps', 'S-3', 'in')).includes('last-review.md'), why);
    assert.ok(!readdirSync(join(w.p.dir, 'steps', 'S-3', 'in')).includes('since.patch'), why);
    assert.equal(givenOf(w, 'S-3').last, null, why);
    assert.doesNotMatch(text, /A review that follows/, why);
  };
  const ran = (text) => {
    put(w, 'review.md', text);
    reviewsRan(w.p.dir, ['review.md', 'review-2.md']);
  };
  ran(reviewText(w, seen));
  await steps.brief({ ws: w.ws, id: w.id, step: 'S-3', session: 'rev-2' });
  assert.equal(givenOf(w, 'S-3').last.review, 'review-1', 'a review that counts is followed');

  ran(reviewText(w, seen, ['AC-1', 'AC-2', 'AC-3']));
  await whole('a review missing a row fails its grammar');
  ran(reviewText(w, seen));
  put(w, 'review.md', reviewText(w, seen).replace('verdict: met', 'verdict: met\n'));
  await whole('a review edited after its step finished');
  sh(w.weather, 'git', ['checkout', '-qb', 'old']);
  const gone = work(w.weather, 'docs/offline.md', 'the old cache\n', 'docs/offline.md: before a rebase');
  sh(w.weather, 'git', ['checkout', '-q', 'master']);
  ran(reviewText(w, gone));
  await whole('a review whose head is not behind the head now');
});

// A release's review before the sign-off (gulnya/release-review-final-rows): a row a final step covers is proven only
// by that step's run, which waits for the owner's sign-off, and k accept, the sign-off, never takes `not met`. The
// brief names those rows and their final steps, so the review rates them `needs owner` (AC-1); a plan with no final
// step, and a final step finished since the sign-off, add nothing (E-1, E-2).
const RELEASE = `${PLAN.replace('blocked-by: []\n', 'blocked-by: []\nrelease: yes\n')}
### S-3 The store video [agent]
needs: S-2
covers: AC-2, AC-3
final: yes
inputs: task
outputs: steps/S-3/report.md

### S-4 The release [owner]
needs: S-3
covers: AC-3
final: yes
what: The owner submits.
`;

test('a release review\'s brief names the rows only final steps prove, to rate needs owner until they have run (AC-1, E-1, E-2)', async () => {
  const w = await implemented(RELEASE);
  const { text } = await steps.brief({ ws: w.ws, id: w.id, step: 'S-2', session: 'rev-1' });
  assert.match(text, /## Rows the release's final steps prove/);
  assert.match(text, /- AC-2: S-3\n- AC-3: S-3, S-4\n/);
  assert.match(text, /rate it `needs owner`/);
  assert.match(text, /never `not met` because the step has not run/);
  assert.doesNotMatch(text, /- AC-1:|- E-1:/);
  const plain = await implemented();
  const { text: first } = await steps.brief({ ws: plain.ws, id: plain.id, step: 'S-2', session: 'rev-1' });
  assert.doesNotMatch(first, /final steps prove/, 'a plan with no final step (E-1)');
  writeFileSync(join(w.p.dir, 'progress.md'), `${readFileSync(join(w.p.dir, 'progress.md'), 'utf8')}2026-12-02 18:00 signed off by the owner: final steps S-3, S-4 queued (session own-1)\n2026-12-02 18:10 S-3 finished\n`);
  const { text: after } = await steps.brief({ ws: w.ws, id: w.id, step: 'S-2', session: 'rev-1' });
  assert.match(after, /- AC-3: S-4\n/, 'S-3 finished since the sign-off proves its rows by its run (E-2)');
  assert.doesNotMatch(after, /- AC-2:/);
});
