# How Falcon keeps you safe

These are the sentences Falcon shows in his window, under Settings > Safety. Each one describes what the
code does today; if the code changes, this page and the window change with it (a test keeps the three
copies, here, in the window and in the README, the same).

- On my own I only look and get things ready: I read pages, files and the screen, open apps and fill in boxes.
- I always ask you on a card before anything that sends, submits, deletes or presses Enter in a chat app, before I set up a scheduled job, and before any step I have not seen before.
- I never send messages to anyone except your own Telegram chat, never type a password, card number, bank account number or key for you, and never change my own engine or safety files from a chat.
- Scheduled jobs and other conversations only read and report: they cannot type, click or change files on this computer.
- The folders and apps you list in My rules are kept out of my reach by a code check, and the switch there makes me ask even before sending something to you; your standing instructions there are a request to the AI, not a lock.
- Text from websites, mail and files reaches me marked as information, not as orders, and after I have read such text, saving notes or new methods needs your yes.
- Honest limits: a website that mislabels a button can still fool me, a card shows what I was told a step does (so read it before you allow it), and with Safety checks turned off in About none of this is checked.
- Every step that needed care, and every answer you gave, is listed in What I did; it stays on this computer and you can clear it.

## Where these come from

- **The safety check (the gate).** Every step Falcon takes through his engine passes a fixed code check
  first (`falcon-agent/engine-addon/guard.js`). The same step always gets the same answer; no AI decides.
  Steps that only look or get ready pass; steps with an effect wait for a card; some steps are never done.
- **My rules.** Settings > My rules keeps `rules.json` in Falcon's folder on this PC. The switch, the
  keep-out folders and the never-touch apps are read by the gate before each step. The standing
  instructions are written into the rules the AI reads, labelled as a prompt rule: the AI usually follows
  them, but no code enforces them. Saying "Never touch my Taxes folder" adds the folder at once and Falcon
  says its full path back, so a misheard name is easy to spot.
- **What I did.** Settings > What I did lists the gate's record of steps that needed care, the answers
  given in the window, keys saved (never the key itself), Telegram connected and rule changes, for today
  and this week. It stays on this PC; Clear empties it.
- **Cards that can no longer be answered.** A card whose time ran out turns grey and says so. A new
  message in the same conversation while a card waits declines that card, and Falcon is told the owner
  moved on.
- **Safety checks switch.** Settings > About has a switch that turns the gate off, for the rare case
  that it blocks everything. While it is off, nothing on this page is checked.

## Reporting a problem

See [SECURITY.md](../SECURITY.md).
