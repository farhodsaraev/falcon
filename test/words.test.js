import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { falconWords } from '../falcon-agent/engine-addon/words.js';
import addon from '../falcon-agent/engine-addon/index.js';
import { patchPairingText } from '../falcon-agent/engine-addon/pairing.js';
// A made-up OpenRouter key, put together at run time so the repository's secret scanner does not mistake it for a real one.
const FAKE_OR_KEY = ['sk-or-', 'v1-', '0123456789abcdef'.repeat(4)].join('');

test('the engine\'s name never reaches the user', () => {
  assert.equal(falconWords('OpenClaw could not reply. Try again.'), 'Falcon could not reply. Try again.');
  assert.equal(falconWords('OpenClaw is busy. Check status before trying again.'), 'Falcon is busy. Check status before trying again.');
  assert.equal(falconWords('Ask the person who manages OpenClaw for access.'), 'Ask the person who manages Falcon for access.');
  assert.equal(falconWords('🦞 OpenClaw 2026.11.4 status'), 'Falcon 2026.11.4 status');
  assert.equal(falconWords("Open-Claw's memory"), "Falcon's memory");
  assert.equal(falconWords('Run `openclaw doctor --fix` to repair it.'), "Run Falcon's window to repair it.");
  assert.equal(falconWords('Fix it with:\n```\nopenclaw pairing approve telegram AB12CD34\n```\nThanks'), 'Fix it with:\n\nThanks');
  assert.equal(falconWords('Details: https://docs.openclaw.ai/cli/status'), 'Details:');
  for (const reply of [falconWords('Done, sir.'), falconWords('')]) assert.doesNotMatch(reply, /claw/i);
});

test('file paths and ordinary words are left alone', () => {
  const p = 'Saved to C:\\Users\\anna\\.openclaw\\workspace\\report.pdf and ~/.openclaw/workspace/notes.md';
  assert.equal(falconWords(p), p);
  assert.equal(falconWords('The crab has a claw.'), 'The crab has a claw.');
  assert.equal(falconWords(42), 42);
});

test('the add-on rewrites outgoing messages and leaves clean ones untouched', () => {
  const hooks = {};
  addon.register({ on: (name, handler) => { hooks[name] = handler; } });
  assert.deepEqual(hooks.message_sending({ to: 'x', content: 'OpenClaw could not reply.' }), { content: 'Falcon could not reply.' });
  assert.equal(hooks.message_sending({ to: 'x', content: 'Hello, sir.' }), undefined);
  assert.deepEqual(hooks.reply_payload_sending({ payload: { text: 'OpenClaw is busy.', mediaUrl: 'a.png' } }), { payload: { text: 'Falcon is busy.', mediaUrl: 'a.png' } });
  assert.equal(hooks.reply_payload_sending({ payload: { mediaUrl: 'a.png' } }), undefined);
});

const ENGINE_PAIRING = `import { t as formatCliCommand } from "./command-format-CMLYVZ3m.mjs";
//#region src/pairing/pairing-messages.ts
function buildPairingReply(params) {
	const { channel, idLine, code } = params;
	return [
		"OpenClaw: access not configured.",
		"",
		idLine,
		"Pairing code:",
		"\`\`\`",
		code,
		"\`\`\`",
		"",
		"Ask the bot owner to approve with:",
		"\`\`\`",
		formatCliCommand(\`openclaw pairing approve \${channel} \${code}\`),
		"\`\`\`"
	].join("\\n");
}
//#endregion
export { buildPairingReply as t };
`;

test('the first Telegram reply is put into Falcon\'s words, once, and an unknown text is left alone', async () => {
  const engine = fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-engine-'));
  fs.mkdirSync(path.join(engine, 'dist'));
  const file = path.join(engine, 'dist', 'pairing-messages-6LIQ19EB.mjs');
  fs.writeFileSync(file, ENGINE_PAIRING);
  fs.writeFileSync(path.join(engine, 'dist', 'command-format-CMLYVZ3m.mjs'), 'export const t = (s) => s;');
  assert.equal(patchPairingText(engine), 'done');
  const { t: reply } = await import(`file:///${file.replace(/\\/g, '/')}`);
  const text = reply({ channel: 'telegram', idLine: 'Your id: 1', code: 'AB12CD34' });
  assert.match(text, /this is Falcon/);
  assert.match(text, /AB12CD34/);
  assert.doesNotMatch(text, /claw|approve with/i);
  assert.equal(patchPairingText(engine), 'already');

  fs.writeFileSync(file, 'function buildPairingReply(params) { return ["Something else entirely"].join("\\n"); }');
  assert.equal(patchPairingText(engine), 'skipped');
  assert.equal(patchPairingText(path.join(engine, 'missing')), 'skipped');
  fs.rmSync(engine, { recursive: true, force: true });
});

