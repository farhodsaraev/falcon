// Adapted from Nod src/web/lib/feedback-errors.ts (Apache-2.0); changed: no owner switch, sent to Falcon's journal at most every 30 seconds.
// The window's last 10 errors, for Falcon's problem journal. A repeat within 30 minutes only raises its count.
const entries = [];
const cut = (text) => String(text).slice(0, 8192);
let timer = null;
let lastSent = 0;
let send = null;

export function recordWindowError(type, error) {
  const message = cut(error instanceof Error ? error.message : typeof error === 'string' ? error : 'Unknown error');
  const last = entries.at(-1);
  if (last && last.type === type && last.message === message && Date.now() - last.at <= 1_800_000) Object.assign(last, { at: Date.now(), count: last.count + 1, sent: false });
  else {
    entries.push({ at: Date.now(), type, count: 1, message, stack: error instanceof Error && error.stack ? cut(error.stack) : undefined, sent: false });
    if (entries.length > 10) entries.shift();
  }
  if (send && !timer) timer = setTimeout(flush, Math.max(0, 30000 - (Date.now() - lastSent)));
}

async function flush() {
  timer = null;
  const unsent = entries.filter((e) => !e.sent);
  if (!unsent.length) return;
  lastSent = Date.now();
  for (const e of unsent) e.sent = true;
  try { await send(unsent.map(({ at, type, count, message, stack }) => ({ type, count, message, stack, ageMs: Date.now() - at }))); } catch { for (const e of unsent) e.sent = false; }
}

/** Starts catching the window's errors; `post(errors)` sends them to Falcon. */
export function captureWindowErrors(post) {
  send = post;
  window.addEventListener('error', (event) => recordWindowError('error', event.error || event.message));
  window.addEventListener('unhandledrejection', (event) => recordWindowError('rejection', event.reason));
}
