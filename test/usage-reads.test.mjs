// k usage's read weight on files an agent never edits (gulnya/usage-improve-11-29 AC-4): carry.mjs takes each agent's
// reads (a Read result, a Bash cat, sed -n, head or tail of one path) and the paths it Edits or Writes, and report.txt's
// subagents section prints two lines from them, builders and agents of 40 to 99 calls. Invented transcripts only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bashRead, carry } from '../lib/usage/carry.mjs';
import { scanCalls } from '../lib/usage/calls.mjs';
import { report } from '../lib/usage/report.mjs';
import { tempDir } from './helpers.mjs';

const FROM = '2026-11-22T15:00:00.000Z', TO = '2026-11-29T15:00:00.000Z';
const SESSION = 'aaaaaaaa-0000-0000-0000-000000000001';
const usage = { input_tokens: 10, cache_creation_input_tokens: 2000, cache_read_input_tokens: 50000, output_tokens: 300, cache_creation: { ephemeral_5m_input_tokens: 2000, ephemeral_1h_input_tokens: 0 } };

// One agent's transcript from its tool calls: each { name, input, result } is one assistant call and its result, and
// `extra` more calls with no tool make up its count. Each result is `size` characters (size / 4 tokens).
function agentLines(id, tools, extra = 0) {
  const lines = [];
  let t = Date.parse('2026-11-24T10:00:00.000Z'), n = 0;
  const ts = () => new Date((t += 1000)).toISOString();
  const call = (content) => JSON.stringify({ type: 'assistant', timestamp: ts(), cwd: '/home/me/weather', requestId: `r-${id}-${n}`,
    message: { id: `${id}-${n++}`, model: 'claude-opus-5-5', role: 'assistant', content, usage } });
  lines.push(JSON.stringify({ type: 'user', timestamp: ts(), message: { role: 'user', content: 'the brief' } }));
  tools.forEach((x, i) => {
    lines.push(call([{ type: 'tool_use', id: `${id}-t${i}`, name: x.name, input: x.input }]));
    lines.push(JSON.stringify({ type: 'user', timestamp: ts(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `${id}-t${i}`, content: 'x'.repeat(x.size ?? 0) }] } }));
  });
  for (let i = 0; i < extra; i++) lines.push(call([]));
  return lines;
}

// A projects folder holding one main session and the agents `{ id: { type, tools, extra } }`.
async function week(agents) {
  const projects = join(tempDir('kirunak-claude-'), 'projects');
  const proj = join(projects, '-home-me-weather');
  mkdirSync(join(proj, SESSION, 'subagents'), { recursive: true });
  writeFileSync(join(proj, `${SESSION}.jsonl`), JSON.stringify({ type: 'user', timestamp: '2026-11-24T09:00:00.000Z', message: { role: 'user', content: 'go' } }) + '\n');
  for (const [id, a] of Object.entries(agents)) {
    writeFileSync(join(proj, SESSION, 'subagents', `agent-${id}.jsonl`), agentLines(id, a.tools, a.extra).join('\n') + '\n');
    writeFileSync(join(proj, SESSION, 'subagents', `agent-${id}.meta.json`), JSON.stringify({ agentType: a.type, description: `${a.type} job` }));
  }
  const { reads } = await carry(projects, FROM, TO);
  const { lines } = await scanCalls(projects, Date.parse(FROM));
  return { reads, out: report(lines.map((l) => JSON.parse(l)), { reads }) };
}

const lineOf = (out, label) => out.split('\n').find((l) => l.startsWith(label + ':')) ?? '';

