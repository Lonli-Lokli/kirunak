// k usage (gulnya/k-usage S-1): the limit week from the workspace's usage.weekStart, every file the weekly review
// reads written from invented transcripts (never this machine's), a transcript cut short or unreadable skipped and
// counted (E-1), and the review's own checks moved from gulnya's quality.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { k, makeWorkspace, tempDir } from './helpers.mjs';
import { loadWorkspace } from '../lib/workspace.mjs';
import { DEFAULT_USAGE, lastWeek, weekTo, windowOf, zoned } from '../lib/usage/week.mjs';
import { scanCalls } from '../lib/usage/calls.mjs';
import { findingsOf, isFix, rootsOf } from '../lib/usage/tasks.mjs';
import { summarise } from '../lib/usage/compactlog.mjs';
import { baselineLabel } from '../lib/usage/quality.mjs';

const LONDON = { day: 'sunday', time: '15:00', zone: 'Europe/London' };
const HOUR = 3_600_000;
const hours = ({ from, to }) => (Date.parse(to) - Date.parse(from)) / HOUR;

test('the limit week across the London clock change: Sunday 15:00 BST to Sunday 15:00 GMT, 169 hours', () => {
  const w = windowOf(LONDON, {}, Date.parse('2026-10-28T12:00:00Z'));
  assert.deepEqual(w, { from: '2026-10-18T14:00:00.000Z', to: '2026-10-25T15:00:00.000Z' });
  assert.equal(hours(w), 169);
  // --to alone is the week ending then; both given are taken as they are, in any ISO form.
  assert.deepEqual(windowOf(LONDON, { to: '2026-10-25T15:00:00Z' }), w);
  assert.deepEqual(windowOf(LONDON, { from: '2026-10-18T14:00:00Z', to: '2026-10-25T16:00:00+01:00' }), w);
  // The spring change takes an hour away.
  assert.equal(hours(windowOf(LONDON, { to: '2027-03-28T14:00:00Z' })), 167);
  assert.equal(zoned('2026-10-25', '01:30', 'Europe/London'), Date.parse('2026-10-25T00:30:00Z'), 'a time passed twice is the first');
});

test('the default week is the last one finished at now, its start the workspace\'s', () => {
  const now = Date.parse('2026-10-28T12:00:00Z');
  assert.deepEqual(windowOf(DEFAULT_USAGE.weekStart, {}, now), { from: '2026-10-18T00:00:00.000Z', to: '2026-10-25T00:00:00.000Z' });
  // At the reset itself the week that ends then is finished; a minute before, the week before is the last.
  assert.equal(lastWeek(LONDON, Date.parse('2026-10-25T15:00:00Z')).to, '2026-10-25T15:00:00.000Z');
  assert.equal(lastWeek(LONDON, Date.parse('2026-10-25T14:59:00Z')).to, '2026-10-18T14:00:00.000Z');
  assert.equal(weekTo({ day: 'monday', time: '09:30', zone: 'UTC' }, '2026-10-26T09:30:00Z'), '2026-10-19T09:30:00.000Z');
  // --from alone runs to the last week start.
  assert.deepEqual(windowOf(LONDON, { from: '2026-10-20T00:00:00Z' }, now), { from: '2026-10-20T00:00:00.000Z', to: '2026-10-25T15:00:00.000Z' });
  assert.throws(() => windowOf(LONDON, { from: 'last week' }), /--from must be an instant/);
  assert.throws(() => windowOf(LONDON, { from: '2026-10-25T15:00:00Z', to: '2026-10-25T15:00:00Z' }), /is not before/);
});

// A workspace module beside the fixture's own, with a usage block (or none) and bugs.limitsLog.
async function withUsage(t, usage, bugs) {
  const w = await makeWorkspace();
  const module = join(w.hub, 'kirunak', 'workspace-usage.mjs');
  writeFileSync(module, `export default {
  repos: [{ name: 'weather', root: '../../weather' }, { name: 'hub', root: '..' }],
  queue: './queue.md',
  plugins: ['./plugins/checklist.mjs'],
${usage === undefined ? '' : `  usage: ${JSON.stringify(usage)},\n`}${bugs === undefined ? '' : `  bugs: ${JSON.stringify(bugs)},\n`}};
`);
  writeFileSync(join(w.home, 'workspace'), `${module}\n`);
  return { ...w, module };
}

