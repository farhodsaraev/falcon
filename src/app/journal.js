// Adapted from Nod src/server/feedback-log.ts (Apache-2.0); changed: plain JavaScript with node:fs only, one journal per PC in ~/.falcon/logs (no owner hash, no chmod: NTFS ignores it), kept 7 days instead of 1, free event names instead of four fixed ones, no scope ids, strings cut to 500 characters, every entry through Falcon's shared redactor, a retried rename when antivirus holds a file, keyFact() for 'set'/'cleared', and a readable path for "Show the log".
// Falcon's problem journal: one line of facts per event, on this PC only, so the maker can see what went
// wrong when the owner sends a problem report. Facts only: ids, timings, step names, failure kinds, setup and
// update phases, approvals and settings changes. Never chat text, and a key change only as 'set' or 'cleared'.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRedactor } from './redact.js';

const DAY = 86_400_000;
const EVENT = /^[a-z][a-z0-9_.:-]{0,63}$/;
const ENTRY_LIMIT = 65_536;
const STRING_LIMIT = 500;
const BUSY = new Set(['EBUSY', 'EPERM', 'EACCES']);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Where the journal lives: ~/.falcon/logs. */
export function journalDir(home = os.homedir()) {
  return path.join(home, '.falcon', 'logs');
}

/** A key change as a fact: only whether it was set or cleared, never the key. */
export function keyFact(name, value) {
  return { key: String(name || '').slice(0, 40), change: value ? 'set' : 'cleared' };
}

// A bounded copy of the data: facts are small, so long strings are cut and deep or huge values are left out.
function capture(value) {
  let nodes = 0;
  let truncated = false;
  const seen = new WeakSet();
  const omitted = () => { truncated = true; return '[omitted]'; };
  const visit = (item, depth) => {
    if (++nodes > 500 || depth > 6) return omitted();
    if (item === null || item === undefined) return null;
    if (typeof item === 'boolean') return item;
    if (typeof item === 'number') return Number.isFinite(item) ? item : null;
    if (typeof item === 'string') {
      if (item.length <= STRING_LIMIT) return item;
      truncated = true;
      return `${item.slice(0, STRING_LIMIT)}...`;
    }
    if (typeof item !== 'object' || ArrayBuffer.isView(item) || item instanceof ArrayBuffer) return omitted();
    if (seen.has(item)) return omitted();
    seen.add(item);
    if (item instanceof Error) return { name: item.name, message: visit(item.message, depth + 1), code: visit(item.code, depth + 1) };
    if (Array.isArray(item)) {
      const out = item.slice(0, 50).map((x) => visit(x, depth + 1));
      if (item.length > 50) out.push(omitted());
      return out;
    }
    const out = {};
    let count = 0;
    for (const key of Object.keys(item)) {
      if (++count > 50) { out.omitted = omitted(); break; }
      if (key.length > 64) { truncated = true; continue; }
      out[key] = visit(item[key], depth + 1);
    }
    return out;
  };
  return { value: visit(value, 0), truncated };
}

function parseLine(line) {
  try {
    const row = JSON.parse(line);
    if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
    if (typeof row.event !== 'string' || !EVENT.test(row.event) || !Number.isSafeInteger(row.at) || row.at < 0) return null;
    return { at: row.at, event: row.event, data: row.data ?? null };
  } catch { return null; }
}

/**
 * Opens the journal. `dir` is injectable so checks never touch the real ~/.falcon.
 * @returns {{ record(event: string, data?: unknown): void, snapshot(o?: {sinceMs?: number, limit?: number}): Promise<{entries: object[], coverage: object}>, flush(): Promise<void>, close(): Promise<void>, file: string, dir: string }}
 */
