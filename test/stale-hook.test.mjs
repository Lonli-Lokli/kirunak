// The stale-session hook and the rate-limit line (gulnya/k-usage S-3: AC-3, AC-4, D-4, D-5, D-8): the hook speaks once,
// past both the gap and the context, naming `k handoff <id>` with a task and "start fresh" without; it never blocks and
// lets every prompt it cannot read through silent; k install wires it once on UserPromptSubmit; the status line's
// tracker appends the limits log's line on a change only, and only forward within a window (gulnya/limits-log-flaps)
// but for a fall by more than half, a reset of the allowance (gulnya/usage-limit-hides-midweek-reset);
// Quad Damage still finds its log under bugs.limitsLog.
// Fixtures only, never this machine's transcripts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { advice, lastCall, reply } from '../hooks/kirunak-stale.mjs';
import { limitsOf, track } from '../hooks/statusline-track.mjs';
import { install, OWN_ESCALATE, OWN_STALE } from '../lib/install.mjs';
import { logLimits } from '../lib/limits.mjs';
import { loadWorkspace } from '../lib/workspace.mjs';
import { KIRUNAK, makeWorkspace, tempDir } from './helpers.mjs';

const SID = '7a1b2c3d-4e5f-4a6b-8c9d-0e1f2a3b4c5d';
const NOW = Date.parse('2026-11-03T15:00:00Z');
const MIN = 60_000;
const tmp = () => tempDir('kirunak-stale-');

// An invented transcript: a user line, an assistant call `ago` minutes before NOW holding `context` tokens, and a
// synthetic call after it, which never counts.
function transcript(dir, { ago, context, now = NOW }) {
  const at = (m) => new Date(now - m * MIN).toISOString();
  const call = (m, model, ctx) => JSON.stringify({
    type: 'assistant', timestamp: at(m),
    message: { model, usage: { input_tokens: 10, cache_creation_input_tokens: 990, cache_read_input_tokens: ctx - 1000, output_tokens: 50 } },
  });
  const file = join(dir, `${SID}.jsonl`);
  writeFileSync(file, [
    JSON.stringify({ type: 'user', timestamp: at(ago + 1), message: { content: 'go on' } }),
    call(ago, 'claude-opus-5-5', context),
    call(ago - 1, '<synthetic>', 5),
  ].join('\n') + '\n');
  return file;
}

// A KIRUNAK_HOME with the session's file (its task, when given) and config.json's usage block (when given).
function kHome({ task = null, stale = null } = {}) {
  const home = tmp();
  if (task) {
    mkdirSync(join(home, 'sessions'));
    writeFileSync(join(home, 'sessions', `${SID}.json`), JSON.stringify({ task, since: '2026-11-03T09:00:00Z' }));
  }
  if (stale) {
    mkdirSync(join(home, 'escalate'));
    writeFileSync(join(home, 'escalate', 'config.json'), JSON.stringify({ usage: { stale, limitsLog: null } }));
  }
  return home;
}

const run = (home, input) => spawnSync(process.execPath, [join(KIRUNAK, 'hooks', 'kirunak-stale.mjs')],
  { input, encoding: 'utf8', env: { ...process.env, KIRUNAK_HOME: home } });

