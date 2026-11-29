// The window's small helpers in ui/lib, tested directly: they are plain modules with no page needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { h } from '../ui/lib/h.js';
import { createPrefs } from '../ui/lib/prefs.js';
import { createDraftStore, looksSecret, sendsOnEnter, DRAFT_PREFIX } from '../ui/lib/draft.js';
import { createFollow } from '../ui/lib/follow.js';
import { plainSpeech } from '../ui/lib/plain.js';
import { splitEvents } from '../ui/lib/sse.js';
import { createSpeed, speedLine, SPEED_KEY } from '../ui/lib/speed.js';

function memoryStorage() {
  const data = new Map();
  return { data, getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => { data.set(k, String(v)); }, removeItem: (k) => { data.delete(k); } };
}

function fakeDocument() {
  class El {
    constructor(tag) { this.tagName = tag.toUpperCase(); this.children = []; this.attributes = {}; this.listeners = {}; this.dataset = {}; this.className = ''; this.type = ''; this.textContent = ''; }
    setAttribute(k, v) { this.attributes[k] = v; }
    addEventListener(k, fn) { this.listeners[k] = fn; }
    append(...nodes) { this.children.push(...nodes); }
  }
  return { createElement: (tag) => new El(tag), createTextNode: (data) => ({ nodeType: 3, data }) };
}

test('h() makes elements; strings become text nodes and HTML props are refused', () => {
  const saved = globalThis.document;
  globalThis.document = fakeDocument();
  try {
    let clicked = 0;
    const el = h('button', { type: 'button', className: 'ghost', 'aria-label': 'Undo', onclick: () => { clicked++; }, dataset: { id: '7' } }, '<b>Undo</b>', null, false, ['x', 2]);
    assert.equal(el.tagName, 'BUTTON');
    assert.equal(el.type, 'button');
    assert.equal(el.className, 'ghost');
    assert.equal(el.attributes['aria-label'], 'Undo');
    assert.equal(el.dataset.id, '7');
    el.listeners.click();
    assert.equal(clicked, 1);
    assert.deepEqual(el.children.map((c) => c.nodeType === 3 ? c.data : c), ['<b>Undo</b>', 'x', '2']);
    for (const bad of ['innerHTML', 'outerHTML', 'srcdoc']) assert.throws(() => h('div', { [bad]: '<i>x</i>' }), /not allowed/);
  } finally { globalThis.document = saved; }
});

test('prefs survive missing or refusing storage and read JSON safely', () => {
  const store = memoryStorage();
  const prefs = createPrefs(store);
  assert.equal(prefs.get('a', 'none'), 'none');
  assert.equal(prefs.set('a', 'yes'), true);
  assert.equal(prefs.get('a'), 'yes');
  prefs.setJSON('j', { n: 1 });
  assert.deepEqual(prefs.getJSON('j'), { n: 1 });
  store.setItem('bad', '{not json');
  assert.deepEqual(prefs.getJSON('bad', []), []);
  prefs.remove('a');
  assert.equal(prefs.get('a', 'gone'), 'gone');
  const refusing = createPrefs({ getItem() { throw new Error('denied'); }, setItem() { throw new Error('full'); }, removeItem() { throw new Error('denied'); } });
  assert.equal(refusing.get('x', 'fallback'), 'fallback');
  assert.equal(refusing.set('x', 1), false);
  assert.equal(refusing.remove('x'), false);
  const missing = createPrefs(() => { throw new Error('SecurityError'); });
  assert.equal(missing.get('x', 'd'), 'd');
  assert.equal(missing.setJSON('x', {}), false);
});

