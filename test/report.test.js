// "Save a problem report" (Nod plan 4.6): one masked zip with facts, never chat text. Temp folders only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildReport, clip, cleanEngineZip, modelName, readZip, reportCleaner, reportName, saveReport, REPORT_BYTES, REPORT_SECTIONS } from '../src/app/report.js';
import { createJournal } from '../src/app/journal.js';
import { zip } from '../falcon-agent/skills-common/documents/make-document.mjs';
import { startServer } from '../src/app/server.js';

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-report-'));
const SECRET = 'sk-or-v1-0123456789abcdefghijklmnopqrstuvwxyz0123';
const HOME = 'C:\\Users\\Alex Brown\\AppData\\Local\\Temp\\x.log';

test('privacy helpers: model names from known words only, long text keeps its start and end', () => {
  assert.equal(modelName('openrouter/anthropic/claude-sonnet-4.6'), 'openrouter/anthropic/claude-sonnet-4.6');
  assert.equal(modelName('my-secret-project/model'), null);
  assert.equal(clip('short'), 'short');
  const long = clip('a'.repeat(3000) + 'b'.repeat(5000));
  assert.equal(long.truncated, true);
  assert.equal(long.preview.length, 4000);
  assert.match(long.tail, /^b+$/);
  const clean = reportCleaner([]);
  assert.doesNotMatch(clean.text(`${HOME} mail me at owner@example.com ${SECRET}`), /Alex|owner@example\.com|sk-or-v1-0123/);
});

test('the report: journal deduplicated with counts, aliases, ages, flags, masked, no chat text', async () => {
  const dir = temp();
  const now = Date.now();
  const journal = createJournal({ dir });
  for (let i = 0; i < 3; i++) journal.record('failure', { what: 'engine_patches', error: { name: 'Error', code: 'EPERM', message: `could not write ${HOME}` } });
  journal.record('approval', { kind: 'exec', decision: 'allow-once', session: 'agent:main:falcon-window', when: new Date(now - 60000).toISOString() });
  journal.record('approval', { kind: 'exec', decision: 'deny', session: 'agent:main:telegram-123' });
  const logFile = path.join(dir, 'falcon-install.log');
  fs.writeFileSync(logFile, `2026-11-29T10:00:00Z Installing into ${HOME}\nKey ${SECRET} saved\n`);
  const { json, sections } = await buildReport({
    now, app: { version: '0.4.0', falconEngine: '2026.11.5' }, engineVersion: '2026.11.5',
    model: 'openrouter/anthropic/claude-sonnet-4.6', provider: 'openrouter', engineState: 'ready',
    settings: { aiKeyOpenRouter: SECRET, telegram: false }, personal: [{ id: 'a', title: 'Greet me as Alex', state: 'applied' }],
    repair: { phase: 'ready', request: 'make the window blue', startedAt: now - 5000 },
    journal: (o) => journal.snapshot(o), installLogFile: logFile,
    windowErrors: [{ type: 'error', message: `boom at ${HOME}`, count: 2, ageMs: 1000 }],
    knownSecrets: [SECRET],
  });
  const report = JSON.parse(json);
  assert.equal(report.format, 'falcon-problem-report-v1');
  assert.equal(report.chatTextIncluded, false);
  assert.equal(report.system.falcon, '0.4.0');
  assert.equal(report.system.engineTestedWith, '2026.11.5');
  assert.equal(report.runtime.model, 'openrouter/anthropic/claude-sonnet-4.6');
  assert.equal(report.runtime.engine, 'ready');
  assert.deepEqual(report.settings, { aiKeyOpenRouter: 'yes', telegram: 'no' });
  assert.deepEqual(report.changes.personal, { applied: 1 });
  assert.equal(report.changes.repair.phase, 'ready');
  assert.equal(report.failures.length, 1);
  assert.equal(report.failures[0].count, 3);
  assert.deepEqual(report.journal.map((e) => e.data.session), ['s1', 's2']);
  assert.ok(Number.isInteger(report.journal[0].data.when.ageMs), 'a time becomes an age');
  assert.equal(report.usage.failure, 3);
  assert.equal(report.installLog.length, 2);
  assert.ok(report.installLog[0].ageMs > 0);
  assert.equal(report.windowErrors[0].count, 2);
  assert.equal(sections.failures.rows, 1);
  for (const leak of ['Alex', 'sk-or-v1-0123', 'Greet me', 'make the window blue', 'falcon-window', 'telegram-123']) assert.ok(!json.includes(leak), leak);
});

test('the report stays within 512 KB, dropping the oldest ordinary events first', async () => {
  const dir = temp();
  const journal = createJournal({ dir, maxPending: 2000, maxFileBytes: 4_194_304 });
  for (let i = 0; i < 1500; i++) journal.record('tick', { i, pad: `${i} ${'q'.repeat(480)}` });
  journal.record('failure', { what: 'kept', error: { message: 'kept' } });
  const { json, sections } = await buildReport({ journal: (o) => journal.snapshot({ ...o, limit: 5000 }) });
  assert.ok(Buffer.byteLength(json) <= REPORT_BYTES);
  assert.equal(sections.journal.truncated, true);
  assert.equal(JSON.parse(json).failures.length, 1, 'failures are protected');
});

