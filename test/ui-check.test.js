// The pure parts of the window smoke check (scripts/ui-check.mjs). The check itself drives headless Edge
// and runs as its own CI step, not here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
// A check for the maker's copy: an installed Falcon (and its self-repair workshop) has no scripts folder.
const present = fs.existsSync(new URL('../scripts/ui-check.mjs', import.meta.url));
const { STATES, BUDGETS, parseDevToolsActivePort, budgetProblems, findEdge, sampleChats, parseArgs } = present ? await import('../scripts/ui-check.mjs') : {};
const check = present ? test : test.skip;

check('ui-check: covers the nine window states the plan names, each with a unique name', () => {
  const names = STATES.map((s) => s.name);
  assert.deepEqual(names, ['empty-chat', 'long-russian-answer', 'approval-cards', 'error-line', 'fifty-past-chats', 'show-more', 'voice-listening', 'first-run-choices', 'introduction']);
  assert.equal(new Set(names).size, names.length);
  for (const s of STATES) {
    assert.match(s.query, /^screen=(main|setup|intro)/);
    assert.ok(s.width >= 320);
  }
  assert.equal(STATES.find((s) => s.name === 'fifty-past-chats').chats, 50);
});

check('ui-check: reads the DevToolsActivePort file and refuses anything else', () => {
  assert.deepEqual(parseDevToolsActivePort('53211\n/devtools/browser/0b1c-22\n'), { port: 53211, path: '/devtools/browser/0b1c-22' });
  assert.deepEqual(parseDevToolsActivePort('9222\r\n/devtools/browser/x'), { port: 9222, path: '/devtools/browser/x' });
  for (const bad of ['', '53211', 'abc\n/devtools/browser/x', '0\n/devtools/browser/x', '70000\n/devtools/browser/x', '9222\n/json', null]) {
    assert.equal(parseDevToolsActivePort(bad), null, String(bad));
  }
});

check('ui-check: budgets pass within limits and name each one exceeded', () => {
  assert.deepEqual(budgetProblems({ firstPaintMs: 120, interactiveMs: 300, elements: 500 }), []);
  const over = budgetProblems({ firstPaintMs: BUDGETS.firstPaintMs, interactiveMs: BUDGETS.interactiveMs + 1, elements: BUDGETS.elements });
  assert.equal(over.length, 3);
  assert.match(over[0], /first paint/);
  assert.match(over[1], /ready to use/);
  assert.match(over[2], /page elements/);
  assert.deepEqual(budgetProblems({}), ['no first paint was recorded', 'the page element count could not be read']);
  assert.deepEqual(budgetProblems({ firstPaintMs: 2000, elements: 10 }, { firstPaintMs: 3000, elements: 20, interactiveMs: 1 }), []);
});

check('ui-check: finds Edge in Program Files, or says there is none', () => {
  const x86 = path.join('C:\\PF86', 'Microsoft', 'Edge', 'Application', 'msedge.exe');
  assert.equal(findEdge({ 'ProgramFiles(x86)': 'C:\\PF86', ProgramFiles: 'C:\\PF' }, (f) => f === x86), x86);
  assert.equal(findEdge({}, () => false), null);
});

check('ui-check: made-up chats and command-line options', () => {
  const chats = sampleChats(50, Date.parse('2026-11-30T12:00:00Z'));
  assert.equal(chats.length, 50);
  assert.equal(new Set(chats.map((c) => c.id)).size, 50);
  assert.ok(chats.every((c) => c.title && c.exchanges.length === 1 && !Number.isNaN(Date.parse(c.date))));
  assert.deepEqual(parseArgs(['--out', 'shots', '--edge', 'e.exe']), { out: 'shots', edge: 'e.exe' });
  assert.deepEqual(parseArgs([]), { out: '', edge: '' });
});
