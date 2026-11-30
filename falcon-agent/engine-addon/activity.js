// The outcome log: one JSON line per committing step (send, delete, schedule, change) in
// <falcon folder>/activity.jsonl, so after a stop, a timeout or a crash the owner can see what started and
// how it ended. States: running, done, failed, unknown, declined, not-run, may-have-run.
// The gate (guard.js) writes the lines; Falcon's window reads them. The file keeps about 500 lines.
// Every function here swallows its own errors: a log that cannot be written never stops the gate.
import fs from 'node:fs';
import path from 'node:path';

export const KEEP_LINES = 500;

function readLines(file) {
  try {
    return fs.readFileSync(file, 'utf8').split('\n').filter((line) => line.trim());
  } catch {
    return [];
  }
}

function writeLines(file, lines) {
  const kept = lines.slice(-KEEP_LINES);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, kept.length ? `${kept.join('\n')}\n` : '');
  try {
    fs.renameSync(temp, file);
  } catch {
    // Windows can refuse a rename onto a file another process holds open: write in place instead.
    fs.writeFileSync(file, kept.length ? `${kept.join('\n')}\n` : '');
    fs.rmSync(temp, { force: true });
  }
}

function parse(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

/** Adds one line: {at, toolCallId, runId, sessionKey, title, class, state}. */
export function appendActivity(file, entry, { now = Date.now() } = {}) {
  try {
    const line = {
      at: new Date(now).toISOString(),
      toolCallId: String(entry.toolCallId || ''),
      runId: String(entry.runId || ''),
      sessionKey: String(entry.sessionKey || ''),
      title: String(entry.title || '').slice(0, 300),
      class: String(entry.class || 'commit'),
      state: String(entry.state || 'running'),
      ...(entry.reason ? { reason: String(entry.reason).slice(0, 400) } : {}),
    };
    const lines = readLines(file);
    lines.push(JSON.stringify(line));
    if (lines.length > KEEP_LINES + 50) writeLines(file, lines);
    else {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.appendFileSync(file, `${JSON.stringify(line)}\n`);
    }
    return true;
  } catch {
    return false;
  }
}

/** Sets the state of the newest line for this step (by toolCallId) that is still running. */
export function settleActivity(file, toolCallId, state, { now = Date.now(), from = ['running'] } = {}) {
  try {
    if (!toolCallId) return false;
    const lines = readLines(file);
    for (let i = lines.length - 1; i >= 0; i--) {
      const entry = parse(lines[i]);
      if (!entry || entry.toolCallId !== String(toolCallId)) continue;
      if (!from.includes(entry.state)) return false;
      entry.state = state;
      entry.endedAt = new Date(now).toISOString();
      lines[i] = JSON.stringify(entry);
      writeLines(file, lines);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/** At start: a step still marked running when the engine stopped may have run. Returns how many. */
export function markLeftovers(file) {
  try {
    const lines = readLines(file);
    let changed = 0;
    const out = lines.map((line) => {
      const entry = parse(line);
      if (!entry || entry.state !== 'running') return line;
      changed++;
      return JSON.stringify({ ...entry, state: 'may-have-run' });
    });
    if (changed || lines.length > KEEP_LINES) writeLines(file, out);
    return changed;
  } catch {
    return 0;
  }
}

export function readActivity(file) {
  return readLines(file).map(parse).filter(Boolean);
}
