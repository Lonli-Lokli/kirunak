import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SKILLS as LINKED } from '../lib/install.mjs';
import { KIRUNAK } from './helpers.mjs';

// The seven skills and the README rely on nothing kirunak does not ship (R1, R15, D2): every command they name is one
// of an allow-list, every path is in this repo, a task folder or Claude Code's own settings, every skill is kirunak's.
const FILES = ['skills/k-intake/SKILL.md', 'skills/k-done/SKILL.md', 'skills/k-board-page/SKILL.md', 'skills/k-draft/SKILL.md', 'skills/k-bug/SKILL.md', 'skills/k-go-on/SKILL.md', 'skills/usage-review/SKILL.md', 'skills/k-heavy/SKILL.md', 'README.md'];
const COMMANDS = new Set(['k', 'claude', 'git', 'node', 'npm', 'cd']);
const SLASH = new Set(['/k-intake', '/k-done', '/k-approve', '/k-accept', '/k-hold', '/k-resume', '/k-start', '/kirunak', '/k-board-page', '/clear', '/k-list', '/k-board', '/k-amendments', '/k-approve-amendment', '/k-queue', '/k-drafts', '/k-bugs', '/k-go-on', '/usage-review', '/k-heavy']);
const SKILLS = new Set(['k-intake', 'k-done', 'k-board-page', 'k-draft', 'k-bug', 'k-go-on', 'usage-review', 'k-heavy']);

const read = (f) => readFileSync(join(KIRUNAK, f), 'utf8');

