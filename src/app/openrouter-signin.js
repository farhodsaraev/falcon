// Adapted from Nod src/providers/pi/models.ts (OpenRouter authorize/exchange) and src/shared/sign-in-page.ts (signInPage) (Apache-2.0); changed: plain JavaScript with node:crypto and no zod, one pending attempt held in memory with a 10-minute limit and cancel, a missing state accepted (a wrong one never), key_label Falcon, plain error words, the page in Falcon's dark and cyan look without Nod's mark or name.
//
// Sign in with OpenRouter in the browser: OpenRouter makes a key for this PC and hands it back, so the
// owner never copies one. A one-time secret (the PKCE verifier) proves that the program that started the
// sign-in is the one finishing it; only its fingerprint (the challenge) goes to the browser.

import crypto from 'node:crypto';

export const SIGNIN_TTL_MS = 10 * 60000;
export const AUTHORIZE_URL = 'https://openrouter.ai/auth';
export const EXCHANGE_URL = 'https://openrouter.ai/api/v1/auth/keys';

const random = () => crypto.randomBytes(32).toString('base64url');
export const challengeFor = (verifier) => crypto.createHash('sha256').update(verifier).digest('base64url');

export function createOpenRouterSignin({ fetch, now = Date.now, ttlMs = SIGNIN_TTL_MS } = {}) {
  let attempt = null;   // { state, verifier, redirectUri, startedAt, status, error, key }
  let pendingKey = '';  // a key from a finished sign-in that setup has not used yet

  const expired = (a) => a.status === 'waiting' && now() - a.startedAt > ttlMs;

  // Starts a new attempt; an older one is cancelled (its callback is refused from now on).
  function start(redirectUri) {
    if (attempt && attempt.status === 'waiting') attempt.status = 'cancelled';
    const state = random();
    const verifier = random();
    attempt = { state, verifier, redirectUri, startedAt: now(), status: 'waiting', error: '', key: '', busy: false };
    const url = new URL(AUTHORIZE_URL);
    url.search = new URLSearchParams({
      callback_url: redirectUri,
      state,
      code_challenge: challengeFor(verifier),
      code_challenge_method: 'S256',
      key_label: 'Falcon',
    }).toString();
    return { url: url.toString() };
  }

  // What the window may know: never the key.
  function status() {
    if (!attempt) return { state: 'cancelled' };
    if (expired(attempt)) { attempt.status = 'expired'; attempt.verifier = ''; }
    return attempt.status === 'failed' ? { state: 'failed', error: attempt.error } : { state: attempt.status };
  }

  function cancel() {
    if (attempt && attempt.status === 'waiting') { attempt.status = 'cancelled'; attempt.verifier = ''; }
    pendingKey = '';
    return { ok: true };
  }

  function fail(error) {
    if (attempt) { attempt.status = 'failed'; attempt.error = error; attempt.verifier = ''; }
    return { ok: false, error };
  }

  // The browser came back to /api/openrouter/callback. Returns { ok, key } or { ok: false, error, refused }.
  // A refused callback (no attempt, wrong or doubled state, expired) leaves the attempt as it was.
  async function finish(params) {
    if (!attempt || attempt.status !== 'waiting' || attempt.busy) return { ok: false, refused: true, error: 'No sign-in is waiting. Start it again in Falcon.' };
    if (expired(attempt)) { status(); return { ok: false, refused: true, error: 'This sign-in took longer than 10 minutes. Start it again in Falcon.' }; }
    const states = params.getAll('state');
    // OpenRouter may not send state back: then the one pending attempt and PKCE protect the callback.
    if (states.length > 1 || (states.length === 1 && !sameText(states[0], attempt.state))) {
      return { ok: false, refused: true, error: 'This sign-in link does not belong to the sign-in Falcon started.' };
    }
    if (params.has('error')) return fail('The sign-in was declined or did not finish. Please try again.');
    const codes = params.getAll('code');
    if (codes.length !== 1 || !codes[0] || codes[0].length > 4096) return fail('OpenRouter did not send a sign-in code. Please try again.');
    const mine = attempt;
    mine.busy = true;
    let key = '';
    try {
      const response = await fetch(EXCHANGE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: codes[0], code_verifier: mine.verifier, code_challenge_method: 'S256' }),
        signal: AbortSignal.timeout(30000),
      });
      if (response.ok) {
        const data = await response.json().catch(() => ({}));
        if (typeof data?.key === 'string' && data.key.length > 0 && data.key.length <= 32000) key = data.key.trim();
      }
    } catch { /* no answer: said below */ }
    mine.busy = false;
    if (attempt !== mine || mine.status !== 'waiting') return { ok: false, error: 'The sign-in was cancelled.' };
    if (!key) return fail('OpenRouter did not hand over a key. Please try signing in again.');
    mine.verifier = '';
    return { ok: true, key };
  }

  return {
    start, status, cancel, finish, fail,
    // The server marks the attempt done once the key is saved (or kept for setup).
    done() { if (attempt) { attempt.status = 'done'; attempt.error = ''; } },
    keep(key) { pendingKey = key; },
    pendingKey: () => pendingKey,
    clearKey() { pendingKey = ''; },
  };
}

function sameText(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

const PAGE_TEXT = {
  ok: ['OpenRouter is connected', 'You can close this tab and go back to Falcon.'],
  fail: ['Sign-in did not finish', 'Go back to Falcon and try again.'],
};

// The small page the browser shows after the sign-in. It takes the code out of the address and history
// and closes the tab if the browser lets it.
export function signInPage(succeeded, message = '') {
  const nonce = crypto.randomBytes(16).toString('base64');
  const [title, line] = succeeded ? PAGE_TEXT.ok : PAGE_TEXT.fail;
  const escape = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    },
    html: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${succeeded ? 'Signed in' : 'Sign-in failed'} · Falcon</title>
  <style nonce="${nonce}">
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 32px 16px; background: radial-gradient(120% 80% at 50% 0%, #0b1626 0%, #05080f 60%); color: #dbe7f5; font: 15px/1.6 "Segoe UI", system-ui, sans-serif; }
    main { width: min(100%, 420px); text-align: center; padding: 32px 24px; border: 1px solid #1c2a40; border-radius: 14px; background: #0c1320; }
    .mark { letter-spacing: .5em; color: #4fd8ff; font-weight: 600; margin-bottom: 24px; text-shadow: 0 0 12px rgba(79,216,255,.5); }
    h1 { margin: 0 0 10px; font-size: 22px; font-weight: 600; color: ${succeeded ? '#4fd8ff' : '#ff7a7a'}; }
    p { margin: 0; color: #7d8da3; }
    button { margin-top: 22px; border: 1px solid #4fd8ff; border-radius: 999px; padding: 10px 20px; background: transparent; color: #4fd8ff; font: inherit; cursor: pointer; }
    button:hover { background: rgba(79,216,255,.12); }
    button:focus-visible { outline: 2px solid #4fd8ff; outline-offset: 3px; }
  </style>
</head>
<body>
  <main aria-labelledby="title">
    <div class="mark" aria-hidden="true">FALCON</div>
    <h1 id="title">${title}</h1>
    <p>${escape(message || line)}</p>
    <button type="button" id="close">Close this tab</button>
  </main>
  <script nonce="${nonce}">
    try { history.replaceState(null, '', location.pathname); } catch (e) {}
    document.getElementById('close').addEventListener('click', function () { window.close(); });
    ${succeeded ? 'setTimeout(function () { window.close(); }, 1500);' : ''}
  </script>
</body>
</html>`,
  };
}
