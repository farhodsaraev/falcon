// Settings > Connections (Telegram, voice notes, the owner's Chrome) and Settings > Briefing, the status
// dots in the title bar, and the panel values the server pushes when they change.
import { falcon } from './bridge.js';
import { prefs } from './lib/prefs.js';
import { $, state, note, reachError, withButton } from './state.js';
import { showTelegramTile, showBriefingTile, showAddonsTile, showLearnedCount } from './steps.js';
import { showLearnedList } from './learned.js';

// Small dots in the title bar: lit when voice, Telegram and Chrome are ready.
export function setDot(id, on, label) {
  $(id).classList.toggle('on', Boolean(on));
  $(id).title = label;
}
function showTelegram(c) {
  setDot('dot-telegram', c.telegram, c.telegram ? 'Telegram: connected' : 'Telegram: not connected');
  $('tg-state').textContent = c.telegram ? '✓ connected' : '';
}
// `connections` is the one connections check of this visit, shared with the abilities.
export async function refreshDots(connections) {
  setDot('dot-chrome', state.chromeKnown, state.chromeKnown ? 'Your Chrome: connected when last checked' : 'Your Chrome: not connected');
  try { showTelegram(await connections); } catch { /* leave as is */ }
}

// The server keeps the slow engine reads for a minute and pushes a new value when one changes,
// also each time the live feed connects again. Keys and tokens never travel this way.
export function applyCache({ key, value } = {}) {
  if (!value || typeof value !== 'object') return;
  if (key === 'connections') { showTelegram(value); showTelegramTile(value); }
  if (key === 'addons') showAddonsTile(value);
  if (key === 'briefing') { showBriefing(value); showBriefingTile(value); }
  if (key === 'learned' && value.ok && Array.isArray(value.learned)) {
    showLearnedList(value);
    showLearnedCount({ count: value.learned.length, waiting: value.learned.reduce((n, item) => n + (item.programs || []).filter((p) => !p.allowed).length, 0) });
  }
}

$('tg-connect').addEventListener('click', () => withButton($('tg-connect'), async () => {
  note('tg-message', 'Connecting to Telegram. If Falcon has to restart for it, this can take a few minutes', 'working');
  try {
    const r = await falcon.telegramConnect($('tg-token').value);
    if (!r.ok) return note('tg-message', r.error, 'bad');
    $('tg-token').value = '';
    $('tg-state').textContent = '✓ connected';
    note('tg-message', 'Connected. Now send your bot a message and type the code it replies with.', 'ok');
  } catch (error) { note('tg-message', reachError(error), 'bad'); }
}));

$('tg-pair').addEventListener('click', () => withButton($('tg-pair'), async () => {
  note('tg-message', 'Checking the code', 'working');
  try {
    const r = await falcon.telegramPair($('tg-code').value);
    if (!r.ok) return note('tg-message', r.error, 'bad');
    $('tg-code').value = '';
    note('tg-message', 'Done. Falcon now answers you in Telegram.', 'ok');
  } catch (error) { note('tg-message', reachError(error), 'bad'); }
}));

// ---- Understanding voice notes on Telegram (owners with an OpenRouter key) ----
// Shown only where it can work; the switch runs Falcon's set-up step again on the server.
export async function refreshVoiceNotes() {
  refreshAwake();   // the same Connections visit
  let r;
  try { r = await falcon.voiceNotes(); } catch { $('voicenotes-box').hidden = true; return; }
  $('voicenotes-box').hidden = !r?.available;
  $('voicenotes-on').checked = Boolean(r?.enabled);
}
$('voicenotes-on').addEventListener('change', async () => {
  const box = $('voicenotes-on');
  const wanted = box.checked;
  box.disabled = true;
  note('voicenotes-message', wanted ? 'Switching it on' : 'Switching it off', 'working');
  try {
    const r = await falcon.setVoiceNotes(wanted);
    if (r.ok === false) { box.checked = !wanted; note('voicenotes-message', r.error || 'That could not be changed just now.', 'bad'); }
    else {
      box.checked = Boolean(r.enabled ?? wanted);
      note('voicenotes-message', box.checked ? 'On. Send me a voice note on Telegram: I shall write back what I heard, then act on it.' : 'Off. Voice notes cost nothing now.', 'ok');
    }
  } catch (error) {
    box.checked = !wanted;
    note('voicenotes-message', reachError(error), 'bad');
  } finally { box.disabled = false; }
});

