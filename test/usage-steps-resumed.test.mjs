// k usage reads `resumed` lines (gulnya/usage-improve-12-13 AC-2): a resumed line naming a session opens the step's
// interval for that session, ending the session before's; two steps resumed by one session file its calls as a
// session that started both does (the interval started last); k run's own resume line, naming the session already
// running the step, changes nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { joinOf, stepsOf } from '../lib/usage/tasks.mjs';
import { tempDir } from './helpers.mjs';

const ID = 'weather/offline-forecast';
const A = 'aaaaaaaa-1111-2222-3333-444444444444';
const B = 'bbbbbbbb-1111-2222-3333-444444444444';
const at = (hh, mm) => new Date(2026, 11, 13, hh, mm, 30).getTime();
const joined = (lines) => {
  const tasks = new Map([[ID, { id: ID, dirs: [], steps: stepsOf(ID, lines) }]]);
  return joinOf({ tasks, home: tempDir(), sessions: new Set([A, B]) });
};

test("a step started by A and resumed by B: B's later calls are the step's, A's are no longer", () => {
  const lines = [
    `2026-12-13 08:00 S-2 started (opus, session ${A})`,
    `2026-12-13 10:00 S-2 resumed (session ${B})`,
    '2026-12-13 11:00 S-2 finished: done',
  ];
  const ivs = stepsOf(ID, lines);
  assert.deepEqual(ivs.map((iv) => iv.named), [A, B]);
  const of = joined(lines);
  assert.deepEqual(of(A, at(9, 0)), { task: ID, step: 'S-2' });
  assert.deepEqual(of(A, at(10, 30)), { task: ID, step: null }, "A's call after the resume: the task (the step it started last), no step");
  assert.deepEqual(of(B, at(9, 0)), { task: null, step: null });
  assert.deepEqual(of(B, at(10, 30)), { task: ID, step: 'S-2' });
  assert.deepEqual(of(B, at(11, 30)), { task: ID, step: null });
});

test('two steps resumed by B file its calls as a session that started both: the one resumed last', () => {
  const resumed = [
    `2026-12-13 08:00 S-1 started (opus, session ${A})`,
    `2026-12-13 08:05 S-3 started (opus, session ${A})`,
    `2026-12-13 10:00 S-1 resumed (session ${B})`,
    `2026-12-13 10:00 S-3 resumed (session ${B})`,
    '2026-12-13 11:00 S-3 finished: done',
  ];
  const started = [
    `2026-12-13 10:00 S-1 started (opus, session ${B})`,
    `2026-12-13 10:00 S-3 started (opus, session ${B})`,
    '2026-12-13 11:00 S-3 finished: done',
  ];
  const [r, s] = [joined(resumed), joined(started)];
  for (const t of [at(10, 30), at(11, 30)]) assert.deepEqual(r(B, t), s(B, t), new Date(t).toString());
  assert.deepEqual(r(B, at(10, 30)), { task: ID, step: 'S-3' });
  assert.deepEqual(r(B, at(11, 30)), { task: ID, step: 'S-1' });
});

test("k run's own resume line names the session running the step and changes nothing", () => {
  const lines = [
    `2026-12-13 08:00 S-2 started (opus, session ${A})`,
    '2026-12-13 08:30 S-2 waiting: a heavy job',
    `2026-12-13 09:00 S-2 resumed (session ${A})`,
    '2026-12-13 09:30 S-2 finished: done',
  ];
  const without = lines.filter((l) => !l.includes('resumed'));
  assert.deepEqual(stepsOf(ID, lines), stepsOf(ID, without));
});

test('a resumed line naming no session keeps the open interval', () => {
  const lines = [
    `2026-12-13 08:00 S-2 started (opus, session ${A})`,
    '2026-12-13 09:00 S-2 resumed: the owner answered',
    '2026-12-13 09:30 S-2 finished: done',
  ];
  assert.deepEqual(stepsOf(ID, lines), stepsOf(ID, lines.filter((l) => !l.includes('resumed'))));
});
