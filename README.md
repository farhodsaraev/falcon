# Falcon

A private assistant that lives on your Mac or Windows PC. Falcon answers like a calm British butler, in English or Russian, and he gets things done: opens presentations on the slide you ask for, finds files, describes what is on your screen, works in the browser and operates desktop apps. He asks before sending, deleting or running anything unfamiliar.

## Install

**Mac:** open **Terminal** (press ⌘ Space, type "Terminal", press Return), paste this line and press Return:

```sh
curl -fsSL https://raw.githubusercontent.com/farhodsaraev/falcon/main/installer/install.sh | bash
```

**Windows:** open **PowerShell** (press Start, type "PowerShell", press Enter), paste this line and press Enter:

```powershell
irm https://raw.githubusercontent.com/farhodsaraev/falcon/main/installer/install.ps1 | iex
```

No administrator password is needed. The installer adds a **Falcon** app (Applications and Desktop) and opens his window. Paste your AI key there (OpenAI, OpenRouter or Anthropic), tick the box, press **Start**. The key stays on your computer.

## Things to try

- "Good morning, Falcon."
- "Open my quarterly review presentation and go to slide 5." then "Now slide 7."
- "Find last month's invoice."
- "What's on my screen right now?"
- "Open bbc.com/news and tell me the top headline."
- "Scout Uzum and make me a five-slide deck from what you find."
- "Put last month's invoices in a spreadsheet."
- "Make me a picture of a falcon over a city at sunrise." The picture appears in his window and a copy is kept in Pictures, in a folder called Falcon. (Works with an OpenRouter key.)
- "Remind me tomorrow at nine to call the bank." · "Draft an email to Ann about the contract." (Mac)
- «Фалкон, что у меня сейчас на экране?»

## Approvals

When Falcon wants to run a command he has not been allowed before, a card appears in his window showing the exact command. Choose **Allow once** or **Don't allow**. If nobody answers, the command is refused.

## Safety

The same sentences are in Falcon's window, under Settings > Safety, and in [docs/safety.md](docs/safety.md):

- On my own I only look and get things ready: I read pages, files and the screen, open apps and fill in boxes.
- I always ask you on a card before anything that sends, submits, deletes or presses Enter in a chat app, before I set up a scheduled job, and before any step I have not seen before.
- I never send messages to anyone except your own Telegram chat, never type a password, card number, bank account number or key for you, and never change my own engine or safety files from a chat.
- Scheduled jobs and other conversations only read and report: they cannot type, click or change files on this computer.
- The folders and apps you list in My rules are kept out of my reach by a code check, and the switch there makes me ask even before sending something to you; your standing instructions there are a request to the AI, not a lock.
- Text from websites, mail and files reaches me marked as information, not as orders, and after I have read such text, saving notes or new methods needs your yes.
- Honest limits: a website that mislabels a button can still fool me, a card shows what I was told a step does (so read it before you allow it), and with Safety checks turned off in About none of this is checked.
- Every step that needed care, and every answer you gave, is listed in What I did; it stays on this computer and you can clear it.

Found a security problem? Please report it privately, as [SECURITY.md](SECURITY.md) explains.

## Sites you are signed in to

Falcon has a browser of his own with no logins. For your mail, calendar or documents you can sign in once inside Falcon's browser (you type the password; Falcon never does), or let him use your own Chrome: open `chrome://inspect/#remote-debugging`, switch on remote debugging, and click **Allow** when Chrome asks.

## Status

Early version for macOS and Windows 10/11. Every change is installed from scratch on a clean Mac and a clean Windows machine by an automatic test.

**Voice:** press the microphone in Falcon's window and just talk; you can interrupt him. Voice uses OpenAI's Realtime API and needs an OpenAI key (add it on the welcome screen or under the gear icon).

On a Mac, the first time Falcon looks at the screen or controls Keynote, macOS asks for permission (Screen Recording, Automation). Click Allow, or switch it on in System Settings → Privacy & Security.

## Credits

Falcon runs on the open-source [OpenClaw](https://github.com/openclaw/openclaw) agent runtime, © 2026 OpenClaw Foundation, MIT licence. The installer sets it up for you, unchanged, from OpenClaw's official installer, so OpenClaw's own updates and fixes keep arriving.

On Windows, Falcon keeps the engine under his own name: its settings, memory and keys live in `%USERPROFILE%\.falcon\engine`, and its start-at-sign-in item is called **Falcon Engine** (a setting OpenClaw provides, `OPENCLAW_WINDOWS_TASK_NAME`). OpenClaw still finds its files at its standard place, `.openclaw`, which is a hidden link to Falcon's folder. An older install with a real `.openclaw` folder is moved automatically when Falcon next starts. OpenClaw's program files keep their own name, together with its licence. See [NOTICE](NOTICE) for the licence text.
