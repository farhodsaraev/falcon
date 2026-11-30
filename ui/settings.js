// Settings: the tabs, the AI key tab (which AI does what, the key and model, web search, ChatGPT sign-in),
// and the About tab (update, uninstall, quit, the speed line). Connections, Briefing and Learned have
// their own modules.
import { falcon } from './bridge.js';
import { prefs } from './lib/prefs.js';
import { $, state, address, note, reachError, withButton } from './state.js';
import { showScreen } from './app.js';
import { refreshDots, refreshVoiceNotes, refreshBriefing } from './connections.js';
import { refreshLearned } from './learned.js';
import { panelKey, showChatgpt } from './setup.js';
import { refreshVoice, showVoiceSetting } from './voiceui.js';
import { speed } from './talk.js';
import { refreshRules } from './rules.js';
import { refreshActivity } from './activity.js';
import { showSafety } from './safety.js';

// What the Settings screen shows when it opens. The engine-backed reads are cached by the server and
// pushed to the window when they change, so opening Settings starts no slow check of its own.
export async function refreshConnections() {
  showCurrentModel();
  refreshAiJobs();
  $('about-callme').textContent = state.callMe;
  showVoiceSetting();
  $('chrome-state').textContent = state.chromeKnown ? '✓ connected' : '';
  refreshUninstall();
  refreshGate();
  refreshUpdate();
  refreshVoiceNotes();
  falcon.about().then((a) => { $('about-version').textContent = `${a.version} (build ${a.build})`; }).catch(() => {});
  $('about-speed').textContent = speed.line();
  refreshDots(falcon.connections());
  refreshBriefing();
}

// Settings are split into tabs.
export function showTab(name) {
  for (const tab of document.querySelectorAll('.tab')) {
    const on = tab.dataset.tab === name;
    tab.classList.toggle('on', on);
    tab.setAttribute('aria-selected', String(on));
  }
  for (const body of document.querySelectorAll('.tab-body')) body.hidden = body.dataset.tab !== name;
  if (name === 'learned') refreshLearned();
  if (name === 'rules') refreshRules();
  if (name === 'activity') refreshActivity();
}
for (const tab of document.querySelectorAll('.tab')) tab.addEventListener('click', () => showTab(tab.dataset.tab));
showSafety($('safety-lines'));
$('safety-rules').addEventListener('click', () => showTab('rules'));
$('safety-activity').addEventListener('click', () => showTab('activity'));

// ---- Settings > AI key: which AI does what (everyday work, voice, coding) ----
export async function refreshAiJobs() {
  let jobs;
  try { jobs = await falcon.aiJobs(); } catch { return; }
  $('job-everyday').textContent = jobs.everyday.label ? `${jobs.everyday.label}${jobs.everyday.provider ? `, through ${jobs.everyday.provider}` : ''}` : 'Not set up';
  const live = prefs.get('falcon-live-voice') !== 'off';
  $('job-voice').textContent = jobs.voice.live && live ? 'OpenAI live voice' : jobs.voice.live ? 'Built-in voice (free); live voice is switched off below' : 'Built-in voice (free). An OpenAI key gives the live voice';
  const now = jobs.coding.current;
  const codexNote = now?.provider === 'openai' && jobs.coding.codex === 'installing' ? ' (getting Codex ready, once)' : '';
  $('job-coding').textContent = now ? `${now.label}, through ${now.tool}${codexNote}` : 'Needs an OpenAI or OpenRouter key';
  const box = $('job-coding-choice');
  box.hidden = !jobs.coding.options.length;
  box.replaceChildren(...jobs.coding.options.map((m) => {
    const option = document.createElement('label');
    option.className = 'model-option';
    const radio = Object.assign(document.createElement('input'), { type: 'radio', name: 'job-coding', checked: Boolean(now && now.provider === m.provider && now.model === m.model) });
    radio.addEventListener('change', async () => {
      note('job-message', 'Saving', 'working');
      try {
        const r = await falcon.setCodingAi(m.provider, m.model);
        if (!r.ok) return note('job-message', r.error, 'bad');
        note('job-message', `Coding and repairs will use ${r.coding.label}. ${jobs.coding.price}`, 'ok');
        refreshAiJobs();
      } catch (error) { note('job-message', reachError(error), 'bad'); }
    });
    const text = document.createElement('span');
    const title = document.createElement('b');
    title.textContent = `${m.label}, ${m.providerName} key`;
    text.append(title);
    if (m.tested) { const badge = document.createElement('em'); badge.textContent = 'tested'; text.append(badge); }
    const about = document.createElement('small');
    about.textContent = `${m.note} Done by ${m.tool}.`;
    text.append(about);
    option.append(radio, text);
    return option;
  }));
}

export async function showCurrentModel() {
  mindAsked = 0;
  await refreshMind();
  $('model-now').textContent = state.mindName || 'the default model';
  showCredit();
}
// What OpenRouter has billed, in one sentence (no AI is used; the server asks OpenRouter at most once a minute).
async function showCredit() {
  try {
    const credit = await falcon.credit();
    $('credit-panel').hidden = !credit.openrouter || !credit.line;
    $('credit-line').textContent = credit.line || '';
  } catch { $('credit-panel').hidden = true; }
}

