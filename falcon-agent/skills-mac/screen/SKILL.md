---
name: screen
description: Look at what is on the user's screen right now (macOS). Use for "what's on my screen", "what am I looking at", "read this for me", or when the user refers to something visible without naming it.
---

# Screen (macOS)

Two steps, no commentary in between.

1. Capture the screen:

```sh
"{{NODE}}" "{{SKILL_DIR}}/screenshot.mjs"
```

It prints `{"ok":true,"path":"/Users/.../.openclaw/media/screen/screen-20261129-142501-123.jpg","width":1600,"height":1000,"capturedAt":"2026-11-29T09:25:01.123Z"}`. Each picture has a new name and is deleted at the next capture or after 10 minutes, so always use the `path` of the latest capture, never an older one.

2. Look at the image at that `path` with your image-viewing tool, then answer.

How to answer:

- Two or three spoken sentences: which app or page is in front, and what matters on it.
- Do not read out passwords, card numbers, codes or other people's private messages unless the user asks for that exact thing.
- When he asks to see the picture ("show me", "show it here", "send me a screenshot", «покажи»), end your answer with one more line, on its own: `MEDIA: <the path the capture printed>`. His window and his Telegram then show the picture itself. Never read that line or the path aloud, and never say where the file is unless he asks.
- If the capture fails or the picture shows only the desktop wallpaper, macOS has not yet allowed screen recording: ask the user to allow it in System Settings, Privacy and Security, Screen Recording, and try again.
