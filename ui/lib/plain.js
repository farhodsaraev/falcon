// Falcon is meant to speak in plain sentences. If formatting symbols slip through anyway
// (bold, bullets, headings, code marks), take them out so the window never shows them.
export function plainSpeech(text) {
  return String(text || '')
    .replace(/\r/g, '')
    .replace(/`{3}[a-z]*\n?/gi, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, '')
    .replace(/\n{2,}/g, '\n')
    .replace(/([^.!?:;,\n])\n/g, '$1. ')
    .replace(/\n/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();
}