test('the workspace\'s usage block: kirunak\'s defaults, the limits log from bugs.limitsLog, a bad week start refused', async (t) => {
  const w = await withUsage(t);
  const ws = await loadWorkspace(join(w.home, 'workspace'));
  assert.deepEqual(ws.usage, {
    weekStart: { day: 'sunday', time: '00:00', zone: 'UTC' }, reviews: null, baseline: null,
    limitsLog: join(w.home, 'rate-limits.log'), stale: { minutes: 60, context: 150000 },
  });
  const w2 = await withUsage(t, { weekStart: { time: '15:00', zone: 'Europe/London' }, reviews: './reviews', stale: { minutes: 30 } }, { limitsLog: './limits.log' });
  const ws2 = await loadWorkspace(join(w2.home, 'workspace'));
  assert.deepEqual(ws2.usage.weekStart, LONDON);
  assert.deepEqual(ws2.usage.stale, { minutes: 30, context: 150000 });
  assert.equal(ws2.usage.reviews, join(w2.hub, 'kirunak', 'reviews'));
  assert.equal(ws2.usage.limitsLog, join(w2.hub, 'kirunak', 'limits.log'));
  const w3 = await withUsage(t, { limitsLog: '/x/own.log' }, { limitsLog: './limits.log' });
  // An absolute path is kept: Windows reads it on the module's drive.
  assert.equal((await loadWorkspace(join(w3.home, 'workspace'))).usage.limitsLog, resolve(dirname(w3.module), '/x/own.log'));
  const w4 = await withUsage(t, { weekStart: { day: 'Sun', zone: 'Mars/Olympus' } });
  await assert.rejects(loadWorkspace(join(w4.home, 'workspace')), (e) => /usage\.weekStart\.day must be one of/.test(e.message) && /usage\.weekStart\.zone/.test(e.message));
});

// Invented transcripts: a main session and its agent in the weather repo's project folder, one cut short, one whose
// first line is not JSON, one that is a folder, and (when this user cannot read past it) one nobody may read.
const call = (ts, id, model = 'claude-opus-5-5', extra = {}) => JSON.stringify({
  type: 'assistant', timestamp: ts, requestId: `r-${id}`, entrypoint: 'cli', ...extra,
  message: { id, model, role: 'assistant', content: [{ type: 'text', text: 'ok' }],
    usage: { input_tokens: 10, cache_creation_input_tokens: 2000, cache_read_input_tokens: 50000, output_tokens: 300, cache_creation: { ephemeral_5m_input_tokens: 2000, ephemeral_1h_input_tokens: 0 } } },
});
const user = (ts, text) => JSON.stringify({ type: 'user', timestamp: ts, entrypoint: 'cli', message: { role: 'user', content: text } });

function transcripts(root) {
  const config = tempDir('kirunak-claude-');
  // Claude Code names the folder after the session's cwd, a real path (/private/var/..., not /var/...).
  const proj = join(config, 'projects', `${realpathSync(root).replace(/[^a-zA-Z0-9]/g, '-')}-weather`);
  mkdirSync(proj, { recursive: true });
  const A = 'aaaaaaaa-0000-0000-0000-000000000001';
  writeFileSync(join(proj, `${A}.jsonl`), [
    user('2026-10-18T13:00:00.000Z', 'before the week'),
    call('2026-10-18T13:59:00.000Z', 'm0'), // an hour before 15:00 BST: outside
    user('2026-10-18T14:00:00.000Z', 'go'),
    call('2026-10-18T14:30:00.000Z', 'm1'),
    call('2026-10-18T14:30:00.000Z', 'm1'), // the same message again counts once
    call('2026-10-25T14:59:00.000Z', 'm2'),
    call('2026-10-25T15:00:00.000Z', 'm3'), // the next week
  ].join('\n') + '\n');
  mkdirSync(join(proj, A, 'subagents'), { recursive: true });
  writeFileSync(join(proj, A, 'subagents', 'agent-x1.jsonl'), [user('2026-10-20T10:00:00.000Z', 'find it'), call('2026-10-20T10:01:00.000Z', 's1', 'claude-sonnet-5')].join('\n') + '\n');
  writeFileSync(join(proj, A, 'subagents', 'agent-x1.meta.json'), JSON.stringify({ agentType: 'scout', description: 'find the code' }));
  // Cut short: its last line stops mid-object, as a transcript does while it is written or after a crash.
  writeFileSync(join(proj, 'bbbbbbbb-0000-0000-0000-000000000002.jsonl'), `${user('2026-10-21T09:00:00.000Z', 'x')}\n${call('2026-10-21T09:01:00.000Z', 'c1')}\n{"type":"assistant","timestamp":"2026-10-21T09:02`);
  writeFileSync(join(proj, 'cccccccc-0000-0000-0000-000000000003.jsonl'), `not json at all\n${call('2026-10-22T09:01:00.000Z', 'u1')}\n`);
  mkdirSync(join(proj, 'dddddddd-0000-0000-0000-000000000004.jsonl'));
  let refused = 0;
  // Windows reads a file whatever its mode, so there it has none nobody may read.
  if (process.platform !== 'win32' && process.getuid?.() !== 0) {
    const f = join(proj, 'eeeeeeee-0000-0000-0000-000000000005.jsonl');
    writeFileSync(f, `${call('2026-10-22T10:00:00.000Z', 'u2')}\n`);
    chmodSync(f, 0o000);
    refused = 1;
  }
  return { config, projects: join(config, 'projects'), proj, refused };
}

