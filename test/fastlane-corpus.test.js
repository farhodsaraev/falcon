// The fast lane against about 240 everyday phrases (test/fixtures/fastlane-phrases.json), split into
// "dev" (for tuning) and "holdout" (never used for tuning). Instant and free.
//   - A phrase that must go to the AI and is caught by the fast lane fails: a wrong instant action is the worst case.
//   - A fast phrase that gets a different action fails.
//   - A fast phrase that is not caught is a coverage miss only (it goes to the AI, slower but right).
//   - "known" mistakes are checked as they behave today, so the list stays visible without failing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { matchFast } from '../src/app/fastlane.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const corpus = JSON.parse(fs.readFileSync(path.join(here, 'fixtures', 'fastlane-phrases.json'), 'utf8'));
const AI = 'ai';
const show = (v) => (v === null ? 'null (to the AI)' : JSON.stringify(v));

for (const set of ['dev', 'holdout']) {
  test(`fast-lane phrases (${set}): nothing meant for the AI is caught, and no fast phrase gets a different action`, (t) => {
    const phrases = corpus[set];
    assert.ok(Array.isArray(phrases) && phrases.length >= 50, `the ${set} set has phrases`);
    const problems = [];
    const known = [];
    let fast = 0;
    let caught = 0;
    for (const p of phrases) {
      assert.equal(typeof p.say, 'string', JSON.stringify(p));
      assert.ok(p.expect === AI || (p.expect && typeof p.expect.do === 'string'), `a label for ${JSON.stringify(p.say)}`);
      const got = matchFast(p.say);
      if (p.expect !== AI) fast++;
      if (p.known) {
        // A mistake the fast lane makes today: it must still behave exactly as recorded.
        if (JSON.stringify(got) !== JSON.stringify(p.known.today)) {
          problems.push(`${JSON.stringify(p.say)} is marked as a known mistake (${show(p.known.today)}) but now gives ${show(got)}: if fastlane.js was fixed, remove the "known" marker`);
        }
        known.push(`${JSON.stringify(p.say)}: ${show(got)}, should be ${p.expect === AI ? 'the AI' : show(p.expect)}`);
        continue;
      }
      if (p.expect === AI) {
        if (got !== null) problems.push(`${JSON.stringify(p.say)} must go to the AI, but the fast lane does ${show(got)}`);
      } else if (got !== null) {
        if (JSON.stringify(got) === JSON.stringify(p.expect)) caught++;
        else problems.push(`${JSON.stringify(p.say)} should be ${show(p.expect)}, but the fast lane does ${show(got)}`);
      }
    }
    const coverage = fast ? Math.round((caught / fast) * 100) : 0;
    t.diagnostic(`${set}: ${phrases.length} phrases; the fast lane answers ${caught} of ${fast} fast requests at once (${coverage}% coverage); ${known.length} known mistake(s)`);
    for (const k of known) t.diagnostic(`known mistake: ${k}`);
    assert.deepEqual(problems, []);
  });
}

test('fast-lane phrases: no phrase is listed twice, and dev and holdout do not share phrases', () => {
  const norm = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const seen = new Map();
  for (const set of ['dev', 'holdout']) {
    for (const p of corpus[set]) {
      const key = norm(p.say);
      assert.ok(!seen.has(key), `${JSON.stringify(p.say)} is in ${set} and also in ${seen.get(key)}`);
      seen.set(key, set);
    }
  }
  const all = [...corpus.dev, ...corpus.holdout];
  assert.ok(all.some((p) => /[а-яё]/i.test(p.say)) && all.some((p) => /^[\x20-\x7e]+$/.test(p.say)), 'English and Russian phrases');
  assert.ok(all.filter((p) => p.expect === AI).length >= 60, 'plenty of phrases that must go to the AI');
});