test('the stale-session hook: silent under the gap, silent under the context, one line past both', () => {
  const dir = tmp(), home = kHome();
  const ask = (ago, context) => reply({ session_id: SID, transcript_path: transcript(dir, { ago, context }) }, home, NOW);
  assert.equal(ask(59, 400_000), null, 'under the gap');
  assert.equal(ask(60, 400_000), null, 'at the gap');
  assert.equal(ask(180, 150_000), null, 'at the context');
  assert.equal(ask(180, 90_000), null, 'under the context');
  const r = ask(61, 150_001);
  assert.equal(r.systemMessage.split('\n').length, 1, 'one line');
  assert.match(r.systemMessage, /idle 61 minutes and holds 150k tokens/);
  assert.equal(r.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
  assert.match(ask(185, 300_000).systemMessage, /idle 3 hours and holds 300k tokens/);
  assert.equal(lastCall(transcript(dir, { ago: 10, context: 200_000 })).context, 200_000, 'the synthetic call after it is skipped');
});

test('the workspace\'s usage.stale, from config.json, sets both thresholds', () => {
  const dir = tmp(), home = kHome({ stale: { minutes: 30, context: 50_000 } });
  const ask = (ago, context) => reply({ session_id: SID, transcript_path: transcript(dir, { ago, context }) }, home, NOW);
  assert.ok(ask(31, 50_001));
  assert.equal(ask(29, 400_000), null);
  assert.equal(ask(31, 50_000), null);
});

test('with a task it names `k handoff <id>`, without one it says to start fresh', () => {
  const dir = tmp();
  const input = { session_id: SID, transcript_path: transcript(dir, { ago: 120, context: 250_000 }) };
  const withTask = reply(input, kHome({ task: 'weather/offline-forecast' }), NOW);
  assert.match(withTask.systemMessage, /`k handoff weather\/offline-forecast`/);
  assert.match(withTask.hookSpecificOutput.additionalContext, /k handoff weather\/offline-forecast/);
  const without = reply(input, kHome(), NOW);
  assert.match(without.systemMessage, /Start fresh/);
  assert.doesNotMatch(JSON.stringify(without), /k handoff/);
  assert.equal(advice({ at: NOW - 120 * MIN, context: 250_000 }, { now: NOW, task: null }).systemMessage, without.systemMessage);
});

test('a missing, empty or garbled transcript lets the prompt through silent, exit 0; no reply ever carries a decision', () => {
  const dir = tmp(), home = kHome({ task: 'weather/offline-forecast' });
  const empty = join(dir, 'empty.jsonl'), garbled = join(dir, 'garbled.jsonl'), noTime = join(dir, 'no-time.jsonl');
  writeFileSync(empty, '');
  writeFileSync(garbled, '{"type":"assistant","message":{"usage":\n\0\0 not json "usage" at all\n[1,2,"usage"]\n');
  writeFileSync(noTime, JSON.stringify({ type: 'assistant', timestamp: 'yesterday', message: { model: 'x', usage: { input_tokens: 900000 } } }) + '\n');
  for (const stdin of [
    JSON.stringify({ session_id: SID, transcript_path: join(dir, 'missing.jsonl') }),
    JSON.stringify({ session_id: SID, transcript_path: empty }),
    JSON.stringify({ session_id: SID, transcript_path: garbled }),
    JSON.stringify({ session_id: SID, transcript_path: noTime }),
    JSON.stringify({ session_id: SID, transcript_path: dir }),
    JSON.stringify({ session_id: SID }),
    'not json',
    '',
  ]) {
    const r = run(home, stdin);
    assert.equal(r.status, 0, stdin);
    assert.equal(r.stdout, '', stdin);
  }
  const stale = run(home, JSON.stringify({ session_id: SID, transcript_path: transcript(dir, { ago: 600, context: 900_000, now: Date.now() }) }));
  assert.equal(stale.status, 0);
  const out = JSON.parse(stale.stdout);
  assert.ok(!('decision' in out) && !('continue' in out), 'it never blocks');
  assert.match(out.systemMessage, /idle 10 hours/);
});

// The command k install writes for the file at `parts`: on Windows the path quoted, each backslash doubled.
const node = (...parts) => {
  const p = join(...parts);
  return process.platform === 'win32' ? `node "${p.replaceAll('\\', '\\\\')}"` : `node ${p}`;
};

// An install into a temporary settings file, never the user's.
function installInto(dir, extra = {}) {
  return install({
    settingsPath: join(dir, 'settings.json'), kirunakRoot: KIRUNAK, skillsDir: join(dir, 'skills'),
    agentsDir: join(dir, 'agents'), home: join(dir, 'home'), ...extra,
  });
}

test('k install wires the stale-session hook once on UserPromptSubmit beside the escalation hook, and --print shows it', () => {
  const dir = tmp();
  const printed = installInto(dir, { print: true }).actions.join('\n');
  assert.match(printed, /would add to .*settings\.json hooks\.UserPromptSubmit: .*hooks[\\/]+kirunak-stale\.mjs/);
  installInto(dir);
  installInto(dir);
  const settings = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'));
  const commands = settings.hooks.UserPromptSubmit.flatMap((b) => b.hooks.map((h) => h.command));
  assert.equal(commands.filter((c) => OWN_STALE.test(c)).length, 1, 'once after two installs');
  assert.equal(commands.filter((c) => OWN_ESCALATE.test(c)).length, 1);
  assert.match(installInto(dir, { print: true }).actions.join('\n'), /already has the kirunak UserPromptSubmit hook/);
  // An entry from another checkout is pointed here, never doubled.
  const old = structuredClone(settings);
  old.hooks.UserPromptSubmit = old.hooks.UserPromptSubmit.map((b) => (OWN_STALE.test(b.hooks[0].command)
    ? { hooks: [{ type: 'command', command: 'node /old/kirunak/hooks/kirunak-stale.mjs', timeout: 5 }] } : b));
  writeFileSync(join(dir, 'settings.json'), JSON.stringify(old));
  installInto(dir);
  const after = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')).hooks.UserPromptSubmit.flatMap((b) => b.hooks);
  assert.deepEqual(after.filter((h) => h.command.includes('kirunak-stale.mjs')),
    [{ type: 'command', command: node(KIRUNAK, 'hooks', 'kirunak-stale.mjs'), timeout: 10 }]);
  const config = JSON.parse(readFileSync(join(dir, 'home', 'escalate', 'config.json'), 'utf8'));
  assert.deepEqual(config.usage, { stale: { minutes: 60, context: 150000 }, limitsLog: null }, 'no workspace: the defaults');
});

const STATUS = (week, fiveHour, name) => ({
  session_id: SID, ...(name === undefined ? {} : { session_name: name }),
  rate_limits: { seven_day: { used_percentage: week, resets_at: 1793545200 }, five_hour: { used_percentage: fiveHour, resets_at: 1793142600 } },
});

test('the tracker appends the rate-limit line on a change and not on a repeat, in the status line\'s format', () => {
  const home = tmp(), log = join(home, 'rate-limits.log');
  track(STATUS(53.99, 1.5, 'k-usage S-3'), home, new Date('2026-10-27T23:18:51.456Z'));
  track(STATUS(53.2, 1.9, 'another'), home, new Date('2026-10-27T23:19:21Z'));
  track(STATUS(54, 1.5), home, new Date('2026-10-27T23:25:00Z'));
  track({ session_id: SID }, home, new Date('2026-10-27T23:26:00Z'));
  const resets = '2026-11-01T15:00:00Z\t2026-10-27T23:10:00Z';
  assert.equal(readFileSync(log, 'utf8'), `2026-10-27T23:18:51Z\t53\t1\tk-usage S-3\t${resets}\n2026-10-27T23:25:00Z\t54\t1\t-\t${resets}\n`);
  assert.deepEqual(limitsOf({ rate_limits: { seven_day: { used_percentage: 7 } } }).reading, { week: { used: 7, resetsAt: null }, fiveHour: { used: -1, resetsAt: null } });
  assert.equal(limitsOf({ rate_limits: {} }), null);
  // The workspace's log, through config.json.
  mkdirSync(join(home, 'escalate'));
  const own = join(home, 'state', 'limits.log');
  writeFileSync(join(home, 'escalate', 'config.json'), JSON.stringify({ usage: { limitsLog: own } }));
  track(STATUS(60, 3, 'x'), home, new Date('2026-10-28T01:00:00Z'));
  assert.equal(readFileSync(own, 'utf8'), `2026-10-28T01:00:00Z\t60\t3\tx\t${resets}\n`);
});

// A session's status line with the week's reading and its reset (null: none), and the 5-hour window's when given.
const LIMITS = (name, week, weekReset, fiveHour, fiveReset = null) => ({
  session_id: SID, session_name: name,
  rate_limits: {
    seven_day: { used_percentage: week, resets_at: weekReset },
    ...(fiveHour === undefined ? {} : { five_hour: { used_percentage: fiveHour, resets_at: fiveReset } }),
  },
});

test('the tracker over sessions holding different readings: one behind writes nothing, a new window still logs (gulnya/limits-log-flaps AC-1, AC-2, E-1 to E-3)', () => {
  const home = tmp(), log = join(home, 'rate-limits.log');
  const iso = (s) => new Date(s * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const W1 = 1793545200, W2 = W1 + 7 * 86400, F1 = 1793142600, F0 = F1 - 5 * 3600, F2 = F1 + 5 * 3600;
  const at = (m) => new Date(Date.parse('2026-10-27T22:00:00Z') + m * MIN);
  // E-3: a line from before the reset columns, an idle session's.
  writeFileSync(log, '2026-10-27T22:00:00Z\t92\t-1\tidle\n');
  track(LIMITS('busy', 93.4, W1, 1, F1), home, at(1)); // ahead of it: written, with both resets
  track(LIMITS('idle', 92, W1), home, at(2)); // AC-1: behind, with no 5-hour figure (E-2): nothing
  track(LIMITS('busy', 93.9, W1, 1.5, F1), home, at(3)); // the same whole percents: nothing
  track(LIMITS('old', 93, W1, 40, F0), home, at(4)); // E-1: a 5-hour window already over: nothing
  track(LIMITS('busy', 93, W1, 4, F1), home, at(5)); // the 5-hour window rose: written
  track(LIMITS('idle', 92, W1, 2, F1), home, at(6)); // behind in both: nothing
  track(LIMITS('busy', 94, W1, 1, F2), home, at(7)); // E-1: a new 5-hour window, lower: written
  track(LIMITS('idle', 94, W1, 4, F1), home, at(8)); // the window before it: nothing
  track(LIMITS('busy', 1, W2, 2, F2), home, at(9)); // AC-2: the week reset, its reset moved on: written
  track(LIMITS('idle', 94, W1, 1, F2), home, at(10)); // last week's reading: nothing
  assert.equal(readFileSync(log, 'utf8'), [
    '2026-10-27T22:00:00Z\t92\t-1\tidle',
    `2026-10-27T22:01:00Z\t93\t1\tbusy\t${iso(W1)}\t${iso(F1)}`,
    `2026-10-27T22:05:00Z\t93\t4\tbusy\t${iso(W1)}\t${iso(F1)}`,
    `2026-10-27T22:07:00Z\t94\t1\tbusy\t${iso(W1)}\t${iso(F2)}`,
    `2026-10-27T22:09:00Z\t1\t2\tbusy\t${iso(W2)}\t${iso(F2)}`,
  ].join('\n') + '\n');
  // AC-2 with no reset time: a fall by more than half is a new window, a smaller one a session behind.
  const bare = tmp(), bareLog = join(bare, 'rate-limits.log');
  writeFileSync(bareLog, '2026-10-27T22:00:00Z\t92\t12\tidle\n');
  track(LIMITS('behind', 90, null, 11), bare, at(1));
  track(LIMITS('new', 3, null, 1), bare, at(2));
  assert.equal(readFileSync(bareLog, 'utf8'), '2026-10-27T22:00:00Z\t92\t12\tidle\n2026-10-27T22:02:00Z\t3\t1\tnew\t-\t-\n');
});

test('the tracker logs a mid-week reset of the allowance, a fall by more than half with the same week reset, and the climb after it (gulnya/usage-limit-hides-midweek-reset, review-1 finding 1)', () => {
  const home = tmp(), log = join(home, 'rate-limits.log');
  const iso = (s) => new Date(s * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const W = 1793545200, F = 1793142600;
  const at = (h) => new Date(Date.parse('2026-10-25T22:00:00Z') + h * 60 * MIN);
  track(LIMITS('busy', 97, W, 20, F), home, at(0));
  track(LIMITS('late', 60, W, 20, F), home, at(1)); // a fall by half or less: a session behind, nothing
  track(LIMITS('busy', 40, W, 20, F), home, at(22)); // the allowance reset mid-week: written (seen 2026-11-26: refused)
  track(LIMITS('busy', 41, W, 20, F), home, at(23)); // the climb after it: written
  assert.equal(readFileSync(log, 'utf8'), [
    `2026-10-25T22:00:00Z\t97\t20\tbusy\t${iso(W)}\t${iso(F)}`,
    `2026-10-26T20:00:00Z\t40\t20\tbusy\t${iso(W)}\t${iso(F)}`,
    `2026-10-26T21:00:00Z\t41\t20\tbusy\t${iso(W)}\t${iso(F)}`,
  ].join('\n') + '\n');
});

test('an idle session left open across the week reset never takes the log back, with no reset time or only the busy session\'s (gulnya/limits-log-flaps AC-2, review-1 finding 1)', () => {
  const at = (m) => new Date(Date.parse('2026-10-27T22:00:00Z') + m * MIN);
  const W2 = 1793545200 + 7 * 86400;
  const iso = (s) => new Date(s * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  // Each its own session, as the status lines are; `weekReset` the busy session's (null: none).
  const S = (sid, week, fiveHour, weekReset = null) => ({
    session_id: sid, session_name: sid,
    rate_limits: { seven_day: { used_percentage: week, resets_at: weekReset }, five_hour: { used_percentage: fiveHour, resets_at: null } },
  });
  for (const weekReset of [null, W2]) {
    const home = tmp(), log = join(home, 'rate-limits.log');
    track(S('idle', 94, 30), home, at(1)); // last week's last reading: written
    track(S('busy', 1, 2, weekReset), home, at(2)); // the week reset: written
    track(S('idle', 94, 30), home, at(3)); // the idle session's status line again, its reading unchanged: nothing
    track(S('busy', 2, 3, weekReset), home, at(4));
    track(S('idle', 94, 30), home, at(5));
    track(S('busy', 3, 4, weekReset), home, at(6));
    const r = weekReset === null ? '-' : iso(weekReset);
    assert.equal(readFileSync(log, 'utf8'), [
      '2026-10-27T22:01:00Z\t94\t30\tidle\t-\t-',
      `2026-10-27T22:02:00Z\t1\t2\tbusy\t${r}\t-`,
      `2026-10-27T22:04:00Z\t2\t3\tbusy\t${r}\t-`,
      `2026-10-27T22:06:00Z\t3\t4\tbusy\t${r}\t-`,
    ].join('\n') + '\n', `the busy session's week reset ${r}`);
  }
});

test('a failed write of the tracker is silent, and the hook still exits 0 and prints nothing', () => {
  const home = tmp();
  mkdirSync(join(home, 'rate-limits.log'));
  assert.doesNotThrow(() => track(STATUS(10, 2, 'x'), home));
  const r = spawnSync(process.execPath, [join(KIRUNAK, 'hooks', 'statusline-track.mjs')],
    { input: JSON.stringify(STATUS(11, 2, 'x')), encoding: 'utf8', env: { ...process.env, KIRUNAK_HOME: home } });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, '');
});

test('Quad Damage\'s log is still found under bugs.limitsLog, the older name, once the workspace loads', async () => {
  const w = await makeWorkspace();
  const module = join(w.hub, 'kirunak', 'workspace-limits.mjs');
  writeFileSync(module, `export default {
  repos: [{ name: 'weather', root: '../../weather' }, { name: 'hub', root: '..' }],
  queue: './queue.md',
  plugins: ['./plugins/checklist.mjs'],
  bugs: { limitsLog: './state/limits.log' },
};
`);
  writeFileSync(join(w.home, 'workspace'), `${module}\n`);
  const ws = await loadWorkspace(join(w.home, 'workspace'));
  const reading = { week: { used: 41.7 }, fiveHour: { used: 12.2 } };
  assert.equal(logLimits(ws, reading, { label: 'quad-damage', now: new Date('2026-10-28T02:00:00Z') }), '2026-10-28T02:00:00Z\t41\t12\tquad-damage\t-\t-');
  assert.equal(readFileSync(join(w.hub, 'kirunak', 'state', 'limits.log'), 'utf8'), '2026-10-28T02:00:00Z\t41\t12\tquad-damage\t-\t-\n');
});
