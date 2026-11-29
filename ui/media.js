// What Falcon did and made, shown under his answer: the small cards for each thing he did, the Scout scan,
// the dossier, Open and Show in folder for a file, and the pictures, videos and music he makes.
import { falcon } from './bridge.js';
import { plainSpeech } from './lib/plain.js';
import { $, state, chats, pendingChats, address, addressRu } from './state.js';
import { follow } from './scroll.js';

// ---- Action cards: a small card for each thing Falcon did ----
const ICONS = {
  slides: 'M4 5h16v11H4z M9 20h6 M12 16v4',
  file: 'M7 3h7l4 4v14H7z M14 3v4h4',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M16.5 16.5 21 21',
  web: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M3 12h18 M12 3c3 3 3 15 0 18 M12 3c-3 3-3 15 0 18',
  screen: 'M3 5h18v12H3z M8 21h8 M12 17v4',
  mail: 'M3 6h18v12H3z M3 7l9 6 9-6',
  calendar: 'M4 6h16v14H4z M4 10h16 M8 3v4 M16 3v4',
  memory: 'M6 4h12v16l-6-4-6 4z',
  weather: 'M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 11a3.5 3.5 0 0 0 1 7z',
  done: 'M5 12.5 10 17.5 19 7',
};
function iconFor(text) {
  const t = text.toLowerCase();
  if (/slide|presentation|deck|keynote|powerpoint|слайд|презентац/.test(t)) return 'slides';
  if (/screen|экран/.test(t)) return 'screen';
  if (/mail|inbox|message|почт|письм/.test(t)) return 'mail';
  if (/calendar|meeting|event|reminder|календар|встреч/.test(t)) return 'calendar';
  if (/weather|forecast|погод/.test(t)) return 'weather';
  if (/remember|noted|saved to memory|recall|запомн/.test(t)) return 'memory';
  if (/search|found|looked for|find|наш[её]л|поиск|искал/.test(t)) return 'search';
  if (/file|folder|document|pdf|invoice|файл|папк|документ/.test(t)) return 'file';
  if (/site|web|page|browser|opened .*\.|read .*(news|headline|article|wikipedia)|visited|сайт|страниц|браузер|bbc|google/.test(t)) return 'web';
  return 'done';
}
export function actionCards(items) {
  return items.map((text) => {
    const card = document.createElement('span');
    card.className = 'action';
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', ICONS[iconFor(text)]);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.8');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.append(path);
    const label = document.createElement('span');
    label.textContent = text;
    card.append(svg, label);
    return card;
  });
}
export function showActions(items) { $('actions').replaceChildren(...actionCards(items)); }

// ---- Scout: the scan, shown while Falcon researches a person or company ----
const SCOUT_STAGES = ['Sweeping public databases', 'Searching the web and 9 social networks', 'Checking identity and writing the dossier', 'Dossier ready'];
export function showScout(p) {
  $('scout').hidden = false;
  $('scout-name').textContent = p.name || '';
  $('scout-stage').textContent = SCOUT_STAGES[Math.min(3, Number(p.stage) || 0)];
  $('scout-found').textContent = String(p.found || 0);
  $('scout-list').replaceChildren(...(p.sources || []).map((src) => {
    const li = document.createElement('li');
    li.className = src.state;
    const dot = document.createElement('i');
    const name = document.createElement('span');
    name.textContent = src.name;
    const what = document.createElement('em');
    what.textContent = src.state === 'wait' ? 'checking' : src.state === 'error' ? 'unavailable' : src.found ? String(src.found) : '–';
    li.append(dot, name, what);
    return li;
  }));
  // One glowing dot on the radar for each finding, spread out like a sunflower.
  const dots = Math.min(24, Number(p.found) || 0);
  $('scout-dots').replaceChildren(...Array.from({ length: dots }, (_, i) => {
    const d = document.createElement('span');
    d.className = 'scout-dot';
    const r = 42 * Math.sqrt((i + 1) / 25);
    d.style.left = `${50 + Math.cos(i * 2.39996) * r}%`;
    d.style.top = `${50 + Math.sin(i * 2.39996) * r}%`;
    d.style.animationDelay = `${(i * 0.37) % 2}s`;
    return d;
  }));
}
export function dossierButton(name) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'dossier-button';
  button.textContent = 'Open dossier';
  button.title = name;
  button.addEventListener('click', () => showDossier(name));
  return button;
}
// Under a file Falcon found: open it, or show where it is.
export function fileButtons(file) {
  return [['Open', false], ['Show in folder', true]].map(([label, reveal]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = reveal ? 'file-button ghost' : 'file-button primary';
    button.textContent = label;
    button.title = file.name;
    button.addEventListener('click', () => falcon.openFile(file.path, reveal).catch(() => {}));
    return button;
  });
}
// Shows the dossier inside Falcon's window, over everything, with Close and "Open in browser".
let dossierShown = '';
let dossierReturn = null;
export function showDossier(name) {
  dossierShown = name;
  dossierReturn = document.activeElement;
  $('dossier-frame').src = falcon.dossierUrl(name);
  $('dossier-view').hidden = false;
  $('dossier-close').focus();
}
$('dossier-close').addEventListener('click', () => {
  $('dossier-view').hidden = true;
  $('dossier-frame').src = 'about:blank';
  if (dossierReturn?.isConnected) dossierReturn.focus();
  dossierReturn = null;
});
$('dossier-browser').addEventListener('click', () => { if (dossierShown) falcon.openDossier(dossierShown).catch(() => {}); });
document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !$('dossier-view').hidden) $('dossier-close').click(); });