test('the draft filter never keeps keys, tokens, passwords or codes, and keeps ordinary text', () => {
  for (const secret of [
    'sk-proj-abcdefghijklmnop1234', 'my key is sk-ant-api03-xxxxxxxxxxxx', 'AIzaSyD-1234567890abcdefghij',
    '123456789:AAEhBP0av28dSpfm6aQ7ywVz1Q3Pk_X4abc', '483920', 'the code is 4821', 'Код 123456', '12 34 56',
    'my password is hunter2', 'пароль: qwerty', 'ghp_abcdefghijklmnopqrstuvwxyz123456', 'Ab3dEf6hIj9kLm2nOp5qRs8tUv',
  ]) assert.equal(looksSecret(secret), true, secret);
  for (const plain of [
    'Find last month\'s invoice.', 'Open my quarterly review presentation and go to slide 5.',
    'Find my 2025 invoice please', 'What is the weather in Tashkent today?', 'Открой презентацию на слайде 5',
    'Make a Word document with my notes from today\'s meeting.', '',
  ]) assert.equal(looksSecret(plain), false, plain);
});

test('Enter sends, Shift+Enter and composing do not', () => {
  assert.equal(sendsOnEnter({ key: 'Enter' }), true);
  assert.equal(sendsOnEnter({ key: 'Enter', shiftKey: true }), false);
  assert.equal(sendsOnEnter({ key: 'Enter', isComposing: true }), false);
  assert.equal(sendsOnEnter({ key: 'Enter', keyCode: 229 }), false);
  assert.equal(sendsOnEnter({ key: 'a' }), false);
});

test('drafts are saved per chat after a pause, restored, cleared, and never saved when secret', () => {
  const store = memoryStorage();
  const prefs = createPrefs(store);
  const pending = [];
  const timers = { setTimeout: (fn) => { pending.push(fn); return pending.length; }, clearTimeout: (id) => { if (id) pending[id - 1] = null; } };
  const drafts = createDraftStore(prefs, { timers });
  drafts.schedule('chat-1', 'Find my in');
  drafts.schedule('chat-1', 'Find my invoice');
  assert.equal(store.data.size, 0, 'nothing written while typing');
  pending.filter(Boolean).forEach((fn) => fn());
  assert.equal(store.data.get(`${DRAFT_PREFIX}chat-1`), 'Find my invoice');
  assert.equal(drafts.read('chat-1'), 'Find my invoice');
  assert.equal(drafts.read('chat-2'), '');
  drafts.schedule('chat-1', 'sk-proj-abcdefghijklmnop1234');
  drafts.flush();
  assert.equal(store.data.has(`${DRAFT_PREFIX}chat-1`), false, 'a key replaces the draft with nothing');
  drafts.schedule('chat-3', 'Hello');
  drafts.flush();
  drafts.clear('chat-3');
  assert.equal(drafts.read('chat-3'), '');
  store.setItem(`${DRAFT_PREFIX}chat-4`, '123456');
  assert.equal(drafts.read('chat-4'), '', 'a code written by an older version is not shown');
});

function fakeBox() {
  const box = { scrollHeight: 1000, clientHeight: 400, scrollTop: 600, children: [{}, {}], listeners: {} };
  box.addEventListener = (name, fn) => { box.listeners[name] = fn; };
  box.removeEventListener = () => {};
  box.contains = () => true;
  return box;
}
function fakeObserver() {
  const made = { callback: null, watched: [] };
  made.Observer = class { constructor(fn) { made.callback = fn; } observe(el) { made.watched.push(el); } disconnect() {} };
  return made;
}

