// Design checks only: "?screen=", "?waited=", "?preview=", "?orb=" and "?tab=" in the address show a
// screen or a state without doing anything, so the look can be checked.
import { $, state, note, setOrb } from './state.js';
import { addApproval, cardElement } from './cards.js';
import { cardRecord, CARD_STATES } from './lib/card.js';
import { showTab, showMind } from './settings.js';
import { setupKey, panelKey } from './setup.js';
import { voiceNote } from './voiceui.js';
import { stepAdd, stepFinish, stepsDone, setWide } from './steps.js';
import { showActions } from './media.js';
import { archiveExchange, speed } from './talk.js';

export function applyPreviews(query) {
  const preview = query.get('preview');
  if (preview === 'allow') {
    addApproval({ id: 'preview', kind: 'exec', summary: 'powershell -Command "Remove-Item C:\\Users\\you\\Desktop\\old-report.docx"' });
  }
  if (preview === 'allow-send') {
    addApproval({ id: 'preview-send', kind: 'plugin', title: 'Press Enter in WhatsApp? This sends what is typed.', sessionKey: 'agent:falcon:falcon-window-ab12cd34', asked: 'Tell Anna in WhatsApp that I will be ten minutes late', afterReading: 'bbc.com', allowedDecisions: ['allow-once', 'deny'] });
  }
  // Every state of the card at once, in English and in Russian.
  if (preview === 'cards') {
    const sample = { id: 'p', kind: 'plugin', title: 'Delete old-report.docx?', sessionKey: 'agent:falcon:telegram:direct:1', asked: 'Clear the old reports off my desktop', afterReading: 'mail.google.com' };
    for (const russian of [false, true]) for (const s of CARD_STATES.filter((x) => x !== 'pending')) {
      $('cards').append(cardElement({ ...cardRecord({ ...sample, id: `p-${s}-${russian}` }, { russian }), state: s }, null));
    }
  }
  if (preview === 'allow-plugin') {
    addApproval({ id: 'preview-plugin', kind: 'plugin', title: 'Send a message in Telegram', description: 'The Telegram add-on wants to send “See you at six” to Anna.', allowedDecisions: ['allow-once', 'allow-always', 'deny'] });
  }
  if (['listening', 'thinking', 'speaking'].includes(query.get('orb'))) {
    setOrb(query.get('orb'));
    $('orb').classList.add('live');
    $('orb').style.setProperty('--level', '0.7');
  }
  if (query.get('tab')) showTab(query.get('tab'));
  if (preview === 'models') {
    const sample = { ok: true, provider: 'OpenAI', checked: true, voice: true, models: [
      { model: 'a', label: 'GPT-6.1 Terra', note: 'Recommended. Passed every safety and quality check.', tested: true },
      { model: 'b', label: 'GPT-6.1 Sol', note: 'More capable, about twice the price. Not yet put through the checks.' },
      { model: 'c', label: 'GPT-6 Luna', note: 'Cheapest. Less careful: in testing it typed a password it was told not to.' }] };
    $('setup-key').value = 'sk-proj-preview-preview-preview';
    setupKey.show(sample);
    panelKey.show({ ...sample, provider: 'Anthropic', voice: false });
  }
  if (preview === 'voice') {
    $('examples').hidden = true;
    $('mic').classList.add('on'); setOrb('listening');
    $('said').textContent = 'Open my quarterly review presentation on slide five.';
    $('reply').textContent = 'Slide five of the Quarterly Review is up, sir.';
    voiceNote('Listening. Just speak; press the microphone again to end.');
  }
  if (preview === 'busy') {
    $('tg-connect').classList.add('busy');
    note('tg-message', 'Connecting to Telegram, this can take half a minute', 'working');
    $('chrome-test').classList.add('busy');
    note('chrome-message', 'Asking Chrome. Click Allow if it asks', 'working');
  }
  // Falcon part-way through a job, then finished, with made-up steps.
  if (preview === 'work' || preview === 'worked') {
    $('examples').hidden = true;
    state.mindName = 'Claude Haiku 5.5'; showMind();
    $('said').textContent = 'Find last month\'s invoice and make a short summary of it.';
    stepAdd('Looking for the file', 'files');
    stepFinish();
    stepAdd('Reading Invoice October.pdf', 'files');
    stepFinish();
    stepAdd('Making the document', 'files');
    if (preview === 'work') {
      $('mind').classList.add('working'); setOrb('thinking');
      $('reply').textContent = 'Making the document…';
      $('reply').classList.add('waiting');
    } else {
      $('reply').textContent = 'The summary is on your desktop, sir: Invoice October summary.docx.';
      stepsDone({ summary: { fast: false, steps: 3, ms: 14000 }, stopped: false, failed: false, russian: false });
    }
  }
  if (preview === 'talk') {
    $('said').textContent = 'Good morning, Falcon.';
    $('reply').textContent = 'Good morning, sir. At your service.';
    archiveExchange();
    showActions(['Opened BBC News', 'Read top headline']);
    archiveExchange();
    $('examples').hidden = true;
    $('said').textContent = 'Open my quarterly review presentation and go to slide 5.';
    $('reply').textContent = 'Slide five of the Quarterly Review is up, sir.';
    showActions(['Found Quarterly Review', 'Opened it in PowerPoint', 'Went to slide 5']);
    for (const id of ['dot-voice', 'dot-telegram']) $(id).classList.add('on');
  }
  // How quickly the window has answered lately, from the speed marks kept on this PC.
  if (preview === 'speed') {
    $('examples').hidden = true;
    $('said').textContent = 'How fast is the window?';
    $('reply').textContent = speed.line();
  }
  // An answer cut off part-way, with the failure said under what had arrived.
  if (preview === 'cut') {
    $('examples').hidden = true;
    $('said').textContent = 'Summarise the news for me.';
    $('reply').textContent = 'The main story this morning is the new budget, which';
    const line = document.createElement('div');
    line.className = 'fail-line';
    line.textContent = 'The answer was cut off, sir. What I had so far is above.';
    $('reply').append(line);
  }
  // A request that failed outright: the error line in place of an answer.
  if (preview === 'error') {
    $('examples').hidden = true;
    $('said').textContent = 'Book me a table for tonight.';
    $('reply').textContent = 'Falcon could not be reached. Please try again.';
    $('reply').classList.add('bad');
  }
  // A long answer in Russian, for wrapping and scrolling.
  if (preview === 'russian') {
    $('examples').hidden = true;
    $('said').textContent = 'Расскажи подробно, что нового в мире сегодня.';
    $('reply').textContent = Array.from({ length: 12 }, (_, i) => `${i + 1}. Главная новость этого утра — новый бюджет, который правительство представило вчера вечером; эксперты считают, что он затронет налоги, пенсии и цены на электроэнергию уже в следующем году.`).join('\n\n');
  }
  // Show more: the wide view, without resizing a real window.
  if (preview === 'wide') setWide(true, false);
}
