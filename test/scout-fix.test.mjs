// A [heavy] step's fix step is briefed with the scout's pointers, the scout's run is the step's in k cost and k usage,
// and the workspace's scout sets its agent file and budget (gulnya/usage-improve-12-13 AC-6).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../lib/run.mjs';
import { records } from '../lib/cost.mjs';
import { joinOf } from '../lib/usage/tasks.mjs';
import { agentPathOf, scoutBudgetOf } from '../lib/scout.mjs';
import { ANSWER, CONFIG_DIR, fakeRunner, isScout, ONE, OUTPUTS, pointersOf, put, read, USAGE } from './scout-fixture.mjs';
import { approvedWorkspace, ladderWorkspace, tempDir } from './helpers.mjs';

test('a [heavy] step\'s fix step: the scout runs once before its session, and its brief carries the pointers', async () => {
  const dir = tempDir('kirunak-scout-checkout-');
  const g = (...a) => spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8' });
  const commit = (text) => (writeFileSync(join(dir, 'a.txt'), text), g('add', '.'), g('commit', '-qm', text));
  g('init', '-q');
  commit('one\n');
  const w = await approvedWorkspace(ONE.replace('[agent]\ncovers: AC-1, AC-2, E-1\ninputs: task, docs/offline.md\n', `[heavy]\ncovers: AC-1, AC-2, E-1\ncommand: cd ${dir} && npm test\n`));
  w.ws.builder = { rung: 'opus', tools: ['Read', 'Edit', 'Bash'] };
  const jobs = [];
  w.ws.seams.resourceGuard = {
    run: (job) => {
      jobs.push(job);
      if (jobs.length === 1) return { exitCode: 1, log: 'compile error in lib/cache.mjs\nTest FAILED' };
      for (const o of OUTPUTS['S-1']) put(w, o);
      return { exitCode: 0, log: 'green' };
    },
    status: () => ({}), claim() {}, release() {}, resources: () => [],
  };
  const calls = fakeRunner(w, { act: (step) => (commit('fixed\n'), put(w, `steps/${step.env.KIRUNAK_STEP}/report.md`, 'Fixed.\n'), 'nothing') });
  await run({ ws: w.ws, id: w.id, watch: true, intervalMs: 20 });
  assert.equal(jobs.length, 2, 'the heavy step ran again after its fix');
  assert.deepEqual(calls.map((c) => [c.env.KIRUNAK_STEP, isScout(c)]), [['S-1-F1', true], ['S-1-F1', false]]);
  const [sc, fix] = calls;
  assert.deepEqual([sc.model, sc.tools, sc.maxTurns], ['haiku', ['Read', 'Glob', 'Grep', 'Bash'], 15]);
  assert.ok(sc.prompt.includes('compile error in lib/cache.mjs'), 'the scout is asked with the failed job\'s tail');
  assert.ok(pointersOf(fix.prompt)?.includes(ANSWER), fix.prompt);
  assert.ok(read(w, 'steps/S-1-F1/pointers.md').includes(ANSWER));
  assert.ok(existsSync(join(w.p.dir, 'steps/S-1-F1/scout-1.json')));
});

test('k usage and k cost file the scout\'s session under the step: its record is one of the step\'s records', () => {
  const taskDir = tempDir('kirunak-scout-usage-');
  const SCOUT = 'cccccccc-1111-2222-3333-444444444444';
  mkdirSync(join(taskDir, 'steps', 'S-3'), { recursive: true });
  writeFileSync(join(taskDir, 'steps', 'S-3', 'scout-1.json'), JSON.stringify({ session_id: SCOUT, num_turns: 4, usage: USAGE, kirunak: { result: true } }));
  assert.deepEqual(records(taskDir).map((r) => [r.step, r.kind, r.run.sessionId]), [['S-3', 'scout', SCOUT]]);
  const ID = 'weather/offline-forecast';
  const of = joinOf({ tasks: new Map([[ID, { id: ID, dirs: [taskDir], steps: [] }]]), home: tempDir(), sessions: new Set([SCOUT]) });
  assert.deepEqual(of(SCOUT, Date.now()), { task: ID, step: 'S-3' });
});

test('the workspace\'s scout names the agent file, against its own folder, and the budget; with none, Claude Code\'s agents/scout.md, 15 calls and 3 minutes', async () => {
  const { dir, ws } = await ladderWorkspace({ scout: { agent: './agents/finder.md', calls: 8, minutes: 2 } });
  assert.equal(agentPathOf(ws), join(dir, 'agents', 'finder.md'));
  assert.deepEqual(scoutBudgetOf(ws), { calls: 8, minutes: 2 });
  const plain = (await ladderWorkspace()).ws;
  assert.equal(agentPathOf(plain), join(CONFIG_DIR, 'agents', 'scout.md'));
  assert.deepEqual(scoutBudgetOf(plain), { calls: 15, minutes: 3 });
});