// ---- Keep this PC awake while plugged in (Windows; the icon by the clock holds the request) ----
const CANNOT_AWAKE = 'Falcon cannot keep this PC awake. Windows refused, or the icon by the clock is not running.';
function showAwake(r) {
  $('awake-box').hidden = !r?.available;
  $('awake-on').checked = Boolean(r?.on);
  if (r?.on && r.failed) note('awake-message', CANNOT_AWAKE, 'bad');
}
async function refreshAwake() {
  try { showAwake(await falcon.awake()); } catch { $('awake-box').hidden = true; }
}
$('awake-on').addEventListener('change', async () => {
  const box = $('awake-on');
  const wanted = box.checked;
  box.disabled = true;
  try {
    const r = await falcon.setAwake(wanted);
    if (r.ok === false) { box.checked = !wanted; note('awake-message', 'That could not be changed just now.', 'bad'); }
    else if (wanted && r.failed) note('awake-message', CANNOT_AWAKE, 'bad');
    else note('awake-message', wanted ? 'On. While plugged in, this PC stays awake for Telegram and the briefing.' : 'Off. This PC sleeps as usual.', 'ok');
  } catch (error) {
    box.checked = !wanted;
    note('awake-message', reachError(error), 'bad');
  } finally { box.disabled = false; }
});

$('chrome-copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText('chrome://inspect/#remote-debugging'); note('chrome-message', 'Copied. Paste it into Chrome’s address bar.', 'ok'); }
  catch { note('chrome-message', 'Type it into Chrome’s address bar: chrome://inspect/#remote-debugging'); }
});

$('chrome-test').addEventListener('click', () => withButton($('chrome-test'), async () => {
  note('chrome-message', 'Asking Chrome. Click Allow if it asks', 'working');
  try {
    const r = await falcon.chromeTest();
    $('chrome-state').textContent = r.ok ? '✓ connected' : '';
    state.chromeKnown = r.ok;
    prefs.set('falcon-chrome', r.ok ? 'yes' : 'no');
    setDot('dot-chrome', state.chromeKnown, state.chromeKnown ? 'Your Chrome: connected when last checked' : 'Your Chrome: not connected');
    note('chrome-message', r.ok ? 'Connected. Falcon can now use your Chrome when you ask him to.'
      : 'Not connected yet. Check that remote debugging is switched on and that you clicked Allow.', r.ok ? 'ok' : 'bad');
  } catch (error) { note('chrome-message', reachError(error), 'bad'); }
}));

// ---- Settings > Briefing: a message every morning in Telegram ----
export function showBriefing(b) {
  $('brief-state').textContent = b.enabled ? `✓ daily at ${b.time}` : '';
  if (b.time) $('brief-time').value = b.time;
}
export async function refreshBriefing() {
  try { showBriefing(await falcon.briefing()); } catch { /* leave as is */ }
}
async function setBriefing(button, enabled) {
  await withButton(button, async () => {
    note('brief-message', enabled ? 'Scheduling' : 'Switching off', 'working');
    try {
      const r = await falcon.setBriefing(enabled, $('brief-time').value);
      if (!r.ok) return note('brief-message', r.error, 'bad');
      showBriefing({ enabled: r.enabled, time: $('brief-time').value });
      showBriefingTile({ enabled: r.enabled, time: $('brief-time').value });
      note('brief-message', r.enabled ? `Done. Falcon will write to you in Telegram every day at ${$('brief-time').value}.` : 'Switched off.', 'ok');
    } catch (error) { note('brief-message', reachError(error), 'bad'); }
  });
}
$('brief-on').addEventListener('click', () => setBriefing($('brief-on'), true));
$('brief-off').addEventListener('click', () => setBriefing($('brief-off'), false));
$('brief-now').addEventListener('click', () => withButton($('brief-now'), async () => {
  note('brief-message', 'Falcon is preparing your briefing, this can take a minute', 'working');
  try {
    const r = await falcon.briefingNow();
    note('brief-message', r.ok ? 'Sent. Look at Telegram.' : r.error, r.ok ? 'ok' : 'bad');
  } catch (error) { note('brief-message', reachError(error), 'bad'); }
}));
