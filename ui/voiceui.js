// The voice in the window: the microphone button, the orb following the voices, what was heard and said,
// and the voice choice in Settings.
// Falcon has two voices. The built-in one is free, needs no key and works with any AI provider.
// The live one (OpenAI's Realtime service) is smoother and can be interrupted by simply speaking,
// but needs an OpenAI key; it is switched on in Settings. If the live voice cannot start, the
// built-in one takes over.
import { falcon } from './bridge.js';
import { prefs } from './lib/prefs.js';
import { plainSpeech } from './lib/plain.js';
import { falconVoice, falconSpeech } from './voice.js';
import { $, state, chats, setOrb, voiceOn } from './state.js';
import { follow } from './scroll.js';
import { setDot } from './connections.js';
import { setTileIdle } from './steps.js';
import { showActions } from './media.js';
import { archiveExchange } from './talk.js';
import { renderChats } from './chatlist.js';

export async function refreshVoice() {
  try { state.voiceReady = (await falcon.voiceStatus()).available; } catch { state.voiceReady = false; }
  const builtIn = falconSpeech.supported();
  const any = builtIn || state.voiceReady;
  $('mic').classList.toggle('needs-key', !any);
  $('mic').title = any ? 'Talk to Falcon' : 'Voice is not available in this browser.';
  const live = state.liveVoice && state.voiceReady;
  setDot('dot-voice', any, !any ? 'Voice: not available in this browser' : (live ? 'Voice: live voice' : 'Voice: ready'));
  setTileIdle('voice', any ? (live ? 'Live voice' : 'Ready') : 'Not available');
}
export function voiceNote(text, kind = '') { $('voice-note').textContent = text; $('voice-note').className = `hint ${kind}`; }

function onVoiceState(voiceState) {
  const on = voiceState !== 'off';
  setTimeout(renderChats, 0);   // the list is locked while the voice conversation is on
  $('mic').classList.toggle('on', on);
  $('mic').classList.toggle('busy', voiceState === 'connecting');
  $('mic').setAttribute('aria-pressed', String(on));
  $('orb').classList.toggle('live', on);
  if (!on) { $('orb').style.setProperty('--level', '0'); state.voice = null; }
  follow.setAlways(on);          // while voice is on, the newest line always stays in view
  setOrb({ off: 'idle', connecting: 'thinking', listening: 'listening', thinking: 'thinking', speaking: 'speaking' }[voiceState] || 'idle');
  voiceNote({ connecting: 'Connecting the voice…', listening: 'Listening. Just speak; press the microphone again to end.', thinking: 'One moment…', speaking: '', off: '' }[voiceState] ?? '');
}
for (const engine of [falconVoice, falconSpeech]) {
  engine.on('state', onVoiceState);
  engine.on('heard', (text) => {
    state.lastRussian = /[а-яё]/i.test(text);
    archiveExchange(); chats.question(text); renderChats(); $('examples').hidden = true; $('said').textContent = text; $('reply').textContent = '';
    follow.force();
  });
  engine.on('said', (text) => { $('reply').classList.remove('bad', 'waiting'); $('reply').textContent = plainSpeech(text); chats.answer($('reply').textContent); });
  engine.on('actions', (items) => { showActions(items); chats.answer($('reply').textContent, { cards: items }); });
  // The orb follows the loudness: the user's voice while listening, Falcon's while he speaks.
  engine.on('level', (level) => { $('orb').style.setProperty('--level', level.toFixed(3)); });
}
falconSpeech.on('error', (message) => voiceNote(message, 'bad'));
falconVoice.on('note', (message) => voiceNote(message));
// If the live voice fails, carry on with the built-in one instead of leaving the user in silence.
// A microphone problem is different: the built-in voice would meet it too, so it is only explained.
falconVoice.on('error', (message, { microphone = false } = {}) => {
  if (!microphone && falconSpeech.supported() && !falconSpeech.active()) {
    voiceNote('The live voice is not available just now, so I am using my built-in voice.');
    state.voice = falconSpeech;
    setTimeout(() => falconSpeech.start(), 400);
  } else {
    voiceNote(message, 'bad');
  }
});

$('mic').addEventListener('click', () => {
  if (!state.chatsReady) return;
  if (voiceOn()) {
    // While he is speaking, the first press cuts him off and listens; otherwise it ends the conversation.
    if (state.voice.interrupt && state.voice.interrupt()) return;
    return state.voice.stop();
  }
  if (state.busy) return voiceNote('One moment, I am still working on the last request.');
  $('examples').hidden = true;
  state.voice = state.liveVoice && state.voiceReady ? falconVoice : falconSpeech;
  if (state.voice === falconSpeech && !falconSpeech.supported()) {
    if (state.voiceReady) state.voice = falconVoice;
    else { state.voice = null; return voiceNote('This browser has no built-in speech. Open Falcon in Chrome or Edge, or add an OpenAI key in Settings.', 'bad'); }
  }
  state.voice.start();
});
export const canListen = () => (state.liveVoice && state.voiceReady) || falconSpeech.supported();

// Settings: choose the voice.
export function showVoiceSetting() {
  const builtIn = falconSpeech.supported();
  $('voice-state').textContent = state.liveVoice && state.voiceReady ? '✓ live voice' : (builtIn ? '✓ built-in voice' : '');
  $('voice-text').textContent = state.liveVoice && state.voiceReady
    ? 'Falcon is using OpenAI’s live voice: smoother, and you can interrupt him just by speaking. It uses your OpenAI credit.'
    : (builtIn
      ? 'Falcon is using his built-in voice, which works with any AI key. With an OpenAI key saved above he switches to the smoother live voice. Press the microphone and talk.'
      : 'This browser has no built-in speech. Add an OpenAI key above to use the live voice.');
  $('voice-live').hidden = !state.voiceReady;
  $('voice-live').textContent = state.liveVoice ? 'Use the built-in voice instead' : 'Use OpenAI’s live voice';
  $('voice-live-note').textContent = state.voiceReady ? '' : 'The live voice becomes available when an OpenAI key is saved above.';
}
$('voice-live').addEventListener('click', () => {
  state.liveVoice = !state.liveVoice;
  prefs.set('falcon-live-voice', state.liveVoice ? 'on' : 'off');
  showVoiceSetting();
  refreshVoice();
});
