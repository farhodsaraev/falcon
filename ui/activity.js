// Settings > What I did: steps that needed care (sent, deleted, scheduled, blocked) and what happened in
// this window (answers to cards, keys saved, Telegram, rule changes), for today and this week, with a
// plain reason for each. The list lives only on this PC; Clear empties it.
import { falcon } from './bridge.js';
import { h } from './lib/h.js';
import { $, note, reachError, withButton } from './state.js';

const clock = (iso, withDay) => {
  const d = new Date(iso);
  return withDay ? d.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

function fill(id, items, withDay) {
  $(id).replaceChildren(...items.map((item) => h('li', {},
    h('span', { className: 'act-when' }, clock(item.at, withDay)),
    h('span', { className: 'act-what' }, h('b', {}, item.title), h('small', {}, item.reason)))));
  $(`${id}-empty`).hidden = items.length > 0;
}

export async function refreshActivity() {
  try {
    const list = await falcon.activity();
    fill('activity-today', list.today || [], false);
    fill('activity-week', list.week || [], true);
  } catch (error) { note('activity-message', reachError(error), 'bad'); }
}

$('activity-clear').addEventListener('click', () => withButton($('activity-clear'), async () => {
  try {
    const r = await falcon.clearActivity();
    if (!r.ok) return note('activity-message', r.error || 'The list could not be cleared.', 'bad');
    note('activity-message', 'Cleared.', 'ok');
    await refreshActivity();
  } catch (error) { note('activity-message', reachError(error), 'bad'); }
}));
