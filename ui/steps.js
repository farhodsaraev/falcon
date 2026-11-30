// What Falcon can do, and what he is doing: the skill tiles of the wide view, the live list of steps, the
// line under the answer that says how it was done, today's counts, and the wide view itself.
import { falcon } from './bridge.js';
import { prefs } from './lib/prefs.js';
import { $, state, openWorkshop, announce } from './state.js';
import { showScreen } from './app.js';
import { showTab } from './settings.js';
import { countSkill, showStarters } from './starters.js';

// The skills shown in the wide view. Each lights up while a step uses it; pressing one puts an
// example in the box, so the user learns what to ask without anything being done.
// All of his abilities, so the user sees everything he can ask for. Each roadmap stage adds its own
// (see docs/self-repair-plan.md, section 8B). A tile's line shows its state where that matters.
const SKILLS = [
  ['files', 'Files', 'Find last month\'s invoice.'],
  ['documents', 'Documents', 'Make a Word document with my notes from today\'s meeting.'],
  ['apps', 'Apps', 'Open Excel.'],
  ['screen', 'Screen', 'Show me what is on my screen right now.'],
  ['browser', 'Browser', 'Open bbc.com/news and tell me the top headline.'],
  ['search', 'Web search', 'What is the weather in Tashkent today?'],
  ['mail', 'Mail & calendar', 'What is on my calendar today?'],
  ['slides', 'Slides', 'Open my quarterly review presentation and go to slide 5.'],
  ['pictures', 'Pictures & video', 'Draw a falcon over a city at sunset.'],
  ['scout', 'Scout', 'Scout Uzum and tell me what you find.'],
  ['memory', 'Memory', 'Remember that my accountant is called Ann.'],
  ['controls', 'Music & volume', 'Turn the volume up.'],
  ['telegram', 'Telegram', 'Send me this file on Telegram.'],
  ['briefing', 'Morning briefing', 'Send me my morning briefing now.'],
  ['voice', 'Voice', null],
  // What he learned when asked (self-repair plan, stage 1). Its line shows how many, or one waiting for a yes.
  ['learned', 'Learned', 'Learn how to tell me the official dollar rate.'],
  // Fixing or extending himself in his workshop (stage 3): opens the Workshop window.
  ['repair', 'Repair', null],
  // New tools Falcon made for his engine (stage 6): how many, or Off if one did not load.
  ['addons', 'Add-ons', null],
];
// What pressing a tile shows besides an example: where to switch the ability on, or how to use it.
const SKILL_HELP = {
  voice: ['Press the microphone next to the box and just talk.', null],
  telegram: ['Talk to me from your phone.', 'connections'],
  briefing: ['Every morning in Telegram: weather, headlines, your reminders.', 'briefing'],
  mail: ['Uses your own Chrome, where you are signed in.', 'connections'],
  search: ['A free Google key makes searches more thorough.', 'key'],
  repair: ['Tell Falcon what to fix or add. He works on a separate copy of himself and asks before anything changes.', null],
  addons: ['New tools Falcon makes for himself when a repair needs one. Ask for one in the Workshop.', null],
};
for (const [id, name, example] of SKILLS) {
  const tile = document.createElement('button');
  tile.type = 'button';
  tile.className = 'tile';
  tile.dataset.skill = id;
  tile.dataset.idle = 'Ready';
  const title = document.createElement('span');
  title.textContent = name;
  const tileState = document.createElement('small');
  tileState.textContent = 'Ready';
  tile.append(title, tileState);
  tile.addEventListener('click', () => {
    $('skill-try').replaceChildren();
    if (example) {
      const tryIt = document.createElement('button');
      tryIt.type = 'button';
      tryIt.textContent = `“${example}”`;
      tryIt.title = 'Put this in the box';
      tryIt.addEventListener('click', () => { $('ask-text').value = example; $('ask-text').dispatchEvent(new Event('input')); $('ask-text').focus(); });
      $('skill-try').append('Try: ', tryIt);
    }
    const [help, settingsTab] = SKILL_HELP[id] || [];
    if (help) $('skill-try').append(example ? ' ' : '', help);
    if (settingsTab) {
      const go = document.createElement('button');
      go.type = 'button';
      go.textContent = 'Settings';
      go.addEventListener('click', () => { showScreen('connections'); showTab(settingsTab); });
      $('skill-try').append(' ', go);
    }
    if (id === 'repair' || id === 'addons') {
      const open = document.createElement('button');
      open.type = 'button';
      open.textContent = 'Open the workshop';
      open.addEventListener('click', () => openWorkshop());
      $('skill-try').append(' ', open);
    }
    if (id === 'learned') {
      // What he has learned so far, with Remove and the programs waiting for a yes.
      const see = document.createElement('button');
      see.type = 'button';
      see.textContent = 'See what I learned';
      see.addEventListener('click', () => { showScreen('connections'); showTab('learned'); });
      $('skill-try').append(' ', see);
    }
  });
  $('skill-tiles').append(tile);
}
let lit = '';
export function lightSkill(skill) {
  if (skill && skill !== lit) countSkill(skill);   // abilities not used yet come first among the suggestions
  lit = skill || '';
  for (const tile of document.querySelectorAll('.tile')) {
    const on = Boolean(skill) && tile.dataset.skill === skill;
    tile.classList.toggle('use', on);
    tile.lastChild.textContent = on ? 'In use' : tile.dataset.idle || 'Ready';
  }
}
// The Learned tile's line: how many methods he has learned, or that a program waits for the user's yes.
export function showLearnedCount({ count = 0, waiting = 0 } = {}) {
  const tile = document.querySelector('.tile[data-skill="learned"]');
  if (!tile) return;
  tile.dataset.idle = waiting ? `${waiting} to allow` : count ? `${count} learned` : 'Ready';
  tile.classList.toggle('wait', waiting > 0);
  if (!tile.classList.contains('use')) tile.lastChild.textContent = tile.dataset.idle;
  $('learned-hint').hidden = !waiting;
}
export function refreshLearnedCount() {
  falcon.learnedCount().then(showLearnedCount).catch(() => {});
}
// A tile's line when it is not in use: its state, in one to three words.
export function setTileIdle(id, text, wait = false) {
  const tile = document.querySelector(`.tile[data-skill="${id}"]`);
  if (!tile) return;
  tile.dataset.idle = text;
  tile.classList.toggle('wait', wait);
  if (!tile.classList.contains('use')) tile.lastChild.textContent = text;
}
export const showTelegramTile = (c) => setTileIdle('telegram', c.telegram ? 'Connected' : 'Not set up', !c.telegram);
export const showBriefingTile = (b) => setTileIdle('briefing', b.enabled ? `Daily at ${b.time}` : 'Off');
// Add-ons and changes to the engine's own files; Off when one does not load or no longer fits.
export function showAddonsTile({ addons = [], patches = [] } = {}) {
  const off = addons.filter((a) => a.loaded === false).length + patches.filter((p) => p.state === 'no-fit').length;
  const made = addons.length + patches.length;
  setTileIdle('addons', off ? 'Off' : made ? `${made} made` : 'None yet', off > 0);
}
// The quick states, read each time the main screen opens. The Telegram state comes from the one
// connections check of this visit, shared with the dots in the title bar.
export function refreshAbilities(connections) {
  setTileIdle('mail', state.chromeKnown ? 'Ready' : 'Needs your Chrome', !state.chromeKnown);
  connections.then(showTelegramTile).catch(() => {});
  falcon.searchStatus().then(({ via }) => setTileIdle('search', via ? 'Ready' : 'Off', !via)).catch(() => {});
  showStarters(connections, SKILLS);
}
// The slower states (they ask the engine): read when the window is idle, see app.js.
export function refreshSlowAbilities() {
  falcon.briefing().then(showBriefingTile).catch(() => {});
  falcon.addons().then(showAddonsTile).catch(() => {});
  Promise.all([falcon.repair(), falcon.personal().catch(() => ({ changes: [] }))])
    .then(([repair, mine]) => showRepairState({ ...repair, changes: mine.changes.filter((c) => c.on).length })).catch(() => {});
}
// The Repair tile: ready, needs a coding key, working, or waiting for the owner's decision.
export function showRepairState({ status, choice, changes = 0 } = {}) {
  const phase = status?.phase;
  if (['preparing', 'writing', 'testing', 'reviewing', 'fixing', 'switching'].includes(phase)) setTileIdle('repair', 'Working');
  else if (phase === 'ready') setTileIdle('repair', 'Waiting for you', true);
  else if (!choice) setTileIdle('repair', 'Needs a coding key', true);
  // The owner's own changes that are on (stage 4).
  else setTileIdle('repair', changes ? `${changes} of your changes` : 'Ready');
}

