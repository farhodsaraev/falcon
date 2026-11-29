// The first screens: the key (or ChatGPT sign-in) and its live set-up progress, then the Introduction.
// Also the key helper that Settings uses for a new key.
import { falcon } from './bridge.js';
import { $, state, address, greeting, note, reachError, withButton } from './state.js';
import { showScreen } from './app.js';

// ---- Recognising a pasted key and choosing the model ----
// A key tells whose it is (OpenAI, Anthropic, OpenRouter) but not which model, so the user picks one.
// On the first screen the tested model is simply used (`choose` false): a newcomer should not have to
// pick an AI model. The choice is offered later, in Settings.
function keyHelper(inputId, kindId, modelsId, choose = true) {
  let timer = null;
  let latest = 0;
  const clear = () => { $(modelsId).hidden = true; $(modelsId).replaceChildren(); };
  async function inspect() {
    const key = $(inputId).value.trim();
    const mine = ++latest;
    if (key.length < 20) { clear(); return note(kindId, ''); }
    note(kindId, 'Looking at the key', 'working');
    let info;
    try { info = await falcon.inspectKey(key); } catch (error) { info = { ok: false, error: reachError(error, 'Falcon could not be reached.') }; }
    if (mine !== latest) return;             // a newer paste has replaced this one
    show(info);
  }
  function show(info) {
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
    reset: () => { latest++; clear(); note(kindId, ''); },
    show,
  };
}
export const setupKey = keyHelper('setup-key', 'setup-key-kind', 'setup-models', false);
export const panelKey = keyHelper('key-value', 'key-kind', 'key-models');

export function setMessage(text, kind = '') {
  $('setup-message').textContent = text;
  $('setup-message').className = `message ${kind}`;
}

// While setup runs: the last few real lines from the installers, and how long it has taken.
// The steps are ticked off as they finish and a bar fills towards the usual end; the real lines are one press away.
export const setupLog = {
  lines: [], started: 0, clock: 0, until: 0, showLines: false,
  start() {
    this.lines = []; this.started = Date.now(); this.until = 0; this.showLines = false;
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
      $('setup-log-time').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} so far${about ? `, ${about}` : ''}. Please keep this window open.`;
      // The bar never quite reaches the end before Falcon is ready, and never goes backwards.
      if (left !== null) {
        const done = Math.min(0.96, s / Math.max(1, s + Math.max(left, 15)));
        const now = parseFloat($('setup-bar-fill').style.width) || 0;
        $('setup-bar-fill').style.width = `${Math.max(now, done * 100).toFixed(1)}%`;
      }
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
    $('setup-log-time').textContent = 'Setup did not finish. You can press Start again.';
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

// ---- First launch ----
async function runSetup(chatgpt) {
  const key = $('setup-key').value.trim();
  if (!chatgpt && !key) return setMessage('Paste your AI key first, or sign in with ChatGPT.', 'bad');
  if (!$('setup-accept').checked) return setMessage('Please tick the box to continue.', 'bad');
  // Setup takes a few minutes: spin the button and the orb, and show each step as it happens.
  const smallOrb = $('screen-setup').querySelector('.orb');
  smallOrb.dataset.state = 'thinking';
  await withButton($(chatgpt ? 'setup-chatgpt-start' : 'setup-start'), async () => {
    setMessage('Starting', 'working');
    setupLog.start();
    try {
      const result = await falcon.setup(chatgpt ? '' : key, true, setupKey.model(), chatgpt);
      if (result.ok) { setupLog.finish(); $('setup-key').value = ''; return enterFalcon(); }
      setMessage(`${result.error || 'Something went wrong.'} Check the internet connection and the key, then press Start again.`, 'bad');
      setupLog.fail(result.detail);
      return;
    } catch (error) {
      setMessage(reachError(error, 'Setup was interrupted. Please press Start again.'), 'bad');
    }
    setupLog.stop();
  });
  smallOrb.dataset.state = 'idle';
}
$('setup-start').addEventListener('click', () => runSetup(false));
$('setup-chatgpt-start').addEventListener('click', () => runSetup(true));

// Settings > AI key: the ChatGPT sign-in, if any, and the buttons to sign in or out (see settings.js).
export function showChatgpt(s) {
  $('chatgpt-box').hidden = !s?.available;
  if (!s?.available) return;
  $('chatgpt-state').textContent = s.signedIn ? 'Signed in with ChatGPT: Falcon thinks with your ChatGPT plan, within its usage limits.'
    : 'Or use your ChatGPT Plus or Pro plan instead of a key.';
  $('chatgpt-signin').hidden = s.signedIn;
  $('chatgpt-signout').hidden = !s.signedIn;
}
// Signing in with ChatGPT works on Windows for now: the button shows only where it does.
export function checkChatgpt() {
  falcon.chatgptStatus().then((s) => { $('setup-chatgpt').hidden = !s.available; showChatgpt(s); }).catch(() => {});
}

// ---- Introduction: who Falcon serves ----
export function applyProfile(profile) {
  state.callMe = profile?.callMe || 'sir';
  if (!$('said').textContent) $('reply').textContent = greeting();
  $('about-callme').textContent = state.callMe;
}

for (const chip of document.querySelectorAll('[data-call]')) {
  chip.addEventListener('click', () => {
    document.querySelectorAll('[data-call]').forEach((c) => c.classList.toggle('on', c === chip));
  });
}

async function saveIntro(skipped) {
  const name = $('intro-name').value.trim();
  const choice = document.querySelector('[data-call].on')?.dataset.call || 'sir';
  if (!skipped && choice === 'name' && !name) return note('intro-message', 'Tell me your name first, or choose another form of address.', 'bad');
  await withButton($(skipped ? 'intro-skip' : 'intro-save'), async () => {
    try {
      const saved = await falcon.saveProfile(skipped ? { skipped: true }
        : { name, callMe: choice === 'name' ? name : choice, about: $('intro-about').value });
      applyProfile(saved);
      showScreen('main');
      // His first words refer to what he was just told. Written here, at once: asking the AI for them made a new
      // owner watch him "think" for a minute or more while the engine was still settling after setup.
      if (!skipped) {
        const about = $('intro-about').value.trim().replace(/\s+/g, ' ');
        $('reply').textContent = `Pleased to meet you, ${address()}. ` +
          (about ? `I have noted what you do here: “${about.length > 120 ? `${about.slice(0, 117)}…` : about}”. ` : '') +
          'Ask me anything, or try one of the suggestions below.';
      }
    } catch (error) { note('intro-message', reachError(error, 'That could not be saved. Please try again.'), 'bad'); }
  });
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