test('follow: sticks at the bottom, stops when scrolled up or text is selected, counts new answers, comes back', () => {
  const box = fakeBox();
  const obs = fakeObserver();
  let selected = false;
  const changes = [];
  const follow = createFollow(box, { Observer: obs.Observer, selected: () => selected, onChange: (s) => changes.push(s) });
  assert.equal(obs.watched.length, 3, 'the box and its children are watched');
  box.scrollHeight = 1100; obs.callback();
  assert.equal(box.scrollTop, 1100, 'follows new text at the bottom');
  box.scrollTop = 700 - 400 + 0; box.listeners.scroll();     // the owner scrolls up
  assert.equal(follow.state().stick, false);
  box.scrollHeight = 1300; obs.callback();
  assert.equal(box.scrollTop, 300, 'does not move while the owner reads above');
  follow.newAnswer(); follow.newAnswer();
  assert.deepEqual(changes.at(-1), { away: true, count: 2 });
  follow.toLatest();
  assert.equal(box.scrollTop, 1300);
  assert.deepEqual(changes.at(-1), { away: false, count: 0 });
  selected = true;
  box.scrollHeight = 1500; obs.callback();
  assert.equal(box.scrollTop, 1300, 'never moves while text is selected');
  selected = false;
  box.scrollTop = 1500 - 400 - 1; box.listeners.scroll();
  assert.equal(follow.state().stick, true, 'within 2 px counts as the bottom');
  box.scrollTop = 200; box.listeners.scroll();
  follow.setAlways(true);
  assert.equal(box.scrollTop, 1500, 'voice on: always follows');
  box.scrollTop = 100; box.listeners.scroll();
  box.scrollHeight = 1600; obs.callback();
  assert.equal(box.scrollTop, 1600);
  follow.setAlways(false);
  box.scrollTop = 0; box.listeners.scroll();
  follow.force();
  assert.equal(box.scrollTop, 1600, 'after the owner sends, back to the newest line');
});

test('plainSpeech removes formatting marks', () => {
  assert.equal(plainSpeech('**Done**, sir.\n\n- one\n- two'), 'Done, sir. one. two');
  assert.equal(plainSpeech('# Title\nUse `code` here'), 'Title. Use code here');
  assert.equal(plainSpeech(''), '');
});

test('splitEvents returns whole events and keeps the unfinished rest', () => {
  const { events, rest } = splitEvents('event: delta\ndata: {"text":"Hi"}\n\nevent: done\ndata: {}\n\nevent: del');
  assert.deepEqual(events, [{ event: 'delta', data: '{"text":"Hi"}' }, { event: 'done', data: '{}' }]);
  assert.equal(rest, 'event: del');
  assert.deepEqual(splitEvents(': comment\n\n').events, []);
});

test('speed marks keep the last 50 results and make one plain line', () => {
  const prefs = createPrefs(memoryStorage());
  let now = 0;
  const marks = [];
  const speed = createSpeed({ prefs, clock: () => now, mark: (n) => marks.push(n) });
  assert.equal(speed.line(), 'No speed measurements yet.');
  for (let i = 0; i < 60; i++) {
    now = 0; speed.begin();
    now = 400; speed.point('step'); now = 500; speed.point('step');
    now = 2000; speed.point('text');
    now = 3000; speed.point('shown');
    if (i === 0) speed.longTask(120);
    speed.end();
  }
  now = 650; speed.ready();
  const list = prefs.getJSON(SPEED_KEY);
  assert.equal(list.length, 50);
  assert.equal(list[0].step, 400, 'each point counted once per request');
  assert.ok(marks.includes('falcon-submit') && marks.includes('falcon-main-ready'));
  assert.equal(speed.line(), 'Last 49 answers: first step 400 ms, first words 2.0 s, shown in full 3.0 s; no slow moments in the window; main screen ready in 650 ms.');
  assert.match(speedLine([{ kind: 'answer', text: 1500, longTasks: 1 }]), /^Last 1 answer: first words 1\.5 s; 1 slow moment/);
});

