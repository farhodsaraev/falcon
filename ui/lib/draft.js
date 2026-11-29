// Adapted from Nod src/web/lib/chat-draft.ts and src/web/components/composer.tsx (Apache-2.0); changed: plain-text draft per chat in a debounced store with Falcon's secret filter, and the Enter key rule, without React or the rich-text editor
// The unsent text in the message box, kept per chat on this PC so a reload, an update restart or a failed
// request does not lose it. Text that looks like a key, a token, a password or a sign-in code is never kept:
// the window's storage is a plain file on disk.
export const DRAFT_PREFIX = 'falcon-draft-';

const SECRET_SHAPES = [
  /\bsk-[A-Za-z0-9_-]{8,}/,                       // OpenAI, Anthropic and OpenRouter keys
  /\bAIza[0-9A-Za-z_-]{10,}/,                      // Google keys
  /\b\d{6,12}:[A-Za-z0-9_-]{30,}/,                 // a Telegram bot token
  /\b(?:xox[abposr]|gh[pousr]_|glpat-|AKIA)[A-Za-z0-9_-]{8,}/,   // other common key forms
  /(?:^|[^\p{L}])(?:password|passcode|пароль)(?![\p{L}])/iu,
  /(?:^|[^\p{L}])(?:code|код|pin|cvv|cvc)(?![\p{L}])\D{0,12}\d{3,8}(?!\d)/iu,  // "the code is 123456"
  /(?:^|[^\p{L}\p{N}])\d(?:[ \t-]?\d){3,7}\s*[.!]?\s*$/u,   // a 4 to 8 digit code at the end, or alone
];
// Any long key-shaped run of letters and digits (the server's KEY_SHAPE is 20 or more such characters).
const LONG_RUN = /[A-Za-z0-9_-]{24,}/g;

export function looksSecret(text) {
  const value = String(text || '');
  if (SECRET_SHAPES.some((shape) => shape.test(value))) return true;
  for (const [run] of value.matchAll(LONG_RUN)) if (/\d/.test(run) && /[A-Za-z]/.test(run)) return true;
  return false;
}

// Enter sends; Shift+Enter makes a new line; nothing is sent while an input method is still composing.
export function sendsOnEnter(event) {
  return event.key === 'Enter' && !event.shiftKey && !event.altKey && !event.isComposing && event.keyCode !== 229;
}

export function createDraftStore(prefs, { delay = 300, timers = globalThis } = {}) {
  let timer = null;
  let pending = null;
  const key = (chatId) => `${DRAFT_PREFIX}${chatId}`;
  const write = ([chatId, text]) => {
    if (!chatId) return;
    if (!String(text).trim() || looksSecret(text)) prefs.remove(key(chatId));
    else prefs.set(key(chatId), String(text).slice(0, 20000));
  };
  const cancel = () => { if (timer !== null) timers.clearTimeout(timer); timer = null; };
  return {
    read(chatId) {
      if (!chatId) return '';
      const text = prefs.get(key(chatId), '') || '';
      return text && !looksSecret(text) ? text : '';
    },
    // Saved a moment after typing stops, not on every key.
    schedule(chatId, text) {
      pending = [chatId, text];
      cancel();
      timer = timers.setTimeout(() => { timer = null; const p = pending; pending = null; if (p) write(p); }, delay);
    },
    flush() { cancel(); const p = pending; pending = null; if (p) write(p); },
    clear(chatId) {
      if (pending && pending[0] === chatId) { cancel(); pending = null; }
      prefs.remove(key(chatId));
    },
  };
}