test('a transcript cut short or unreadable is skipped whole and counted, never a failure (E-1)', async (t) => {
  const w = await makeWorkspace();
  const fx = transcripts(w.root);
  const { lines, skipped } = await scanCalls(fx.projects, Date.parse('2026-10-18T14:00:00Z'), { prefixes: [`${realpathSync(w.root).replace(/[^a-zA-Z0-9]/g, '-')}-`] });
  assert.equal(skipped.cut, 1);
  assert.equal(skipped.unreadable, 2 + fx.refused);
  assert.equal(skipped.files.size, 3 + fx.refused);
  const rows = lines.map((l) => JSON.parse(l));
  // Since the week's start, the next week's too (k usage keeps [from, to) of them); the repeated message once.
  // A session's first prompt is a row of its own (gulnya/usage-improve-11-29 AC-5), left out here.
  assert.deepEqual(rows.filter((r) => r.kind !== 'prompt').map((r) => r.ts).sort(), ['2026-10-18T14:30:00.000Z', '2026-10-20T10:01:00.000Z', '2026-10-25T14:59:00.000Z', '2026-10-25T15:00:00.000Z']);
  assert.ok(rows.every((r) => r.proj === 'weather'));
  assert.deepEqual(rows.filter((r) => r.sub).map((r) => [r.agentType, r.desc, r.model]), [['scout', 'find the code', 'claude-sonnet-5']]);
});

