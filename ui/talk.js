// Talking to Falcon by typing: the message box (several lines, a saved draft), sending, the answer as it
// arrives, revealed a few letters per screen frame, and moving a finished exchange up into the history.
import { falcon } from './bridge.js';
import { h } from './lib/h.js';
import { prefs } from './lib/prefs.js';
import { plainSpeech } from './lib/plain.js';
import { createDraftStore, sendsOnEnter } from './lib/draft.js';
import { createSpeed } from './lib/speed.js';
import { $, state, chats, pendingChats, address, addressRu, setOrb, openWorkshop, announce, alertLine } from './state.js';
import { follow } from './scroll.js';
import { showActions, showScout, dossierButton, showDossier, fileButtons, mediaWaiting, archiveMedia } from './media.js';
import { stepAdd, stepsDone, stepsReset } from './steps.js';
import { renderChats } from './chatlist.js';
import { stoppedLine } from './lib/card.js';

// Speed marks for each request, kept on this PC (Settings > About shows them).
export const speed = createSpeed({ prefs });

// ---- The message box ----
const box = $('ask-text');
const drafts = createDraftStore(prefs);
// A chat not yet in the history (nothing asked in it) keeps its draft under "new", so it survives a restart.
const draftKey = () => (chats.current() ? chats.id() : 'new');
const BOX_MAX_PX = 150;   // about six lines; then the box scrolls
export function growBox() {
  if (!box.clientWidth) { box.style.height = ''; return; }   // not on screen: measured when it is shown
  box.style.height = 'auto';
  const borders = box.offsetHeight - box.clientHeight;
  const wanted = box.scrollHeight + borders;
  box.style.height = `${Math.min(wanted, BOX_MAX_PX)}px`;
  box.style.overflowY = wanted > BOX_MAX_PX ? 'auto' : 'hidden';
}
function setBox(text) { box.value = text; growBox(); }
export function saveDraftNow() { drafts.schedule(draftKey(), box.value); drafts.flush(); }
export function restoreDraft() { setBox(drafts.read(draftKey())); }
export function forgetDraft(chatId) { drafts.clear(chatId); }
box.addEventListener('input', () => { growBox(); drafts.schedule(draftKey(), box.value); });
window.addEventListener('resize', () => { if (box.value) growBox(); });
// Enter sends; Shift+Enter adds a line. While Falcon works, Enter does nothing at all: it must never
// press Stop (it used to cancel his request when the owner typed a follow-up).
box.addEventListener('keydown', (event) => {
  if (!sendsOnEnter(event)) return;
  event.preventDefault();
  if (!state.busy) sendToFalcon(box.value.trim());
});

// The answer usually arrives in one piece after the wait. Reveal it a few letters at a time, the way
// speech arrives, instead of dropping a block of text. It runs once per screen frame and only adds the
// new letters to one text node; the formatting clean-up runs at most once per frame too.
function createReveal(element, transform) {
  let raw = '';
  let dirty = false;
  let target = '';
  let shown = 0;
  let frame = 0;
  let last = 0;
  let finish = null;
  let node = null;
  let dead = false;
  const instant = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const settle = () => { if (dirty) { target = transform(raw); dirty = false; } };
  const paint = () => {
    if (!node || node.parentNode !== element) { node = document.createTextNode(''); element.replaceChildren(node); }
    const want = target.slice(0, Math.floor(shown));
    const have = node.data;
    if (!want.startsWith(have)) {
      // The clean-up changed letters already shown (a formatting mark completed): keep what still agrees.
      let same = 0;
      while (same < have.length && same < want.length && have[same] === want[same]) same++;
      node.deleteData(same, have.length - same);
    }
    if (node.data.length < want.length) node.appendData(want.slice(node.data.length));
  };
  const resolve = () => { last = 0; if (finish) { const done = finish; finish = null; done(); } };
  const flush = () => {
    if (frame) { cancelAnimationFrame(frame); frame = 0; }
    if (dead) return resolve();
    settle();
    shown = target.length;
    paint();
    resolve();
  };
  const tick = (now) => {
    frame = 0;
    if (dead) return resolve();
    settle();
    const behind = target.length - shown;
    const ms = last ? Math.min(1000, now - last) : 16;   // a slow or throttled screen catches up in fewer frames
    last = now;
    shown = instant ? target.length : Math.min(target.length, shown + Math.max(2, Math.ceil(behind / 30)) * (ms / 24));
    paint();
    if (shown < target.length || dirty) schedule(); else resolve();
  };
  // A hidden window draws no frames, so it is shown at once instead of waiting to be looked at.
  const schedule = () => { if (frame || dead) return; if (document.hidden) flush(); else frame = requestAnimationFrame(tick); };
  return {
    // The full text so far; it only ever grows, so letters already shown stay put.
    feed(text) { raw = text; dirty = true; schedule(); },
    done() {
      return new Promise((done) => {
        if (dead || (!frame && !dirty && shown >= target.length)) return done();
        finish = done;
        // Never wait long for frames that do not come: after a few seconds the rest is shown at once.
        const since = Date.now();
        const watch = () => { if (!finish) return; if (document.hidden || Date.now() - since > 4000) flush(); else setTimeout(watch, 250); };
        watch();
      });
    },
    flush,
    // No more letters: the text in the element is someone else's now (Stop, a failure).
    cancel() { flush(); dead = true; },
  };
}

