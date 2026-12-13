// A build step's brief carries the scout's pointers (gulnya/usage-improve-12-13 AC-6): before an [agent] step on a
// rung that builds, and before a [heavy] step's fix step, k run runs the scout once, on its agent file's model and
// tools, and puts its answer in the brief as `## Pointers` (steps/S-n/pointers.md); no answer, a failure or a timeout
// give `none found` and why; a retry reuses the file; a review and a step on a rung that designs run none; k usage
// files the scout's session under the step. The scout here is a stand-in runner, never a real Claude session.
// This file: an agent step's pointers, none found and why, and the retry that reuses them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { AGENT_BODY, ANSWER, fakeRunner, isScout, PLAN, pointersOf, read, runTask } from './scout-fixture.mjs';
import { approvedWorkspace, tempDir } from './helpers.mjs';

test('an [agent] build step: the scout runs first on its agent file\'s model and tools, and the brief\'s ## Pointers and steps/S-1/pointers.md hold its answer', async () => {
  const w = await approvedWorkspace(PLAN);
  const calls = fakeRunner(w);
  await runTask(w);
  assert.deepEqual(calls.map((c) => [c.env.KIRUNAK_STEP, isScout(c)]), [['S-1', true], ['S-1', false]]);
  const [sc, step] = calls;
  assert.deepEqual([sc.model, sc.effort, sc.tools, sc.maxTurns, sc.cwd, sc.resume, sc.permissionMode], ['haiku', 'medium', ['Read', 'Glob', 'Grep', 'Bash'], 15, w.p.root, null, 'auto']);
  assert.deepEqual(sc.disallowedTools, ['Agent']);
  assert.equal(sc.env.KIRUNAK_TASK, w.id);
  for (const want of [AGENT_BODY, 'save the forecast in lib/cache.mjs and read it back on start', 'Keep the last forecast on disk']) assert.ok(sc.prompt.includes(want), `the scout is asked with ${want}:\n${sc.prompt}`);
  assert.notEqual(sc.sessionId, step.sessionId);
  assert.ok(read(w, 'steps/S-1/pointers.md').includes(ANSWER));
  assert.ok(pointersOf(step.prompt)?.includes(ANSWER), step.prompt);
  assert.ok(read(w, 'steps/S-1/brief.md').includes(`## Pointers\n\n`));
  // The scout's run record beside the step's, under its own name, so the step's own run stays run-1.json.
  const rec = JSON.parse(read(w, 'steps/S-1/scout-1.json'));
  assert.deepEqual([rec.session_id, rec.result, rec.kirunak.result], [sc.sessionId, ANSWER, true]);
  assert.equal(JSON.parse(read(w, 'steps/S-1/run-1.json')).session_id, step.sessionId);
  assert.match(read(w, 'steps/S-1/.gitignore'), /^scout-\[0-9\]\*\.json$/m, 'the record stays out of git, as run-k.json does');
});

for (const [name, scout, why] of [
  ['an empty answer', () => ({ text: '  \n' }), /^none found: the scout answered nothing/],
  ['a failure', () => ({ exit: 1 }), /^none found: the scout failed \(exit 1\)/],
  ['a timeout', () => ({ sleep: 30 }), /^none found: the scout had no end within 0\.01 minutes/],
]) {
  test(`${name} gives the section none found and why, and the step runs as before`, async () => {
    const w = await approvedWorkspace(PLAN);
    w.ws.scout = { minutes: 0.01 };
    const calls = fakeRunner(w, { scout });
    const r = await runTask(w);
    const step = calls.find((c) => !isScout(c));
    assert.match(pointersOf(step.prompt) ?? '', why, step.prompt);
    assert.match(read(w, 'steps/S-1/pointers.md'), why);
    assert.equal(r.states['S-1'], 'done');
  });
}

test('with no scout agent file no scout runs, and the section says none found: no scout agent', async () => {
  const w = await approvedWorkspace(PLAN);
  w.ws.scout = { agent: join(tempDir('kirunak-no-agent-'), 'scout.md') };
  const calls = fakeRunner(w);
  await runTask(w);
  assert.deepEqual(calls.map(isScout), [false]);
  assert.match(pointersOf(calls[0].prompt) ?? '', /^none found: no scout agent/);
});

test('a retry of the same step reuses pointers.md: one scout run, both briefs carry it', async () => {
  const w = await approvedWorkspace(PLAN);
  const calls = fakeRunner(w, { act: (step, n) => (n === 2 ? 'nothing' : 'write') });
  await runTask(w);
  await runTask(w);
  assert.deepEqual(calls.map((c) => [c.env.KIRUNAK_STEP, isScout(c)]), [['S-1', true], ['S-1', false], ['S-1', false]]);
  for (const c of calls.slice(1)) assert.ok(pointersOf(c.prompt)?.includes(ANSWER), c.prompt);
  assert.match(read(w, 'progress.md'), /S-1 failed[^\n]*\n.*S-1 started [^\n]*\n.*S-1 finished/);
});