test('k usage --to: the London week from the workspace, every file written, the summary and the tasks printed and kept', async (t) => {
  const w = await withUsage(t, { weekStart: LONDON, reviews: './usage-reviews' });
  const fx = transcripts(w.root);
  const r = k(w.home, ['usage', '--to', '2026-10-25T15:00:00Z'], { CLAUDE_CONFIG_DIR: fx.config });
  assert.equal(r.status, 0, r.stderr);
  const out = join(w.home, 'usage', '2026-10-25');
  for (const f of ['calls.jsonl', 'report.txt', 'ttl.txt', 'carry.txt', 'writes.txt', 'escalations.txt', 'quality.txt', 'quality.tsv', 'compact.txt', 'replay.txt', 'fable.txt', 'summary.txt', 'tasks.txt', 'tasks.tsv']) {
    assert.ok(existsSync(join(out, f)), `${f} written`);
  }
  const calls = readFileSync(join(out, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(calls.filter((c) => c.kind !== 'prompt').map((c) => c.ts).sort(), ['2026-10-18T14:30:00.000Z', '2026-10-20T10:01:00.000Z', '2026-10-25T14:59:00.000Z']);
  const summary = readFileSync(join(out, 'summary.txt'), 'utf8');
  // then each task's weight (AC-2), then the reviews' folder the usage-review skill reads (AC-6)
  assert.equal(r.stdout, `${summary}\n${readFileSync(join(out, 'tasks.txt'), 'utf8')}\nreviews: ${join(dirname(w.module), 'usage-reviews')}\n`);
  assert.match(readFileSync(join(out, 'ttl.txt'), 'utf8'), /\nthe week: 1h vs 5m for everything: -?\d+\.\d%\n$/);
  const lines = summary.trim().split('\n');
  assert.equal(lines[0], `limit week 2026-10-18T14:00:00.000Z .. 2026-10-25T15:00:00.000Z  →  ${out}`);
  assert.match(lines[1], /^calls 3 \(main 2, agents 1\), weight \d+M Opus-input tokens$/);
  assert.match(lines[2], /^cache read : output \d+:1, avg context per call main 52k, agents 52k$/);
  assert.equal(lines[3], `transcripts skipped: ${3 + fx.refused} (cut short 1, unreadable ${2 + fx.refused})`);
  assert.match(lines[4], /^weekly limit: no .*rate-limits\.log yet \(the statusline writes it\)$/);
  assert.ok(lines.some((l) => /^main actual /.test(l)), 'ttl\'s actual lines');
  assert.ok(lines.some((l) => /^escalations: /.test(l)) && lines.some((l) => /^kirunak: /.test(l)) && lines.some((l) => /^compact\.log: /.test(l)));
  // fable.txt's count line (gulnya/usage-improve-11-22 AC-13): the week's fixtures run no Fable step or agent.
  assert.ok(lines.includes('fable: 0 steps (weight 0.0M), 0 agents (weight 0.0M); design 0, review 0, escalation 0; designs redone 0 (fable.txt)'), summary);
  assert.match(readFileSync(join(out, 'report.txt'), 'utf8'), /^== days covered 2026-10-18 2026-10-20 2026-10-25\n/);
  assert.match(readFileSync(join(out, 'report.txt'), 'utf8'), /\nsub claude-sonnet-5\t[\d.]+%\t1 calls\n/);
});

test('k usage names the workspace\'s heavy-job report for the week before the reviews\' folder; a bad one is refused at load', async (t) => {
  const w = await withUsage(t, { weekStart: LONDON, heavyReport: 'node ~/tools/jobs.mjs --from <from> --to <to>' });
  const fx = transcripts(w.root);
  const r = k(w.home, ['usage', '--to', '2026-10-25T15:00:00Z'], { CLAUDE_CONFIG_DIR: fx.config });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\n\nheavy jobs: node ~\/tools\/jobs\.mjs --from 2026-10-18T14:00:00\.000Z --to 2026-10-25T15:00:00\.000Z\nreviews: none named .*\n$/);
  const bad = await withUsage(t, { heavyReport: 42 });
  await assert.rejects(loadWorkspace(join(bad.home, 'workspace')), /usage\.heavyReport must be a command/);
});

test('k usage over a limits log that flaps between sessions counts each point of the week once (gulnya/limits-log-flaps AC-3, AC-4)', async (t) => {
  const w = await withUsage(t, { weekStart: LONDON, limitsLog: './rate-limits.log' });
  const fx = transcripts(w.root);
  // A busy session's readings and an idle one's behind it, before the fix (four columns), then the tracker's with the
  // windows' resets (E-3); the agent's call at 2026-10-20T10:01 lies between the sixth line and the seventh.
  const W = '2026-10-25T15:00:00Z';
  writeFileSync(join(w.hub, 'kirunak', 'rate-limits.log'), [
    '2026-10-18T13:00:00Z\t5\t1\tbusy', // before the week
    '2026-10-18T15:00:00Z\t10\t1\tbusy',
    '2026-10-19T00:00:00Z\t12\t2\tbusy',
    '2026-10-19T00:00:10Z\t10\t-1\tidle',
    '2026-10-19T00:00:20Z\t12\t2\tbusy',
    '2026-10-19T00:00:30Z\t10\t-1\tidle',
    '2026-10-19T00:00:40Z\t13\t3\tbusy',
    `2026-10-20T12:00:00Z\t20\t1\tbusy\t${W}\t2026-10-20T15:00:00Z`,
    `2026-10-21T00:00:00Z\t25\t5\tbusy\t${W}\t2026-10-21T04:00:00Z`,
  ].join('\n') + '\n');
  const r = k(w.home, ['usage', '--to', '2026-10-25T15:00:00Z'], { CLAUDE_CONFIG_DIR: fx.config });
  assert.equal(r.status, 0, r.stderr);
  // 2 up to 12, 1 more to 13 and 5 to 25; the flaps back up to 12 count nothing, nor does the rise across the call.
  // The three gaps of over 6 hours are named, the one with the call in it saying so (gulnya/usage-improve-11-29 E-2).
  assert.equal(r.stdout.split('\n')[4], 'weekly limit: peaked at 25%; gaps in the log: no reading for 9 h after 2026-10-18 15:00, 36 h after 2026-10-19 00:00 (local calls in it), 12 h after 2026-10-20 12:00; 8 points rose with no local call (claude.ai, cloud, another machine)');
});

test('k usage over a range that holds a week reset counts the new week\'s rises from its own start (gulnya/limits-log-flaps AC-3, review-1 finding 2)', async (t) => {
  const w = await withUsage(t, { weekStart: LONDON, limitsLog: './rate-limits.log' });
  const fx = transcripts(w.root);
  const W1 = '2026-10-21T15:00:00Z', W2 = '2026-10-28T15:00:00Z';
  writeFileSync(join(w.hub, 'kirunak', 'rate-limits.log'), [
    // the tracker's lines, the week's reset moving on at 2026-10-21T15:00
    `2026-10-21T12:00:00Z\t80\t1\tbusy\t${W1}\t-`,
    `2026-10-21T13:00:00Z\t90\t2\tbusy\t${W1}\t-`,
    `2026-10-21T16:00:00Z\t2\t1\tbusy\t${W2}\t-`,
    `2026-10-21T18:00:00Z\t7\t3\tbusy\t${W2}\t-`,
    // the tracker's lines with no reset known: a fall by more than half is the new week
    '2026-10-23T00:00:00Z\t50\t1\tbusy\t-\t-',
    '2026-10-23T01:00:00Z\t60\t2\tbusy\t-\t-',
    '2026-10-24T00:00:00Z\t3\t1\tbusy\t-\t-',
    '2026-10-24T01:00:00Z\t8\t2\tbusy\t-\t-',
    // lines from before the reset columns, an idle session's last week's 94 among the new week's: no new week there
    '2026-10-25T00:00:00Z\t94\t1\tidle',
    '2026-10-25T00:00:10Z\t1\t1\tbusy',
    '2026-10-25T00:00:20Z\t94\t1\tidle',
    '2026-10-25T00:00:30Z\t2\t1\tbusy',
  ].join('\n') + '\n');
  const line = (from, to) => {
    const r = k(w.home, ['usage', '--from', from, '--to', to, '--out', join(w.root, `out-${from.slice(0, 10)}`)], { CLAUDE_CONFIG_DIR: fx.config });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.split('\n')[4];
  };
  // 10 to 90, then 5 in the new week from its 2; with no reset, 10 to 60, then 5 from 3, the 23 hours with no line
  // between named (gulnya/usage-improve-11-29 E-2)
  assert.equal(line('2026-10-21T00:00:00Z', '2026-10-22T00:00:00Z'), 'weekly limit: peaked at 90%; 15 points rose with no local call (claude.ai, cloud, another machine)');
  assert.equal(line('2026-10-22T00:00:00Z', '2026-10-25T00:00:00Z'), 'weekly limit: peaked at 60%; gaps in the log: no reading for 23 h after 2026-10-23 01:00; 15 points rose with no local call (claude.ai, cloud, another machine)');
  assert.equal(line('2026-10-25T00:00:00Z', '2026-10-25T01:00:00Z'), 'weekly limit: peaked at 94%; 0 points rose with no local call (claude.ai, cloud, another machine)');
});

test('k usage names a mid-week reset of the allowance, a fall by more than half with the same week reset, and each climb (gulnya/usage-limit-hides-midweek-reset)', async (t) => {
  const w = await withUsage(t, { weekStart: LONDON, limitsLog: './rate-limits.log' });
  const fx = transcripts(w.root);
  // 97% by the evening, 22 hours with no line while the agent's call at 2026-10-20T10:01 ran (the tracker refused the
  // readings until review-1 finding 1), then 41% with the same reset, and a climb to 99% (seen 2026-11-25..29: the line
  // read "peaked at 99%").
  const W = '2026-10-25T15:00:00Z';
  const log = (rows) => writeFileSync(join(w.hub, 'kirunak', 'rate-limits.log'), rows.map(([at, wk]) => `${at}\t${wk}\t-1\tbusy\t${W}\t-`).join('\n') + '\n');
  const line = () => {
    const r = k(w.home, ['usage', '--to', W], { CLAUDE_CONFIG_DIR: fx.config });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.split('\n')[4];
  };
  log([['2026-10-18T15:00:00Z', 5], ['2026-10-19T22:15:00Z', 97], ['2026-10-20T20:15:00Z', 41], ['2026-10-24T15:00:00Z', 97], ['2026-10-25T08:00:00Z', 99]]);
  // 5 to 97, then 41 to 97 and 2 more, no call between; the allowance 97 + 99 points, since the 41 were used after the
  // reset (review-1 finding 2). Each gap of over 6 hours is named after the allowance, as a gap in the log, never the
  // reset's cause; the 22 hours with the call in them say so (gulnya/usage-improve-11-29 E-2).
  assert.equal(line(), 'weekly limit: 97% by 2026-10-19 22:15, reset mid-week, then 99%; about 2.0 weeks of the allowance; gaps in the log: no reading for 31 h after 2026-10-18 15:00, 22 h after 2026-10-19 22:15 (local calls in it), 91 h after 2026-10-20 20:15, 17 h after 2026-10-24 15:00; 150 points rose with no local call (claude.ai, cloud, another machine)');
  // a gap with no call in it is named too, without saying so; one of 6 hours or less is not
  log([['2026-10-18T15:00:00Z', 5], ['2026-10-20T11:00:00Z', 60], ['2026-10-20T20:00:00Z', 20], ['2026-10-21T00:00:00Z', 30]]);
  assert.equal(line(), 'weekly limit: 60% by 2026-10-20 11:00, reset mid-week, then 30%; about 0.9 weeks of the allowance; gaps in the log: no reading for 44 h after 2026-10-18 15:00 (local calls in it), 9 h after 2026-10-20 11:00; 10 points rose with no local call (claude.ai, cloud, another machine)');
  // a fall by half or less is a session's late reading, no reset; with none the line is as before (5 to 80, then 80 to 90),
  // its gaps named
  log([['2026-10-18T15:00:00Z', 5], ['2026-10-19T22:15:00Z', 80], ['2026-10-20T20:15:00Z', 40], ['2026-10-24T15:00:00Z', 90]]);
  assert.equal(line(), 'weekly limit: peaked at 90%; gaps in the log: no reading for 31 h after 2026-10-18 15:00, 22 h after 2026-10-19 22:15 (local calls in it), 91 h after 2026-10-20 20:15; 85 points rose with no local call (claude.ai, cloud, another machine)');
});

test('k usage names every gap of over 6 hours in the limits log, with or without a fall, near it or not, and says which had local calls (gulnya/usage-improve-11-29 E-2)', async (t) => {
  const w = await withUsage(t, { weekStart: LONDON, limitsLog: './rate-limits.log' });
  const fx = transcripts(w.root);
  // the week's local calls: 2026-10-18T14:30 (before the logs below), 2026-10-20T10:01 (the agent's), 2026-10-25T14:59
  const W = '2026-10-25T15:00:00Z';
  const log = (rows) => writeFileSync(join(w.hub, 'kirunak', 'rate-limits.log'), rows.map(([at, wk]) => `${at}\t${wk}\t-1\tbusy\t${W}\t-`).join('\n') + '\n');
  const line = () => {
    const r = k(w.home, ['usage', '--to', W], { CLAUDE_CONFIG_DIR: fx.config });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.split('\n')[4];
  };
  await t.test('a week with no fall names a 9-hour gap with no local call in it, as a gap only', () => {
    log([['2026-10-21T00:00:00Z', 10], ['2026-10-21T09:00:00Z', 20], ['2026-10-21T10:00:00Z', 25]]);
    assert.equal(line(), 'weekly limit: peaked at 25%; gaps in the log: no reading for 9 h after 2026-10-21 00:00; 15 points rose with no local call (claude.ai, cloud, another machine)');
  });
  await t.test('a 9-hour gap with the agent\'s call at 10:01 in it says so', () => {
    log([['2026-10-20T02:00:00Z', 10], ['2026-10-20T11:00:00Z', 20]]);
    assert.equal(line(), 'weekly limit: peaked at 20%; gaps in the log: no reading for 9 h after 2026-10-20 02:00 (local calls in it); 0 points rose with no local call (claude.ai, cloud, another machine)');
  });
  await t.test('a week with a fall names a 10-hour gap a day before it, apart from the reset', () => {
    log([['2026-10-18T15:00:00Z', 5], ['2026-10-19T01:00:00Z', 50], ['2026-10-19T02:00:00Z', 60], ['2026-10-19T03:00:00Z', 70], ['2026-10-19T04:00:00Z', 20], ['2026-10-19T05:00:00Z', 30]]);
    assert.equal(line(), 'weekly limit: 70% by 2026-10-19 03:00, reset mid-week, then 30%; about 1.0 weeks of the allowance; gaps in the log: no reading for 10 h after 2026-10-18 15:00; 75 points rose with no local call (claude.ai, cloud, another machine)');
  });
  await t.test('a week with no gap over 6 hours (6 exactly is not one) and no fall prints as before', () => {
    log([['2026-10-21T00:00:00Z', 10], ['2026-10-21T05:00:00Z', 20], ['2026-10-21T11:00:00Z', 30]]);
    assert.equal(line(), 'weekly limit: peaked at 30%; 20 points rose with no local call (claude.ai, cloud, another machine)');
  });
});

test('k usage: the default week, --out, and a window that is not one refused', async (t) => {
  const w = await withUsage(t, { weekStart: LONDON });
  const fx = transcripts(w.root);
  const out = join(w.root, 'review');
  const r = k(w.home, ['usage', '--out', out], { CLAUDE_CONFIG_DIR: fx.config });
  assert.equal(r.status, 0, r.stderr);
  const last = lastWeek(LONDON);
  assert.equal(r.stdout.split('\n')[0], `limit week ${last.from} .. ${last.to}  →  ${out}`);
  assert.ok(existsSync(join(out, 'summary.txt')));
  // A week with no calls at all is still a review (weekly.mjs's ttl.mjs failed on a week without agents).
  const empty = k(w.home, ['usage', '--to', '2026-10-11T14:00:00Z', '--out', join(w.root, 'empty')], { CLAUDE_CONFIG_DIR: fx.config });
  assert.equal(empty.status, 0, empty.stderr);
  assert.match(empty.stdout, /\ncalls 0 \(main 0, agents 0\)/);
  const bad = k(w.home, ['usage', '--from', 'yesterday'], { CLAUDE_CONFIG_DIR: fx.config });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--from must be an instant/);
});

