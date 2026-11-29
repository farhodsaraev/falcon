---
name: files
description: Find a file on this Windows PC by words in its name, instantly, using the Windows search index. Use this first for any "find", "open" or "where is" request about a document, invoice, spreadsheet, picture or other file, instead of listing folders. Also use it to read what is written inside a PDF, Word or text file, and to delete a file (to the Recycle Bin).
---

# Files (Windows)

One command, one result. Do not walk folders with `dir`, `ls` or `Get-ChildItem`; that is slow.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "<folder of this SKILL.md>\find-files.ps1" -Query "invoice" -Ext "pdf"
```

- `-Query`: words from the file name. All words must match.
- `-Ext`: optional file type, or several separated by commas: `"pdf"`, `"docx,doc"`, `"xlsx,csv"`.
- It searches Desktop, Documents and Downloads, newest first, and prints JSON:
  `{"ok":true,"files":[{"path":"C:\\...\\Invoice October 2026.pdf","modified":"2026-11-16 12:40","sizeKb":1}]}`
- "Last month's invoice": take the newest match whose name or modified date fits last month. Name the file you chose.
- Empty list: say so and ask for another word from the name. Do not fall back to scanning the whole disk unless asked.

To open a file in its usual app:

```powershell
Start-Process "<full path>"
```

## Reading what is inside a file

To answer a question about a file's contents (a CV, an invoice, a contract, a report), read it with this command. Never try other tools or commands for PDF or Word files.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "<folder of this SKILL.md>\read-file.ps1" -Path "<full path>"
```

- Works for PDF, Word (`.docx`) and plain text files. Read-only.
- Prints JSON: `{"ok":true,"kind":"pdf","pages":2,"text":"...","truncated":false}`
- `"truncated":true`: only the beginning was read. Add `-Pages 60` or `-Max 60000` if the user needs the rest.
- A `note` saying the PDF has no text means it is a scan: say so, and offer to look at it on screen instead.

## Files Falcon keeps out of

Finding, reading and sending all follow the same rule (`keepout.psm1` here, `keepout.mjs` for the `.mjs` scripts). Falcon keeps out of files that hold passwords or keys (`.env`, `.pem`, `.pfx`, `.kdbx`, `.ovpn`, `id_rsa`, `wallet.dat`, `credentials*.csv` and similar), hidden and system files, his own folder (`.falcon`), the engine's folder, and the browsers' private data. Links and junctions are followed to where they really lead.

- `find-files.ps1` leaves such files out without a word. Do not mention them and do not look for them another way.
- `read-file.ps1` and `share-file.ps1` refuse them with one plain sentence in `error`. Relay it as it is; never read or send the file another way.
- They also refuse a file that is not what its name says (a program named like a PDF or a Word file): "This file is not what its name says, so I left it alone."
- `share-file.ps1` cleans the name of the copy it prepares (no slashes, control or hidden direction characters), so the name sent can differ slightly from the original.

## Deleting a file or folder

Delete only with this command, never with `Remove-Item`, `del`, `rm`, `rmdir` or any other way. It moves the file to the Recycle Bin, so the owner can bring it back:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "<folder of this SKILL.md>\trash.ps1" -Path "<full path>"
```

- Delete only what the owner asked you to delete, by its full path. One file or folder per command.
- Prints JSON: `{"ok":true,"path":"...","kind":"file","deleted":true,"recycleBin":true}`. Tell him it is in the Recycle Bin.
- It refuses programs and their parts (`.exe`, `.dll`, `.ps1`, `.lnk` and similar), anything in Windows, Program Files or Falcon's own folders, whole drives and his main folders. Relay the `error` in plain words; never try another way.
- `"needsConfirmation":true`: the file is on a network or removable drive, which has no Recycle Bin, so it would be gone for good. Ask him in one sentence whether to delete it anyway; only after a clear yes, run the same command again with `-Confirmed` added.