// `shown` is what appears as the user's line; pass '' for a request the window makes on its own.
export async function sendToFalcon(text, shown = text) {
  if (!text || state.busy || !state.chatsReady) return;
  state.busy = true;
  speed.begin();
  $('examples').hidden = true;
  // Sent from the box: it empties and its draft goes. (A suggestion pressed leaves the box as it was.)
  if (box.value.trim() === text) { drafts.clear(draftKey()); setBox(''); }
  // While he works, the send button is a Stop button (pressing it; never the Enter key).
  const stopper = new AbortController();
  let stopped = false;
  state.stopChat = () => { stopped = true; stopper.abort(); };
  $('ask-send').classList.add('stop');
  $('ask-send').textContent = '■';
  $('ask-send').setAttribute('aria-label', 'Stop');
  $('ask-send').title = 'Stop';
  const russian = /[а-яё]/i.test(text);
  state.lastRussian = russian;
  archiveExchange();
  $('said').textContent = shown;
  if (shown) chats.question(shown);
  renderChats();             // shows the new chat, and dims the list while he works
  $('reply').textContent = '';
  $('reply').classList.remove('bad', 'waiting');
  follow.force();
  setOrb('thinking');
  let answer = '';
  let lastKept = 0;
  let cards = [];
  let dossier = '';
  let found = null;
  let summary = null;
  let failed = false;
  let keptLine = '';         // a failure said under an answer that had partly arrived
  let acting = '';           // a step that may send, submit or delete had started (the server says which)
  $('scout').hidden = true;
  $('mind').classList.add('working');
  // The AI can think for a while before its first step; say so at once, instead of an empty list.
  stepAdd(russian ? 'Думаю' : 'Thinking', '', true);
  const reveal = createReveal($('reply'), plainSpeech);
  // If the answer takes a moment, say so instead of sitting silent.
  // After a while, also say how long it has been, so a long job never looks frozen.
  const asked = Date.now();
  let step = '';
  const patience = setInterval(() => {
    const seconds = Math.round((Date.now() - asked) / 1000);
    if (answer || seconds < 2 || !$('scout').hidden) return;
    if ($('reply').textContent && !$('reply').classList.contains('waiting')) return;
    // What he is doing right now, when the engine says so; otherwise a holding phrase and the time.
    $('reply').textContent = step
      ? `${step}… ${seconds >= 10 ? (russian ? `${seconds} с` : `${seconds} s`) : ''}`.trim()
      : seconds < 10
        ? (russian ? `Одну минуту, ${addressRu()}.` : `One moment, ${address()}.`)
        : (russian ? `Работаю над этим, ${addressRu()}. Прошло ${seconds} с.` : `Still working on it, ${address()}. ${seconds} seconds so far.`);
    $('reply').classList.add('waiting');
  }, 1000);
  const clearWaiting = () => {
    clearInterval(patience);
    if ($('reply').classList.contains('waiting')) { $('reply').classList.remove('waiting'); $('reply').textContent = ''; }
  };
  // The cause in one sentence, and below it the AI service's own words (keys masked) for whoever helps him.
  // An answer that had partly arrived stays on screen, with the failure said under it. The owner's words go
  // back into the box, so he can send them again.
  const fail = (message, details = '') => {
    failed = true; clearWaiting();
    if (answer.trim()) {
      reveal.cancel();
      keptLine = message;
      $('reply').append(h('div', { className: 'fail-line' }, message));
    } else {
      reveal.cancel();
      answer = message; $('reply').textContent = message; $('reply').classList.add('bad');
    }
    if (details) $('reply').append(h('div', { className: 'fail-details' }, `Details: ${details}`));
    alertLine(message);
    if (shown && !box.value.trim()) { setBox(text); drafts.schedule(draftKey(), text); }
  };
  try {
    await falcon.chat(text, {
      onDelta: (piece) => {
        if (failed) return;
        clearWaiting(); answer += piece; reveal.feed(answer); setOrb('speaking');
        speed.point('text');
        // Kept as it arrives (every few seconds), so closing Falcon in the middle of an answer does not lose it.
        if (shown && Date.now() - lastKept > 5000) { lastKept = Date.now(); chats.answer(plainSpeech(answer)); }
      },
      onActions: (items) => { cards = items; },
      onStep: (line, skill) => { step = line; speed.point('step'); stepAdd(line, skill); if (!answer) setOrb('thinking'); },
      onSummary: (s) => { summary = s; },
      onActing: (what) => { acting = what; },
      onScout: (progress) => { clearWaiting(); showScout(progress); },
      onDossier: (name) => { dossier = name; },
      onFile: (file) => { found = file; },
      onWorkshop: (request) => openWorkshop(request),
      onPending: (waiting) => { pendingChats.set(waiting.id, { chatId: chats.id(), index: (chats.current()?.exchanges.length || 1) - 1 }); $('media').append(mediaWaiting(waiting, russian)); },
      onError: fail,
    }, stopper.signal);
    await reveal.done();
    speed.point('shown');
    if (cards.length) showActions(cards);
    $('scout').hidden = true;
    if (dossier) { $('actions').append(dossierButton(dossier)); showDossier(dossier); }
    if (found) $('actions').append(...fileButtons(found));
  } catch {
    if (stopped) {
      clearWaiting();
      reveal.cancel();
      $('scout').hidden = true;
      // Honest about what may already have happened: nothing that sends, submits or deletes, or the step to check.
      answer = stoppedLine({ step: acting, name: address(), russian });
      $('reply').textContent = answer;
    } else {
      fail(`I have lost my connection, ${address()}. Please try again in a moment.${acting ? ` One step had already started: “${acting}”. Please check it before asking again.` : ''}`);
    }
  }
  clearWaiting();
  if (!answer) $('reply').textContent = dossier ? `The dossier is ready, ${address()}.` : `Done, ${address()}.`;
  const said = keptLine ? `${plainSpeech(answer)} ${keptLine}` : $('reply').textContent;
  if (shown) chats.answer(said, { cards, dossier, file: found });
  stepsDone({ summary, stopped, failed, russian });
  speed.end({ failed, stopped, fast: Boolean(summary?.fast) });
  $('mind').classList.remove('working');
  setOrb('idle');
  state.busy = false;
  renderChats();             // the list can be used again
  state.stopChat = null;
  $('ask-send').classList.remove('stop');
  $('ask-send').textContent = '➤';
  $('ask-send').setAttribute('aria-label', 'Send');
  $('ask-send').title = '';
  if (!failed) announce(said);
  follow.newAnswer();
  // After his own welcome (a request the window made), show what he can be asked.
  if (!shown && !stopped) $('examples').hidden = false;
  box.focus();
}

