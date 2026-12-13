// The scout's tests' fixture (gulnya/usage-improve-12-13 AC-6): a Claude Code settings folder of their own whose
// agents/scout.md is the scout's agent file, a plan, and the runner seam with a stand-in scout, never a real Claude
// session. Imported first, it points this process's HEAVY_LOCK_HOME and CLAUDE_CONFIG_DIR at folders of its own.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../lib/run.mjs';
import { sleeper, tempDir } from './helpers.mjs';

process.env.HEAVY_LOCK_HOME = tempDir('kirunak-scout-heavy-');
export const CONFIG_DIR = tempDir('kirunak-scout-config-');
process.env.CLAUDE_CONFIG_DIR = CONFIG_DIR;
export const AGENT_BODY = 'You locate code for a caller who will read it themselves.';
mkdirSync(join(CONFIG_DIR, 'agents'));
writeFileSync(join(CONFIG_DIR, 'agents', 'scout.md'), `---\nname: scout\ndescription: Finds code.\nmodel: haiku\neffort: medium\ntools: Read, Glob, Grep, Bash\n---\n\n${AGENT_BODY}\n`);

export const PLAN = `---
task: weather/offline-forecast
blocked-by: []
---

### S-1 Keep the last forecast on disk [agent]
covers: AC-1, AC-2, E-1
inputs: task, docs/offline.md
outputs: steps/S-1/report.md, evidence/S-1-cache-sizes.tsv
what: save the forecast in lib/cache.mjs and read it back on start

### S-2 Review [review]
needs: S-1
covers: all
inputs: task, diff, evidence/
outputs: review.md
`;
// The plan with an owner's step before the review, where the runs that go on after S-1 stop (a climb, a heavy step's
// fix).
export const ONE = PLAN.replace('### S-2 Review [review]\nneeds: S-1\n', '### S-2 Restart offline on a phone [owner]\nneeds: S-1\n\n### S-3 Review [review]\nneeds: S-2\n');
export const OUTPUTS = { 'S-1': ['steps/S-1/report.md', 'evidence/S-1-cache-sizes.tsv'] };
export const ANSWER = 'lib/cache.mjs:10-14 the forecast\'s writer\n  export function save(forecast) {\nNot found: a reader on start';
export const USAGE = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 };

export const put = (w, rel, text = 'x') => {
  mkdirSync(join(w.p.dir, rel, '..'), { recursive: true });
  writeFileSync(join(w.p.dir, rel), text);
};
export const read = (w, rel) => readFileSync(join(w.p.dir, rel), 'utf8');
export const isScout = (c) => c.env.KIRUNAK_SCOUT === '1';

// The runner seam with a stand-in scout: a scout's run answers as `scout(step)` says ({ text }, { exit }, or { sleep }
// past the scout's minutes); any other run does its step's work as `act(step, n)` says ('write' its outputs).
export function fakeRunner(w, { scout = () => ({ text: ANSWER }), act = () => 'write' } = {}) {
  const calls = [];
  w.ws.seams.runner = {
    start(step) {
      const n = calls.push(step);
      const answer = isScout(step) ? scout(step) : null;
      const child = sleeper(answer?.sleep ?? 0.05, { detached: true });
      const done = new Promise((resolve) => child.on('exit', (code, signal) => {
        const result = (extra) => ({ type: 'result', subtype: 'success', is_error: false, num_turns: 3, session_id: step.sessionId, total_cost_usd: 0.01, usage: USAGE, ...extra });
        if (answer) return resolve(answer.exit ? { exitCode: answer.exit, result: null } : { exitCode: signal ? 143 : 0, result: result({ result: answer.text }) });
        const what = act(step, n, w);
        if (what === 'write') for (const o of OUTPUTS[step.env.KIRUNAK_STEP] ?? []) put(w, o);
        resolve({ exitCode: 0, result: result({ result: 'done' }) });
      }));
      return { pid: child.pid, sessionId: step.sessionId, done };
    },
    keepAlive: () => null,
  };
  return calls;
}
export const runTask = (w) => run({ ws: w.ws, id: w.id, watch: false, intervalMs: 20 });
// The section the brief carries, to the next heading or the end.
export const pointersOf = (prompt) => /\n## Pointers\n\n([\s\S]*?)(?=\n## |$)/.exec(prompt)?.[1];
