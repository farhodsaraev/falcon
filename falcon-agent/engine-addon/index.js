// Falcon's add-on for his engine: every message on its way to the user (Telegram and other chats)
// passes through falconWords, so the engine's own name, window-only marks and secrets never reach him.
// Secrets are hidden in one place only: falconWords (words.js) masks them in every outgoing text.
// Only registration lives here. Each later part (the gate, the tool-result middleware and keep-out tools,
// detectors) registers in its own try/catch, so a fault in one part never loses the others or the words.
import { falconWords, falconCardWords } from './words.js';
import * as guard from './guard.js';
import * as tools from './tools.js';
import * as detectors from './detectors.js';

export default {
  id: 'falcon-words',
  name: 'Falcon words',
  description: 'Keeps outgoing messages in Falcon\'s own words.',
  register(api) {
    api.on('message_sending', (event) => {
      try {
        const content = falconWords(event?.content);
        return content !== event?.content ? { content } : undefined;
      } catch { return { cancel: true, cancelReason: 'Falcon could not check this message.' }; }
    });
    // Only the text changes: presentation, buttons, interactive and channel data pass through untouched, so
    // an approval card keeps its buttons on the owner's phone.
    api.on('reply_payload_sending', (event) => {
      try {
        const payload = event?.payload;
        if (!payload || typeof payload.text !== 'string') return undefined;
        const text = falconCardWords(payload.text);
        return text !== payload.text ? { payload: { ...payload, text } } : undefined;
      } catch { return { cancel: true, reason: 'Falcon could not check this message.' }; }
    });
    for (const part of [guard, tools, detectors]) {
      try { part.register?.(api); } catch { /* that part stays off */ }
    }
  },
};
