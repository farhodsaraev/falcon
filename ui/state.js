// What the parts of Falcon's window share: a few values, the chat history, and small helpers.
// Every other module imports from here instead of reading globals.
import { falcon, context, FalconError } from './bridge.js';
import { createChats } from './chats.js';
import { prefs } from './lib/prefs.js';

export const $ = (id) => document.getElementById(id);

export const state = {
  busy: false,            // a typed request is under way
  callMe: 'sir',          // how the owner wants to be addressed
  chatsReady: false,      // the history has been read (or a fresh one started)
  voice: null,            // the voice in use while a conversation is on
  voiceReady: false,      // an OpenAI key for the live voice is saved
  liveVoice: prefs.get('falcon-live-voice') !== 'off',   // use the live voice whenever an OpenAI key is saved
  mindName: prefs.get('falcon-mind', '') || '',          // the AI Falcon thinks with, as last seen
  health: null,           // the AI's last health from the server: { label, state, reason, text, fix }
  chromeKnown: prefs.get('falcon-chrome') === 'yes',     // the owner's Chrome answered the last check
  lastRussian: false,     // the owner last wrote or spoke in Russian
  stopChat: null,         // stops the request under way (the Stop button)
};

export const address = () => state.callMe;
export const addressRu = () => ({ sir: 'сэр', madam: 'мадам', boss: 'босс' }[state.callMe.toLowerCase()] || state.callMe);

export function greeting() {
  const hour = new Date().getHours();
  const part = hour < 5 ? 'Good evening' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  return `${part}, ${address()}. At your service.`;
}

export function note(id, text, kind = '') { $(id).textContent = text; $(id).className = `message ${kind}`; }

// What to say when a request to Falcon's server failed: the server's own words when it gave a reason
// (or the time ran out, or the window key is old), otherwise the caller's sentence.
export function reachError(error, fallback = 'Falcon could not be reached. Please try again.') {
  return error instanceof FalconError && error.reason !== 'network' ? error.message : fallback;
}

// Shows a spinner in the pressed button until the job is finished.
export async function withButton(button, work) {
  button.disabled = true;
  button.classList.add('busy');
  button.setAttribute('aria-busy', 'true');
  try { await work(); } finally {
    button.disabled = false;
    button.classList.remove('busy');
    button.removeAttribute('aria-busy');
  }
}

export const setOrb = (orbState) => { $('orb').dataset.state = orbState; };

export const voiceOn = () => Boolean(state.voice && state.voice.active());

// The chat history, saved to Falcon's server.
export const chats = createChats({ load: () => falcon.loadChats(), save: (list) => falcon.saveChats(list) }, undefined,
  (message) => { $('chat-error').textContent = message; });
// Pictures and videos still being made: where each belongs (chat and exchange).
export const pendingChats = new Map();
// Chat navigation is disabled while a request or voice conversation is active.
export const chatLocked = () => !state.chatsReady || state.busy || voiceOn();

context.chatId = () => chats.id();
context.address = address;

// Opened by the Repair tile, or by Falcon himself with the request from the conversation filled in.
export function openWorkshop(ask = '') {
  window.open(falcon.workshopUrl(typeof ask === 'string' ? ask : ''), 'falcon-workshop', 'width=900,height=820');
}

// For screen readers: a quiet line for steps and the final answer, an urgent one for failures.
// The conversation itself is not a live region, so each change is not read out.
function speakTo(id, text) {
  const el = $(id);
  if (!el) return;
  el.textContent = '';
  if (text) setTimeout(() => { el.textContent = text; }, 30);
}
export const announce = (text) => speakTo('live-status', text);
export const alertLine = (text) => speakTo('live-alert', text);