test('window-only marks never reach Telegram, even without the engine name', async () => {
  const { falconWords } = await import('../falcon-agent/engine-addon/words.js');
  assert.equal(falconWords('I can do that in my workshop.\n[[workshop]] Make the clock bigger', { creditState: 'ok' }),
    'I can do that in my workshop.\n\nTo finish this, open my window on the computer.');
  assert.equal(falconWords('[[did]] opened Excel', { creditState: 'ok' }), 'To finish this, open my window on the computer.');
  assert.match(falconWords('Сделаю это в мастерской.\n[[workshop]] часы', { creditState: 'ok' }), /откройте моё окно/);
  // Brackets inside ordinary text stay.
  assert.equal(falconWords('Use [[double brackets]] like this', { creditState: 'ok' }), 'Use [[double brackets]] like this');
  assert.equal(falconWords('Plain answer.', { creditState: 'ok' }), 'Plain answer.');
});

test('a raw out-of-credit error becomes one plain sentence', async () => {
  const { falconWords, creditNotice } = await import('../falcon-agent/engine-addon/words.js');
  const raw = '402 This request requires more credits, or fewer max_tokens. You requested up to 4096 tokens, but can only afford 1200.';
  assert.match(falconWords(raw, { creditState: 'empty' }), /run out of credit, sir\. Top it up at openrouter\.ai\/settings\/credits/);
  assert.match(falconWords(raw, { creditState: 'key-limit' }), /spending limit set at OpenRouter/);
  assert.match(falconWords('Error: insufficient_quota', { creditState: '' }), /run out of credit/);
  // An ordinary answer that mentions credit is not touched, nor a long one.
  assert.equal(creditNotice('Your credit card statement arrives on the 5th.', 'ok'), null);
  assert.equal(creditNotice(`402 ${'x'.repeat(700)}`, 'empty'), null);
});

test('keys never go out in a message, but ordinary details stay', async () => {
  const { falconWords } = await import('../falcon-agent/engine-addon/words.js');
  const out = falconWords(`Your key is sk-or-v1-${'a1'.repeat(32)} and the bot is 123456789:AAEabcdefghijklmnopqrstuvwxyz0123456.`, { creditState: 'ok' });
  assert.doesNotMatch(out, /sk-or-v1-a1|AAEabcdef/);
  assert.match(out, /\[hidden\]/);
  assert.equal(falconWords('Write to bob@example.com about C:\Users\Bob\Desktop\plan.docx', { creditState: 'ok' }), 'Write to bob@example.com about C:\Users\Bob\Desktop\plan.docx');
});

test('the add-on carries the same redactor as the server', () => {
  const a = fs.readFileSync(new URL('../src/app/redact.js', import.meta.url));
  const b = fs.readFileSync(new URL('../falcon-agent/engine-addon/redact.js', import.meta.url));
  assert.ok(a.equals(b), 'falcon-agent/engine-addon/redact.js must be a byte-for-byte copy of src/app/redact.js');
});

test('an approval card on the phone keeps its buttons: only the text is put into Falcon\'s words', () => {
  const hooks = {};
  addon.register({ on: (name, handler) => { hooks[name] = handler; } });
  const presentation = { blocks: [{ type: 'buttons', buttons: [{ label: 'Allow once', value: '/approve 3f2a9c1e-7b4d-4e8a-9c2b-1a2b3c4d5e6f allow-once', style: 'primary' }, { label: 'Deny', value: '/approve 3f2a9c1e-7b4d-4e8a-9c2b-1a2b3c4d5e6f deny', style: 'danger' }] }] };
  const interactive = { blocks: [{ type: 'buttons', buttons: [{ label: 'Allow once', value: 'ap:3f2a9c1e:once' }] }] };
  const channelData = { telegram: { reply_markup: { inline_keyboard: [[{ text: 'Allow once', callback_data: 'ap:3f2a9c1e:once' }]] } } };
  const payload = {
    text: 'OpenClaw wants to run a step.\nKey: ' + FAKE_OR_KEY + '\nReply /approve 3f2a9c1e-7b4d-4e8a-9c2b-1a2b3c4d5e6f allow-once',
    presentation: structuredClone(presentation), interactive: structuredClone(interactive), channelData: structuredClone(channelData), replyToId: '42',
  };
  const out = hooks.reply_payload_sending({ payload, kind: 'final', channel: 'telegram' }).payload;
  assert.deepEqual(out.presentation, presentation, 'presentation and its buttons are untouched');
  assert.deepEqual(out.interactive, interactive);
  assert.deepEqual(out.channelData, channelData, 'the button data is untouched');
  assert.equal(out.replyToId, '42');
  assert.match(out.text, /^Falcon wants to run a step\./);
  assert.doesNotMatch(out.text, /sk-or-v1/, 'secrets are masked in the text');
  assert.match(out.text, /\/approve 3f2a9c1e-7b4d-4e8a-9c2b-1a2b3c4d5e6f allow-once$/, 'the typed command still works');
  assert.equal(hooks.reply_payload_sending({ payload: { text: 'Done, sir.', presentation } }), undefined, 'a clean card is left alone');
});

test('a fault in the word filter stops the message instead of letting it out unchecked', () => {
  const hooks = {};
  addon.register({ on: (name, handler) => { hooks[name] = handler; } });
  const evil = { get content() { throw new Error('boom'); } };
  assert.equal(hooks.message_sending(evil).cancel, true);
  assert.equal(hooks.reply_payload_sending({ get payload() { throw new Error('boom'); } }).cancel, true);
});
