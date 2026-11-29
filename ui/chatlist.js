// The past-chats panel on the left, and opening a past chat in the conversation.
import { falcon } from './bridge.js';
import { $, state, chats, chatLocked, greeting } from './state.js';
import { actionCards, dossierButton, fileButtons, mediaFigure } from './media.js';
import { stepsReset } from './steps.js';
import { follow } from './scroll.js';
import { saveDraftNow, restoreDraft, forgetDraft } from './talk.js';
import { savedCards, looseCards } from './cards.js';

// Days between a chat's date and today, by the calendar (0 = today).
function daysAgo(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return Infinity;
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  return Math.round((day(new Date()) - day(d)) / 86400000);
}
// When a chat was: the time today, "Yesterday", or "18 Nov" (with the year when it is not this year).
function chatWhen(iso) {
  const d = new Date(iso);
  const ago = daysAgo(iso);
  if (ago === Infinity) return '';
  if (ago === 0) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (ago === 1) return 'Yesterday';
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
}
const chatGroup = (iso) => { const ago = daysAgo(iso); return ago === 0 ? 'Today' : ago <= 7 ? 'Previous 7 days' : 'Earlier'; };
let deleteAsked = null;          // the chat whose × was pressed once: a second press deletes it
export function renderChats() {
  const list = $('chat-list');
  list.replaceChildren();
  document.querySelector('.chat-panel')?.classList.toggle('locked', chatLocked());
  const all = chats.list();
  $('chat-empty').hidden = !state.chatsReady || all.length > 0;
  let group = '';
  for (const chat of all) {
    const label = chatGroup(chat.date);
    if (label !== group) {
      group = label;
      list.append(Object.assign(document.createElement('p'), { className: 'chat-group', textContent: label }));
    }
    const row = document.createElement('div'); row.className = 'chat-entry';
    const open = document.createElement('button'); open.type = 'button'; open.className = 'chat-open';
    const current = chat.id === chats.id();
    open.classList.toggle('active', current);
    if (current) open.setAttribute('aria-current', 'true');
    open.title = chat.title;
    const title = document.createElement('span'); title.className = 'chat-title'; title.textContent = chat.title;
    const date = document.createElement('small'); date.textContent = chatWhen(chat.date);
    open.append(title, date);
    open.addEventListener('click', () => { if (chatLocked()) return; deleteAsked = null; saveDraftNow(); chats.select(chat.id); showChat(); });
    // Deleting cannot be undone, so the first press asks and the second one deletes.
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'chat-delete';
    const asking = deleteAsked === chat.id;
    remove.classList.toggle('asking', asking);
    remove.textContent = asking ? 'Delete?' : '×';
    remove.title = asking ? 'Press again to delete this chat' : 'Delete this chat';
    remove.setAttribute('aria-label', asking ? `Press again to delete ${chat.title}` : `Delete ${chat.title}`);
    remove.addEventListener('click', () => {
      if (chatLocked()) return;
      if (deleteAsked !== chat.id) {
        deleteAsked = chat.id;
        renderChats();
        setTimeout(() => { if (deleteAsked === chat.id) { deleteAsked = null; renderChats(); } }, 4000);
        return;
      }
      deleteAsked = null;
      const wasCurrent = chats.id() === chat.id;
      if (wasCurrent) saveDraftNow();
      forgetDraft(chat.id);
      chats.remove(chat.id);
      // The engine's own memory of that conversation goes too.
      falcon.forgetChat(chat.id).catch(() => {});
      if (wasCurrent) showChat(); else renderChats();
    });
    row.append(open, remove); list.append(row);
  }
}
export function showChat() {
  $('history').replaceChildren(); $('said').textContent = ''; $('reply').textContent = greeting();
  $('reply').classList.remove('bad', 'waiting'); $('actions').replaceChildren(); $('media').replaceChildren(); $('cards').replaceChildren(); stepsReset();
  const exchanges = chats.current()?.exchanges || [];
  for (const exchange of exchanges) {
    for (const [cls, text] of [['said', exchange.question], ['reply', exchange.answer]]) {
      const line = document.createElement('p'); line.className = cls; line.textContent = text; $('history').append(line);
    }
    if (exchange.media?.length) { const media = document.createElement('div'); media.className = 'media'; media.append(...exchange.media.map(mediaFigure)); if (exchange.mediaText) { const caption = document.createElement('p'); caption.textContent = exchange.mediaText; media.append(caption); } $('history').append(media); }
    if (Array.isArray(exchange.approvals) && exchange.approvals.length) { const kept = document.createElement('div'); kept.className = 'cards'; kept.append(...savedCards(exchange.approvals)); $('history').append(kept); }
    const cards = document.createElement('div'); cards.className = 'actions';
    if (exchange.cards?.length) cards.append(...actionCards(exchange.cards));
    if (exchange.dossier) cards.append(dossierButton(exchange.dossier));
    if (exchange.file) cards.append(...fileButtons(exchange.file));
    if (cards.childElementCount) $('history').append(cards);
  }
  if (exchanges.length) $('reply').textContent = '';
  $('cards').append(...looseCards());
  $('examples').hidden = exchanges.length > 0; renderChats();
  restoreDraft();
  follow.force();
}
$('chat-new').addEventListener('click', () => { if (chatLocked()) return; saveDraftNow(); chats.newChat(); showChat(); });
