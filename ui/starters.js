// The suggestions under an empty chat ("Things to try"): chosen by lib/starters.js from what the owner
// asked for in his Introduction and from his abilities, drawn here. A chip with a request sends it (talk.js
// listens on #examples); a chip with a Settings tab opens that tab.
import { falcon } from './bridge.js';
import { prefs } from './lib/prefs.js';
import { h } from './lib/h.js';
import { pickStarters, dayNumber, USES_KEY } from './lib/starters.js';
import { $, state } from './state.js';
import { showScreen } from './app.js';
import { showTab } from './settings.js';

const TELEGRAM_KEY = 'falcon-telegram-known';   // the last answer, so the chips need not wait for the engine

/** One more use of an ability (lightSkill calls this when a skill lights up). */
export function countSkill(skill) {
  const counts = prefs.getJSON(USES_KEY, {});
  const safe = counts && typeof counts === 'object' && !Array.isArray(counts) ? counts : {};
  safe[skill] = Math.min(1e6, (Number(safe[skill]) || 0) + 1);
  prefs.setJSON(USES_KEY, safe);
}

const JOBS_KEY = 'falcon-jobs';   // his jobs as last read, so the first drawing is already his
let jobs = prefs.getJSON(JOBS_KEY, []);
function draw(skills) {
  const chips = pickStarters({
    jobs, skills, counts: prefs.getJSON(USES_KEY, {}), day: dayNumber(),
    can: { chrome: state.chromeKnown, telegram: prefs.get(TELEGRAM_KEY) === 'yes' },
  });
  const hint = $('examples').querySelector('.hint');
  $('examples').replaceChildren(...(hint ? [hint] : []), ...chips.map((chip) => h('button', {
    type: 'button', className: chip.setup ? 'chip setup' : 'chip',
    dataset: chip.tab ? { tab: chip.tab } : { ask: chip.ask },
  }, chip.label, chip.repeats ? h('span', { className: 'chip-tag' }, 'repeats') : null)));
}

/** Draws the chips each time the main screen opens; `connections` is that visit's one connections check. */
export function showStarters(connections, skills) {
  draw(skills);
  falcon.profile().then((p) => {
    const now = Array.isArray(p?.jobs) ? p.jobs.filter((id) => typeof id === 'string') : [];
    if (JSON.stringify(now) === JSON.stringify(jobs)) return;
    jobs = now; prefs.setJSON(JOBS_KEY, now); draw(skills);
  }).catch(() => {});
  Promise.resolve(connections).then((c) => {
    const known = c?.telegram ? 'yes' : 'no';
    if (prefs.get(TELEGRAM_KEY) !== known) { prefs.set(TELEGRAM_KEY, known); draw(skills); }
  }).catch(() => {});
}

$('examples').addEventListener('click', (event) => {
  const chip = event.target.closest?.('[data-tab]');
  if (!chip || !$('examples').contains(chip)) return;
  showScreen('connections');
  showTab(chip.dataset.tab);
});
