// The approval card: Falcon asks before he sends, deletes or runs something unfamiliar, inside the chat
// itself. The card says what will happen (the approve button carries the verb), which conversation asked,
// the owner's own words for that request and the site read just before, and it stays in the chat history
// with how it ended: allowed, not allowed, expired, not run, or "may have run". The server pushes each
// request at once and sends every pending one again when the live feed reconnects, so the same request
// can arrive twice: it is shown once. Escape refuses, but only while the focus is inside the card.
import { falcon, UNAUTHORIZED } from './bridge.js';
import { h } from './lib/h.js';
import { cardRecord, chatOf, fromLabel, nextCardState, stateLabel, uncertainNote, spokenAsk } from './lib/card.js';
import { $, state, chats, address, addressRu, voiceOn, alertLine } from './state.js';
import { follow } from './scroll.js';

// Says in plain words what a command would do, with the thing it touches in bold.
function describeCommand(command, russian) {
  const c = String(command || '');
  const last = (re) => { const m = c.match(re); return m ? m[m.length - 1].replace(/^["']|["']$/g, '') : ''; };
  const leaf = (p) => p.split(/[\\/]/).filter(Boolean).pop() || p;
  const target = last(/"[^"]+"|'[^']+'|[A-Za-z]:\\[^\s"']+|\/[^\s"']+\.[a-z0-9]{1,6}/gi);
  const host = (c.match(/https?:\/\/([^\s/"']+)/i) || [])[1] || '';
  const rules = [
    [/\b(remove-item|del|erase|rmdir|rd|rm)\b/i, 'delete', 'удалить', target && leaf(target)],
    [/\b(move-item|move|mv|rename-item|ren)\b/i, 'move or rename', 'переместить или переименовать', target && leaf(target)],
    [/\b(copy-item|copy|cp|xcopy|robocopy)\b/i, 'copy', 'скопировать', target && leaf(target)],
    [/\b(new-item|mkdir|md|touch)\b/i, 'create', 'создать', target && leaf(target)],
    [/\b(winget|choco|scoop|brew|apt|npm|pip|pip3|msiexec)\b.*\b(install|add)\b/i, 'install software', 'установить программу', ''],
    [/\b(curl|wget|invoke-webrequest|invoke-restmethod|iwr|irm)\b/i, 'contact a website', 'обратиться к сайту', host],
    [/\b(shutdown|restart-computer|stop-computer|reboot)\b/i, 'shut down or restart this computer', 'выключить или перезапустить компьютер', ''],
    [/\b(stop-process|taskkill|kill|pkill)\b/i, 'close a running program', 'закрыть работающую программу', ''],
    [/\b(reg|set-itemproperty|defaults write|netsh|sc|set-service)\b/i, 'change a system setting', 'изменить настройку системы', ''],
    [/\b(start-process|start|open|explorer)\b/i, 'open', 'открыть', target && leaf(target)],
    [/\b(ipconfig|ifconfig|whoami|hostname|systeminfo|get-process|tasklist|ps|netstat|ping)\b/i, 'read information about this computer', 'посмотреть сведения о компьютере', ''],
  ];
  const [, en, ru, what] = rules.find(([re]) => re.test(c)) || [null, 'run a command on this computer', 'выполнить команду на компьютере', ''];
  const parts = [russian ? `Я хочу ${ru}` : `I would like to ${en}`];
  if (what) parts.push(': ', h('b', {}, what));
  parts.push('.');
  return parts;
}

const live = new Map();        // approval id -> { record, chatId, busy, el, message }
let returnFocus = null;
const isLive = (id) => live.has(id);

// One card element, drawn from its record. A live pending card has buttons; any other is a record.
export function cardElement(record, entry = null) {
  const russian = Boolean(record.russian);
  const pending = record.state === 'pending' && entry;
  const chip = h('span', { className: 'ac-chip', role: 'status' }, stateLabel(record.state, { russian, sends: record.sends, live: Boolean(entry && !entry.stale) }));
  const title = record.kind === 'plugin' || record.title
    ? h('p', { className: 'ac-title' }, record.title || (russian ? 'Дополнение просит разрешения.' : 'An add-on asks for your permission.'))
    : h('p', { className: 'ac-title' }, ...describeCommand(record.summary, russian));
  const el = h('section', { className: 'approve-card', role: 'group', 'aria-label': russian ? 'Нужно ваше разрешение' : 'Your permission is needed', tabIndex: -1 },
    h('p', { className: 'ac-head' }, h('span', { className: 'ac-from' }, fromLabel(record.from, russian)), chip),
    title);
  el.dataset.card = record.id;
  el.dataset.state = record.state;
  if (record.danger) el.dataset.danger = 'yes';
  if (record.description && record.description !== record.title) el.append(h('p', { className: 'ac-note' }, record.description));
  if (record.asked) el.append(h('p', { className: 'ac-asked' }, russian ? `Ваша просьба: «${record.asked}»` : `You asked: “${record.asked}”`));
  if (record.afterReading) el.append(h('p', { className: 'ac-read' }, russian ? `после чтения ${record.afterReading}` : `after reading ${record.afterReading}`));
  if (record.kind !== 'plugin' && record.summary) {
    el.append(h('details', { className: 'card-details' }, h('summary', {}, russian ? 'Показать точную команду' : 'Show the exact command'), h('p', { className: 'card-text' }, record.summary)));
  }
  if (record.state === 'uncertain') el.append(h('p', { className: 'ac-uncertain', role: 'note' }, uncertainNote(russian)));
  // Closed honestly (safety plan item 6.9): an expired card can no longer be answered; a new message declined it.
  if (record.state === 'expired') el.append(h('p', { className: 'ac-closed' }, russian ? 'Время вышло. Здесь на это уже нельзя ответить.' : 'Expired. This can no longer be answered here.'));
  if (record.state === 'declined' && record.movedOn) el.append(h('p', { className: 'ac-closed' }, russian ? 'Вы написали новое сообщение, поэтому я этого не сделал.' : 'You sent a new message instead, so I did not do it.'));
  if (pending) {
    const message = h('p', { className: 'card-message', role: 'alert' });
    const deny = h('button', { type: 'button', className: 'ghost ac-deny', onclick: () => answer(record.id, 'deny') }, russian ? 'Не разрешать' : 'Don\'t allow');
    const allow = h('button', { type: 'button', className: record.danger ? 'danger-btn ac-allow' : 'primary ac-allow', onclick: () => answer(record.id, 'allow-once') }, record.verb);
    el.append(message, h('div', { className: 'row ac-buttons' }, deny, allow));
    // Escape refuses only when the focus is inside this card.
    el.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && el.contains(document.activeElement) && live.get(record.id)?.record.state === 'pending') { event.preventDefault(); answer(record.id, 'deny'); }
    });
    entry.message = message;
  }
  return el;
}

const findCard = (id) => [...document.querySelectorAll('[data-card]')].find((el) => el.dataset.card === id) || null;
// Draws the card again in place (or first in the conversation's waiting area).
function redraw(entry) {
  const old = entry.el && entry.el.isConnected ? entry.el : findCard(entry.record.id);
  const hadFocus = old && old.contains(document.activeElement);
  entry.el = cardElement(entry.record, entry);
  if (old) old.replaceWith(entry.el); else $('cards').append(entry.el);
  if (hadFocus) focusCard(entry);
  // "Working…" with no news for a while (the step's outcome is not known): shown as simply allowed.
  if (entry.record.state === 'working' && !entry.stale && !entry.staleTimer) {
    entry.staleTimer = setTimeout(() => { entry.stale = true; if (live.get(entry.record.id) === entry && entry.record.state === 'working') redraw(entry); }, 90000);
  }
}
function focusCard(entry) {
  const button = entry.el.querySelector('.ac-deny');
  (button || entry.el).focus({ preventScroll: false });
}
// Kept in the history of the chat it belongs to.
function keep(entry) {
  if (entry.chatId) chats.card(entry.chatId, entry.record);
}

export function addApproval(view) {
  if (!view || !view.id) return;
  const known = live.get(view.id);
  if (known) { known.view = { ...known.view, ...view }; return; }
  const voice = voiceOn();
  const russian = state.lastRussian;
  // A card already kept in the history (the window reloaded while it waited) comes back to life.
  const saved = chats.cardUpdate(view.id);
  const record = saved && saved.state === 'pending' ? saved : cardRecord(view, { russian, voice });
  if (saved && saved.state !== 'pending') return;   // already settled here; the engine's news is late
  // Which chat it belongs to: the window chat named in its key, or the open one while Falcon works on a request.
  const own = chatOf(view.sessionKey);
  const chatId = own || (record.from === 'window' || record.from === 'voice' || (!record.from && state.busy) ? chats.id() : '');
  const entry = { view, record, chatId, busy: false, el: null, message: null };
  live.set(view.id, entry);
  if (!saved) keep(entry);
  if (!document.querySelector('.approve-card[data-state="pending"]')) returnFocus = document.activeElement;
  redraw(entry);
  // Easy to miss inside the chat, so: brought into view, a gentle highlight, a quiet line for screen readers,
  // and in voice use a short spoken line.
  entry.el.classList.add('ac-new');
  follow.force();
  entry.el.scrollIntoView({ block: 'nearest' });
  const name = russian ? addressRu() : address();
  alertLine(spokenAsk(name, russian));
  if (voice && window.speechSynthesis) {
    try { const u = new SpeechSynthesisUtterance(spokenAsk(name, russian)); u.lang = russian ? 'ru-RU' : 'en-US'; window.speechSynthesis.speak(u); } catch { /* the card is on screen */ }
  }
  focusCard(entry);
}

// The server's news: answered here or elsewhere, expired, or what its step did afterwards.
export function removeApproval(done) {
  const id = done?.id;
  if (!id) return;
  const entry = live.get(id);
  // The outcome first, then what the step did (one message can carry both).
  const settle = (from) => { let next = done.outcome || !done.step ? nextCardState(from, { outcome: done.outcome || '' }) : from; if (done.step) next = nextCardState(next, { step: done.step }); return next; };
  const movedOn = done.reason === 'moved-on';
  if (entry) {
    entry.record.state = settle(entry.record.state);
    if (movedOn && entry.record.state === 'declined') entry.record.movedOn = true;
    const wasPending = entry.el?.contains(document.activeElement);
    if (entry.record.state !== 'pending') entry.busy = false;
    redraw(entry);
    keep(entry);
    if (['done', 'declined', 'expired', 'not-run', 'uncertain'].includes(entry.record.state)) live.delete(id);
    if (wasPending && entry.record.state !== 'pending') giveFocusBack();
    return;
  }
  // A card in the history whose news came later (or after a reload): settled where it is kept.
  const saved = chats.cardUpdate(id);
  if (!saved) return;
  const next = settle(saved.state);
  if (next === saved.state) return;
  const record = chats.cardUpdate(id, { state: next, ...(movedOn && next === 'declined' ? { movedOn: true } : {}) });
  const el = findCard(id);
  if (el && record) el.replaceWith(cardElement(record, null));
}

function giveFocusBack() {
  if (document.querySelector('.approve-card[data-state="pending"]')) { focusCard([...live.values()].find((e) => e.record.state === 'pending') || { el: document.querySelector('.approve-card[data-state="pending"]') }); return; }
  const back = returnFocus;
  returnFocus = null;
  if (back && back !== document.body && back.isConnected && typeof back.focus === 'function' && !back.closest('[hidden]')) back.focus();
  else if (!$('screen-main').hidden) $('ask-text').focus();
}

async function answer(id, decision) {
  const entry = live.get(id);
  if (!entry || entry.busy || entry.record.state !== 'pending') return;
  entry.busy = true;
  const buttons = entry.el.querySelectorAll('button');
  for (const button of buttons) button.disabled = true;
  if (entry.message) entry.message.textContent = '';
  let ok = false;
  let lockedOut = false;
  try { ok = (await falcon.answerApproval(id, decision, entry.view.kind)).ok !== false; } catch (error) { lockedOut = error?.status === 401; }
  entry.busy = false;
  if (live.get(id) !== entry || entry.record.state !== 'pending') return;   // settled elsewhere meanwhile
  if (ok) {
    entry.record.state = nextCardState('pending', { answered: decision });
    redraw(entry);
    keep(entry);
    if (entry.record.state === 'declined') live.delete(id);
    giveFocusBack();
    return;
  }
  // The answer was lost: the card stays, so the job does not wait for nothing.
  for (const button of entry.el.querySelectorAll('button')) button.disabled = false;
  const russian = entry.record.russian;
  if (entry.message) entry.message.textContent = lockedOut ? UNAUTHORIZED : (russian ? 'Ваш ответ до меня не дошёл. Пожалуйста, нажмите ещё раз.' : 'Your answer did not reach me. Please press it again.');
  focusCard(entry);
}

// Cards of a chat drawn from its history (chatlist.js): a card still waiting stays answerable.
export function savedCards(records = []) {
  return records.map((record) => {
    const entry = live.get(record.id);
    if (entry) { entry.el = cardElement(entry.record, entry); return entry.el; }
    return cardElement(record, null);
  });
}

// Cards asked from elsewhere (Telegram, a scheduled job) belong to no chat: drawn again after a chat is opened.
export function looseCards() {
  return [...live.values()].filter((e) => !e.chatId && e.record.state === 'pending').map((e) => { e.el = cardElement(e.record, e); return e.el; });
}

// Is any card waiting for the owner (the main screen keeps the focus there instead of the message box)?
export const cardWaiting = () => [...live.values()].some((e) => e.record.state === 'pending');
export { isLive };