export function createJournal({
  dir = journalDir(), now = Date.now, maxFileBytes = 1_048_576, maxFiles = 3, maxPending = 100,
  keepMs = 7 * DAY, knownSecrets = [], redactor = null, retryMs = 100,
} = {}) {
  const redact = redactor || createRedactor({ knownSecrets });
  const file = (index) => path.join(dir, `journal-${index}.jsonl`);
  let dropped = 0;
  let truncated = false;
  let unavailable = false;
  let pending = 0;
  let closed = false;
  let nextPruneAt = 0;
  let tail = Promise.resolve();
  const enqueue = (run) => {
    const result = tail.then(run);
    tail = result.then(() => {}, () => {});
    return result;
  };

  const size = async (index) => { try { return (await fs.promises.stat(file(index))).size; } catch { return -1; } };
  // Antivirus often holds a just-written file for a moment on Windows: try again a few times.
  async function retried(work) {
    for (let attempt = 0; ; attempt++) {
      try { return await work(); } catch (error) {
        if (!BUSY.has(error?.code) || attempt >= 5) throw error;
        await sleep(retryMs * (attempt + 1));
      }
    }
  }
  async function read(index) {
    let text = '';
    try { text = await fs.promises.readFile(file(index), 'utf8'); } catch (error) {
      if (error?.code === 'ENOENT') return { rows: [], invalid: false };
      throw error;
    }
    const rows = [];
    let invalid = false;
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      const row = parseLine(line);
      if (row) rows.push(row); else { invalid = true; dropped++; truncated = true; }
    }
    return { rows, invalid };
  }
  async function prune() {
    await fs.promises.mkdir(dir, { recursive: true });
    const cutoff = now() - keepMs;
    const rows = [];
    for (let index = maxFiles - 1; index >= 0; index--) {
      const stored = await read(index);
      const current = stored.rows.filter((row) => row.at >= cutoff && row.at <= now() + 60_000);
      if (stored.invalid || current.length !== stored.rows.length) {
        if (current.length) await retried(() => fs.promises.writeFile(file(index), current.map((row) => `${JSON.stringify(row)}\n`).join('')));
        else await retried(() => fs.promises.rm(file(index), { force: true }));
      }
      rows.push(...current);
    }
    nextPruneAt = now() + 3_600_000;
    return rows;
  }
  async function rotate() {
    if ((await size(maxFiles - 1)) >= 0) { await retried(() => fs.promises.rm(file(maxFiles - 1), { force: true })); truncated = true; }
    for (let index = maxFiles - 2; index >= 0; index--) {
      if ((await size(index)) >= 0) await retried(() => fs.promises.rename(file(index), file(index + 1)));
    }
  }

  return {
    file: file(0),
    dir,
    record(event, data) {
      if (closed || typeof event !== 'string' || !EVENT.test(event)) return;
      if (pending >= maxPending) { dropped++; return; }
      const at = now();
      let value;
      try {
        const first = capture(data);
        const safe = capture(redact.deep(first.value));
        truncated ||= first.truncated || safe.truncated;
        value = safe.value;
      } catch { dropped++; return; }
      pending++;
      enqueue(async () => {
        try {
          if (now() >= nextPruneAt) await prune();
          const row = { at, event, data: value ?? null };
          let line = `${JSON.stringify(row)}\n`;
          if (Buffer.byteLength(line) > Math.min(ENTRY_LIMIT, maxFileBytes)) {
            row.data = { omitted: true, reason: 'too_large' };
            line = `${JSON.stringify(row)}\n`;
            truncated = true;
          }
          if (Math.max(0, await size(0)) + Buffer.byteLength(line) > maxFileBytes) await rotate();
          await fs.promises.mkdir(dir, { recursive: true });
          await retried(() => fs.promises.appendFile(file(0), line));
        } catch { dropped++; unavailable = true; } finally { pending--; }
      });
    },
    /** The journal's entries since `sinceMs` ago (24 hours by default), oldest first, at most `limit`. */
    snapshot({ sinceMs = DAY, limit = 2000 } = {}) {
      return enqueue(async () => {
        let rows = [];
        try { rows = await prune(); } catch { unavailable = true; }
        const from = now() - sinceMs;
        rows = rows.filter((row) => row.at >= from).sort((a, b) => a.at - b.at);
        return {
          entries: rows.slice(-limit),
          coverage: { hours: Math.round(sinceMs / 3_600_000), dropped, truncated: truncated || rows.length > limit, unavailable },
        };
      });
    },
    flush() { return enqueue(async () => {}); },
    async close() { closed = true; await tail; },
  };
}
