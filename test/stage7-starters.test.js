// Stage 7 of the Nod plan, item 7.10: the starter suggestions under an empty chat. Free and instant: the
// mapping and the wording are Falcon's own, and nothing here asks an AI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { STARTERS, pickStarters, shuffled, dayNumber, CHECKS_FIRST } from '../ui/lib/starters.js';

const JOB_IDS = ['mail', 'documents', 'files', 'research', 'routines', 'browser', 'telegram'];
const SKILLS = [
  ['files', 'Files', 'Find last month\'s invoice.'],
  ['documents', 'Documents', 'Make a Word document with my notes from today\'s meeting.'],
  ['apps', 'Apps', 'Open Excel.'],
  ['screen', 'Screen', 'Show me what is on my screen right now.'],
  ['browser', 'Browser', 'Open bbc.com/news and tell me the top headline.'],
  ['search', 'Web search', 'What is the weather in Tashkent today?'],
  ['mail', 'Mail & calendar', 'What is on my calendar today?'],
  ['slides', 'Slides', 'Open my quarterly review presentation and go to slide 5.'],
  ['pictures', 'Pictures & video', 'Draw a falcon over a city at sunset.'],
  ['memory', 'Memory', 'Remember that my accountant is called Ann.'],
  ['telegram', 'Telegram', 'Send me this file on Telegram.'],
  ['briefing', 'Morning briefing', 'Send me my morning briefing now.'],
  ['voice', 'Voice', null],
];
const ALL = { chrome: true, telegram: true };

test('7.10: every Introduction job has one task for now and one that repeats, in Falcon\'s own words', () => {
  assert.deepEqual(Object.keys(STARTERS).sort(), [...JOB_IDS].sort());
  for (const [id, { now, repeat }] of Object.entries(STARTERS)) {
    for (const entry of [now, repeat]) {
      assert.ok(entry.label && entry.label.length <= 40, `${id}: a short label`);
      assert.ok(entry.ask || entry.tab, `${id}: a request or a Settings tab`);
    }
    assert.ok(repeat.tab || /^Every /.test(repeat.ask), `${id}: the repeating task says when`);
  }
  assert.equal(STARTERS.routines.repeat.tab, 'briefing', 'the briefing chip opens Settings > Briefing');
});

test('7.10: three chips from his jobs plus two from his abilities, the repeating one tagged', () => {
  const chips = pickStarters({ jobs: ['documents', 'files', 'research'], skills: SKILLS, can: ALL, day: 20261130 });
  assert.equal(chips.length, 5);
  const mine = new Set(['documents', 'files', 'research'].flatMap((id) => [STARTERS[id].now.ask, STARTERS[id].repeat.ask]));
  assert.ok(chips.slice(0, 3).every((c) => mine.has(c.ask)), 'the first three are his');
  assert.equal(chips.slice(0, 3).filter((c) => c.repeats).length, 1, 'one repeats');
  const theirs = new Set(SKILLS.map(([, , example]) => example));
  assert.ok(chips.slice(3).every((c) => theirs.has(c.ask) || c.tab === 'briefing'), 'the others come from the abilities\' own examples');
  assert.ok(!chips.some((c) => /slide 5|Draw a falcon/.test(c.ask || '')), 'no example a new PC may not manage');
  assert.equal(new Set(chips.map((c) => c.ask || c.tab)).size, chips.length, 'no chip twice');
});

test('7.10: without jobs (skipped, or an older profile) all five come from the abilities', () => {
  const chips = pickStarters({ jobs: [], skills: SKILLS, can: ALL, day: 1 });
  assert.equal(chips.length, 5);
  assert.deepEqual(pickStarters({ jobs: ['rockets', 7], skills: SKILLS, can: ALL, day: 1 }), chips, 'unknown jobs are ignored');
});

test('7.10: abilities not used yet come first', () => {
  const used = Object.fromEntries(SKILLS.map(([id]) => [id, 3]));
  delete used.memory; delete used.apps;
  const chips = pickStarters({ skills: SKILLS, counts: used, can: ALL, day: 7 });
  assert.deepEqual(chips.slice(0, 2).map((c) => c.ask).sort(), ['Open Excel.', 'Remember that my accountant is called Ann.']);
});

test('7.10: a chip this PC cannot do yet offers the connection step, and at most one does', () => {
  for (let day = 0; day < 30; day++) {
    const chips = pickStarters({ jobs: ['mail', 'telegram'], skills: SKILLS, can: {}, day });
    const setup = chips.filter((c) => c.setup);
    assert.equal(setup.length, 1, `day ${day}: one "(set up first)" chip`);
    assert.match(setup[0].label, / \(set up first\)$/);
    assert.equal(setup[0].tab, 'connections');
    assert.ok(chips[chips.length - 1].setup, 'it comes last');
    assert.ok(!chips.some((c) => !c.setup && /Chrome|Telegram|calendar/.test(c.ask || '')), 'nothing that needs a missing connection is sent');
  }
  const ready = pickStarters({ jobs: ['mail', 'telegram'], skills: SKILLS, can: ALL, day: 3 });
  assert.ok(!ready.some((c) => c.setup), 'with Chrome and Telegram connected, no set-up chip');
});

test('7.10: the order changes once a day, not at every look', () => {
  const a = pickStarters({ jobs: JOB_IDS, skills: SKILLS, can: ALL, day: 20261130 });
  assert.deepEqual(pickStarters({ jobs: JOB_IDS, skills: SKILLS, can: ALL, day: 20261130 }), a);
  const days = new Set(Array.from({ length: 10 }, (_, i) => JSON.stringify(pickStarters({ jobs: JOB_IDS, skills: SKILLS, can: ALL, day: 20261201 + i }))));
  assert.ok(days.size > 3, 'different days, different chips');
  assert.equal(dayNumber(new Date(2026, 10, 30, 23, 59)), 20261130);
  assert.deepEqual(shuffled([1, 2, 3, 4, 5], 9).sort(), [1, 2, 3, 4, 5]);
});

test('7.10: his first words promise he checks before he sends, buys or deletes anything not asked for', () => {
  assert.match(CHECKS_FIRST, /send, buy or delete anything you did not ask for/);
});

test('7.10: the window draws the chips as text, sends them through one listener and counts each ability used', () => {
  const read = (name) => fs.readFileSync(new URL(`../ui/${name}`, import.meta.url), 'utf8');
  const html = read('index.html');
  const examples = html.slice(html.indexOf('id="examples"'), html.indexOf('</div>', html.indexOf('id="examples"')));
  assert.doesNotMatch(examples, /data-ask/, 'no fixed chips left');
  assert.match(read('talk.js'), /\$\('examples'\)\.addEventListener\('click'/);
  assert.match(read('steps.js'), /countSkill\(skill\)/);
  assert.match(read('steps.js'), /showStarters\(connections, SKILLS\)/);
  assert.match(read('starters.js'), /'repeats'/);
  assert.doesNotMatch(read('starters.js') + read('lib/starters.js'), /\bNod\b/);
});