test('the engine export is cleaned again: text masked, other files left out', () => {
  const clean = reportCleaner([SECRET]);
  const original = zip({ 'summary.md': `Home ${HOME}, key ${SECRET}`, 'bundle/stability.json': '{"ok":true}', 'heap.bin': Buffer.from([1, 2, 3]) });
  const entries = Object.fromEntries(readZip(cleanEngineZip(original, clean)).map((e) => [e.name, e.data.toString('utf8')]));
  assert.deepEqual(Object.keys(entries).sort(), ['bundle/stability.json', 'left-out.txt', 'summary.md']);
  assert.doesNotMatch(entries['summary.md'], /Alex|sk-or-v1-0123/);
  assert.match(entries['left-out.txt'], /heap\.bin/);
});

test('saved as "Falcon problem report <date>.zip", never over an older one', async () => {
  const folder = temp();
  const first = await saveReport({ folder, now: Date.parse('2026-11-29T12:00:00'), exportEngine: async (out) => { fs.writeFileSync(out, zip({ 'summary.md': 'fine' })); return true; } });
  assert.equal(first.ok, true);
  assert.equal(first.name, 'Falcon problem report 2026-11-29.zip');
  const inside = readZip(fs.readFileSync(first.path)).map((e) => e.name);
  assert.deepEqual(inside, ['README.txt', 'report.json', 'engine-diagnostics.zip']);
  assert.equal(first.sections.engineDiagnostics.status, 'collected');
  assert.equal(reportName(folder, Date.parse('2026-11-29T13:00:00')), 'Falcon problem report 2026-11-29 (2).zip');
  const second = await saveReport({ folder, now: Date.parse('2026-11-29T13:00:00'), exportEngine: async () => false });
  assert.equal(second.name, 'Falcon problem report 2026-11-29 (2).zip');
  assert.equal(second.sections.engineDiagnostics.status, 'unavailable');
  assert.deepEqual(readZip(fs.readFileSync(second.path)).map((e) => e.name), ['README.txt', 'report.json']);
});

// ---- The routes, with a stand-in engine and temp folders ----
const tmp = temp();
const journal = createJournal({ dir: path.join(tmp, 'logs') });
const engineCalls = [];
const engine = {
  findEngine: () => ({ command: 'node', prefix: [] }),
  fastLane: async () => null,
  directLine: null,
  journal,
  workspaceDir: () => tmp,
  voiceKey: { get: async () => null, set: async () => {} },
  profileFile: () => path.join(tmp, 'profile.json'),
  envFile: () => path.join(tmp, 'engine.env'),
  readGateway: () => ({ port: 1, token: 'gw-token-0123456789' }),
  engineReady: async () => true,
  readChanges: () => [],
  reportFolder: () => path.join(tmp, 'Desktop'),
  installLogFile: () => path.join(tmp, 'no-install.log'),
  installFalcon: async () => ({ ok: true }),
  runEngine: async (args) => {
    engineCalls.push(args);
    if (args.slice(0, 3).join(' ') === 'gateway diagnostics export') { fs.writeFileSync(args[args.indexOf('--output') + 1], zip({ 'summary.md': `token gw-token-0123456789 ${HOME}` })); return { code: 0, out: '' }; }
    return { code: 0, out: '{}' };
  },
};
const server = await startServer({ engine });
after(() => server.close());
const call = (method, route, body) => fetch(`http://127.0.0.1:${server.port}${route}`, {
  method, headers: { 'Content-Type': 'application/json', 'X-Falcon-Token': server.token }, body: body ? JSON.stringify(body) : undefined,
}).then((r) => r.json());

test('POST /api/journal keeps the window\'s last errors (masked) and is rate-limited', async () => {
  assert.equal((await call('POST', '/api/journal', { errors: [{ type: 'error', message: `bad ${SECRET}`, count: 1, ageMs: 10 }] })).ok, true);
  assert.equal((await call('POST', '/api/journal', { errors: [{ type: 'error', message: 'again' }] })).ok, false, 'a second post within 5 seconds waits');
  await journal.flush();
  const text = fs.readFileSync(journal.file, 'utf8');
  assert.match(text, /window_error/);
  assert.doesNotMatch(text, /sk-or-v1-0123/);
});

test('GET /api/report lists the sections; POST saves the zip, offers it to the Show button, with the engine export', async () => {
  const listed = await call('GET', '/api/report');
  assert.deepEqual(listed.sections.map((s) => s.name), REPORT_SECTIONS.map(([n]) => n));
  const saved = await call('POST', '/api/report');
  assert.equal(saved.ok, true, saved.error);
  assert.match(saved.name, /^Falcon problem report \d{4}-\d{2}-\d{2}\.zip$/);
  assert.equal(path.dirname(saved.path), path.join(tmp, 'Desktop'));
  assert.ok(engineCalls.some((a) => a.slice(0, 3).join(' ') === 'gateway diagnostics export'));
  const files = Object.fromEntries(readZip(fs.readFileSync(saved.path)).map((e) => [e.name, e.data]));
  const report = JSON.parse(files['report.json'].toString('utf8'));
  assert.equal(report.windowErrors.length, 1);
  assert.equal(report.settings.engineSetUp, 'yes');
  assert.equal(report.coverage.sections.installLog.status, 'not-found');
  const inner = readZip(files['engine-diagnostics.zip']).find((e) => e.name === 'summary.md').data.toString('utf8');
  assert.doesNotMatch(inner, /gw-token-0123456789|Alex/);
  // The file can now be shown with the existing Show route (reveal is not pressed here: no Explorer in checks).
  const show = await call('POST', '/api/journal/show');
  assert.equal(show.ok, true);
  assert.equal(show.path, journal.file);
});
