// k usage (gulnya/k-usage): the weekly usage review's numbers for one limit week, from every Claude Code transcript on
// this machine (<config dir>/projects), the workspace's repos and kirunak's own logs. Writes calls.jsonl, report.txt,
// ttl.txt, carry.txt, writes.txt, escalations.txt, quality.txt (and .tsv), compact.txt, replay.txt (and .tsv),
// fable.txt (gulnya/usage-improve-11-22 AC-13), summary.txt and tasks.txt (and .tsv) into `out`, and returns the summary the review starts from with the week's
// weight per task and step after it (gulnya/k-usage AC-2). Every part runs in this process.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { configDirOf } from '../compact.mjs';
import { scanCalls } from './calls.mjs';
import { byTask } from './bytask.mjs';
import { carry } from './carry.mjs';
import { mult } from './common.mjs';
import { compactLog } from './compactlog.mjs';
import { escalations } from './escalations.mjs';
import { fable } from './fable.mjs';
import { quality } from './quality.mjs';
import { replayWeek } from './replay/replay.mjs';
import { report } from './report.mjs';
import { readTasks, rootsOf } from './tasks.mjs';
import { ttl } from './ttl.mjs';
import { writes } from './writes.mjs';

const tilde = (p) => (p.startsWith(homedir()) ? `~${p.slice(homedir().length)}` : p);

// The limit's own clock, from the statusline's log (a line per reading: time, week %, 5-hour %, label, tab-separated,
// lib/limits.mjs): when the week reached 100%, and how far it rose while no transcript moved. Only a rise above the
// highest point so far in the week counts, so a log that flapped between sessions' readings counts each point once,
// and a new week starts the count again from its first line: the line's week reset over an hour after the last
// line's, or, with either not known, a fall below half the last line in a line with the reset columns, which the
// tracker writes only for a new window (gulnya/limits-log-flaps). A line from before them never starts one, since
// sessions' readings flapped there (1 and 0, or last week's 94 and 1). A line of an earlier week counts nothing.
// A fall below half the week's highest so far with the same week reset is a mid-week reset of the allowance, which the
// tracker logs since gulnya/usage-limit-hides-midweek-reset: the line then names each climb and the weeks of the
// allowance used, the climbs' peaks added up, since the allowance starts again from nothing and the reading after the
// reset is use since it (review-1 finding 2). Every gap of over 6 hours between two lines of the week's log is named
// after it, fall or none, wherever it sits, saying when local calls fell in it (the tracker refused readings there
// before that fix, or no session was open): a gap in the log only, never a reset's cause (gulnya/usage-improve-11-29
// E-2). A week with no fall and no such gap prints as before.
const weekReset = (r) => (r[4] && r[4] !== '-' && Number.isFinite(Date.parse(r[4])) ? Date.parse(r[4]) : null);
function limitLine(log, FROM, TO, xs) {
  if (!existsSync(log)) return `weekly limit: no ${tilde(log)} yet (the statusline writes it)`;
  const rl = readFileSync(log, 'utf8').trim().split('\n').map((l) => l.split('\t')).filter(([t]) => t >= FROM && t < TO);
  const full = rl.find(([, wk]) => Number(wk) >= 100);
  const times = xs.map((c) => Date.parse(c.ts)).sort((a, b) => a - b);
  const quiet = (t0, t1) => {
    let lo = 0, hi = times.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (times[m] < t0) lo = m + 1; else hi = m; }
    return !(times[lo] <= t1);
  };
  let silent = 0, high = rl.length ? Number(rl[0][1]) : 0, reset = rl.length ? weekReset(rl[0]) : null;
  // the week's climbs: each one's peak and when it was first reached
  const climb = (r) => ({ peak: Number(r[1]), at: r[0] });
  let climbs = rl.length ? [climb(rl[0])] : [];
  for (let i = 1; i < rl.length; i++) {
    const wk = Number(rl[i][1]), at = weekReset(rl[i]);
    const known = reset !== null && at !== null;
    if (known && at < reset - 3600e3) continue;
    const t0 = Date.parse(rl[i - 1][0]), t1 = Date.parse(rl[i][0]);
    if (known ? at > reset + 3600e3 : rl[i].length > 4 && wk < Number(rl[i - 1][1]) / 2) { high = wk; climbs = [climb(rl[i])]; }
    else if (known && wk < high / 2) { high = wk; climbs.push(climb(rl[i])); }
    else if (wk > high && quiet(t0, t1)) silent += wk - high;
    high = Math.max(high, wk);
    const c = climbs[climbs.length - 1];
    if (wk > c.peak) { c.peak = wk; c.at = rl[i][0]; }
    if (at !== null) reset = at;
  }
  const when = (t) => t.slice(0, 16).replace('T', ' ');
  // every gap of over 6 hours between two lines of the week: its length, the line it follows, and any calls in it
  const gaps = [];
  for (let i = 1; i < rl.length; i++) {
    const t0 = Date.parse(rl[i - 1][0]), t1 = Date.parse(rl[i][0]);
    if (t1 - t0 > 6 * 3600e3) gaps.push(`${Math.round((t1 - t0) / 3600e3)} h after ${when(rl[i - 1][0])}${quiet(t0, t1) ? '' : ' (local calls in it)'}`);
  }
  const hole = gaps.length ? `; gaps in the log: no reading for ${gaps.join(', ')}` : '';
  const rose = `${silent} points rose with no local call (claude.ai, cloud, another machine)`;
  if (climbs.length > 1) {
    const said = climbs.map((c, i) => `${i ? ', reset mid-week, then ' : ''}${c.peak}%${i < climbs.length - 1 ? ' by ' + when(c.at) : ''}`).join('');
    const points = climbs.reduce((n, c) => n + c.peak, 0);
    return `weekly limit: ${said}; about ${(Math.round(points / 10) / 10).toFixed(1)} weeks of the allowance${hole}; ${rose}`;
  }
  return rl.length ? `weekly limit: ${full ? 'reached 100% at ' + full[0] : 'peaked at ' + Math.max(...rl.map((r) => Number(r[1]))) + '%'}${hole}; ${rose}` : 'weekly limit: no statusline log lines in this week';
}