// Moved from gulnya's kirunak/tools/usage/quality.test.mjs.
test('findings: a task review\'s verdicts and Findings bullets, a Fable review\'s B, S and N', () => {
  const text = ['| id | verdict | evidence |', '| AC-1 | met | x |', '| AC-2 | not met | y |', '| E-3 | needs owner | z |',
    '## Findings', '- AC-2: one', '- E-3: two', '## Notes for later', '- not a finding',
    '## Blocker', '**B-1.** a', '### S-2 should fix', '**N-3.** a note', 'see **B-1.** inside a line'].join('\n');
  assert.deepEqual(findingsOf(text), { notMet: 1, needsOwner: 1, findings: 2, B: 1, S: 1, N: 1 });
});

test('a fix commit names the task and changes more than its records', () => {
  const t = { id: 'gulnya/kit-wanted', slug: 'kit-wanted', root: 'gulnya' };
  const c = (subject, files, root = 'gulnya') => ({ subject, files, root });
  assert.equal(isFix(t, c('music: the drone (kit-wanted S-18)', ['music/a.kt'])), true);
  assert.equal(isFix(t, c('music: the drone (kit-wanted S-18)', ['music/a.kt'], 'katyafm')), false);
  assert.equal(isFix(t, c('tools: x (gulnya/kit-wanted S-2)', ['tools/x.mjs'], 'kirunak')), true);
  assert.equal(isFix(t, c('kirunak: gulnya/kit-wanted S-3 done', ['kirunak/tasks/kit-wanted/progress.md', 'kirunak/queue.md'])), false);
  assert.equal(isFix(t, c('x (gulnya/kit-wanted-two S-1)', ['x'])), false);
  assert.equal(isFix(t, c('Merge gulnya/kit-wanted', [])), false);
});