test('a builder reading files a and b and editing a spends b\'s carry share on files it never edits', async () => {
  const { reads, out } = await week({ b1: { type: 'builder', tools: [
    { name: 'Read', input: { file_path: '/home/me/weather/a.mjs' }, size: 4000 },
    { name: 'Read', input: { file_path: '/home/me/weather/b.mjs' }, size: 4000 },
    { name: 'Edit', input: { file_path: '/home/me/weather/a.mjs', old_string: 'x', new_string: 'y' } },
  ], extra: 1 } });
  // 1000 tokens each, written once (2x) and re-read (0.1x) by each later call: a by 3 calls, b by 2.
  const a = 1000 * (2 + 0.1 * 3), b = 1000 * (2 + 0.1 * 2);
  const r = reads.get(`${SESSION}/agent-b1`);
  assert.ok(Math.abs(r.readW - (a + b)) < 1e-6 && Math.abs(r.neverW - b) < 1e-6, JSON.stringify(r));
  assert.equal(lineOf(out, 'builder agents'), `builder agents: 1 agents\tread on files the agent never edits: ${(100 * b / (a + b)).toFixed(1)}% of 4.5k read weight\treads with no path left out: 0 (0)`);
});

test('a Bash sed -n of a path is a read of it, a relative one taken from the cd before it', async () => {
  const { reads } = await week({
    s1: { type: 'builder', tools: [{ name: 'Bash', input: { command: 'sed -n 1,40p /home/me/weather/c.mjs' }, size: 400 }] },
    s2: { type: 'builder', tools: [
      { name: 'Bash', input: { command: 'cd /home/me/weather && sed -n 1,40p lib/c.mjs' }, size: 400 },
      { name: 'Write', input: { file_path: '/home/me/weather/lib/c.mjs', content: 'z' } },
    ] },
  });
  const s1 = reads.get(`${SESSION}/agent-s1`), s2 = reads.get(`${SESSION}/agent-s2`);
  assert.ok(s1.readW > 0 && s1.neverW === s1.readW, JSON.stringify(s1));
  assert.ok(s2.readW > 0 && s2.neverW === 0, JSON.stringify(s2));
  assert.deepEqual(bashRead('cat -n "/w/x y.md" 2>/dev/null | head -5', '/'), { path: '/w/x y.md' });
  assert.deepEqual(bashRead('tail -n 20 log.txt', '/w'), { path: '/w/log.txt' });
  assert.deepEqual(bashRead('head -30 ~/notes.md', '/w', '/home/me'), { path: '/home/me/notes.md' });
  assert.equal(bashRead('grep -n x a.mjs | head', '/w'), null, 'a head after grep reads no file');
  assert.equal(bashRead('sed -i s/a/b/ a.mjs', '/w'), null, 'sed without -n is no read');
  assert.equal(bashRead("cat <<'EOF' > a.md\nhi\nEOF", '/w'), null, 'a heredoc writes');
});

test('an agent of 39 calls and one of 100 are left out of the 40-to-99 line', async () => {
  const read = (p, size = 4000) => [{ name: 'Read', input: { file_path: p }, size }];
  const { out } = await week({
    g39: { type: 'general-purpose', tools: read('/w/never.md'), extra: 38 },
    g40: { type: 'general-purpose', tools: [...read('/w/own.md'), { name: 'Write', input: { file_path: '/w/own.md', content: 'z' } }], extra: 38 },
    g100: { type: 'general-purpose', tools: read('/w/never.md'), extra: 99 },
  });
  assert.match(lineOf(out, 'agents of 40 to 99 calls'), /^agents of 40 to 99 calls: 1 agents\tread on files the agent never edits: 0\.0% of [\d.]+k read weight\treads with no path left out: 0 \(0\)$/);
  assert.match(lineOf(out, 'builder agents'), /^builder agents: 0 agents\tread on files the agent never edits: 0\.0% of 0 read weight\treads with no path left out: 0 \(0\)$/);
});

test('a read with no path to trace is left out of the share and counted apart', async () => {
  const { reads, out } = await week({ u1: { type: 'builder', tools: [
    { name: 'Read', input: { file_path: '/w/a.md' }, size: 4000 },
    { name: 'Bash', input: { command: 'cat /w/notes/*.md' }, size: 4000 },
    { name: 'Bash', input: { command: 'cat /w/a.md /w/b.md' }, size: 4000 },
  ] } });
  const r = reads.get(`${SESSION}/agent-u1`);
  assert.equal(r.untraced, 2);
  assert.match(lineOf(out, 'builder agents'), /^builder agents: 1 agents\tread on files the agent never edits: 100\.0% of 2\.\dk read weight\treads with no path left out: 2 \(4\.\dk\)$/);
});