// ---- The AI Falcon thinks with, shown in the title bar and under each answer ----
// Asking the engine takes a few seconds, so the last name seen is shown at once and then checked.
export function showMind() {
  $('mind-name').textContent = state.mindName || 'AI';
  $('side-mind').textContent = state.mindName || '…';
}
let mindAsked = 0;
export async function refreshMind() {
  if (Date.now() - mindAsked < 5000) return;
  mindAsked = Date.now();
  try {
    const label = (await falcon.currentModel()).label;
    if (!label) return;
    state.mindName = label;
    prefs.set('falcon-mind', label);
    showMind();
  } catch { /* keep the last name seen */ }
}
$('mind').addEventListener('click', () => { showScreen('connections'); showTab('key'); });

$('key-save').addEventListener('click', () => withButton($('key-save'), async () => {
  if (!$('key-value').value.trim()) return note('key-message', 'Paste the key first.', 'bad');
  note('key-message', 'Saving. With an OpenRouter key this also sets up web search and can take a minute or two', 'working');
  try {
    const r = await falcon.saveKey($('key-value').value, panelKey.model());
    if (!r.ok) return note('key-message', r.error, 'bad');
    $('key-value').value = '';
    panelKey.reset();
    refreshSearch();
    note('key-message', r.thinking ? `Saved. Falcon now thinks with ${r.thinking}, on your ${r.provider} key.` : `Saved. Falcon can now use your ${r.provider} key.`, 'ok');
    showCurrentModel(); refreshAiJobs();
    await refreshVoice();
    refreshConnections();
  } catch (error) { note('key-message', reachError(error), 'bad'); }
}));

export async function refreshSearch() {
  try {
    const { via } = await falcon.searchStatus();
    $('search-state').textContent = via === 'google' ? '✓ on' : '';
    $('web-search-now').textContent = via === 'google' ? 'on, through Google'
      : via === 'openrouter' ? 'on, through your OpenRouter key'
        : via === 'builtin' ? 'on, through your OpenAI key'
          : via === 'free' ? 'on, through a free search service. A Google key below makes it more thorough'
            : 'off. Save an OpenRouter key above, or add a Google key below, to switch it on';
  } catch { /* leave as it was */ }
}

$('search-save').addEventListener('click', () => withButton($('search-save'), async () => {
  if (!$('search-key').value.trim()) return note('search-message', 'Paste the key first.', 'bad');
  note('search-message', 'Checking the key with Google and saving it', 'working');
  try {
    const r = await falcon.saveSearchKey($('search-key').value);
    if (!r.ok) return note('search-message', r.error, 'bad');
    $('search-key').value = '';
    note('search-message', 'Saved. Falcon now searches Google directly.', 'ok');
    refreshSearch();
  } catch (error) { note('search-message', reachError(error), 'bad'); }
}));

// Settings > AI key: the ChatGPT sign-in, if any, and the buttons to sign in or out.
$('chatgpt-signin').addEventListener('click', () => withButton($('chatgpt-signin'), async () => {
  note('chatgpt-message', 'Sign in in the window that opens. Falcon pauses until you have finished.', 'working');
  try {
    const r = await falcon.chatgptSignIn();
    note('chatgpt-message', r.ok ? 'Signed in. Falcon now thinks with your ChatGPT plan.' : r.error, r.ok ? 'ok' : 'bad');
    showChatgpt(await falcon.chatgptStatus());
  } catch (error) { note('chatgpt-message', reachError(error, 'Falcon could not be reached.'), 'bad'); }
}));
$('chatgpt-signout').addEventListener('click', () => withButton($('chatgpt-signout'), async () => {
  note('chatgpt-message', 'Signing out', 'working');
  try {
    const r = await falcon.chatgptSignOut();
    note('chatgpt-message', r.ok ? 'Signed out. Add an AI key above so Falcon can keep thinking.' : r.error, r.ok ? 'ok' : 'bad');
    showChatgpt(await falcon.chatgptStatus());
  } catch (error) { note('chatgpt-message', reachError(error, 'Falcon could not be reached.'), 'bad'); }
}));

