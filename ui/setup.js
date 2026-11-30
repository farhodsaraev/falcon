// The first screens: three plain choices (ChatGPT plan, OpenRouter sign-in, a key) and setup's live progress,
// then the Introduction, which opens while setup finishes in the background. Also the key helper that
// Settings uses for a new key.
import { falcon } from './bridge.js';
import { prefs } from './lib/prefs.js';
import { $, state, address, greeting, note, reachError, withButton } from './state.js';
import { showScreen } from './app.js';
import { CHECKS_FIRST } from './lib/starters.js';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const onScreen = (name) => !$(`screen-${name}`).hidden;

// ---- Recognising a pasted key and choosing the model ----
// A key tells whose it is (OpenAI, Anthropic, OpenRouter) but not which model, so the user picks one.
// On the first screen the tested model is simply used (`choose` false): a newcomer should not have to
// pick an AI model. The choice is offered later, in Settings.
// What copying adds around a key goes: spaces and line breaks, wrapping quotes, a leading "Bearer ". The server
// does the same (normaliseKey) and names a cut-off key or one for another box (keyProblem), live, as it is pasted.
export function cleanKey(raw) {
  let key = String(raw ?? '').replace(/[\s ​-‍⁠﻿]+/g, ' ').trim();
  for (let i = 0; i < 3; i++) {
    const before = key;
    key = key.replace(/^bearer\s+/i, '').replace(/^(["'`“”‘’])(.*)(["'`“”‘’])$/s, '$2').trim();
    if (key === before) break;
  }
  return key.replace(/ /g, '');
}
function keyHelper(inputId, kindId, modelsId, choose = true, onInfo = () => {}) {
  let timer = null;
  let latest = 0;
  const clear = () => { $(modelsId).hidden = true; $(modelsId).replaceChildren(); };
  async function inspect() {
    const key = cleanKey($(inputId).value);
    if (key !== $(inputId).value) $(inputId).value = key;
    const mine = ++latest;
    if (key.length < 8) { clear(); onInfo(null); return note(kindId, ''); }
    note(kindId, 'Looking at the key', 'working');
    let info;
    try { info = await falcon.inspectKey(key); } catch (error) { info = { ok: false, error: reachError(error, 'Falcon could not be reached.') }; }
    if (mine !== latest) return;             // a newer paste has replaced this one
    show(info);
  }
  function show(info) {
    onInfo(info);
    if (!info.ok) { clear(); return note(kindId, info.error, 'bad'); }
    const covers = info.voice ? 'It covers thinking and voice.' : 'It covers thinking; the live voice needs an OpenAI key.';
    if (!choose) return note(kindId, `${info.provider} key recognised${info.checked ? ' and accepted' : ''}. ${covers}`, 'ok');
    note(kindId, `${info.provider} key recognised${info.checked ? ' and accepted' : ''}. ${covers} Choose the model:`, 'ok');
    $(modelsId).replaceChildren(...info.models.map((m, i) => {
      const option = document.createElement('label');
      option.className = 'model-option';
      const radio = Object.assign(document.createElement('input'), { type: 'radio', name: modelsId, value: m.model, checked: i === 0 });
      const text = document.createElement('span');
      const title = document.createElement('b');
      title.textContent = m.label;
      text.append(title);
      if (m.tested) { const badge = document.createElement('em'); badge.textContent = 'tested'; text.append(badge); }
      const about = document.createElement('small');
      about.textContent = m.note;
      text.append(about);
      option.append(radio, text);
      return option;
    }));
    $(modelsId).hidden = false;
  }
  $(inputId).addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(inspect, 500); });
  return {
    model: () => document.querySelector(`#${modelsId} input:checked`)?.value || '',
    reset: () => { latest++; clear(); note(kindId, ''); onInfo(null); },
    show,
  };
}
// After connecting: a ticked "Connected, using <model> (recommended)" line with "Use something else".
function connected(text) {
  $('setup-connected-text').textContent = text ? `✓ ${text}` : '';
  $('setup-connected').hidden = !text;
}
export const setupKey = keyHelper('setup-key', 'setup-key-kind', 'setup-models', false, (info) => {
  const model = info?.ok ? info.models?.[0]?.label : '';
  connected(model ? `${info.checked ? 'Connected' : 'Key recognised'}, using ${model} (recommended)` : '');
});
export const panelKey = keyHelper('key-value', 'key-kind', 'key-models');

export function setMessage(text, kind = '') {
  $('setup-message').textContent = text;
  $('setup-message').className = `message ${kind}`;
}

// While setup runs: the last few real lines from the installers, and how long it has taken.
// The steps are ticked off as they finish and a bar fills towards the usual end; the real lines are one press away.
export const setupLog = {
  lines: [], started: 0, clock: 0, until: 0, showLines: false,
  start(since = Date.now()) {
    this.lines = []; this.started = since; this.until = 0; this.showLines = false;
    $('setup-log-lines').textContent = ''; $('setup-log').hidden = true;
    $('setup-log-toggle').textContent = 'Show details';
    for (const li of document.querySelectorAll('#setup-steps li')) li.className = '';
    $('setup-bar-fill').style.width = '2%';
    $('setup-progress').hidden = false;
    $('setup-progress').scrollIntoView({ block: 'end' });
    clearInterval(this.clock);
    const tick = () => {
      const s = Math.floor((Date.now() - this.started) / 1000);
      const left = this.until ? Math.round((this.until - Date.now()) / 1000) : null;
      const about = left === null ? '' : left > 90 ? `about ${Math.round(left / 60)} minutes left` : left > 30 ? 'about a minute left'
        : left > -20 ? 'almost done' : 'taking a little longer than usual';
      $('setup-log-time').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} so far${about ? `, ${about}` : ''}. If you close this window, setup carries on; open Falcon again to see it.`;
      // The bar never quite reaches the end before Falcon is ready, and never goes backwards.
      if (left !== null) {
        const done = Math.min(0.96, s / Math.max(1, s + Math.max(left, 15)));
        const now = parseFloat($('setup-bar-fill').style.width) || 0;
        $('setup-bar-fill').style.width = `${Math.max(now, done * 100).toFixed(1)}%`;
      }
      background.tick();
    };
    tick(); this.clock = setInterval(tick, 1000);
  },
  eta(seconds) { if (this.started && seconds > 0) this.until = Date.now() + seconds * 1000; },
  // A new step began: the ones before it are done (or were not needed), this one is under way.
  step(name) {
    const items = [...document.querySelectorAll('#setup-steps li')];
    const at = items.findIndex((li) => li.dataset.step === name);
    if (at < 0) return;
    items.forEach((li, i) => { li.className = i < at ? 'done' : i === at ? 'now' : ''; });
  },
  add(line) {
    if (!this.started || line === this.lines[this.lines.length - 1]) return;
    this.lines.push(line);
    if (this.lines.length > 5) this.lines.shift();
    $('setup-log-lines').textContent = this.lines.join('\n');
  },
  finish() {
    for (const li of document.querySelectorAll('#setup-steps li')) li.className = 'done';
    $('setup-bar-fill').style.width = '100%';
  },
  stop() { clearInterval(this.clock); this.started = 0; $('setup-log').hidden = true; $('setup-progress').hidden = true; },
  // A step failed: leave what the installer last said on screen, so there is something to go on.
  fail(detail) {
    clearInterval(this.clock); this.started = 0;
    const now = document.querySelector('#setup-steps li.now');
    if (now) now.className = 'failed';
    $('setup-log-time').textContent = 'Setup did not finish.';
    if (!detail) { $('setup-log').hidden = true; return; }
    $('setup-log-lines').textContent = detail;
    $('setup-log').hidden = false;
  },
};
$('setup-log-toggle').addEventListener('click', () => {
  setupLog.showLines = $('setup-log').hidden;
  $('setup-log').hidden = !setupLog.showLines;
  $('setup-log-toggle').textContent = setupLog.showLines ? 'Hide details' : 'Show details';
});

// ---- The three choices ----
let choice = '';
const START_LABEL = { key: 'Start', openrouter: 'Sign in with OpenRouter', chatgpt: 'Sign in with ChatGPT' };
function pick(which) {
  choice = which;
  for (const b of document.querySelectorAll('[data-pick]')) b.setAttribute('aria-pressed', String(b.dataset.pick === which));
  for (const name of ['key', 'openrouter', 'chatgpt']) $(`pane-${name}`).hidden = name !== which;
  $('setup-start').textContent = START_LABEL[which] || 'Choose one above';
  $('setup-start').disabled = !which || running;
  $('setup-fail').hidden = true;
  setMessage('');
  if (which === 'key') $('setup-key').focus();
}
for (const b of document.querySelectorAll('[data-pick]')) b.addEventListener('click', () => { if (!running) pick(b.dataset.pick); });
$('setup-other').addEventListener('click', () => {
  if (running) return;
  $('setup-key').value = '';
  setupKey.reset();
  connected('');
  pick('');
  document.querySelector('[data-pick]:not([hidden])')?.focus();
});

// ---- The engine installs while the owner reads and chooses (plan item 7.1) ----
// Started at once when the setup screen opens; setup itself waits for the same run.
let prepareTimer = 0;
export function setupOpened() {
  clearTimeout(prepareTimer);
  const show = (p) => {
    if (!p || p.state === 'idle' || running) { $('setup-prepare').hidden = true; return; }
    const text = { running: 'Getting ready in the background', done: '✓ Ready in the background.',
      failed: 'Getting ready stopped. I try again when you press the button below.' }[p.state];
    if (!text) return;
    note('setup-prepare', text, p.state === 'running' ? 'working' : p.state === 'done' ? 'ok' : 'bad');
    $('setup-prepare').classList.add('prepare');
    $('setup-prepare').hidden = false;
    if (p.state === 'running' && onScreen('setup')) prepareTimer = setTimeout(() => falcon.prepareState().then(show).catch(() => {}), 3000);
  };
  falcon.prepare().then(show).catch(() => {});
}

// ---- Setup that survives a closed window ----
// The server keeps setting up when the window is closed. A window opened meanwhile continues here, from the
// last step the server reported (GET /api/state), and learns the end from the live feed.
let ownSetup = false;      // this window pressed Start, so the reply to that press says how it ended
let resumed = false;
let running = false;
let lastFailure = null;
function busyLook(on) {
  running = on;
  $('setup-start').disabled = on || !choice;
  $('screen-setup').querySelector('.orb').dataset.state = on ? 'thinking' : 'idle';
  if (on) { $('setup-fail').hidden = true; $('setup-prepare').hidden = true; }
}
export function resumeSetup(s) {
  if (!s) return;
  if (!s.running) return showFailure(s);
  resumed = true;
  busyLook(true);
  const now = s.now || Date.now();
  setupLog.start(Date.now() - Math.max(0, now - (s.startedAt || now)));
  setMessage((s.text || 'Setting up').replace(/…$/, ''), 'working');
  if (s.step) setupLog.step(s.step);
  if (s.left) setupLog.eta(s.left - Math.round((now - (s.at || now)) / 1000));
  if (s.chatgpt) choice = 'chatgpt';
  $('setup-cancel').hidden = !s.signin;
}
export function setupFinished(r) {
  if (ownSetup || !resumed) return;
  resumed = false;
  ended(r);
}

// Each live report from the server's setup (the feed's "setup" event).
export function setupEvent(progress) {
  if (progress.finished) return setupFinished(progress);
  background.seen();
  if (progress.detail) return setupLog.add(progress.detail);
  if ('signin' in progress) $('setup-cancel').hidden = !(progress.signin && choice === 'chatgpt');
  if (progress.email) background.email = progress.email;
  if (!progress.text) return;
  setMessage(progress.text.replace(/…$/, ''), 'working');
  background.say(progress.text.replace(/…$/, ''));
  if (progress.step) setupLog.step(progress.step);
  setupLog.eta(progress.left);
  // Signed in with ChatGPT: the Introduction opens while the rest carries on.
  if (ownSetup && choice === 'chatgpt' && ['start', 'manners', 'wake'].includes(progress.step) && onScreen('setup')) background.open();
}

// ---- When setup fails: one clear next step and "Copy details" (plan item 7.11) ----
function showFailure(r) {
  lastFailure = r;
  busyLook(false);
  $('setup-cancel').hidden = true;
  setMessage([r.error || 'Something went wrong.', r.hint || ''].filter(Boolean).join(' '), 'bad');
  setupLog.fail(r.detail);
  if (r.cancelled) return;
  const chatgpt = r.chatgpt || choice === 'chatgpt';
  const signIn = chatgpt || choice === 'openrouter';
  $('setup-fix').textContent = r.failedStep === 'key' ? (signIn ? 'Sign in again' : 'Check the key') : 'Try again';
  $('setup-fail').hidden = false;
  $('setup-fail').scrollIntoView({ block: 'nearest' });
}
$('setup-fix').addEventListener('click', () => {
  const r = lastFailure || {};
  if (r.failedStep === 'key' && !(r.chatgpt || ['chatgpt', 'openrouter'].includes(choice))) {
    pick('key');
    $('setup-key').select();
    return;
  }
  if (r.chatgpt && choice !== 'chatgpt') pick('chatgpt');
  if (choice) return runSetup();
  $('setup-fail').hidden = true;
  setMessage('Choose how I think, then press the button below.');
});
$('setup-copy').addEventListener('click', () => withButton($('setup-copy'), async () => {
  try {
    const { text } = await falcon.setupDetails();
    await navigator.clipboard.writeText(text);
    setMessage('Copied. Paste it in a message to the person who set Falcon up.', 'ok');
  } catch (error) { setMessage(reachError(error, 'The details could not be copied. Please try again.'), 'bad'); }
}));

// ---- Pressing the button: sign in or connect, then setup runs on the server ----
async function runSetup() {
  if (running || !choice) return;
  const key = $('setup-key').value.trim();
  if (choice === 'key' && !key) { setMessage('Paste your AI key first.', 'bad'); return $('setup-key').focus(); }
  if (!$('setup-accept').checked) return setMessage('Please tick the box to continue.', 'bad');
  busyLook(true);
  if (choice === 'openrouter' && !await openrouterSignIn()) return busyLook(false);
  const body = choice === 'key' ? { key, accepted: true, model: setupKey.model() }
    : choice === 'chatgpt' ? { accepted: true, chatgpt: true } : { accepted: true, openrouterSignedIn: true };
  await withButton($('setup-start'), async () => {
    setMessage('Starting', 'working');
    setupLog.start();
    ownSetup = true;
    background.email = '';
    const reply = falcon.setup(body).then((result) => ({ result }), (error) => ({ error }));
    // A wrong key is said at once. Otherwise the Introduction opens while setup carries on (after the
    // ChatGPT sign-in, for that choice).
    const early = await Promise.race([reply, wait(1500)]);
    if (!early && choice !== 'chatgpt') background.open();
    const { result, error } = early || await reply;
    ownSetup = false;
    if (result) return ended(result);
    // The reply was lost, but the server may still be setting up: its end still arrives on the live feed.
    resumed = true;
    showFailure({ error: reachError(error, 'Setup was interrupted. Please press the button again.') });
    setupLog.stop();
  });
  $('setup-start').disabled = running || !choice;
}
$('setup-start').addEventListener('click', () => runSetup());

// How a setup run ended, wherever the owner is meanwhile.
function ended(r) {
  if (r.ok) {
    busyLook(false);
    setupLog.finish();
    $('setup-key').value = '';
    return background.done();
  }
  background.failed(r);
  showFailure(r);
}

// Cancel: the ChatGPT sign-in console, or the OpenRouter sign-in in the browser.
let stopOpenRouter = null;
$('setup-cancel').addEventListener('click', () => {
  if (stopOpenRouter) return stopOpenRouter();
  falcon.chatgptCancel().catch(() => {});
  setMessage('Cancelling', 'working');
});

// ---- OpenRouter sign-in in the browser: no key to copy (plan item 7.3) ----
// The server opens the browser and keeps the key; the window asks how it is going every 2 s.
async function openrouterSignIn() {
  $('or-credit').hidden = true;
  $('or-link').hidden = true;
  let started;
  try { started = await falcon.openrouterSignIn(); } catch (error) { setMessage(reachError(error, 'The sign-in could not be started. Please try again.'), 'bad'); return false; }
  if (!started?.ok) { setMessage(started?.error || 'The sign-in could not be started. Please try again.', 'bad'); return false; }
  if (started.opened === false && /^https:\/\/openrouter\.ai\//.test(String(started.url || ''))) { $('or-link').href = started.url; $('or-link').hidden = false; }
  setMessage('Finish signing in in your browser, then come back here', 'working');
  $('setup-cancel').hidden = false;
  let stopped = false;
  let carryOn = false;
  stopOpenRouter = () => { stopped = true; falcon.openrouterCancel().catch(() => {}); };
  $('or-continue').onclick = () => { carryOn = true; };
  try {
    for (;;) {
      await wait(2000);
      if (stopped) { setMessage('Sign-in cancelled.'); return false; }
      let s;
      try { s = await falcon.openrouterStatus(); } catch { continue; }
      if (s.state === 'waiting') continue;
      if (s.state === 'done') {
        if (s.credit === 'empty' && !carryOn) {
          // A new account has no credit yet: the add-credit step, and on as soon as it is there.
          if ($('or-credit').hidden) { $('or-credit').hidden = false; setMessage('Signed in. Add credit to carry on', 'working'); }
          continue;
        }
        $('or-credit').hidden = true;
        $('or-link').hidden = true;
        connected('Connected to OpenRouter, using my tested model (recommended)');
        return true;
      }
      setMessage(s.state === 'expired' ? 'The sign-in took too long. Please press the button again.'
        : s.state === 'cancelled' ? 'Sign-in cancelled.' : s.error || 'The sign-in did not finish. Please press the button again.', 'bad');
      return false;
    }
  } finally { stopOpenRouter = null; $('setup-cancel').hidden = true; }
}

// ---- The Introduction while setup finishes: a "Still getting ready" strip ----
const STALL_MS = 50000;
const background = {
  on: false, last: 0, text: '', email: '', then: null,
  open() {
    if (this.on) return;
    this.on = true; this.last = Date.now();
    this.say(this.text || 'Setting up');
    showScreen('intro');
  },
  seen() { this.last = Date.now(); },
  say(text) {
    this.text = text;
    if (!this.on) return;
    const who = this.email ? `Signed in as ${this.email}. ` : '';
    note('intro-ready', `${who}Still getting ready: ${text.charAt(0).toLowerCase()}${text.slice(1)}`, 'working');
    $('intro-ready').classList.add('prepare');
    $('intro-ready').hidden = false;
    $('intro-retry').hidden = true;
  },
  // No word from setup for a while: say so, calmly; it carries on by itself.
  tick() {
    if (!this.on || !running || Date.now() - this.last < STALL_MS) return;
    note('intro-ready', 'Still getting ready. This is taking longer than usual; it carries on by itself, and the first install can take several minutes.', 'working');
    $('intro-ready').classList.add('prepare');
  },
  done() {
    const then = this.then;
    this.on = false; this.then = null;
    if (then) return then();
    if (onScreen('intro')) { note('intro-ready', '✓ Ready.', 'ok'); $('intro-ready').classList.add('prepare'); return; }
    return enterFalcon();
  },
  failed(r) {
    if (!this.on) return;
    this.on = false;
    note('intro-ready', `Setup stopped: ${r.error || 'something went wrong.'}`, 'bad');
    $('intro-ready').classList.add('prepare');
    $('intro-retry').hidden = false;
    $('intro-save').disabled = false;
  },
};
$('intro-retry').addEventListener('click', () => { background.then = null; showScreen('setup'); });

// Settings > AI key: the ChatGPT sign-in, if any, and the buttons to sign in or out (see settings.js).
export function showChatgpt(s) {
  $('chatgpt-box').hidden = !s?.available;
  if (!s?.available) return;
  $('chatgpt-state').textContent = s.signedIn ? `Signed in with ChatGPT${s.email ? ` as ${s.email}` : ''}: Falcon thinks with your ChatGPT plan, within its usage limits.`
    : 'Or use your ChatGPT Plus or Pro plan instead of a key.';
  $('chatgpt-signin').hidden = s.signedIn;
  $('chatgpt-signout').hidden = !s.signedIn;
}
// Signing in with ChatGPT works on Windows for now: the choice shows only where it does.
export function checkChatgpt() {
  falcon.chatgptStatus().then((s) => { $('setup-chatgpt').hidden = !s.available; showChatgpt(s); }).catch(() => {});
}

// ---- Introduction: who Falcon serves ----
export function applyProfile(profile) {
  state.callMe = profile?.callMe || 'sir';
  if (!$('said').textContent) $('reply').textContent = greeting();
  $('about-callme').textContent = state.callMe;
}

// The Introduction draft stays on this PC until it is saved, so closing the window does not lose it
// (prefs wraps every storage use in try/catch).
const INTRO_DRAFT = 'falcon-intro-draft';
const JOB_IDS = ['mail', 'documents', 'files', 'research', 'routines', 'browser', 'telegram', 'other'];
const pickCall = (call) => document.querySelectorAll('[data-call]').forEach((c) => c.classList.toggle('on', c.dataset.call === call));
const jobsOn = () => [...document.querySelectorAll('[data-job][aria-pressed="true"]')].map((c) => c.dataset.job);
function setJob(chip, on) {
  chip.setAttribute('aria-pressed', String(on));
  chip.classList.toggle('on', on);
  if (chip.dataset.job !== 'other') return;
  $('intro-other-box').classList.toggle('open', on);
  $('intro-other-box').inert = !on;
}
const keepIntroDraft = () => prefs.setJSON(INTRO_DRAFT, { name: $('intro-name').value, about: $('intro-about').value,
  call: document.querySelector('[data-call].on')?.dataset.call || 'sir', jobs: jobsOn(), other: $('intro-other').value });
for (const chip of document.querySelectorAll('[data-call]')) {
  chip.addEventListener('click', () => { pickCall(chip.dataset.call); keepIntroDraft(); });
}
// One tap each; "Something else" opens a short field and moves the focus into it.
for (const chip of document.querySelectorAll('[data-job]')) {
  chip.addEventListener('click', () => {
    const on = chip.getAttribute('aria-pressed') !== 'true';
    setJob(chip, on);
    if (on && chip.dataset.job === 'other') $('intro-other').focus();
    keepIntroDraft();
  });
}
for (const id of ['intro-name', 'intro-about', 'intro-other']) $(id).addEventListener('input', keepIntroDraft);
{
  const draft = prefs.getJSON(INTRO_DRAFT);
  if (draft && typeof draft === 'object') {
    if (typeof draft.name === 'string') $('intro-name').value = draft.name.slice(0, 60);
    if (typeof draft.about === 'string') $('intro-about').value = draft.about.slice(0, 400);
    if (typeof draft.other === 'string') $('intro-other').value = draft.other.slice(0, 200);
    if (document.querySelector(`[data-call="${CSS.escape(String(draft.call || ''))}"]`)) pickCall(draft.call);
    for (const id of Array.isArray(draft.jobs) ? draft.jobs : []) {
      if (JOB_IDS.includes(id)) setJob(document.querySelector(`[data-job="${id}"]`), true);
    }
  }
}

async function saveIntro(skipped) {
  const name = $('intro-name').value.trim();
  const choiceOfCall = document.querySelector('[data-call].on')?.dataset.call || 'sir';
  if (!skipped && choiceOfCall === 'name' && !name) return note('intro-message', 'Tell me your name first, or choose another form of address.', 'bad');
  const jobs = jobsOn();
  await withButton($(skipped ? 'intro-skip' : 'intro-save'), async () => {
    try {
      const saved = await falcon.saveProfile(skipped ? { skipped: true }
        : { name, callMe: choiceOfCall === 'name' ? name : choiceOfCall, about: $('intro-about').value,
          jobs: jobs.filter((id) => id !== 'other'), jobsOther: jobs.includes('other') ? $('intro-other').value.trim().slice(0, 200) : '' });
      applyProfile(saved);
      prefs.remove(INTRO_DRAFT);
      // His first words refer to what he was just told. Written here, at once: asking the AI for them made a new
      // owner watch him "think" for a minute or more while the engine was still settling after setup.
      const about = $('intro-about').value.trim().replace(/\s+/g, ' ');
      const left = saved?.droppedSecret ? 'I left out something that looked like a password or card number. ' : '';
      const words = skipped ? '' : `Pleased to meet you, ${address()}. ${left}` +
        (about && !saved?.droppedSecret ? `I have noted what you do here: “${about.length > 120 ? `${about.slice(0, 117)}…` : about}”. ` : '') +
        `${CHECKS_FIRST} Ask me anything, or try one of the suggestions below.`;
      const toMain = () => { showScreen('main'); if (words) $('reply').textContent = words; };
      // Setup still finishing: wait for it on this screen, then go in.
      if (background.on) {
        background.then = toMain;
        $('intro-save').disabled = true;
        return note('intro-message', saved?.droppedSecret ? 'Thank you. I left out something that looked like a password or card number. I come in as soon as I am ready.'
          : 'Thank you. I come in as soon as I am ready.', 'ok');
      }
      toMain();
    } catch (error) { note('intro-message', reachError(error, 'That could not be saved. Please try again.'), 'bad'); }
  });
  if (background.on) $('intro-save').disabled = true;
}
$('intro-save').addEventListener('click', () => saveIntro(false));
$('intro-skip').addEventListener('click', () => saveIntro(true));

// Once Falcon is awake: introduce yourself the first time, otherwise go straight to him.
export async function enterFalcon() {
  try {
    const profile = await falcon.profile();
    if (!profile.done) return showScreen('intro');
    applyProfile(profile);
  } catch { /* no profile: carry on with the defaults */ }
  showScreen('main');
}
