// What Falcon relies on in his engine, checked against the installed engine's own documentation.
// When an engine update renames a setting, a hook or a command Falcon uses, this fails before a customer
// finds out. It reads only the engine's docs folder; nothing is started. On a computer without the engine
// (the GitHub checks), it is skipped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { findEngine } from '../src/app/engine.js';

function engineDocs() {
  try {
    const engine = findEngine();
    const entry = engine?.prefix?.[0] || engine?.command || '';
    let dir = path.dirname(entry);
    for (let i = 0; i < 4 && dir; i++) {
      if (fs.existsSync(path.join(dir, 'docs', 'docs_map.md'))) return path.join(dir, 'docs');
      dir = path.dirname(dir);
    }
  } catch { /* no engine */ }
  return null;
}
const docs = engineDocs();

function allDocs(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) allDocs(full, out);
    else if (entry.name.endsWith('.md')) out.push(fs.readFileSync(full, 'utf8'));
  }
  return out;
}

// Each entry: what Falcon uses, and where (so a failure says what to fix).
const SETTINGS = [
  ['browser.defaultProfile', 'install-falcon.mjs'],
  ['evaluateEnabled', 'install-falcon.mjs: no page scripts in his Chrome'],
  ['strictInlineEval', 'install-falcon.mjs'],
  ['loopDetection', 'install-falcon.mjs'],
  ['dreaming.enabled', 'install-falcon.mjs: no nightly dream diary'],
  ['agents.defaults.timeoutSeconds', 'install-falcon.mjs'],
  ['runTimeoutSeconds', 'install-falcon.mjs'],
  ['bootstrapMaxChars', 'install-falcon.mjs'],
  ['bootstrapTotalMaxChars', 'the rules size limit (principle 11)'],
  ['tools.toolSearch', 'install-falcon.mjs'],
  ['groupPolicy', 'install-falcon.mjs: Telegram'],
  ['linkPreview', 'install-falcon.mjs: Telegram'],
  ['chunkMode', 'install-falcon.mjs: Telegram'],
  ['mediaMaxMb', 'install-falcon.mjs: Telegram'],
  ['ownerAllowFrom', 'install-falcon.mjs and server.js: the Telegram owner'],
  ['tokenFile', 'server.js: the Telegram bot token file'],
  ['skills.workshop', 'install-falcon.mjs'],
];
const HOOKS = [
  ['message_sending', 'engine-addon/index.js'],
  ['reply_payload_sending', 'engine-addon/index.js'],
  ['before_tool_call', 'the gate (Stage 3)'],
  ['requireApproval', 'the gate (Stage 3)'],
  ['agentToolResultMiddleware', 'outside text marked as data (Stage 6)'],
  ['before_prompt_build', 'Stage 6'],
  ['llm_output', 'the spending record (Stage 10)'],
];
const COMMANDS = [
  ['automations disable', 'install-falcon.mjs: switching off the unasked jobs'],
  ['--light-context', 'server.js: the morning briefing'],
  ['--tools', 'server.js: the morning briefing'],
  ['paste-api-key', 'server.js: keys on standard input'],
  ['secrets', 'install-falcon.mjs: tools.deny'],
];

test('the engine still documents every setting, hook and command Falcon uses', { skip: !docs && 'engine contract: no engine is installed on this computer' }, () => {
  const text = allDocs(docs).join('\n');
  const missing = [...SETTINGS, ...HOOKS, ...COMMANDS].filter(([name]) => !text.includes(name)).map(([name, where]) => `${name} (${where})`);
  assert.deepEqual(missing, [], `the engine no longer documents: ${missing.join(', ')}`);
});

test('the engine still creates the "Proactive check" job that Falcon switches off', { skip: !docs && 'engine contract: no engine is installed on this computer' }, () => {
  const text = fs.readFileSync(path.join(docs, 'gateway', 'heartbeat.md'), 'utf8');
  assert.match(text, /Proactive check/, 'if the job is renamed, update unaskedJob() in install-falcon.mjs');
});
