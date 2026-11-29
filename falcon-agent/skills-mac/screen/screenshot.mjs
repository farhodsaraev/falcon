#!/usr/bin/env node
// Captures the main screen (macOS) to ~/.openclaw/media/screen/screen-<yyyyMMdd-HHmmss-fff>.jpg and prints
// one line of JSON. That folder is inside the engine's own media folder, the only place it sends files from.
// Pictures of the screen are private and short-lived: each run deletes the previous picture and any older
// than 10 minutes.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.join(os.homedir(), '.openclaw', 'media', 'screen');
const now = new Date();
const two = (n, size = 2) => String(n).padStart(size, '0');
const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}-${two(now.getMilliseconds(), 3)}`;
const out = path.join(dir, `screen-${stamp}.jpg`);

/** Deletes the newest earlier picture and any older than 10 minutes. */
function tidy() {
  let old = [];
  try {
    old = fs.readdirSync(dir).filter((name) => /^screen-.*\.jpg$/.test(name))
      .map((name) => { const file = path.join(dir, name); return { file, at: fs.statSync(file).mtimeMs }; })
      .sort((a, b) => b.at - a.at);
  } catch { /* no folder yet */ }
  old.forEach(({ file, at }, i) => {
    if (i === 0 || at < now.getTime() - 10 * 60 * 1000) fs.rmSync(file, { force: true });
  });
  // The picture older versions kept beside this script.
  fs.rmSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'screen.jpg'), { force: true });
}

try {
  fs.mkdirSync(dir, { recursive: true });
  tidy();
  execFileSync('screencapture', ['-x', '-m', '-t', 'jpg', out], { timeout: 20000 });
  if (!fs.existsSync(out) || fs.statSync(out).size < 1000) {
    throw new Error('The screen could not be captured. Allow Screen Recording for Falcon in System Settings, Privacy and Security, then try again.');
  }
  // Scale down to at most 1600 px wide: enough to read, quicker to look at
  try { execFileSync('sips', ['-Z', '1600', out], { timeout: 20000, stdio: 'ignore' }); } catch { /* keep full size */ }
  let width; let height;
  try {
    const info = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', out], { encoding: 'utf8' });
    width = Number(/pixelWidth: (\d+)/.exec(info)?.[1]);
    height = Number(/pixelHeight: (\d+)/.exec(info)?.[1]);
  } catch { /* size is only informational */ }
  console.log(JSON.stringify({ ok: true, path: out, width, height, capturedAt: now.toISOString() }));
} catch (err) {
  fs.rmSync(out, { force: true });
  console.log(JSON.stringify({ ok: false, error: String(err.message || err).split('\n')[0] }));
}
