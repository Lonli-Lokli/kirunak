// The scout runs before a build step only (gulnya/usage-improve-12-13 AC-6): a step on a rung that designs, a design
// run and a review run none; the build run after a design reuses the step's pointers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../lib/run.mjs';
import { ANSWER, fakeRunner, isScout, ONE, PLAN, pointersOf, put, runTask } from './scout-fixture.mjs';
import { approvedWorkspace, sh } from './helpers.mjs';

test('a step on a rung that only designs runs no scout, and its brief has no Pointers', async () => {
  const w = await approvedWorkspace(PLAN.replace('### S-1 Keep the last forecast on disk [agent]', '### S-1 Design the forecast cache [agent, fable]'));
  const calls = fakeRunner(w);
  await runTask(w);
  assert.deepEqual(calls.map((c) => [c.env.KIRUNAK_STEP, c.model, isScout(c)]), [['S-1', 'fable', false]]);
  assert.equal(pointersOf(calls[0].prompt), undefined);
  assert.equal(existsSync(join(w.p.dir, 'steps/S-1/pointers.md')), false);
});

test('a step that climbs to the design rung: its design run carries no Pointers and runs no scout, its build run reuses the file', async () => {
  const w = await approvedWorkspace(ONE);
  const calls = fakeRunner(w, { act: (step, n) => (n <= 4 ? 'nothing' : step.model === 'fable' ? (put(w, 'steps/S-1/design-1.md', 'the design\n'), 'nothing') : 'write') });
  await run({ ws: w.ws, id: w.id, watch: true, intervalMs: 20 });
  assert.deepEqual(calls.map((c) => [c.model, isScout(c)]), [['haiku', true], [null, false], [null, false], ['opus', false], ['fable', false], ['opus', false]]);
  const [design, build] = calls.slice(-2);
  assert.equal(pointersOf(design.prompt), undefined, design.prompt);
  assert.ok(pointersOf(build.prompt)?.includes(ANSWER), build.prompt);
});

test('a [review] step runs no scout', async () => {
  const w = await approvedWorkspace(PLAN);
  const head = sh(w.weather, 'git', ['rev-parse', '--short', 'HEAD']).trim();
  const base = sh(w.weather, 'git', ['log', '--diff-filter=A', '--format=%h', '--', 'kirunak/approvals/offline-forecast.json']).trim();
  const rows = ['AC-1', 'AC-2', 'AC-3', 'E-1'].map((id) => `| ${id} | met | file docs/offline.md:1 |`);
  const calls = fakeRunner(w, {
    act: (step) => (step.env.KIRUNAK_STEP === 'S-1' ? 'write' : (put(w, 'review.md', `---\ntask: ${w.id}\nhead: ${head}\nbase: ${base}\n---\n\n| id | verdict | evidence |\n| --- | --- | --- |\n${rows.join('\n')}\n\nverdict: met\n`), 'nothing')),
  });
  await run({ ws: w.ws, id: w.id, watch: true, intervalMs: 20 });
  const review = calls.filter((c) => c.env.KIRUNAK_STEP === 'S-2');
  assert.ok(review.length >= 1, 'the review ran');
  assert.deepEqual(review.map(isScout), review.map(() => false));
  assert.equal(pointersOf(review[0].prompt), undefined);
});