// `from` and `to` are ISO instants (the week [from, to)); `projects` the transcripts' folder.
export async function runUsage(ws, { from: FROM, to: TO, out: OUT, projects = join(configDirOf(), 'projects') }) {
  mkdirSync(OUT, { recursive: true });
  const roots = rootsOf(ws);
  // A project folder is named after its cwd; the roots' parent folder is dropped from it (`-Users-me-sources-katyafm` is katyafm).
  const prefixes = roots.parents.map((p) => `${p.replace(/[^a-zA-Z0-9]/g, '-')}-`);
  const { lines, skipped } = await scanCalls(projects, Date.parse(FROM), { prefixes });
  // A mark before the window stays (each transcript's last, calls.mjs): a no-step call's kind is its session's latest
  // mark, wherever it fell (gulnya/usage-improve-11-22 AC-11), and so does a session's first prompt (AC-5 of
  // gulnya/usage-improve-11-29).
  const kept = lines.filter((l) => { const r = JSON.parse(l), t = r.ts; return t < TO && (t >= FROM || r.kind === 'mark' || r.kind === 'prompt'); });
  writeFileSync(join(OUT, 'calls.jsonl'), kept.join('\n') + '\n');
  const rows = () => kept.map((l) => JSON.parse(l)); // each part its own copy: some mark the rows they read
  const put = (f, text) => writeFileSync(join(OUT, f), text);

  // The kirunak tasks behind the week: report.txt's agents past 100 calls and escalations.txt's stops name them.
  const tasks = readTasks(roots);
  // carry's one walk of the transcripts also weighs each agent's reads, for report.txt's read split (AC-4).
  const carried = await carry(projects, FROM, TO, skipped.files);
  put('report.txt', report(rows(), { tasks, home: ws.home, reads: carried.reads }));
  put('ttl.txt', ttl(rows()));
  put('carry.txt', carried.text);
  put('writes.txt', writes(rows()));
  put('escalations.txt', escalations(ws.home, FROM, TO, { tasks }));
  // The handover (gulnya/fresh-session-per-step AC-9): kirunak main sessions and each task's quality beside the
  // baseline's week (usage.baseline), compact.log's counts, and S-2's replay over this week (its `measured:` line).
  put('quality.txt', quality({ rows: rows(), from: FROM, to: TO, roots, projects, skipped: skipped.files, tasks, tsv: join(OUT, 'quality.tsv'), baseline: ws.usage.baseline }));
  put('compact.txt', compactLog(ws.home, FROM, TO, roots, { tasks }));
  try {
    put('replay.txt', await replayWeek({ rows: rows(), tasks, from: FROM, to: TO, projects, skipped: skipped.files, home: ws.home, prices: ws.seams.prices, tsv: join(OUT, 'replay.tsv') }));
  } catch (e) {
    put('replay.txt', `measured: the replay failed (${String(e.message).split('\n')[0]})\n`);
  }
  // Each Fable step and agent, its role and whether its design was redone (gulnya/usage-improve-11-22 AC-13).
  put('fable.txt', fable({ rows: rows(), tasks, home: ws.home, from: FROM, to: TO }));

  const xs = rows().filter((c) => c.kind === 'call' && c.model !== '<synthetic>');
  const sum = (a, f) => a.reduce((s, c) => s + f(c), 0), ctx = (c) => c.inp + c.cw5 + c.cw1h + c.cr;
  const w = (c) => mult(c.model) * (c.inp + 1.25 * c.cw5 + 2 * c.cw1h + 0.1 * c.cr + 5 * c.out);
  const main = xs.filter((c) => !c.sub), sub = xs.filter((c) => c.sub);
  const summary = [
    `limit week ${FROM} .. ${TO}  →  ${OUT}`,
    `calls ${xs.length} (main ${main.length}, agents ${sub.length}), weight ${(sum(xs, w) / 1e6).toFixed(0)}M Opus-input tokens`,
    `cache read : output ${(sum(xs, (c) => c.cr) / sum(xs, (c) => c.out)).toFixed(0)}:1, avg context per call main ${(sum(main, ctx) / main.length / 1e3).toFixed(0)}k, agents ${(sum(sub, ctx) / sub.length / 1e3).toFixed(0)}k`,
    // E-1: a transcript cut short or unreadable is left out whole and counted.
    `transcripts skipped: ${skipped.cut + skipped.unreadable} (cut short ${skipped.cut}, unreadable ${skipped.unreadable})`,
    limitLine(ws.usage.limitsLog, FROM, TO, xs),
  ];
  const txt = (f) => readFileSync(join(OUT, f), 'utf8').trim().split('\n');
  const ttlLines = readFileSync(join(OUT, 'ttl.txt'), 'utf8').split('\n').filter((l) => /^(main|sub) actual/.test(l));
  // The escalations per trigger (gulnya/enforced-escalation AC-22): k run's climbs and rung runs, the hook's fires and blocks.
  const esc = txt('escalations.txt').map((l) => `escalations: ${l}`);
  const hand = [...txt('quality.txt').map((l) => `kirunak: ${l}`), ...txt('compact.txt').map((l) => `compact.log: ${l}`),
    ...txt('replay.txt').filter((l) => /^measured:/.test(l)).map((l) => `handover ${l}`)];
  // fable.txt's count line, the file named after it (AC-13).
  const fab = `${txt('fable.txt')[0]} (fable.txt)`;
  const all = [...summary, ...ttlLines, ...esc, ...hand, fab].join('\n');
  writeFileSync(join(OUT, 'summary.txt'), all + '\n');
  // Each task's and step's share of the weight above (gulnya/k-usage AC-2, D-3): the same calls, joined to the steps.
  const bt = byTask({ rows: rows(), tasks, home: ws.home, from: FROM, to: TO, tsv: join(OUT, 'tasks.tsv') });
  put('tasks.txt', bt.text);
  // Where the weekly reviews are kept (usage.reviews, gulnya/k-usage AC-6), printed only: the usage-review skill reads it.
  const reviews = `reviews: ${ws.usage.reviews ?? `none named (usage.reviews in ${ws.modulePath})`}`;
  // The workspace's own report of its heavy jobs for the week (usage.heavyReport, niva/android-host-tests-prefs
  // AC-15), its <from> and <to> filled in, printed only: the usage-review skill runs it.
  const heavy = typeof ws.usage.heavyReport === 'string'
    ? `heavy jobs: ${ws.usage.heavyReport.replace(/<from>/g, FROM).replace(/<to>/g, TO)}\n` : '';
  return { from: FROM, to: TO, out: OUT, reviews: ws.usage.reviews, skipped: { cut: skipped.cut, unreadable: skipped.unreadable },
    text: `${all}\n\n${bt.text.trimEnd()}\n\n${heavy}${reviews}` };
}
