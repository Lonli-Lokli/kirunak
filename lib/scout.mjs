import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { configDirOf } from './compact.mjs';

// The scout before a build step (gulnya/usage-improve-12-13 AC-6): one small headless session on the scout agent's
// model and tools, asked for the files and lines the step will touch, whose answer the step's brief carries as
// `## Pointers` (steps/S-n/pointers.md). Its budget is small (SCOUT_CALLS, SCOUT_MINUTES; the workspace's `scout`
// may set `calls`, `minutes` and `agent`, the agent file's path). The agent file is Claude Code's own,
// <config dir>/agents/scout.md, the one an interactive session's Agent tool reads.
export const SCOUT_CALLS = 15;
export const SCOUT_MINUTES = 3;
export const POINTERS = 'pointers.md';

export const agentPathOf = (ws) => ws?.scout?.agent ?? join(configDirOf(), 'agents', 'scout.md');
export const scoutBudgetOf = (ws) => ({ calls: ws?.scout?.calls ?? SCOUT_CALLS, minutes: ws?.scout?.minutes ?? SCOUT_MINUTES });

// The agent file's model, effort and tools from its front matter, and its body, the agent's instructions; null when
// the file is missing or has no front matter. `tools: a, b` is a list; none named is every tool (null).
export function readAgent(path) {
  if (!existsSync(path)) return null;
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(readFileSync(path, 'utf8'));
  if (!m) return null;
  const field = (k) => new RegExp(`^${k}:[ \\t]*(.*)$`, 'm').exec(m[1])?.[1].trim() || null;
  const tools = field('tools');
  return { model: field('model'), effort: field('effort'), tools: tools ? tools.split(',').map((t) => t.trim()).filter(Boolean) : null, body: m[2].trim() };
}

// The scout's prompt: the agent's own instructions, then the question, the step's title and what (and, for a fix
// step, what failed), asking for the places it will touch.
export function scoutPrompt(agent, { title, what, more = '' }) {
  return [
    agent.body,
    '',
    '## The question',
    '',
    'A step is about to start. Which files and lines will it read or change? Answer with file:line pointers and short',
    'verbatim excerpts only, as your instructions say.',
    '',
    `The step: ${title}`,
    ...(what ? ['', what] : []),
    ...(more ? ['', more] : []),
    '',
  ].join('\n');
}

// pointers.md's text: the scout's answer, or `none found: <why>`.
export const noneFound = (why) => `none found: ${why}`;
export const pointersPath = (stepDir) => join(stepDir, POINTERS);
export const readPointers = (stepDir) => (existsSync(pointersPath(stepDir)) ? readFileSync(pointersPath(stepDir), 'utf8').trim() : null);
export function writePointers(stepDir, text) {
  mkdirSync(stepDir, { recursive: true });
  writeFileSync(pointersPath(stepDir), `${text.trim()}\n`);
  return text.trim();
}

// The brief's section, or '' with no pointers (a step that runs no scout); found pointers under a line saying whose
// they are.
const LEAD = 'From the scout, before this step started: read these ranges first; they may be incomplete.\n\n';
export const pointersSection = (text) => (text ? `\n## Pointers\n\n${text.startsWith('none found:') ? '' : LEAD}${text}\n` : '');
