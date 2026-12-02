import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { approve, hashBytes } from '../lib/approval.mjs';
import { close } from '../lib/close.mjs';
import { signOff } from '../lib/final.mjs';
import { parsePlan } from '../lib/plan.mjs';
import { run } from '../lib/run.mjs';
import * as steps from '../lib/steps.mjs';
import { approvedWorkspace, gitCommitAll, makeWorkspace, sh, tempDir } from './helpers.mjs';

// gulnya/k-run-no-full-rerun S-1: a [heavy] step's `full-rerun: <why>` reaches the resource guard as job.fullRerun,
// every job carries its step's id (AC-1), and a job the guard refuses before it queues (`refused: true`) leaves the
// step pending, counted no failure, its failure-N.md written as a refusal (AC-2), withdrawing no sign-off (E-1).

process.env.CLAUDE_CONFIG_DIR = tempDir('kirunak-full-rerun-config-');

const ID = 'weather/offline-forecast';
const WHY = 'one build and upload, no failing test to name';
const heavy = (extra = '') => `---\ntask: ${ID}\n---\n\n### S-1 Build and upload [heavy]\ncovers: all\ncommand: npm run play:closed\nmax-minutes: 40\n${extra}\n### S-2 Review [review]\nneeds: S-1\ncovers: all\ninputs: task, diff\noutputs: review.md\n`;
const REFUSAL = 'the queue: a full run of this job failed after 41 min; its results name no failing test.\nRun a narrowed one first, or ask for a full run with a why.\n';

const progress = (dir) => readFileSync(join(dir, 'progress.md'), 'utf8');
// A stand-in guard that records every job k run hands it, and answers with `answer(job)`.
function guard(ws, answer) {
  const jobs = [];
  ws.seams.resourceGuard = {
    run: async (job) => (jobs.push(job), answer(job)),
    status: () => ({ held: null, queued: [], estimateMinutes: 0 }), claim() {}, release() {}, resources: () => [],
  };
  return jobs;
}
const refuses = () => ({ exitCode: 2, log: REFUSAL, refused: true });

test('a [heavy] step\'s full-rerun: <why> parses as fullRerun, null when unstated; a step of another kind with it, or one with no why, is a plan problem', () => {
  const p = parsePlan(heavy(`full-rerun: ${WHY}\n`));
  assert.deepEqual(p.problems, []);
  assert.equal(p.steps[0].fullRerun, WHY);
  assert.equal(parsePlan(heavy()).steps[0].fullRerun, null, 'none stated');
  const agent = parsePlan(`---\ntask: ${ID}\n---\n\n### S-1 Write it [agent]\ncovers: all\ninputs: task\nfull-rerun: ${WHY}\noutputs: steps/S-1/report.md\n`);
  assert.deepEqual(agent.problems, [{ line: 8, problem: 'S-1: full-rerun: is for a [heavy] step, whose job the resource guard may refuse to rerun in full; this is an agent step' }]);
  assert.deepEqual(parsePlan(heavy('full-rerun:\n')).problems, [{ line: 9, problem: 'S-1: full-rerun: says why, `full-rerun: <why>`' }]);
});

test('AC-1: k run hands the guard the step\'s full-rerun why as job.fullRerun and the step\'s id as job.step, and the step runs', async () => {
  const w = await approvedWorkspace(heavy(`full-rerun: ${WHY}\n`));
  const jobs = guard(w.ws, () => ({ exitCode: 0, log: 'built\n' }));
  await run({ ws: w.ws, id: w.id });
  assert.deepEqual(jobs.map((j) => [j.step, j.fullRerun]), [['S-1', WHY]]);
  assert.match(progress(w.p.dir), /S-1 finished/);

  const plain = await approvedWorkspace(heavy());
  const none = guard(plain.ws, () => ({ exitCode: 0, log: '' }));
  await run({ ws: plain.ws, id: plain.id });
  assert.deepEqual(none.map((j) => [j.step, 'fullRerun' in j]), [['S-1', false]], 'a step that states none hands no fullRerun');
});

