// Adapted from Nod src/web/components/action-card.tsx (Apache-2.0); changed: the card states and button rules rewritten as plain functions, with Falcon's own words in English and Russian
// The approval card's rules, kept free of the page so they can be tested on their own: the verb on the
// approve button, which conversation asked, how the card's state moves, the words for each state, and the
// honest sentence after Stop.

// The approve button says what will happen. Titles come from the gate's fixed templates ("Press Enter in
// WhatsApp?", "Delete old-report.docx?"), so the verb is read from their start.
const VERBS = [
  [/^press enter\b/i, 'Press Enter', 'Нажать Enter'],
  [/^move\b.*\brecycle bin\b/i, 'Move to the Recycle Bin', 'В корзину', true],
  [/^(delete|erase|trash)\b/i, 'Delete', 'Удалить', true],
  [/^remove\b/i, 'Remove', 'Удалить', true],
  [/^uninstall\b/i, 'Uninstall', 'Удалить', true],
  [/^send\b/i, 'Send', 'Отправить'],
  [/^forward\b/i, 'Forward', 'Переслать'],
  [/^reply\b/i, 'Reply', 'Ответить'],
  [/^post\b/i, 'Post', 'Опубликовать'],
  [/^publish\b/i, 'Publish', 'Опубликовать'],
  [/^submit\b/i, 'Submit', 'Отправить'],
  [/^pay\b/i, 'Pay', 'Оплатить'],
  [/^buy\b/i, 'Buy', 'Купить'],
  [/^book\b/i, 'Book', 'Забронировать'],
  [/^schedule\b/i, 'Schedule', 'Запланировать'],
  [/^(save|learn)\b/i, 'Save', 'Сохранить'],
  [/^(change|update|edit)\b/i, 'Change', 'Изменить'],
  [/^install\b/i, 'Install', 'Установить'],
  [/^run\b/i, 'Run', 'Выполнить'],
  [/^click\b/i, 'Click', 'Нажать'],
  [/^(close|stop)\b/i, 'Close', 'Закрыть'],
  [/^(restart|shut down)\b/i, 'Restart', 'Перезапустить', true],
  [/^move\b/i, 'Move', 'Переместить'],
  [/^rename\b/i, 'Rename', 'Переименовать'],
  [/^copy\b/i, 'Copy', 'Копировать'],
  [/^create\b/i, 'Create', 'Создать'],
];
const DELETING = /\b(remove-item|del|erase|rmdir|rd|rm)\b/i;

/** { label, danger, sends } for the approve button of an approval as the server sends it. */
export function approveVerb(view = {}, russian = false) {
  const title = String(view.title || '').trim();
  const hit = title && VERBS.find(([re]) => re.test(title));
  const critical = view.severity === 'critical';
  if (hit) return { label: russian ? hit[2] : hit[1], danger: Boolean(hit[3]) || critical, sends: hit[1] === 'Send' || hit[1] === 'Press Enter' };
  if (view.kind !== 'plugin' && DELETING.test(String(view.summary || ''))) return { label: russian ? 'Удалить' : 'Delete', danger: true, sends: false };
  return { label: russian ? 'Разрешить один раз' : 'Allow once', danger: critical, sends: false };
}

/** Which conversation asked: 'window', 'voice', 'telegram', 'job' or '' when it cannot be told. */
export function askedFrom(sessionKey = '', voice = false) {
  const key = String(sessionKey);
  if (/(^|:)telegram(:|$)/i.test(key)) return 'telegram';
  if (/(^|:)cron(:|$)/i.test(key)) return 'job';
  if (/falcon-window/i.test(key)) return voice ? 'voice' : 'window';
  return '';
}
const FROM = {
  window: ['You asked here in the window', 'Вы попросили здесь, в окне'],
  voice: ['You asked by voice', 'Вы попросили голосом'],
  telegram: ['Asked from Telegram', 'Запрос из Telegram'],
  job: ['Asked by a scheduled job', 'Запрос от задания по расписанию'],
  '': ['Asked from another conversation', 'Запрос из другого разговора'],
};
export const fromLabel = (from, russian = false) => (FROM[from] || FROM[''])[russian ? 1 : 0];

/** The chat a window conversation key belongs to (its last part is the chat's id), or ''. */
export function chatOf(sessionKey = '') {
  const m = /falcon-window-[0-9a-f]{8}-([0-9a-f-]{36})$/i.exec(String(sessionKey));
  return m ? m[1] : '';
}