test('compact.log: lets through per why, blocks, agents, the user\'s window, held spells and missed boundaries', () => {
  const m = (min) => new Date(Date.UTC(2026, 9, 26, 10, min)).toISOString(), at = (min) => Date.parse(m(min));
  // The handover's repos: one checkout, gulnya, and its worktrees beside it (gulnya-themes).
  const roots = rootsOf({ repos: [{ name: 'gulnya', root: '/home/me/src/gulnya' }], compact: { alsoIn: [] } });
  const repo = '/home/me/src/gulnya-themes', A = 'aaaaaaaa-0000-0000-0000-000000000000';
  assert.equal(roots.inRoots(repo), true);
  assert.equal(roots.inRoots('/private/tmp/x'), false);
  const lines = [
    { ts: m(1), session: A, cwd: repo, decision: 'block', row: 'R4.8', why: 'running' },
    { ts: m(2), session: A, cwd: repo, decision: 'allow', row: 'R4.5', why: 'agent past threshold' },
    { ts: m(3), session: A, cwd: repo, decision: 'block', row: 'R4.8', why: 'running' },
    { ts: m(20), session: A, cwd: repo, decision: 'allow', row: 'R4.9', why: 'boundary' },
    { ts: m(21), event: 'SessionStart', session: A, source: 'compact', put: true, why: 'boundary' },
    { ts: m(22), session: 'b', cwd: '/private/tmp/x', decision: 'allow', row: 'R4.3a', why: "user's window" },
  ];
  // S-1 finishes at minute 5 and S-2 starts at 10: nothing let through in between, so one boundary missed.
  const steps = [{ start: at(0), end: at(6), finished: at(5) }, { start: at(10), end: at(31), finished: at(30) }];
  const out = summarise(lines, (s) => (s === A ? steps : []), roots.inRoots).join('\n');
  assert.match(out, /fires 5: let through 3 \(.*boundary 1.*\); blocked 2 \(running 2\)/);
  assert.match(out, /put down to an agent 1 in 1 sessions/);
  assert.match(out, /user's window 1, inside the handover's repos 0 \(expected 0\); outside the repos 1 fires, blocked 0/);
  assert.match(out, /1 spells in 1 sessions, 2 blocks; ended by boundary 1; boundaries inside them 1, with no compaction before the next step started 1/);
  assert.match(out, /SessionStart compact: put back 1 of 1 \(boundary 1;/);
});

test('the baseline\'s week is read from its header: the Monday on or after its first instant', () => {
  assert.equal(baselineLabel('# generated by weekly.mjs 2026-10-18T14:00:00.000Z 2026-10-25T15:00:00.000Z (x)\ntask\tn\n'), 'week of 2026-10-19');
  assert.equal(baselineLabel('# generated by k usage --from 2026-10-26T00:00:00.000Z --to 2026-11-02T00:00:00.000Z\n'), 'week of 2026-10-26');
  assert.equal(baselineLabel('task\tn\n'), 'baseline');
});

test('a message over several lines counts its largest output once, with that line\'s thinking (gulnya/usage-first-line-output)', async () => {
  const config = tempDir('kirunak-claude-');
  const proj = join(config, 'projects', 'p-weather');
  mkdirSync(proj, { recursive: true });
  // Claude Code writes one line per content block, each with a usage; a first line's output can be partial.
  const block = (ts, id, out, think, inp = 10) => JSON.stringify({
    type: 'assistant', timestamp: ts, requestId: `r-${id}`,
    message: { id, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: 'ok' }],
      usage: { input_tokens: inp, cache_read_input_tokens: 50000, cache_creation_input_tokens: 0, output_tokens: out, output_tokens_details: { thinking_tokens: think } } },
  });
  writeFileSync(join(proj, 'aaaaaaaa-0000-0000-0000-000000000001.jsonl'), [
    block('2026-10-20T10:00:00.000Z', 'm1', 3, 0),
    block('2026-10-20T10:00:01.000Z', 'm1', 3, 0, 99),
    block('2026-10-20T10:00:02.000Z', 'm1', 412, 200, 99),
    block('2026-10-20T11:00:00.000Z', 'm2', 50, 7), // one line: unchanged
    block('2026-10-20T12:00:00.000Z', 'm3', 3, 1), // out of order: the largest is not last
    block('2026-10-20T12:00:01.000Z', 'm3', 90, 40),
    block('2026-10-20T12:00:02.000Z', 'm3', 3, 1),
    block('2026-10-17T12:00:00.000Z', 'm0', 3, 0), // first line before since: the message is not this window's
    block('2026-10-20T12:00:00.000Z', 'm0', 500, 0),
  ].join('\n') + '\n');
  const { lines } = await scanCalls(join(config, 'projects'), Date.parse('2026-10-18T14:00:00Z'));
  const rows = lines.map((l) => JSON.parse(l));
  assert.deepEqual(rows.map((r) => [r.ts, r.out, r.think, r.inp]), [
    ['2026-10-20T10:00:00.000Z', 412, 200, 10],
    ['2026-10-20T11:00:00.000Z', 50, 7, 10],
    ['2026-10-20T12:00:00.000Z', 90, 40, 10],
  ]);
});