// Today's counts, kept on this computer only.
function todayCounts() {
  const day = new Date().toDateString();
  const saved = prefs.getJSON('falcon-today', {});
  return { day, asks: 0, steps: 0, fast: 0, ...(saved && saved.day === day ? saved : {}) };
}
function countToday(change) {
  const counts = todayCounts();
  for (const [k, v] of Object.entries(change)) counts[k] += v;
  prefs.setJSON('falcon-today', counts);
  showToday(counts);
}
export function showToday(counts = todayCounts()) {
  $('today-asks').textContent = String(counts.asks);
  $('today-steps').textContent = String(counts.steps);
  $('today-fast').textContent = String(counts.fast);
}

// The live list of steps: the one under way glows; finished ones get a tick and their time.
// Narrow window: shown while he works, then folded into one line under the answer.
// Wide window: always shown on the right.
let stepRows = [];
export const stepCount = () => stepRows.length;
export function stepsReset() {
  stepRows = [];
  $('steps').replaceChildren();
  $('steps').hidden = true;
  $('receipt').hidden = true;
  $('steps-empty').hidden = false;
  lightSkill('');
}
export function stepFinish(cut = false) {
  const last = stepRows[stepRows.length - 1];
  if (!last || last.done) return;
  last.done = true;
  const seconds = Math.round((Date.now() - last.started) / 1000);
  last.row.classList.remove('now');
  last.row.classList.toggle('cut', cut);
  last.row.querySelector('.ic').textContent = cut ? '–' : '✓';
  last.row.querySelector('.tm').textContent = cut ? '' : `${Math.max(1, seconds)} s`;
}
export function stepAdd(text, skill, thinking = false) {
  const last = stepRows[stepRows.length - 1];
  if (last && !last.done && last.text === text) return;   // the same step, announced again
  stepFinish();
  const row = document.createElement('div');
  row.className = 'step now';
  for (const cls of ['ic', 'tx', 'tm']) row.append(Object.assign(document.createElement('span'), { className: cls }));
  row.querySelector('.tx').textContent = text;
  $('steps').append(row);
  stepRows.push({ row, text, started: Date.now(), done: false, thinking });
  while ($('steps').childElementCount > 12) $('steps').firstElementChild.remove();
  $('steps').hidden = false;
  $('steps-empty').hidden = true;
  lightSkill(skill);
  if (!thinking) announce(text);
}
// When he has finished: the line under the answer says how it was done.
export function stepsDone({ summary, stopped, failed, russian }) {
  stepFinish(stopped || failed);
  lightSkill('');
  const n = stepRows.filter((r) => !r.thinking).length;   // "Thinking" is not a step he took
  const seconds = Math.max(1, Math.round((summary?.ms || 0) / 1000));
  let line = '';
  if (summary?.fast) line = russian ? 'Сделано сразу · без ИИ' : 'Done at once · no AI needed';
  else if (stopped) line = n ? (russian ? `Остановлено после ${n} шаг.` : `Stopped after ${n} ${n === 1 ? 'step' : 'steps'}`) : '';
  else if (summary && !failed) {
    const steps = n ? (russian ? `${n} шаг. · ` : `${n} ${n === 1 ? 'step' : 'steps'} · `) : '';
    line = `${steps}${seconds} ${russian ? 'с' : 's'}${state.mindName ? ` · ${state.mindName}` : ''}`;
  }
  $('receipt').textContent = line;
  $('receipt').hidden = !line;
  $('receipt').disabled = !n;
  $('receipt').title = n ? 'Show how this was done' : '';
  if (!document.body.classList.contains('wide')) $('steps').hidden = true;
  if (summary) countToday({ asks: 1, steps: n, fast: summary.fast ? 1 : 0 });
}
$('receipt').addEventListener('click', () => { if (stepRows.length) $('steps').hidden = !$('steps').hidden; });

// Show more: the window widens to show his skills on the left and his work on the right.
export function setWide(on, resize = true) {
  document.body.classList.toggle('wide', on);
  $('more').setAttribute('aria-pressed', String(on));
  $('more').title = on ? 'Show less' : 'Show more: what Falcon can do and how he is working';
  $(on ? 'steps-wide' : 'steps-home').append($('steps'));
  $('steps').hidden = !on && (!state.busy || !stepRows.length);
  if (on && stepRows.length) $('steps').hidden = false;
  prefs.set('falcon-wide', on ? 'yes' : 'no');
  if (!resize) return;
  // Falcon's window is his own, so it may change its size; centred on where it was.
  try {
    const width = on ? Math.min(1120, screen.availWidth) : 520;
    const left = Math.max(0, window.screenX + Math.round((window.outerWidth - width) / 2));
    window.resizeTo(width, window.outerHeight);
    window.moveTo(Math.min(left, Math.max(0, screen.availWidth - width)), window.screenY);
  } catch { /* the browser decides */ }
}
$('more').addEventListener('click', () => setWide(!document.body.classList.contains('wide')));
