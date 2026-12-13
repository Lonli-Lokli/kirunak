// replay.txt replays the headless k run sessions (entrypoint sdk-cli) at kirunak's own 183,000 window beside today's
// 500,000, and leaves the interactive sessions out of that line (gulnya/usage-improve-12-13 AC-7).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempDir } from './helpers.mjs';
import { stepsOf } from '../lib/usage/tasks.mjs';
import { replayWeek } from '../lib/usage/replay/replay.mjs';

const H1 = 'aaaaaaaa-0000-0000-0000-000000000001'; // headless, its context grows past 183k
const H2 = 'bbbbbbbb-0000-0000-0000-000000000002'; // headless, never near it
const I = 'cccccccc-0000-0000-0000-000000000003'; // interactive, past 183k too, left out of the line
const prices = { weights: () => ({ input: 1, write5m: 1.25, write1h: 2, cacheRead: 0.1, output: 5 }) };

// One call a minute from 10:01, the context growing by `step` from `first`, everything before it read from the cache.
const callsOf = (session, n, first, step) => Array.from({ length: n }, (_, i) => ({
  kind: 'call', session, proj: 'p', sub: null, model: 'claude-opus-5-5', ts: new Date(Date.UTC(2026, 11, 7, 10, 1 + i)).toISOString(),
  inp: 10, cw5: 0, cw1h: i ? step : first, cr: i ? first + step * (i - 1) : 0, out: 500,
}));

test('k usage: replay.txt replays the headless sessions at 183,000 beside today (gulnya/usage-improve-12-13 AC-7)', async () => {
  const dir = tempDir('kirunak-replay-headless-');
  const projects = join(dir, 'projects');
  mkdirSync(join(projects, 'p'), { recursive: true });
  for (const [id, entry] of [[H1, 'sdk-cli'], [H2, 'sdk-cli'], [I, 'cli']]) {
    writeFileSync(join(projects, 'p', `${id}.jsonl`), JSON.stringify({ type: 'user', entrypoint: entry, timestamp: '2026-12-07T10:00:00.000Z', message: { content: 'go' } }) + '\n');
  }
  const lines = new Set([
    `2026-12-07 10:00 S-1 started (session ${H1})`, '2026-12-07 12:00 S-1 finished',
    `2026-12-07 10:00 S-2 started (session ${H2})`, '2026-12-07 12:00 S-2 finished',
    `2026-12-07 10:00 S-3 started (session ${I})`, '2026-12-07 12:00 S-3 finished',
  ]);
  const tasks = new Map([['r/t', { id: 'r/t', lines, steps: stepsOf('r/t', lines, 'UTC') }]]);
  const rows = [...callsOf(H1, 50, 20000, 5000), ...callsOf(H2, 30, 10000, 2000), ...callsOf(I, 60, 20000, 5000)];
  const tsv = join(dir, 'replay.tsv');
  const txt = await replayWeek({ rows, tasks, from: '2026-12-06T15:00:00.000Z', to: '2026-12-13T15:00:00.000Z', projects, home: dir, prices, tsv });

  const table = readFileSync(tsv, 'utf8').trim().split('\n').map((l) => l.split('\t'));
  const col = Object.fromEntries(table[0].map((c, i) => [c, i]));
  const of = (scenario, session) => table.find((r) => r[col.scenario] === scenario && r[col.session] === session);
  const mine = table.filter((r) => r[col.scenario] === 'headless-183k');
  assert.deepEqual(mine.map((r) => r[col.session]).sort(), [H1, H2, 'TOTAL'].sort(), 'the headless sessions only, and their total');
  for (const r of mine) assert.equal(r[col.auto_compact_window], '183000');
  // Today none compacts; at 183,000 the one past it compacts once mid-step, the other is untouched.
  assert.equal(of('today', H1)[col.compactions], '0');
  assert.equal(of('headless-183k', H1)[col.compactions], '1');
  assert.ok(parseFloat(of('headless-183k', H1)[col.change_vs_today]) < 0, 'compacting at 167k reads less than carrying 265k');
  assert.equal(of('headless-183k', H2)[col.compactions], '0');
  assert.equal(of('headless-183k', H2)[col.change_vs_today], '0.00%');

  const today = Number(of('today', H1)[col.weight]) + Number(of('today', H2)[col.weight]);
  const at183 = Number(of('headless-183k', 'TOTAL')[col.weight]);
  assert.equal(at183, Number(of('headless-183k', H1)[col.weight]) + Number(of('headless-183k', H2)[col.weight]));
  const line = txt.split('\n').find((l) => l.startsWith('headless k run sessions'));
  assert.ok(line, `replay.txt has the headless line:\n${txt}`);
  assert.match(line, /\(sdk-cli\) 2, calls 80:/);
  assert.match(line, /today at 500,000 /);
  assert.match(line, /replayed at 183,000 /);
  assert.ok(line.includes(`difference ${((at183 / today - 1) * 100).toFixed(1)}%`), line);
});