// Send is a plain button, not the form's submit button: while Falcon works it is Stop, and only a press stops.
$('ask-send').addEventListener('click', () => { if (state.busy) { if (state.stopChat) state.stopChat(); } else sendToFalcon(box.value.trim()); });
$('ask').addEventListener('submit', (event) => { event.preventDefault(); if (!state.busy) sendToFalcon(box.value.trim()); });
// The suggestions are drawn again each time (starters.js), so one listener serves them all.
$('examples').addEventListener('click', (event) => {
  const chip = event.target.closest?.('[data-ask]');
  if (chip && $('examples').contains(chip)) sendToFalcon(chip.dataset.ask);
});

// Moves the finished question, answer and cards up into the dimmer history above.
export function archiveExchange() {
  // A picture shown before anything was asked (one that arrived late, say) still moves up.
  if (!$('said').textContent) return archiveMedia();
  for (const [cls, text] of [['said', $('said').textContent], ['reply', $('reply').textContent]]) {
    const line = document.createElement('p');
    line.className = cls;
    line.textContent = text;
    $('history').appendChild(line);
  }
  archiveMedia();
  // Approval cards stay in the history with how they ended.
  if ($('cards').childElementCount) {
    const kept = document.createElement('div');
    kept.className = 'cards';
    kept.append(...$('cards').children);
    $('history').appendChild(kept);
  }
  if ($('actions').childElementCount) {
    const cards = document.createElement('div');
    cards.className = 'actions';
    cards.append(...$('actions').children);
    $('history').appendChild(cards);
  }
  $('actions').replaceChildren();
  stepsReset();
  while ($('history').childElementCount > 60) $('history').firstElementChild.remove();
}
