// What Falcon learned (Settings > Learned): each method with Remove or Bring back, and the programs in
// them that wait for the owner's yes. Asking the engine takes a few seconds, so the list is read when
// this tab is opened; the server also pushes a fresh list when it changes.
import { falcon } from './bridge.js';
import { $, note, reachError, withButton } from './state.js';
import { showScreen } from './app.js';
import { showTab } from './settings.js';

const learnedTitle = (name) => name.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
const learnedDate = (ms) => (ms ? new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : '');

// After a change: the route may return the whole list (saving one slow engine read), else it is read again.
function afterChange(r) {
  if (r && r.ok && Array.isArray(r.learned)) showLearnedList(r);
  else refreshLearned(false);
}

function learnedRow(item, removed) {
  const row = document.createElement('li');
  const text = document.createElement('div');
  const title = document.createElement('b');
  title.textContent = learnedTitle(item.name);
  text.append(title);
  const about = document.createElement('small');
  about.textContent = removed ? (item.when ? `Removed on ${learnedDate(item.when)}` : 'Removed') : [item.about, item.when ? `Learned or changed on ${learnedDate(item.when)}.` : ''].filter(Boolean).join(' ');
  text.append(about);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'ghost small-btn';
  button.textContent = removed ? 'Bring back' : 'Remove';
  button.setAttribute('aria-label', `${button.textContent}: ${learnedTitle(item.name)}`);
  button.addEventListener('click', () => withButton(button, async () => {
    try {
      const r = removed ? await falcon.restoreLearned(item.name) : await falcon.removeLearned(item.name);
      if (!r.ok) return note('learned-message', r.error, 'bad');
      note('learned-message', removed ? `${learnedTitle(item.name)} is back.` : `${learnedTitle(item.name)} is removed. You can bring it back below.`, 'ok');
      afterChange(r);
    } catch (error) { note('learned-message', reachError(error), 'bad'); }
  }));
  // Its programs: each runs only after the user allows it, so he can read it first.
  for (const program of removed ? [] : item.programs || []) {
    const box = document.createElement('details');
    box.className = 'program';
    const head = document.createElement('summary');
    head.textContent = program.allowed ? `Program ${program.file}: allowed` : `Program ${program.file}: waiting for your yes`;
    const code = document.createElement('pre');
    code.textContent = program.text || '';
    box.append(head, code);
    if (!program.allowed) {
      box.open = true;
      const allow = document.createElement('button');
      allow.type = 'button';
      allow.className = 'primary small-btn';
      allow.textContent = 'Allow this program';
      allow.addEventListener('click', () => withButton(allow, async () => {
        try {
          const r = await falcon.allowProgram(item.name, program.file);
          if (!r.ok) return note('learned-message', r.error, 'bad');
          note('learned-message', `Allowed. Falcon can now run ${program.file}.`, 'ok');
          afterChange(r);
        } catch (error) { note('learned-message', reachError(error), 'bad'); }
      }));
      box.append(allow);
    }
    text.append(box);
  }
  row.append(text, button);
  return row;
}
export function showLearnedList(r) {
  $('learned-list').replaceChildren(...r.learned.map((item) => learnedRow(item, false)));
  $('removed-list').replaceChildren(...(r.removed || []).map((item) => learnedRow(item, true)));
  $('learned-empty').hidden = r.learned.length > 0;
  $('removed-title').hidden = !(r.removed || []).length;
  $('learned-hint').hidden = !r.learned.some((item) => (item.programs || []).some((p) => !p.allowed));
}
let learnedReading = 0;
export async function refreshLearned(clearMessage = true) {
  const mine = ++learnedReading;
  if (clearMessage) note('learned-message', 'Looking', 'working');
  let r;
  try { r = await falcon.learned(); } catch (error) { r = { ok: false, error: reachError(error, 'Falcon could not be reached.') }; }
  if (mine !== learnedReading) return;
  if (!r.ok) return note('learned-message', r.error, 'bad');
  if (clearMessage) note('learned-message', '');
  showLearnedList(r);
}
$('learned-hint').addEventListener('click', () => { showScreen('connections'); showTab('learned'); });
