// Adapted from Nod src/web/hooks/use-voice-recorder.ts (Apache-2.0); changed: the microphone error-name mapping rewritten in Falcon's words, in English and Russian, plus a line for an unplugged microphone
// What to tell the owner when the microphone cannot be used, by the browser's error name.
const LINES = {
  allow: [
    (a) => `I cannot hear you, ${a}: the microphone is not allowed for Falcon. Allow it in Windows Settings, under Privacy and security, Microphone, then press the microphone again.`,
    (a) => `Я вас не слышу, ${a}: микрофон для Falcon запрещён. Разрешите его в параметрах Windows, в разделе «Конфиденциальность и защита», «Микрофон», и нажмите на микрофон ещё раз.`,
  ],
  connect: [
    (a) => `I cannot find a microphone, ${a}. Please connect one, then press the microphone again.`,
    (a) => `Я не нахожу микрофон, ${a}. Подключите его и нажмите на микрофон ещё раз.`,
  ],
  busy: [
    (a) => `Another app is using the microphone, ${a}. Please close that app, then press the microphone again.`,
    (a) => `Микрофон занят другой программой, ${a}. Закройте её и нажмите на микрофон ещё раз.`,
  ],
  other: [
    (a) => `The microphone could not start, ${a}. Please check it and press the microphone again.`,
    (a) => `Микрофон не включился, ${a}. Проверьте его и нажмите на микрофон ещё раз.`,
  ],
  ended: [
    (a) => `The microphone was disconnected, ${a}, so I have stopped listening. Connect it and press the microphone to talk again.`,
    (a) => `Микрофон отключился, ${a}, поэтому я перестал слушать. Подключите его и нажмите на микрофон, чтобы продолжить.`,
  ],
};

export function microphoneError(error, { russian = false, address = russian ? 'сэр' : 'sir' } = {}) {
  const name = error && typeof error === 'object' ? error.name : '';
  const kind = name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError' ? 'allow'
    : name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError' ? 'connect'
      : name === 'NotReadableError' || name === 'TrackStartError' ? 'busy' : 'other';
  return LINES[kind][russian ? 1 : 0](address);
}

// The live microphone stopped by itself: a headset unplugged, a USB microphone removed.
export function microphoneEnded({ russian = false, address = russian ? 'сэр' : 'sir' } = {}) {
  return LINES.ended[russian ? 1 : 0](address);
}
