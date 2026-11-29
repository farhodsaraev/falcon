// The window never writes text as HTML: model text, page text and file names reach the screen as text only,
// so a page or a message can never inject buttons or scripts into Falcon's window.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ui = fileURLToPath(new URL('../ui/', import.meta.url));
const files = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (/\.(js|html)$/.test(entry.name)) files.push(full);
  }
})(ui);

test('no window file writes HTML from text', () => {
  const banned = ['inner' + 'HTML', 'outer' + 'HTML', 'insertAdjacent' + 'HTML', 'document.' + 'write', 'eval('];
  const found = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const name of banned) if (text.includes(name)) found.push(`${path.relative(ui, file)}: ${name}`);
  }
  assert.deepEqual(found, []);
});
