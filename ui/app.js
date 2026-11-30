// Falcon's window: the entry module. It switches screens, waits for Falcon to wake, listens to the
// server's live feed, and starts everything else. Each part of the window lives in its own module.
import { falcon, onUnauthorized } from './bridge.js';
import { prefs } from './lib/prefs.js';
import { $, state, chats, voiceOn, note, alertLine } from './state.js';
import { follow } from './scroll.js';
import { refreshConnections, showMind, showHealth, checkUpdateOnce, refreshSearch } from './settings.js';
import { refreshDots, applyCache } from './connections.js';
import { checkChatgpt, enterFalcon, resumeSetup, setupEvent, setupOpened } from './setup.js';
import { refreshAbilities, refreshSlowAbilities, refreshLearnedCount, showLearnedCount, showRepairState, showToday, setWide } from './steps.js';
import { showMedia } from './media.js';
import { renderChats } from './chatlist.js';
import { addApproval, removeApproval, cardWaiting } from './cards.js';
import { refreshVoice, canListen } from './voiceui.js';
import { speed, archiveExchange, restoreDraft, growBox } from './talk.js';
import { applyPreviews } from './preview.js';
import { captureWindowErrors } from './errors.js';

// The window's errors go to Falcon's problem journal, a few at a time (Settings > About > Save a problem report).
captureWindowErrors((errors) => falcon.journalErrors(errors));

const screens = ['loading', 'setup', 'intro', 'main', 'connections'];
let mainShownOnce = false;

export function showScreen(name) {
  for (const s of screens) $(`screen-${s}`).hidden = s !== name;
  $('open-connections').hidden = name !== 'main';
  $('status-dots').hidden = name !== 'main';
  $('mind').hidden = name !== 'main';
  $('more').hidden = name !== 'main';
  document.body.classList.toggle('on-main', name === 'main');
  for (const side of document.querySelectorAll('.side')) side.hidden = name !== 'main';
  if (name === 'main') { growBox(); if (!cardWaiting()) $('ask-text').focus(); refreshVoice(); refreshMainScreen(); showShortcut(); }
  showMind();   // the chip, and the AI's Fix banner on the main and Settings screens only
  if (name !== 'main' && voiceOn()) state.voice.stop();
  if (name === 'connections') refreshConnections();
  if (name === 'setup') setupOpened();   // the engine starts installing at once, while the owner reads
}

// One connections check per visit serves both the title-bar dots and the abilities. The checks that ask
// the engine and are not urgent wait until the window is idle, and are skipped while Falcon works or
// listens: the server caches them anyway and pushes a change when one comes.
function refreshMainScreen() {
  const connections = falcon.connections();
  connections.catch(() => {});
  refreshDots(connections);
  refreshAbilities(connections);
  whenIdle(() => { checkUpdateOnce(); refreshLearnedCount(); refreshSlowAbilities(); });
  if (!mainShownOnce) { mainShownOnce = true; speed.ready(); }
}
function whenIdle(work) {
  const run = () => { if (state.busy || voiceOn()) return; work(); };
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(run, { timeout: 3000 });
  else setTimeout(run, 1000);
}

// The shortcut exists on Windows, where Falcon's icon by the clock holds it and says which keys it took.
function showShortcut() {
  falcon.about().then((a) => {
    if (!a.shortcut) return;
    $('shortcut-hint').replaceChildren('Press ', ...a.shortcut.split('+').flatMap((key) => {
      const k = document.createElement('kbd');
      k.textContent = key;
      return [k, ' '];
    }), 'anywhere to call me.');
    $('shortcut-hint').hidden = false;
  }).catch(() => {});
}

// The keyboard shortcut (Ctrl+Alt+Space): come forward and listen; pressed again while listening, stop.
function summoned() {
  try { window.focus(); } catch { /* the icon by the clock has already brought the window forward */ }
  if ($('screen-main').hidden) return;
  if (voiceOn()) return state.voice.stop();
  if (state.busy || !canListen()) return $('ask-text').focus();
  $('mic').click();
}

// An old window key: nothing works until the owner opens a fresh window, so say so plainly, once.
let lockedOut = false;
onUnauthorized((line) => {
  lockedOut = true;
  alertLine(line);
  if (!$('screen-main').hidden) {
    $('reply').classList.remove('waiting');
    $('reply').classList.add('bad');
    $('reply').textContent = line;
  } else if (!$('screen-loading').hidden) {
    $('loading-status').textContent = line;
    $('loading-status').classList.remove('working');
    $('loading-detail').textContent = '';
  }
});

