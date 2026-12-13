// k start on a task with steps running names the new session for each (gulnya/usage-improve-12-13 AC-1): one
// `S-n resumed (session <new>)` line per running step (its last started or resumed line with no finished, failed or
// escalated after it), none when none runs or the running line names the new session already, and the dry run says
// which lines it would write.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { start } from '../lib/handoff.mjs';
import { k, makeWorkspace } from './helpers.mjs';

const ID = 'weather/offline-forecast';
const A = 'aaaaaaaa-1111-2222-3333-444444444444';
const B = 'bbbbbbbb-1111-2222-3333-444444444444';
const NOW = new Date(2026, 11, 13, 10, 5);
const progressOf = (w) => join(realpathSync(w.weather), 'kirunak', 'tasks', 'offline-forecast', 'progress.md');
const read = (w) => readFileSync(progressOf(w), 'utf8');

async function withProgress(lines) {
  const w = await makeWorkspace();
  writeFileSync(progressOf(w), lines.map((l) => `${l}\n`).join(''));
  return w;
}

test('k start with one step running writes one resumed line naming the new session', async () => {
  const w = await withProgress([
    `2026-12-13 08:00 S-1 started (opus, session ${A})`,
    '2026-12-13 08:40 S-1 finished: done',
    `2026-12-13 08:41 S-2 started (opus, session ${A})`,
  ]);
  const before = read(w);
  const r = start({ ws: w.ws, id: ID, session: B, now: NOW });
  assert.deepEqual(r.resumed, ['S-2']);
  assert.equal(read(w), `${before}2026-12-13 10:05 S-2 resumed (session ${B})\n`);
});

test('k start with two steps running writes a line for each, in the order of the steps', async () => {
  const w = await withProgress([
    `2026-12-13 08:00 S-1 started (opus, session ${A})`,
    `2026-12-13 08:02 S-3 started (session ${A})`,
    '2026-12-13 08:10 S-3 started (agent, opus): a build',
    `2026-12-13 08:20 S-2 started (session ${A})`,
    '2026-12-13 08:30 S-2 escalated: climbs to fable after 2 failures on opus',
    `2026-12-13 08:31 S-4 started (session ${A})`,
    '2026-12-13 08:32 S-4 failed: a test',
    `2026-12-13 08:33 S-4 resumed (session ${A})`,
  ]);
  const before = read(w);
  const r = start({ ws: w.ws, id: ID, session: B, now: NOW });
  assert.deepEqual(r.resumed, ['S-1', 'S-3', 'S-4']);
  assert.equal(read(w), `${before}${['S-1', 'S-3', 'S-4'].map((s) => `2026-12-13 10:05 ${s} resumed (session ${B})\n`).join('')}`);
});

test('k start with no step running writes nothing', async () => {
  const w = await withProgress([
    `2026-12-13 08:00 S-1 started (opus, session ${A})`,
    '2026-12-13 08:40 S-1 finished: done',
    `2026-12-13 08:41 S-2 started (opus, session ${A})`,
    '2026-12-13 08:50 S-2 failed: a test',
  ]);
  const before = read(w);
  assert.deepEqual(start({ ws: w.ws, id: ID, session: B, now: NOW }).resumed, []);
  assert.equal(read(w), before);
});

test('k start again in the same session, or by the session that started the step, writes nothing more', async () => {
  const w = await withProgress([
    `2026-12-13 08:00 S-1 started (opus, session ${A})`,
    `2026-12-13 08:01 S-2 started (opus, session ${B})`,
    '2026-12-13 08:02 S-2 started (agent, opus): a build',
  ]);
  const before = read(w);
  assert.deepEqual(start({ ws: w.ws, id: ID, session: B, now: NOW }).resumed, ['S-1']);
  const once = read(w);
  assert.equal(once, `${before}2026-12-13 10:05 S-1 resumed (session ${B})\n`);
  assert.deepEqual(start({ ws: w.ws, id: ID, session: B, now: new Date(2026, 11, 13, 10, 9) }).resumed, []);
  assert.equal(read(w), once);
});

test("k start's dry run names the lines it would write and writes none", async () => {
  const w = await withProgress([
    `2026-12-13 08:00 S-1 started (opus, session ${A})`,
    `2026-12-13 08:01 S-2 started (opus, session ${A})`,
  ]);
  const before = read(w);
  const r = k(w.home, ['start', ID, '--session', B, '--dry-run']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `would record ${ID} as session ${B}'s task\nwould write S-1 resumed (session ${B})\nwould write S-2 resumed (session ${B})\n`);
  assert.equal(read(w), before);
  const run = k(w.home, ['start', ID, '--session', B]);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, `session ${B}: ${ID}\nS-1 resumed (session ${B})\nS-2 resumed (session ${B})\n`);
});