function codeLines(text) {
  const out = [];
  for (const m of text.matchAll(/```(\w*)\n([\s\S]*?)```/g)) {
    if (!['', 'sh', 'bash', 'shell'].includes(m[1])) continue;
    for (const line of m[2].split('\n')) {
      const t = line.trim();
      if (t && !t.startsWith('#') && !t.startsWith('---') && !/^[A-Za-z-]+:/.test(t) && !/^[-#]/.test(t)) out.push(t);
    }
  }
  return out;
}

for (const f of FILES) {
  test(`${f} names only allowed commands`, () => {
    const text = read(f);
    for (const line of codeLines(text)) {
      for (const part of line.split(/&&|\|\||;|\|/)) {
        const word = part.trim().replace(/^[!$]\s*/, '').split(/\s+/)[0];
        if (!word || word.startsWith('<') || word.startsWith('[')) continue;
        assert.ok(COMMANDS.has(word), `${f}: "${line}" runs ${word}`);
      }
    }
    for (const m of text.matchAll(/`!\s*(\S+)/g)) assert.equal(m[1], 'k', `${f}: a typed command runs ${m[1]}`);
  });

  test(`${f} names only kirunak's slash commands and skills`, () => {
    const text = read(f);
    for (const m of text.matchAll(/(?<![\w./~<>-])\/[a-z][a-z-]+\b/g)) {
      assert.ok(SLASH.has(m[0]), `${f}: ${m[0]}`);
    }
    for (const m of text.matchAll(/`([a-z][a-z0-9:-]+)` skill|the ([a-z][a-z0-9:-]+) skill/g)) {
      assert.ok(SKILLS.has(m[1] || m[2]), `${f}: the ${m[1] || m[2]} skill`);
    }
  });

  test(`${f} names no path outside this repo`, () => {
    const text = read(f);
    const bad = text.match(/(^|[\s(`'"])(\/Users\/|\/home\/|\/opt\/|\/usr\/|\/private\/|~\/(?!\.claude\/|code\/|\.kirunak))/m);
    assert.equal(bad, null, `${f}: ${bad && bad[0]}`);
  });
}

test('the skills stay short', () => {
  // 130 since a bug's Start fix (gulnya/kirunak-bugs AC-8) took its own section.
  assert.ok(read('skills/k-intake/SKILL.md').split('\n').length <= 130);
  assert.ok(read('skills/k-done/SKILL.md').split('\n').length <= 60);
  assert.ok(read('skills/k-board-page/SKILL.md').split('\n').length <= 40);
  assert.ok(read('skills/k-draft/SKILL.md').split('\n').length <= 80);
  // 81 since a heavy test names `k heavy` when the workspace has no bugs.heavyLock (asilak/kirunak-cross-platform S-5).
  // 82 since a fix's worktree gets the fix repo's localFiles copied in (the fault of 2026-11-25).
  assert.ok(read('skills/k-bug/SKILL.md').split('\n').length <= 82);
  assert.ok(read('skills/k-go-on/SKILL.md').split('\n').length <= 20);
  // 63 since Measure reads report.txt's two read lines against briefing builders with pointers (gulnya/usage-improve-11-29 AC-4).
  assert.ok(read('skills/usage-review/SKILL.md').split('\n').length <= 63);
  assert.ok(read('skills/k-heavy/SKILL.md').split('\n').length <= 28);
});

test("a bug's intake hands over with /k-approve's two ways, and the skill, design/approval.md and the README describe Approve and start (asilak/kirunak-worktrees-lsof-windows AC-16, AC-17)", () => {
  const flat = (f) => read(f).replace(/\s+/g, ' ');
  const skill = flat('skills/k-intake/SKILL.md');
  const bug = skill.slice(skill.indexOf('## Starting from a bug'), skill.indexOf('## After approval'));
  assert.match(bug, /"Type \/k-approve to freeze and queue it, or to approve and start it here\."/);
  assert.match(bug, /Approve and start makes it this session's task/);
  assert.match(flat('design/approval.md'), /\*\*"Approve and start <id>"\*\*: it runs `k approve <id> --via mod` and, only when that exits 0, `k start <id> --session <this session>`/);
  assert.match(flat('README.md'), /"Approve and start <id>", which approves it and, once that took, makes it this session's task/);
});

test('k install links every skill this repo ships, and only those', () => {
  const shipped = readdirSync(join(KIRUNAK, 'skills')).filter((d) => !d.startsWith('.')).sort();
  assert.deepEqual([...LINKED].sort(), shipped);
  assert.deepEqual([...SKILLS].sort(), shipped);
});

test('a fault goes to k-bug and new work to k-draft: each description says so (gulnya/kirunak-bugs AC-9)', () => {
  const description = (name) => /^description: (.+)$/m.exec(read(`skills/${name}/SKILL.md`))[1];
  assert.match(description('k-bug'), /fault in something that already exists/);
  assert.match(description('k-bug'), /Not for new work/);
  assert.match(description('k-draft'), /Not for a fault in something that exists already/);
  assert.doesNotMatch(description('k-draft'), /--bug-of|a bug turns up/);
});

test('k-go-on is the owner\'s alone: the model may not invoke it (design/approval.md §7, E-11)', () => {
  const front = /^---\n([\s\S]*?)\n---/.exec(read('skills/k-go-on/SKILL.md'))[1];
  assert.match(front, /^name: k-go-on$/m);
  assert.match(front, /^disable-model-invocation: true$/m);
});

test('k-go-on names the way back for a step stopped for the owner: the plan edit, not /k-go-on or k resume (gulnya/heavy-retry-unchanged AC-4)', () => {
  const text = read('skills/k-go-on/SKILL.md').replace(/\s+/g, ' ');
  assert.match(text, /\/k-go-on lifts only this session's edit block, and `k resume` is only for a task on hold/);
  assert.match(text, /runs again once the owner's session takes `\[escalate\]` off its header in plan\.md and starts `k run`/);
});

test('the usage review carries every lever forward and ends in one improvement task, run first (gulnya/usage-review-levers-unacted)', () => {
  const text = read('skills/usage-review/SKILL.md').replace(/\s+/g, ' ');
  // Compare reads the last review's table; Write puts this week's table in the review; Changes feed the task.
  assert.match(text, /\*\*Compare\.\*\*[^]*the newest review's levers table/);
  assert.match(text, /\*\*Write\*\*[^]*the levers table \(below\)/);
  assert.match(text, /Anything larger goes into the week's improvement task/);
  assert.doesNotMatch(text, /Anything larger is a kirunak draft/);
  const table = text.slice(text.indexOf('## The levers table and the improvement task'), text.indexOf('## How to read the numbers'));
  assert.ok(table.length > 30, 'the skill has "The levers table and the improvement task" before "How to read the numbers"');
  assert.match(table, /a row for every lever \(a measured share of the week\) any review named/);
  assert.match(table, /its work: the improvement task that holds it, or the owner's no with its date/);
  assert.match(table, /A row leaves only once its work is done and measured/);
  assert.match(table, /\*\*Every review ends in one improvement task\*\*, never drafts/);
  assert.match(table, /through the intake \(the k-intake skill\) right after the review, for the owner to approve and run first/);
});

test('the usage review reads the stops by reason and task, fable.txt, the no-step split, the agents past 100 and the heavy report\'s failed share and slow checks, and writes each (gulnya/usage-improve-11-22 S-6)', () => {
  const text = read('skills/usage-review/SKILL.md').replace(/\s+/g, ' ');
  const measure = text.slice(text.indexOf('1. **Measure.**'), text.indexOf('2. **Compare.**'));
  const write = text.slice(text.indexOf('5. **Write**'), text.indexOf('6. **Changes.**'));
  // Measure reads them every week, not only for a question.
  assert.match(measure, /`escalations\.txt`'s `stops for the owner` \(by reason and by task\)/);
  assert.match(measure, /`fable\.txt`/);
  assert.match(measure, /`report\.txt`'s `agents past 100 calls`/);
  assert.match(measure, /`tasks\.txt`'s no-step split/);
  assert.match(measure, /the failed minutes per task and step and their share of the week, and each `checks over 3 minutes` line/);
  assert.match(measure, /or the rest of `escalations\.txt` only for the item a question is about/);
  assert.doesNotMatch(measure, /open [^;]*`fable\.txt`[^;]*only for the item a question is about/);
  // Write says each in its sections.
  assert.match(write, /the stops for the owner by reason and by task/);
  assert.match(write, /the Fable steps and agents by role, with the designs redone/);
  assert.match(write, /each task's no-step split/);
  assert.match(write, /the agents past 100 calls with their task and step/);
  assert.match(write, /"Slowest suites and jobs"[^]*the failed minutes per task and step, their share and the `checks over 3 minutes` lines/);
});

test('the usage review reads report.txt\'s two read lines every week and sets them against briefing builders with pointers (gulnya/usage-improve-11-29 AC-4, O-1)', () => {
  const text = read('skills/usage-review/SKILL.md').replace(/\s+/g, ' ');
  const measure = text.slice(text.indexOf('1. **Measure.**'), text.indexOf('2. **Compare.**'));
  const write = text.slice(text.indexOf('5. **Write**'), text.indexOf('6. **Changes.**'));
  assert.match(measure, /its two `read on files the agent never edits` lines \(builders, agents of 40 to 99 calls\)/);
  assert.match(measure, /against the rule that a builder's brief carries pointers to the code[^.]*their shares/);
  assert.match(write, /the two read lines/);
});

test('the README is its four parts and the licence line', () => {
  const text = read('README.md');
  assert.deepEqual([...text.matchAll(/^## (.+)$/gm)].map((m) => m[1]), ['What it is', 'Setup', 'Change size', 'Working a task']);
  assert.match(text.trim().split('\n').at(-1), /MIT/);
});