test('AC-2: a job the guard refuses leaves the step pending, counts no failure, writes failure-N.md as a refusal with the guard\'s log, and says so', async () => {
  const w = await approvedWorkspace(heavy());
  const jobs = guard(w.ws, refuses);
  const lines = [];
  const r = await run({ ws: w.ws, id: w.id, watch: true, intervalMs: 20, out: (l) => lines.push(l) });
  assert.equal(jobs.length, 1, 'a refused step is not tried again in the same k run');
  assert.equal(r.ended['S-1'], 'refused');
  const t = steps.load(w.ws, w.id);
  assert.equal(t.states.get('S-1').state, 'pending');
  assert.match(t.states.get('S-1').why, /^the resource guard refused its job: the queue: a full run of this job failed/);
  assert.equal(steps.historyOf(t.progress, 'S-1').failures, 0, 'a refusal is no failure');
  const report = join(w.p.dir, 'steps/S-1/failure-1.md');
  assert.ok(existsSync(report));
  const text = readFileSync(report, 'utf8');
  assert.match(text, /^# weather\/offline-forecast S-1 was refused by the resource guard\n/);
  assert.ok(text.includes(REFUSAL.trim()), 'the guard\'s log is in the report');
  assert.match(progress(w.p.dir), /S-1 failed: refused: the queue: a full run of this job failed/);
  assert.ok(lines.some((l) => /S-1 was refused by the resource guard: the queue: a full run of this job failed/.test(l)), lines.join('\n'));

  // The next k run tries it again, once; a second refusal is still no failure, so the ladder never stops it.
  await run({ ws: w.ws, id: w.id });
  assert.equal(jobs.length, 2);
  const again = steps.load(w.ws, w.id);
  assert.equal(again.states.get('S-1').state, 'pending');
  assert.equal(steps.historyOf(again.progress, 'S-1').failures, 0);
  assert.ok(existsSync(join(w.p.dir, 'steps/S-1/failure-2.md')));
  assert.ok(!/escalated/.test(progress(w.p.dir)));
});

test('AC-2: an exit 2 the guard does not mark refused is the step\'s own failure, as before', async () => {
  const w = await approvedWorkspace(heavy());
  guard(w.ws, () => ({ exitCode: 2, log: 'the build failed\n' }));
  await run({ ws: w.ws, id: w.id });
  const t = steps.load(w.ws, w.id);
  assert.equal(steps.historyOf(t.progress, 'S-1').failures, 1);
  assert.match(progress(w.p.dir), /S-1 failed: exit 2\n/);
});

// A release, built and reviewed, its one final step a [heavy] upload; the owner signed off (close).
async function signedRelease() {
  const { ws, weather } = await makeWorkspace();
  await approve({ ws, id: ID, now: new Date(2026, 10, 5, 9, 12, 0) });
  const dir = join(weather, 'kirunak/tasks/offline-forecast');
  writeFileSync(join(dir, 'plan.md'), [
    `---\ntask: ${ID}\nrelease: yes\n---\n`,
    '### S-1 Build [agent]\ncovers: all\ninputs: task\noutputs: steps/S-1/report.md\n',
    '### S-2 Review [review]\nneeds: S-1\ncovers: all\ninputs: task, diff\noutputs: review.md\n',
    '### S-3 Store listing upload [heavy]\nfinal: yes\nneeds: S-2\ncovers: all\ncommand: npm run upload\nmax-minutes: 20\n',
  ].join('\n'));
  const head = sh(weather, 'git', ['rev-parse', '--short', 'HEAD']).trim();
  writeFileSync(join(dir, 'review.md'), `---\ntask: ${ID}\nhead: ${head}\n---\n\n| id | verdict | evidence |\n| --- | --- | --- |\n${['AC-1', 'AC-2', 'AC-3', 'E-1'].map((x) => `| ${x} | met | file docs/offline.md:1 |`).join('\n')}\n\nverdict: met\n`);
  mkdirSync(join(dir, 'steps/S-1'), { recursive: true });
  writeFileSync(join(dir, 'steps/S-1/report.md'), '# S-1\n');
  writeFileSync(join(dir, 'progress.md'), `2026-11-06 10:00 S-1 started\n2026-11-06 10:30 S-1 finished\n2026-11-06 11:00 S-2 started\n2026-11-06 11:40 S-2 finished (review.md ${hashBytes(readFileSync(join(dir, 'review.md')))})\n`);
  gitCommitAll(weather, 'review');
  await close({ ws, id: ID, session: 'sess-1', now: new Date(2026, 10, 7, 11, 30, 0) });
  assert.ok(signOff(progress(dir)), 'signed off');
  return { ws, dir };
}

test('E-1: a release\'s final step the guard refuses leaves the owner\'s sign-off standing, and the step pending', async () => {
  const { ws, dir } = await signedRelease();
  const jobs = guard(ws, refuses);
  await run({ ws, id: ID });
  assert.deepEqual(jobs.map((j) => j.step), ['S-3']);
  assert.ok(!/sign-off withdrawn/.test(progress(dir)), progress(dir));
  assert.ok(signOff(progress(dir)), 'the sign-off stands');
  assert.equal(steps.load(ws, ID).states.get('S-3').state, 'pending');
  assert.ok(existsSync(join(dir, 'steps/S-3/failure-1.md')));
});

test('E-1: a final step\'s own failure still withdraws the sign-off', async () => {
  const { ws, dir } = await signedRelease();
  guard(ws, () => ({ exitCode: 2, log: 'the upload failed\n' }));
  await run({ ws, id: ID });
  assert.match(progress(dir), /sign-off withdrawn: S-3 failed/);
});
