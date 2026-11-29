// Falcon's add-on for his engine: every message on its way to the user (Telegram and other chats)
// passes through falconWords, so the engine's own name, window-only marks and secrets never reach him.
// Only registration lives here. Each later part (the gate, outside-text marks, detectors) registers in its
// own try/catch, so a fault in one part never loses the others or the words.
import { falconWords } from './words.js';
import * as guard from './guard.js';
import * as untrusted from './untrusted.js';
import * as detectors from './detectors.js';

export default {
  id: 'falcon-words',
  name: 'Falcon words',
  description: 'Keeps outgoing messages in Falcon\'s own words.',
  register(api) {
    api.on('message_sending', (event) => {
      const content = falconWords(event?.content);
      return content !== event?.content ? { content } : undefined;
    });
    api.on('reply_payload_sending', (event) => {
      const payload = event?.payload;
      if (!payload || typeof payload.text !== 'string') return undefined;
      const text = falconWords(payload.text);
      return text !== payload.text ? { payload: { ...payload, text } } : undefined;
    });
    for (const part of [guard, untrusted, detectors]) {
      try { part.register?.(api); } catch { /* that part stays off */ }
    }
  },
};