export const CARD_STATES = ['pending', 'working', 'done', 'declined', 'expired', 'not-run', 'uncertain'];
const FINAL = new Set(['declined', 'expired', 'not-run', 'uncertain']);

/**
 * The card's next state. Events: { answered: 'allow-once' | 'deny' } (the owner pressed a button here, and
 * the answer arrived), { outcome: 'allowed' | 'denied' | 'expired' | 'gone' } (the server's approval-done),
 * { step: 'done' | 'failed' | 'may-have-run' } (what the gate's log says the step then did).
 */
export function nextCardState(state = 'pending', event = {}) {
  if (event.answered) return state === 'pending' ? (event.answered === 'deny' ? 'declined' : 'working') : state;
  if (event.step) {
    if (state === 'declined' || state === 'expired') return state;
    if (event.step === 'may-have-run') return 'uncertain';
    if (state === 'uncertain' || state === 'not-run') return state;
    if (event.step === 'failed') return 'not-run';
    if (event.step === 'done') return 'done';
    return state;
  }
  if (FINAL.has(state) || state === 'done') return state;
  switch (event.outcome) {
    case 'allowed': return 'working';
    case 'denied': return 'declined';
    case 'expired': return state === 'pending' ? 'expired' : state;
    case 'gone': case undefined: case '': return state === 'pending' ? 'expired' : state;
    default: return state;
  }
}

/** The words on the state chip. `live`: the card is still being followed (a spinner can mean something). */
export function stateLabel(state, { russian = false, sends = false, live = true } = {}) {
  const say = (en, ru) => (russian ? ru : en);
  switch (state) {
    case 'pending': return live ? say('Waiting for your answer', 'Ждёт вашего ответа') : say('No longer waiting', 'Больше не ждёт');
    case 'working': return live ? (sends ? say('Sending…', 'Отправляю…') : say('Working…', 'Выполняю…')) : say('Allowed', 'Разрешено');
    case 'done': return sends ? say('Sent', 'Отправлено') : say('Done', 'Готово');
    case 'declined': return say('Not allowed', 'Не разрешено');
    case 'expired': return say('Expired, not run', 'Время вышло, не выполнено');
    case 'not-run': return say('Not run', 'Не выполнено');
    case 'uncertain': return say('May have run', 'Возможно, выполнено');
    default: return '';
  }
}

export const uncertainNote = (russian = false) => (russian
  ? 'Возможно, это выполнилось без подтверждения. Я не буду пробовать снова; пожалуйста, проверьте, прежде чем просить ещё раз.'
  : 'This may have run without a confirmation. I will not try it again; please check before a new try.');

/** The short line spoken in voice use when a card appears. */
export const spokenAsk = (name, russian = false) => (russian
  ? `${name}, мне нужно ваше разрешение. Карточка на экране.`
  : `${name}, I need your permission before I go on. The card is on the screen.`);

/** What is kept in the chat history for a card (its final state stays there). */
export function cardRecord(view = {}, { russian = false, voice = false, at = new Date().toISOString() } = {}) {
  const verb = approveVerb(view, russian);
  const record = {
    id: String(view.id || ''), kind: view.kind === 'plugin' ? 'plugin' : 'exec',
    title: String(view.title || ''), summary: String(view.summary || ''), description: String(view.description || ''),
    severity: String(view.severity || ''), verb: verb.label, danger: verb.danger, sends: verb.sends,
    from: askedFrom(view.sessionKey, voice), state: 'pending', russian: Boolean(russian), at,
  };
  if (view.asked) record.asked = String(view.asked).slice(0, 160);
  if (view.afterReading) record.afterReading = String(view.afterReading).slice(0, 100);
  return record;
}

const RU_NAME = { sir: 'сэр', madam: 'мадам', boss: 'босс' };
/** After Stop: whether anything that sends, submits or deletes had started (`step`) since the owner's message. */
export function stoppedLine({ step = '', name = 'sir', russian = false } = {}) {
  const who = russian ? (RU_NAME[String(name).toLowerCase()] || name) : name;
  const what = String(step).replace(/\s+/g, ' ').trim().replace(/[.?!…]+$/, '').slice(0, 90);
  if (!what) {
    return russian ? `Остановился. С момента вашего сообщения ничего не отправлено, не подтверждено и не удалено, ${who}.`
      : `Stopped. Nothing was sent, submitted or deleted since your message, ${who}.`;
  }
  return russian ? `Остановился. Один шаг уже был начат: «${what}». Пожалуйста, проверьте его, прежде чем просить снова, ${who}.`
    : `Stopped. One step had already started: “${what}”. Please check it before asking again, ${who}.`;
}
