import { appendFileSync, closeSync, fstatSync, mkdirSync, openSync, readSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { expandHome } from './home.mjs';

// The limits log (gulnya/quad-damage AC-9, AC-10; gulnya/k-usage AC-4, D-5): one line a reading of the plan's windows,
// tab-separated: the time in UTC to the second, the week's use and the 5-hour window's, each a whole percent cut at the
// point, the session's label ('-' when none), then when the week and the 5-hour window reset, in UTC to the second
// ('-' when not known; a line from before gulnya/limits-log-flaps has neither column). Quad Damage appends a reading of
// the runner's `limits()`; kirunak's status line tracker (hooks/statusline-track.mjs) appends the status line's when it
// moves the log on; `k usage` reads it. It imports nothing but node: modules and lib/home.mjs, since the tracker runs
// on every status line refresh.

const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const isoSecond = (d) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
const reset = (s) => (Number.isFinite(s) ? isoSecond(new Date(s * 1000)) : '-');

// The line for a reading, without its newline; a window's `resetsAt` is in epoch seconds.
export function limitsLine(reading, { label = '', now = new Date() } = {}) {
  const { week, fiveHour } = reading;
  return [isoSecond(now), Math.trunc(week.used), Math.trunc(fiveHour.used), oneLine(label) || '-',
    reset(week.resetsAt), reset(fiveHour.resetsAt)].join('\t');
}

// A log line as a reading, { week, fiveHour } each { used, resetsAt } with resetsAt null when not known, or null for a
// line that is not one.
export function readLine(line) {
  const [, week, fiveHour, , weekReset, fiveReset] = line.split('\t');
  const at = (r) => (r && r !== '-' && Number.isFinite(Date.parse(r)) ? Date.parse(r) / 1000 : null);
  if (!Number.isFinite(Number(week)) || !Number.isFinite(Number(fiveHour))) return null;
  return {
    week: { used: Number(week), resetsAt: at(weekReset) },
    fiveHour: { used: Number(fiveHour), resetsAt: at(fiveReset) },
  };
}

// The workspace's log: the loaded workspace's `usage.limitsLog` (lib/workspace.mjs: usage.limitsLog, else
// bugs.limitsLog, its older name, else $KIRUNAK_HOME/rate-limits.log); for a workspace object with no `usage` block,
// `bugs.limitsLog` resolved against its module's folder, or ~/...; null when neither names one.
export function limitsLogOf(ws) {
  const own = ws?.usage?.limitsLog;
  if (typeof own === 'string' && own.trim()) return own;
  return typeof ws?.modulePath === 'string' ? pathOf(ws, ws?.bugs?.limitsLog) : null;
}

// A path the workspace names, resolved against its module's folder, or ~/...; null when it names none.
function pathOf(ws, p) {
  if (typeof p !== 'string' || !p.trim()) return null;
  return resolve(typeof ws?.modulePath === 'string' ? dirname(ws.modulePath) : '.', expandHome(p.trim()));
}

// The heavy queue's job log the escalation hook and k run count failed jobs from (gulnya/usage-improve-12-13 AC-5): the
// workspace's `hook.jobLog`, resolved as above; null when it names none.
export const jobLogOf = (ws) => pathOf(ws, ws?.hook?.jobLog);

function append(path, line) {
  try {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, `${line}\n`);
    return line;
  } catch {
    return null;
  }
}

// Appends the reading to the workspace's log → the line written, or null: no log named, a reading that is an error
// (`{ error }`), or a write that failed, which the status line's own writes swallow too. A reading with no 5-hour window
// (fiveHour null, gulnya/five-hour-optional) logs -1 for it, as the status line tracker does.
export function logLimits(ws, reading, { label = '', now = new Date() } = {}) {
  const path = limitsLogOf(ws);
  if (!path || !reading || reading.error) return null;
  return append(path, limitsLine({ ...reading, fiveHour: reading.fiveHour ?? { used: -1 } }, { label, now }));
}

// The log's last line, read from its tail, or '' (no log, an empty one, or one that cannot be read).
export function lastLine(path, tailBytes = 4096) {
  let fd;
  try {
    fd = openSync(path, 'r');
    const size = fstatSync(fd).size;
    const buf = Buffer.alloc(Math.min(size, tailBytes));
    readSync(fd, buf, 0, buf.length, size - buf.length);
    const lines = buf.toString('utf8').split('\n').filter((l) => l.trim());
    return lines.at(-1) ?? '';
  } catch {
    return '';
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// One window of a reading against the log's last line → what the log holds next (gulnya/limits-log-flaps): sessions
// hold readings of different ages, so an idle one's must not take the log back. A later window, its reset over an hour
// after the logged one's (a new 5-hour window resets five hours after the last at the least), is taken as it is; an
// earlier window keeps the log's. Otherwise a fall by more than half is taken as it is: a new window when either reset
// is not known, and with the same reset a reset of the allowance mid-window, which the log must show (gulnya/usage-
// limit-hides-midweek-reset: it kept 97 for 22 hours after one), since a reading only falls with a call of its own
// (`seen` below) and a fresh one is never that far behind. The same window behind by half or less, or level, keeps the
// log's. A window with no figure (-1) never overwrites one that had.
function ahead(was, now) {
  if (!was) return now;
  if (now.used < 0) return was;
  if (was.used < 0) return now;
  if (was.resetsAt !== null && now.resetsAt !== null) {
    if (now.resetsAt > was.resetsAt + 3600) return now;
    if (now.resetsAt < was.resetsAt - 3600) return was;
  }
  if (now.used < was.used / 2) return now;
  return now.used > was.used ? { used: now.used, resetsAt: was.resetsAt ?? now.resetsAt } : was;
}

// Whether two readings are the same: each window's figure and reset alike.
export const sameReading = (a, b) =>
  !!a && !!b && ['week', 'fiveHour'].every((w) => a[w]?.used === b[w]?.used && (a[w]?.resetsAt ?? null) === (b[w]?.resetsAt ?? null));

// Appends the reading to the log at `path` only when it moves the log on: each window's whole percent rises, or its
// window is a new one; the line holds the log's figure for a window the reading is behind in → the line written, or
// null (nothing moved on, or a write that failed). `seen` is the reading the same session's status line showed last:
// a session's reading changes only with a call of its own, so one it already showed is old news and moves nothing.
// That is what keeps an idle session open across a reset from taking the log back when no reset time tells the
// windows apart: its last week's 94 would read as a rise over the new week's 1 (gulnya/limits-log-flaps).
export function logChange(path, reading, { label = '', now = new Date(), seen = null } = {}) {
  if (sameReading(seen, reading)) return null;
  const whole = (w) => ({ used: Math.trunc(w.used), resetsAt: Number.isFinite(w.resetsAt) ? w.resetsAt : null });
  const was = readLine(lastLine(path));
  const next = { week: ahead(was?.week, whole(reading.week)), fiveHour: ahead(was?.fiveHour, whole(reading.fiveHour)) };
  if (was && next.week === was.week && next.fiveHour === was.fiveHour) return null;
  return append(path, limitsLine(next, { label, now }));
}
