// Settings > My rules: what Falcon must ask about or never touch. The switch and the two lists are
// enforced by the safety check in code; the free text is a request to the AI (a prompt rule). Each change
// is saved at once on this PC, in rules.json beside his other settings.
import { falcon } from './bridge.js';
import { h } from './lib/h.js';
import { $, note, reachError, withButton } from './state.js';

let standingVersion = 0;
let standingSaved = '';

function show(rules, { keepText = false } = {}) {
  $('rules-ask').checked = Boolean(rules.askBeforeSendingToMe);
  const list = (id, items, label, change) => {
    $(id).replaceChildren(...items.map((item) => h('li', {},
      h('span', {}, label(item)),
      h('button', { type: 'button', className: 'ghost small-btn', 'aria-label': `Remove ${label(item)}`, onclick: (event) => withButton(event.currentTarget, () => save(change(item))) }, 'Remove'))));
    $(`${id}-empty`).hidden = items.length > 0;
  };
  list('rules-folders', rules.keepOutFolders || [], (f) => f.path, (f) => ({ removeFolder: f.path }));
  list('rules-apps', rules.neverTouchApps || [], (a) => a.match, (a) => ({ removeApp: a.match }));
  standingVersion = rules.version || 0;
  // Unsaved typing stays in the box when only a list changed.
  if (!keepText || $('rules-standing').value === standingSaved) $('rules-standing').value = rules.standing || '';
  standingSaved = rules.standing || '';
}

async function save(change, done = 'Saved.') {
  try {
    const r = await falcon.changeRules(change);
    if (r.rules) show(r.rules, { keepText: !('standing' in change) || !r.ok });
    if (!r.ok) return note('rules-message', r.error || 'That could not be saved. Please try again.', 'bad'), false;
    note('rules-message', r.note || done, 'ok');
    return true;
  } catch (error) { note('rules-message', reachError(error), 'bad'); return false; }
}

export async function refreshRules() {
  try { show(await falcon.rules(), { keepText: true }); } catch (error) { note('rules-message', reachError(error), 'bad'); }
}

$('rules-ask').addEventListener('change', () => save({ askBeforeSendingToMe: $('rules-ask').checked },
  $('rules-ask').checked ? 'I will ask before sending anything, even to your own Telegram chat.' : 'Messages to your own Telegram chat no longer need a yes.'));
$('rules-folder-add').addEventListener('click', () => withButton($('rules-folder-add'), async () => {
  const value = $('rules-folder-path').value.trim();
  if (!value) return note('rules-message', 'Type the full path of the folder first.', 'bad');
  if (await save({ addFolder: value }, 'Added. I will never read, change or send anything in that folder.')) $('rules-folder-path').value = '';
}));
$('rules-app-add').addEventListener('click', () => withButton($('rules-app-add'), async () => {
  const value = $('rules-app').value.trim();
  if (!value) return note('rules-message', 'Type the app\'s name first.', 'bad');
  if (await save({ addApp: value }, 'Added. I will leave that app alone.')) $('rules-app').value = '';
}));
$('rules-standing-save').addEventListener('click', () => withButton($('rules-standing-save'), () => save({ standing: $('rules-standing').value, version: standingVersion }, 'Saved. The AI reads it as an instruction; it is not checked in code.')));