test('approval card rules: the verb, who asked, how the state moves, and the honest Stop line', async () => {
  const { approveVerb, askedFrom, fromLabel, chatOf, nextCardState, stateLabel, cardRecord, stoppedLine, uncertainNote, CARD_STATES } = await import('../ui/lib/card.js');
  assert.deepEqual(approveVerb({ title: 'Press Enter in WhatsApp? This sends what is typed.' }), { label: 'Press Enter', danger: false, sends: true });
  assert.deepEqual(approveVerb({ title: 'Delete old-report.docx?' }), { label: 'Delete', danger: true, sends: false });
  assert.deepEqual(approveVerb({ title: 'Move to the Recycle Bin: notes.txt?' }), { label: 'Move to the Recycle Bin', danger: true, sends: false });
  assert.equal(approveVerb({ title: 'Send a message to Anna?' }, true).label, 'Отправить');
  assert.deepEqual(approveVerb({ kind: 'exec', summary: 'Remove-Item notes.txt' }), { label: 'Delete', danger: true, sends: false });
  assert.deepEqual(approveVerb({ kind: 'exec', summary: 'whoami' }), { label: 'Allow once', danger: false, sends: false });
  assert.equal(approveVerb({ title: 'Something new', severity: 'critical' }).danger, true);

  assert.equal(askedFrom('agent:falcon:telegram:direct:1'), 'telegram');
  assert.equal(askedFrom('agent:falcon:cron:abc'), 'job');
  assert.equal(askedFrom('agent:falcon:falcon-window-ab12cd34'), 'window');
  assert.equal(askedFrom('agent:falcon:falcon-window-ab12cd34', true), 'voice');
  assert.equal(askedFrom(''), '');
  assert.equal(fromLabel('telegram', true), 'Запрос из Telegram');
  assert.equal(fromLabel('nonsense'), 'Asked from another conversation');
  assert.equal(chatOf('agent:falcon:falcon-window-ab12cd34-1b4e28ba-2fa1-11d2-883f-0016d3cca427'), '1b4e28ba-2fa1-11d2-883f-0016d3cca427');
  assert.equal(chatOf('agent:falcon:falcon-window-ab12cd34'), '');

  // Pressed here, then the server's news, then what the gate saw the step do.
  assert.equal(nextCardState('pending', { answered: 'allow-once' }), 'working');
  assert.equal(nextCardState('pending', { answered: 'deny' }), 'declined');
  assert.equal(nextCardState('working', { outcome: 'allowed' }), 'working');
  assert.equal(nextCardState('working', { step: 'done' }), 'done');
  assert.equal(nextCardState('working', { step: 'failed' }), 'not-run');
  assert.equal(nextCardState('done', { step: 'may-have-run' }), 'uncertain');
  assert.equal(nextCardState('pending', { outcome: 'denied' }), 'declined');
  assert.equal(nextCardState('pending', { outcome: 'expired' }), 'expired');
  assert.equal(nextCardState('pending', { outcome: 'gone' }), 'expired');
  assert.equal(nextCardState('declined', { outcome: 'allowed' }), 'declined', 'a final state stays');
  assert.equal(nextCardState('declined', { step: 'may-have-run' }), 'declined');
  assert.equal(nextCardState('uncertain', { step: 'done' }), 'uncertain');
  assert.equal(nextCardState('working', { answered: 'deny' }), 'working');
  for (const s of CARD_STATES) { assert.ok(stateLabel(s)); assert.ok(stateLabel(s, { russian: true })); }
  assert.equal(stateLabel('done', { sends: true }), 'Sent');
  assert.equal(stateLabel('working', { live: false }), 'Allowed');
  assert.match(uncertainNote(), /may have run without a confirmation\. I will not try it again; please check before a new try\./);

  const record = cardRecord({ id: 'x1', kind: 'plugin', title: 'Send it?', sessionKey: 'agent:f:telegram:direct:1', asked: 'a'.repeat(300), afterReading: 'bbc.com' }, { at: 'T' });
  assert.deepEqual({ ...record, asked: record.asked.length }, { id: 'x1', kind: 'plugin', title: 'Send it?', summary: '', description: '', severity: '', verb: 'Send', danger: false, sends: true, from: 'telegram', state: 'pending', russian: false, at: 'T', asked: 160, afterReading: 'bbc.com' });

  assert.equal(stoppedLine({ name: 'sir' }), 'Stopped. Nothing was sent, submitted or deleted since your message, sir.');
  assert.equal(stoppedLine({ step: 'Press Enter in WhatsApp?', name: 'sir' }), 'Stopped. One step had already started: “Press Enter in WhatsApp”. Please check it before asking again, sir.');
  assert.match(stoppedLine({ name: 'madam', russian: true }), /^Остановился\. .*, мадам\.$/);
});
