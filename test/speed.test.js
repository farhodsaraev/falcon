// Speed budgets, so no later change or self-repair quietly makes Falcon slower. They cost no AI. The margins
// are wide on purpose: a slow test computer must not fail them, but a real slowdown (ten times) will.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { matchFast, fastLane } from '../src/app/fastlane.js';
import { startServer } from '../src/app/server.js';

const PHRASES = [
  'open excel', 'open chrome', 'close notepad', 'what time is it', 'volume up', 'mute', 'take a screenshot',
  'открой эксель', 'который час', 'сделай громче', 'play some music', 'what is the date today',
  'tell me about the history of the Roman empire in detail', 'send the invoice to Aziz on Telegram',
];

test('speed: recognising an instant request takes well under a millisecond', () => {
  for (const phrase of PHRASES) matchFast(phrase);          // warm up
  const rounds = 200;
  const start = process.hrtime.bigint();
  for (let i = 0; i < rounds; i++) for (const phrase of PHRASES) matchFast(phrase);
  const perPhraseMs = Number(process.hrtime.bigint() - start) / 1e6 / (rounds * PHRASES.length);
  assert.ok(perPhraseMs < 2, `about ${perPhraseMs.toFixed(3)} ms per phrase`);
});

test('speed: an instant answer, with a stand-in for the script it runs, comes in under 300 ms', async () => {
  const run = async () => ({ code: 0, out: JSON.stringify({ ok: true }) });
  const start = Date.now();
  await fastLane('what time is it', { packDir: os.tmpdir(), run, now: new Date('2026-11-29T09:30:00') });
  await fastLane('open excel', { packDir: os.tmpdir(), run });
  assert.ok(Date.now() - start < 300, `${Date.now() - start} ms`);
});

test('speed: the window server is ready in under 1.5 s', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-speed-'));
  const start = Date.now();
  const server = await startServer({ engine: {
    fastLane: async () => null,
    directLine: null,
    findEngine: () => null,
    profileFile: () => path.join(dir, 'profile.json'),
    envFile: () => path.join(dir, '.env'),
    readGateway: () => null,
    engineReady: async () => false,
    runEngine: async () => ({ code: 0, out: '' }),
    fetch: async () => { throw new Error('offline'); },
  } });
  const ms = Date.now() - start;
  try {
    const page = await fetch(`http://127.0.0.1:${server.port}/`);
    assert.equal(page.status, 200);
    assert.ok(ms < 1500, `${ms} ms`);
  } finally { await server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// The window's own files: their total size is kept within 10% of a recorded budget. Raise the budget on
// purpose (and say why in the commit) when a feature needs it.
const UI_BUDGET_BYTES = 340000;   // Stage 7 (2026-11-30): first-run choices, introduction, starters, AI health chip, key list, OpenRouter sign-in
test('speed: the window\'s files stay within their size budget', () => {
  const ui = fileURLToPath(new URL('../ui/', import.meta.url));
  let total = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(js|css|html)$/.test(entry.name)) total += fs.statSync(full).size;
    }
  };
  walk(ui);
  assert.ok(total <= UI_BUDGET_BYTES * 1.1, `the window's files are ${total} bytes; the budget is ${UI_BUDGET_BYTES} (+10%)`);
});