// ---- Pictures and videos Falcon makes ----
// While one is being made, a frame holds its place and counts the time. When it is ready the frame is
// filled wherever it has got to by then: under the current answer, or in the history above.
const MAKING = {
  image: ['Painting your picture', 'Рисую изображение'],
  video: ['Making your video. This can take a few minutes', 'Создаю видео. Это может занять несколько минут'],
  audio: ['Composing your music', 'Сочиняю музыку'],
};
export function mediaWaiting({ id, kind }, russian) {
  const frame = document.createElement('figure');
  frame.className = `shot waiting ${MAKING[kind] ? kind : 'image'}`;
  frame.dataset.pending = id;
  frame.dataset.since = String(Date.now());
  frame.dataset.label = (MAKING[kind] || MAKING.image)[russian ? 1 : 0];
  const glow = document.createElement('div');
  glow.className = 'shot-frame';
  const caption = document.createElement('figcaption');
  caption.textContent = frame.dataset.label;
  frame.append(glow, caption);
  startMediaClock();
  return frame;
}
// One clock for every frame still waiting; it runs only while one is waiting.
let mediaClock = null;
function startMediaClock() {
  if (mediaClock) return;
  mediaClock = setInterval(() => {
    const frames = document.querySelectorAll('.shot.waiting');
    if (!frames.length) { clearInterval(mediaClock); mediaClock = null; return; }
    for (const frame of frames) {
      const s = Math.floor((Date.now() - Number(frame.dataset.since)) / 1000);
      frame.querySelector('figcaption').textContent = `${frame.dataset.label}… ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    }
  }, 1000);
}
// The finished picture, video or sound, with Open and Show in folder under it.
export function mediaFigure(item) {
  const figure = document.createElement('figure');
  figure.className = `shot ${item.kind}`;
  const src = falcon.mediaUrl(item.id);
  let view;
  if (item.kind === 'video') view = Object.assign(document.createElement('video'), { src, controls: true, preload: 'metadata', playsInline: true });
  else if (item.kind === 'audio') view = Object.assign(document.createElement('audio'), { src, controls: true, preload: 'metadata' });
  else {
    view = Object.assign(document.createElement('img'), { src, alt: item.name, title: 'Open' });
    view.addEventListener('click', () => falcon.openFile(item.path, false).catch(() => {}));
  }
  const buttons = document.createElement('div');
  buttons.className = 'shot-buttons';
  buttons.append(...fileButtons(item));
  figure.append(view, buttons);
  return figure;
}
// Falcon's server says a picture or video is ready (or that it never came).
export function showMedia({ pending, text = '', items = [], failed = false }) {
  const target = pendingChats.get(pending) || (!pending && chats.current() ? { chatId: chats.id(), index: chats.current().exchanges.length - 1 } : null);
  if (target && (items.length || text)) chats.media(target.chatId, target.index, items, text);
  if (pending) pendingChats.delete(pending);
  if (target && target.chatId !== chats.id()) return;
  const frame = pending ? document.querySelector(`.shot.waiting[data-pending="${CSS.escape(pending)}"]`) : null;
  const here = !frame || frame.parentElement === $('media');     // under the current answer, not up in the history
  const russian = frame ? /[а-яё]/i.test(frame.dataset.label) : state.lastRussian;
  const sorry = russian ? `Не получилось, ${addressRu()}. Попросите меня ещё раз.` : `That did not arrive, ${address()}. Please ask me again.`;
  const words = plainSpeech(text) || (failed ? sorry : '');
  const pieces = items.map(mediaFigure);
  if (words && here && !state.busy) {
    // His closing words take the place of "I have started it".
    $('reply').classList.remove('bad', 'waiting');
    $('reply').textContent = words;
  } else if (words && pieces.length) {
    const caption = document.createElement('figcaption');
    caption.textContent = words;
    pieces[0].append(caption);
  } else if (words && frame) {
    const line = document.createElement('p');
    line.className = 'reply';
    line.textContent = words;
    pieces.push(line);
  }
  if (frame) frame.replaceWith(...pieces); else $('media').append(...pieces);
  // Under the current answer it is followed like any new text (and counted when the owner is reading
  // further up). One that arrives up in the history (he was asked something else meanwhile) is scrolled
  // to, so it is not missed, and again once it has loaded and has its real height.
  if (here) { follow.newAnswer(); return; }
  const bring = () => { if (pieces[0]) pieces[0].scrollIntoView({ block: 'center', behavior: 'smooth' }); };
  bring();
  for (const piece of pieces) {
    const view = piece.querySelector('img, video');
    if (view) view.addEventListener(view.tagName === 'IMG' ? 'load' : 'loadedmetadata', bring, { once: true });
  }
}
export function archiveMedia() {
  if (!$('media').childElementCount) return;
  const kept = document.createElement('div');
  kept.className = 'media';
  kept.append(...$('media').children);
  $('history').appendChild(kept);
}