// AC-10 (gulnya/usage-improve-12-13): compact.txt places a fire's cwd as the compact hook does. A worktree counts as
// its main checkout's repo wherever it lies, a Quad Damage review tree under $KIRUNAK_HOME/bugs included; one gone
// (removed after its review) is still known by that path; a folder in no repo stays outside.
test("compact.log: a worktree of a handover repo, a bug's review tree outside the repos' folder included, is inside (AC-10)", () => {
  const src = tempDir('kirunak-src-'), home = tempDir('kirunak-home-'), main = join(src, 'weather');
  const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, stdio: 'pipe' });
  mkdirSync(main);
  git(main, 'init', '-q');
  writeFileSync(join(main, 'a.txt'), 'a\n');
  git(main, 'add', 'a.txt');
  git(main, 'commit', '-q', '-m', 'a');
  const tree = join(home, 'bugs', 'weather', 'tiles-miss', 'review-1', 'tree');
  mkdirSync(dirname(tree), { recursive: true });
  git(main, 'worktree', 'add', '-q', '--detach', tree);
  mkdirSync(join(tree, 'lib'));
  const roots = rootsOf({ repos: [{ name: 'weather', root: main }], compact: { alsoIn: [] } });
  assert.equal(roots.inRoots(tree), true, 'the review tree is weather\'s worktree');
  assert.equal(roots.inRoots(join(tree, 'lib')), true, 'and so is a folder in it');
  const plain = join(home, 'notes');
  mkdirSync(plain);
  assert.equal(roots.inRoots(plain), false, 'a folder in no repo stays outside');
  const other = join(tempDir('kirunak-other-'), 'elsewhere');
  mkdirSync(other);
  git(other, 'init', '-q');
  assert.equal(roots.inRoots(other), false, 'a repo the workspace does not hand over stays outside');
  const fire = (cwd) => ({ ts: '2026-12-10T10:00:00.000Z', session: 's', cwd, decision: 'allow', row: 'R4.3a', why: "user's window" });
  const out = summarise([fire(tree), fire(tree), fire(plain)], () => [], roots.inRoots).join('\n');
  assert.match(out, /user's window 3, inside the handover's repos 2 \(expected 0\); outside the repos 1 fires/);
  // The review removes its tree when done: the path alone still names the repo.
  git(main, 'worktree', 'remove', '--force', tree);
  assert.equal(existsSync(tree), false);
  assert.equal(roots.inRoots(tree), true, 'a gone review tree is still weather\'s');
  assert.equal(roots.inRoots(join(home, 'bugs', 'nowhere', 'x', 'review-1', 'tree')), false, 'a repo not in the workspace is not');
});
