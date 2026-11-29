// Falcon's problem journal (Nod plan 4.5): facts on this PC, rotated, kept 7 days, masked. Temp folders only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createJournal, journalDir, keyFact } from '../src/app/journal.js';

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-journal-'));
const lines = (file) => fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));

test('the journal lives in ~/.falcon/logs and writes one line of facts per event', async () => {
  assert.equal(journalDir('C:\\Users\\x'), path.join('C:\\Users\\x', '.falcon', 'logs'));
  const dir = temp();
  const journal = createJournal({ dir });
  journal.record('start', { port: 47615, falcon: '0.4.0' });
  journal.record('Not An Event', { x: 1 });          // refused: not a plain event name
  await journal.flush();
  const rows = lines(path.join(dir, 'journal-0.jsonl'));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].event, 'start');
  assert.deepEqual(rows[0].data, { port: 47615, falcon: '0.4.0' });
  assert.equal(journal.file, path.join(dir, 'journal-0.jsonl'));
});

test('every entry passes the shared redactor: keys and known secrets never reach the file', async () => {
  const dir = temp();
  const journal = createJournal({ dir, knownSecrets: ['my-very-own-secret-value'] });
  journal.record('failure', { message: 'rejected sk-or-v1-abcdefghijklmnopqrstuvwxyz0123456789 and my-very-own-secret-value', token: 'abc123456789', apiKey: 'zzzzzzzzzzzz' });
  await journal.flush();
  const text = fs.readFileSync(path.join(dir, 'journal-0.jsonl'), 'utf8');
  assert.doesNotMatch(text, /sk-or-v1-abc|my-very-own-secret-value|abc123456789|zzzzzzzzzzzz/);
  assert.match(text, /\[hidden\]/);
});

test('a key change is only "set" or "cleared"', () => {
  assert.deepEqual(keyFact('openrouter', 'sk-or-v1-secret'), { key: 'openrouter', change: 'set' });
  assert.deepEqual(keyFact('openai', ''), { key: 'openai', change: 'cleared' });
});

test('long strings are cut and very large entries become {omitted}', async () => {
  const dir = temp();
  const journal = createJournal({ dir });
  journal.record('note', { text: 'x'.repeat(2000) });
  journal.record('big', { parts: Array.from({ length: 50 }, () => Array.from({ length: 50 }, () => 'y'.repeat(400))) });
  await journal.flush();
  const [cut, big] = lines(path.join(dir, 'journal-0.jsonl'));
  assert.ok(cut.data.text.length < 600);
  assert.deepEqual(big.data, { omitted: true, reason: 'too_large' });
});

test('the journal rotates at its size limit and keeps three files', async () => {
  const dir = temp();
  const journal = createJournal({ dir, maxFileBytes: 4096 });
  for (let i = 0; i < 90; i++) journal.record('tick', { i, pad: 'p'.repeat(100) });
  await journal.flush();
  const files = fs.readdirSync(dir).sort();
  assert.deepEqual(files, ['journal-0.jsonl', 'journal-1.jsonl', 'journal-2.jsonl']);
  for (const f of files) assert.ok(fs.statSync(path.join(dir, f)).size <= 4096);
  const snap = await journal.snapshot();
  assert.equal(snap.coverage.truncated, true, 'the oldest file was dropped');
  assert.equal(snap.entries.at(-1).data.i, 89);
});

test('at most 100 entries wait; the rest are counted as dropped', async () => {
  const dir = temp();
  const journal = createJournal({ dir });
  for (let i = 0; i < 150; i++) journal.record('burst', { i });
  const snap = await journal.snapshot();
  assert.equal(snap.entries.length, 100);
  assert.equal(snap.coverage.dropped, 50);
});

test('entries older than 7 days are removed; a snapshot covers the last 24 hours', async () => {
  const dir = temp();
  let now = Date.now() - 8 * 86_400_000;
  const journal = createJournal({ dir, now: () => now });
  journal.record('old', {});
  await journal.flush();
  now = Date.now() - 2 * 86_400_000;
  journal.record('two_days', {});
  await journal.flush();
  now = Date.now();
  journal.record('today', {});
  const day = await journal.snapshot();
  assert.deepEqual(day.entries.map((e) => e.event), ['today']);
  const week = await journal.snapshot({ sinceMs: 7 * 86_400_000 });
  assert.deepEqual(week.entries.map((e) => e.event), ['two_days', 'today']);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'journal-0.jsonl'), 'utf8'), /"old"/);
});

test('a rename held by antivirus is tried again', async () => {
  const dir = temp();
  const journal = createJournal({ dir, maxFileBytes: 4096, retryMs: 5 });
  const real = fs.promises.rename;
  let refused = 0;
  fs.promises.rename = async (...args) => { if (refused < 2) { refused++; throw Object.assign(new Error('busy'), { code: 'EBUSY' }); } return real(...args); };
  try {
    for (let i = 0; i < 60; i++) journal.record('tick', { i, pad: 'p'.repeat(100) });
    await journal.flush();
  } finally { fs.promises.rename = real; }
  assert.equal(refused, 2);
  assert.ok(fs.existsSync(path.join(dir, 'journal-1.jsonl')));
  const snap = await journal.snapshot();
  assert.equal(snap.coverage.dropped, 0);
});

test('unreadable lines are skipped and counted, never fatal', async () => {
  const dir = temp();
  fs.writeFileSync(path.join(dir, 'journal-0.jsonl'), `not json\n${JSON.stringify({ at: Date.now(), event: 'ok', data: null })}\n`);
  const journal = createJournal({ dir });
  const snap = await journal.snapshot();
  assert.deepEqual(snap.entries.map((e) => e.event), ['ok']);
  assert.equal(snap.coverage.dropped, 1);
});
