import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
// A check for the maker's copy: an installed Falcon (and its self-repair workshop) has no scripts folder.
const present = fs.existsSync(new URL('../scripts/idle-spend.mjs', import.meta.url));
const { idleSpend } = present ? await import('../scripts/idle-spend.mjs') : {};
const check = present ? test : test.skip;

check('the idle-spend check lists enabled jobs that wake the AI unasked, never the briefing', async () => {
  const now = Date.parse('2026-11-29T12:00:00Z');
  const jobs = [
    { id: 'b', name: 'falcon-morning-briefing', enabled: true },
    { id: 'p', name: 'Proactive check (falcon)', enabled: false, schedule: { kind: 'every', everyMs: 1800000 }, payload: { kind: 'agentTurn' } },
    { id: 'd', name: 'Memory Dreaming Promotion', enabled: true, declarationKey: 'memory-core:memory-dreaming-promotion', schedule: { kind: 'cron', expr: '0 3 * * *' } },
  ];
  const run = async (args) => {
    if (args[1] === 'list') return { code: 0, out: JSON.stringify({ jobs }) };
    return { code: 0, out: JSON.stringify({ entries: [{ runAtMs: now - 3600000 }, { runAtMs: now - 3 * 86400000 }] }) };
  };
  const result = await idleSpend({ run, now });
  assert.equal(result.ok, true);
  assert.deepEqual(result.unasked.map((j) => [j.id, j.kind, j.runs24h]), [['d', 'dreaming', 1]]);
  assert.equal((await idleSpend({ run: async () => ({ code: 1, out: '' }) })).ok, false);
});