// ---- Update: one button for Falcon and the engine he runs on ----
export async function refreshUpdate() {
  let info;
  try { info = await falcon.updateStatus(); } catch { $('update-state').textContent = ''; return null; }
  const offer = (info.falconNewer && info.canUpdateFalcon) || info.engineNewer;
  $('update-go').hidden = !offer;
  $('update-state').textContent = info.falconNewer && info.canUpdateFalcon ? `A newer Falcon is ready: version ${info.latest}.`
    : info.engineNewer ? 'An improvement to the engine I run on is ready.'
      : info.falconNewer ? `Version ${info.latest} is published. This copy runs from its project folder and follows that folder.`
        : info.latest ? 'Falcon is up to date.' : 'I could not check for a newer Falcon just now.';
  return offer;
}
$('update-go').addEventListener('click', () => withButton($('update-go'), async () => {
  note('update-message', 'Starting the update. Please keep this window open', 'working');
  try {
    const r = await falcon.update();
    if (!r.ok) return note('update-message', [r.error, r.detail].filter(Boolean).join('\n'), 'bad');
    $('update-hint').hidden = true;
    if (r.restarting) return note('update-message', 'Falcon will close and open again by himself in a moment.', 'ok');
    note('update-message', 'Done. Falcon is up to date.', 'ok');
    refreshUpdate();
  } catch (error) { note('update-message', reachError(error, 'The update was interrupted. Open Falcon again and press Update once more.'), 'bad'); }
}));
$('update-hint').addEventListener('click', () => { showScreen('connections'); showTab('about'); });
let updateChecked = false;
export function checkUpdateOnce() {
  if (updateChecked) return;
  updateChecked = true;
  refreshUpdate().then((offer) => { $('update-hint').hidden = !offer; }).catch(() => {});
}

// ---- Uninstall from Settings > About ----
async function refreshUninstall() {
  try { $('uninstall-box').hidden = !(await falcon.uninstallStatus()).available; } catch { $('uninstall-box').hidden = true; }
}
$('uninstall-open').addEventListener('click', () => { $('uninstall-confirm').hidden = false; $('uninstall-open').hidden = true; $('uninstall-cancel').focus(); });
$('uninstall-cancel').addEventListener('click', () => { $('uninstall-confirm').hidden = true; $('uninstall-open').hidden = false; $('uninstall-data').checked = false; });
$('uninstall-go').addEventListener('click', () => withButton($('uninstall-go'), async () => {
  try {
    const r = await falcon.uninstall($('uninstall-data').checked);
    if (!r.ok) return note('uninstall-message', r.error, 'bad');
    $('uninstall-confirm').hidden = true;
    note('uninstall-message', `Falcon is being removed. Goodbye, ${address()}.`, 'ok');
  } catch (error) { note('uninstall-message', reachError(error), 'bad'); }
}));

// ---- Safety checks (Settings > About): the gate's kill switch, on unless the owner turns it off ----
async function refreshGate() {
  try { $('gate-on').checked = !(await falcon.gate()).off; } catch { /* shown as last known */ }
}
$('gate-on').addEventListener('change', async () => {
  const on = $('gate-on').checked;
  $('gate-on').disabled = true;
  try {
    const r = await falcon.setGate(!on);
    if (!r.ok) { $('gate-on').checked = !on; note('gate-message', r.error || 'The switch could not be changed. Please try again.', 'bad'); }
    else note('gate-message', on ? `Safety checks are on again, ${address()}.` : `Safety checks are off, ${address()}. I will no longer stop to ask first; please turn them back on soon.`, on ? 'ok' : 'bad');
  } catch (error) { $('gate-on').checked = !on; note('gate-message', reachError(error), 'bad'); }
  $('gate-on').disabled = false;
});

// ---- Problem report and log (Settings > About): the sections are listed before anything is saved ----
$('report-open').addEventListener('click', () => withButton($('report-open'), async () => {
  try {
    const { sections } = await falcon.reportSections();
    $('report-sections').replaceChildren(...sections.map((s) => { const li = document.createElement('li'); li.textContent = s.label; return li; }));
    $('report-confirm').hidden = false;
    note('report-message', '');
    $('report-go').focus();
  } catch (error) { note('report-message', reachError(error), 'bad'); }
}));
$('report-cancel').addEventListener('click', () => { $('report-confirm').hidden = true; });
$('report-go').addEventListener('click', () => withButton($('report-go'), async () => {
  note('report-message', 'Saving the report. This can take a minute…');
  try {
    const r = await falcon.saveReport();
    if (!r.ok) return note('report-message', r.error || 'The report could not be saved. Please try again.', 'bad');
    $('report-confirm').hidden = true;
    note('report-message', `Saved on your Desktop as "${r.name}", ${address()}. Please send this file to the person who set Falcon up.`, 'ok');
    falcon.openFile(r.path, true).catch(() => {});
  } catch (error) { note('report-message', reachError(error), 'bad'); }
}));
$('log-show').addEventListener('click', () => withButton($('log-show'), async () => {
  try {
    const r = await falcon.showLog();
    if (!r.ok) return note('report-message', r.error, 'bad');
    await falcon.openFile(r.path, true);
  } catch (error) { note('report-message', reachError(error), 'bad'); }
}));

$('about-intro').addEventListener('click', () => showScreen('intro'));
// Quit: stops Falcon's window and his background part. His engine keeps running for Telegram and briefings.
$('about-quit').addEventListener('click', async () => {
  try { await falcon.quit(); } catch { /* stopping anyway */ }
  note('quit-message', 'Falcon has stopped. You can close this window.', 'ok');
  setTimeout(() => window.close(), 800);
});

$('open-connections').addEventListener('click', () => showScreen('connections'));
$('connections-back').addEventListener('click', () => showScreen('main'));
