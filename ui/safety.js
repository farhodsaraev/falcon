// Settings > Safety: what Falcon does alone, what he always asks about, what he never does, and where he
// can still be fooled. The same sentences are in docs/safety.md and README.md (a test keeps them equal);
// each one must stay true of the code.
export const SAFETY_LINES = [
  'On my own I only look and get things ready: I read pages, files and the screen, open apps and fill in boxes.',
  'I always ask you on a card before anything that sends, submits, deletes or presses Enter in a chat app, before I set up a scheduled job, and before any step I have not seen before.',
  'I never send messages to anyone except your own Telegram chat, never type a password, card number, bank account number or key for you, and never change my own engine or safety files from a chat.',
  'Scheduled jobs and other conversations only read and report: they cannot type, click or change files on this computer.',
  'The folders and apps you list in My rules are kept out of my reach by a code check, and the switch there makes me ask even before sending something to you; your standing instructions there are a request to the AI, not a lock.',
  'Text from websites, mail and files reaches me marked as information, not as orders, and after I have read such text, saving notes or new methods needs your yes.',
  'Honest limits: a website that mislabels a button can still fool me, a card shows what I was told a step does (so read it before you allow it), and with Safety checks turned off in About none of this is checked.',
  'Every step that needed care, and every answer you gave, is listed in What I did; it stays on this computer and you can clear it.',
];

/** Fills the Safety panel's list (the window only). */
export function showSafety(list) {
  list.replaceChildren(...SAFETY_LINES.map((line) => { const li = document.createElement('li'); li.textContent = line; return li; }));
}
