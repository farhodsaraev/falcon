// Puts the engine's own name out of what Falcon sends. The user knows him only as Falcon.
// Careful by design: folder names such as ".openclaw" in a file path are left alone, so a path
// Falcon gives the user still leads to the file.
// Also: lines meant only for Falcon's window ([[workshop]], [[did]]) never reach Telegram, and a raw
// "out of credit" error from the AI service becomes one plain sentence.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { secretTextSpans } from './redact.js';

const COMMAND = /`openclaw(?:\s+[^`\n]+)?`/g;                       // `openclaw pairing approve …`
const COMMAND_LINE = /^[ \t>]*(?:\$\s*)?openclaw\s+[a-z][^\n]*$/gm;   // a whole line that is a command
const DOCS_LINK = /\(?<?https?:\/\/(?:docs\.)?openclaw\.ai[^\s)>]*>?\)?/gi;
const NAME = /(?<![\w./\\-])open[- ]?claw(?![\w/\\-])(?:'s|’s)?/gi;  // the name in a sentence, not in a path

// A window-only mark, at the start of a line: the mark and the rest of that line.
const WINDOW_MARK = /^[ \t]*\[\[(?:workshop|did|connect(?::[^\]\n]*)?)\]\][^\n]*$/gim;
const OPEN_WINDOW = { en: 'To finish this, open my window on the computer.', ru: 'Чтобы закончить, откройте моё окно на компьютере.' };

// The AI service refused for money: OpenRouter's 402 "can only afford", an empty balance, a key at its limit.
const CREDIT = /\b402\b|insufficient[ _]credits?|can only afford|insufficient_quota|exceeded your current quota|credit balance is too low|key limit|limit exceeded for this key/i;
const NOTICE = {
  empty: { en: 'My AI account at OpenRouter has run out of credit, sir. Top it up at openrouter.ai/settings/credits.',
    ru: 'На моём счёте ИИ в OpenRouter закончились деньги, сэр. Пополните его на openrouter.ai/settings/credits.' },
  'key-limit': { en: 'My AI key has reached the spending limit set at OpenRouter, sir. Raise it at openrouter.ai/settings/keys.',
    ru: 'Мой ключ ИИ достиг лимита расходов в OpenRouter, сэр. Поднимите его на openrouter.ai/settings/keys.' },
};

const russian = (text) => (text.match(/[а-яё]/gi) || []).length > (text.match(/[a-z]/gi) || []).length;

/** The last credit state Falcon's server saw (credit.json beside his profile): 'ok', 'empty' or 'key-limit'. */
export function lastCreditState(files = creditFiles()) {
  for (const file of files) {
    try { const state = JSON.parse(fs.readFileSync(file, 'utf8')).state; if (typeof state === 'string') return state; } catch { /* next */ }
  }
  return '';
}
function creditFiles() {
  const files = [];
  // Installed: <falcon>/engine/falcon-words/words.js, so his folder is two levels up.
  try { files.push(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'credit.json')); } catch { /* no file url */ }
  files.push(path.join(os.homedir(), '.falcon', 'credit.json'));
  return files;
}

/** One plain sentence in place of a raw "out of credit" error, or null when the text is not one. */
export function creditNotice(text, state = lastCreditState()) {
  if (typeof text !== 'string' || text.length > 600 || !CREDIT.test(text)) return null;
  const lang = russian(text) ? 'ru' : 'en';
  return NOTICE[state === 'key-limit' || /key limit|limit exceeded for this key/i.test(text) ? 'key-limit' : 'empty'][lang];
}

// Keys, passwords, sign-in codes and card numbers never go out in a message. Addresses, e-mail and paths stay.
const KEEP = new Set(['home', 'email', 'ip', 'format']);
export function hideSecrets(text) {
  try {
    const spans = secretTextSpans(text).filter((sp) => !KEEP.has(sp.kind));
    if (!spans.length) return text;
    let out = '';
    let at = 0;
    for (const sp of spans) { out += text.slice(at, sp.start) + '[hidden]'; at = sp.end; }
    return out + text.slice(at);
  } catch { return text; }
}

/**
 * falconWords for a reply that may be an approval card: the "/approve <id> <decision>" commands are kept
 * exactly as written, so the owner can still answer by typing them. Only text changes, never buttons.
 */
export function falconCardWords(text, options) {
  if (typeof text !== 'string' || !/\/approve\b/i.test(text)) return falconWords(text, options);
  const kept = [];
  const held = text.replace(/\/approve(?:@\w+)?[ \t]+[^\s]+(?:[ \t]+(?:allow-once|allow-always|deny|always|once|yes|no))?/gi, (m) => { kept.push(m); return `\u0002${kept.length - 1}\u0002`; });
  const out = falconWords(held, options);
  return typeof out === 'string' ? out.replace(/\u0002(\d+)\u0002/g, (_, i) => kept[Number(i)] ?? '') : out;
}

export function falconWords(text, { creditState } = {}) {
  if (typeof text !== 'string') return text;
  let out = hideSecrets(text);
  // Marks first: a message without the engine's name still must not show them.
  if (/\[\[/.test(out) && WINDOW_MARK.test(out)) {
    WINDOW_MARK.lastIndex = 0;
    const lang = russian(out) ? 'ru' : 'en';
    out = out.replace(WINDOW_MARK, '').replace(/\n{3,}/g, '\n\n').trim();
    out = out ? `${out}\n\n${OPEN_WINDOW[lang]}` : OPEN_WINDOW[lang];
  }
  const notice = creditNotice(out, creditState ?? lastCreditState());
  if (notice) return notice;
  if (!/open[- ]?claw|🦞/i.test(out)) return out;
  return out
    .replace(COMMAND, "Falcon's window")
    .replace(COMMAND_LINE, '')
    .replace(DOCS_LINK, '')
    .replace(NAME, (match) => (/['’]s$/.test(match) ? "Falcon's" : 'Falcon'))
    .replace(/🦞\s?/gu, '')
    .replace(/```\s*```/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]+$/gm, '')
    .trim();
}