const applyServerState = (s) => { if (s?.preview) document.body.classList.add('preview'); };
falcon.listen({
  summon: summoned,
  update: (progress) => { const line = progress.text || progress.detail; if (line) note('update-message', line, 'working'); },
  approval: addApproval,
  'approval-done': (done) => removeApproval(done),
  cache: applyCache,
  // The AI's health, checked by the server after each change (and resent when the feed opens again).
  model: showHealth,
  media: showMedia,
  // A program in something he learned waits for the user's yes (Settings > Learned).
  learned: showLearnedCount,
  repair: (s) => showRepairState({ status: s, choice: true }),
  // Something he noticed by himself, such as the AI credit being back after a top-up.
  notice: ({ text }) => {
    if (state.busy || !text) return;
    archiveExchange();
    $('said').textContent = '';
    $('reply').classList.remove('bad', 'waiting');
    $('reply').textContent = text;
    follow.newAnswer();
  },
  setup: setupEvent,
}, {
  // The feed is open again (the server resends pending approvals and panel values by itself).
  open: () => { falcon.state().then(applyServerState).catch(() => {}); },
});

// Back in the window: the AI is checked again, once (the server answers from memory if it checked just now).
window.addEventListener('focus', () => {
  if ($('screen-main').hidden && $('screen-connections').hidden) return;
  falcon.checkModel().then(showHealth).catch(() => {});
});

// ---- Start ----
speed.observe();
showMind();
showToday();
if (prefs.get('falcon-wide') === 'yes') setWide(true);
renderChats();
// A history that cannot be loaded must not lock Falcon: he starts a fresh one in memory and says so.
// (The server has already put an unreadable file aside, so nothing old is overwritten.)
chats.load().then(() => {
  state.chatsReady = true;
  renderChats();
  if (!$('ask-text').value) restoreDraft();
}).catch(() => {
  state.chatsReady = true;
  renderChats();
  if (!$('ask-text').value) restoreDraft();
  $('chat-error').textContent = 'Your past chats could not be loaded, so I started a fresh history.';
});
refreshSearch();
checkChatgpt();

// "?screen=" and "?waited=" exist only so the design can be checked.
const query = new URLSearchParams(location.search);
const WAKE_GIVE_UP_MS = 15 * 60000;     // after this, say so, but keep trying
if (screens.includes(query.get('screen'))) {
  showScreen(query.get('screen'));
} else if (query.get('waited')) {
  // Design check only: show the waiting screen as it looks after this many seconds.
  showScreen('loading');
  showWaiting(Number(query.get('waited')) * 1000, 0);
} else {
  // Right after the computer starts, Falcon's engine can take several minutes to be ready (about
  // eight and a half on a busy PC). Wait for it as long as that takes, and say honestly what is
  // happening, instead of giving up after a minute with advice to restart, which only starts the
  // wait again.
  const startedWaiting = Date.now();
  let failures = 0;
  let done = false;
  let updating = false;
  let updateStep = '';
  const ticker = setInterval(() => {
    if (done) return;
    if (lockedOut) { done = true; clearInterval(ticker); return; }
    if (!updating) return showWaiting(Date.now() - startedWaiting, failures);
    $('loading-status').textContent = 'Learning my new skills';
    $('loading-status').classList.add('working');
    const seconds = Math.round((Date.now() - startedWaiting) / 1000);
    $('loading-detail').textContent = `I have just been updated. This takes a minute or two, once; then I shall be quicker than before.${updateStep ? ` Just learned: ${updateStep}.` : ''} ${seconds} s so far.`;
  }, 1000);
  const wake = () => falcon.state()
    .then((s) => {
      failures = 0;
      updating = Boolean(s.updating);
      updateStep = String(s.step || '').replace(/.$/, '');
      applyServerState(s);
      // Setup still running (or ended badly) since this window was last open: continue on its screen.
      if (s.setup) { done = true; clearInterval(ticker); showScreen('setup'); return resumeSetup(s.setup); }
      if (s.ready) { done = true; clearInterval(ticker); return enterFalcon(); }
      if (!s.configured) { done = true; clearInterval(ticker); return showScreen('setup'); }
      setTimeout(wake, Date.now() - startedWaiting > WAKE_GIVE_UP_MS ? 10000 : 3000);
    })
    .catch(() => { if (lockedOut) return; failures += 1; setTimeout(wake, 3000); });
  wake();
}

// What the waiting screen says, by how long Falcon has been waiting for his engine.
function showWaiting(waitedMs, failures) {
  const status = $('loading-status');
  const detail = $('loading-detail');
  const minutes = Math.floor(waitedMs / 60000);
  const set = (title, text, working) => {
    status.textContent = title;
    status.classList.toggle('working', working);
    detail.textContent = text;
  };
  if (failures >= 5) {
    set('I have lost my connection.', 'Close this window and open Falcon again.', false);
  } else if (waitedMs > WAKE_GIVE_UP_MS) {
    set('I am taking unusually long to wake up.',
      'I am still trying. If nothing changes in a few minutes, close this window and open Falcon again.', true);
  } else if (waitedMs > 60000) {
    set(`Still waking up, ${minutes} min`,
      'Right after the computer starts this can take up to ten minutes. You may leave this window open; I shall come in by myself.', true);
  } else if (waitedMs > 6000) {
    set('Waking up', 'Right after the computer starts this can take a few minutes. I shall be with you as soon as I am ready.', true);
  }
}

applyPreviews(query);
