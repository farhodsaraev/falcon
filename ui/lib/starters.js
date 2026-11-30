// Starter suggestions under an empty chat (plan item 7.10): three from the help the owner asked for in his
// Introduction, the rest from his abilities' own examples, the ones not used yet first. No AI call: the
// mapping and the wording are Falcon's own. Pure functions, so they are checked without a window.

// Each Introduction job: one thing to do now and one that repeats. `needs` is what this PC must have
// first ('chrome': his own Chrome connected; 'telegram': Telegram linked); `tab` opens that Settings tab.
export const STARTERS = {
  mail: {
    now: { label: 'Emails that need an answer', ask: 'Look at my email in Chrome and tell me which messages need an answer today.', needs: 'chrome' },
    repeat: { label: 'Clear my inbox on Fridays', ask: 'Every Friday at 4 pm, remind me to clear my inbox.' },
  },
  documents: {
    now: { label: 'A plan for this week', ask: 'Make a Word document called "Plan for this week" with a heading for each weekday.' },
    repeat: { label: 'Weekly plan on Mondays', ask: 'Every Monday at 9 am, remind me to write my plan for the week.' },
  },
  files: {
    now: { label: 'My most recent files', ask: 'Which files did I change most recently? List the five newest.' },
    repeat: { label: 'Tidy Downloads on Fridays', ask: 'Every Friday at 5 pm, remind me to tidy my Downloads folder.' },
  },
  research: {
    now: { label: 'Compare three laptops', ask: 'Search the web and compare the three best-rated budget laptops this month, in five lines with the sources.' },
    repeat: { label: 'News of the week', ask: 'Every Monday at 9 am, give me the five biggest news stories of the past week, with links.' },
  },
  routines: {
    now: { label: 'Remind me in an hour', ask: 'Remind me in one hour to take a break.' },
    repeat: { label: 'Morning briefing', tab: 'briefing' },
  },
  browser: {
    now: { label: 'Find a video', ask: 'Find a short video on YouTube about making good coffee and open it.' },
    repeat: { label: 'Dollar rate each morning', ask: 'Every day at 10 am, check the official dollar rate and tell me if it changed.' },
  },
  telegram: {
    now: { label: 'Send a file to my phone', ask: 'Send me my most recent document on Telegram.', needs: 'telegram' },
    repeat: { label: 'Evening summary on Telegram', ask: 'Every weekday at 6 pm, send me on Telegram a short list of what you did for me today.', needs: 'telegram' },
  },
};
// Abilities whose own example a new PC may not manage: it costs money, runs long, or needs a file he may lack.
const NOT_STARTERS = new Set(['pictures', 'scout', 'learned', 'slides']);
const SKILL_NEEDS = { mail: 'chrome', telegram: 'telegram' };
export const USES_KEY = 'falcon-skill-uses';
// Part of his first words after the Introduction (setup.js): what he will never do unasked.
export const CHECKS_FIRST = 'Before I send, buy or delete anything you did not ask for, I shall check with you first.';

/** The day as a number (20261130), so the order changes once a day, not at every look. */
export const dayNumber = (date = new Date()) => date.getFullYear() * 10000 + (date.getMonth() + 1) * 100 + date.getDate();

/** The same order all day, a different one the next day. */
export function shuffled(list, seed) {
  const out = [...list];
  let s = seed >>> 0;
  const next = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

/**
 * The chips to show, at most `count`: { label, ask } sends a request, { label, tab } opens a Settings tab;
 * `repeats` marks a task that repeats, `setup` the one chip that offers a connection step instead.
 * jobs: the Introduction's job ids. skills: [id, name, example] from the wide view. counts: uses per
 * skill. can: { chrome, telegram } this PC has now. day: dayNumber().
 */
export function pickStarters({ jobs = [], skills = [], counts = {}, can = {}, day = 0, count = 5 } = {}) {
  const chips = [];
  let setupShown = false;
  const seen = new Set();
  const add = (entry, repeats = false, limit = count) => {
    if (!entry || chips.length >= limit) return;
    const key = entry.ask || `tab:${entry.tab}`;
    if (seen.has(key)) return;
    let chip = entry.tab ? { label: entry.label, tab: entry.tab } : { label: entry.label, ask: entry.ask };
    if (entry.needs && !can[entry.needs]) {
      if (setupShown) return;          // at most one "(set up first)" chip
      setupShown = true;
      chip = { label: `${entry.label} (set up first)`, tab: 'connections', setup: true };
    }
    seen.add(key);
    chips.push(repeats ? { ...chip, repeats: true } : chip);
  };
  const mine = shuffled([...new Set(Array.isArray(jobs) ? jobs : [])].filter((id) => Object.hasOwn(STARTERS, id)), day);
  // Two things to do now and one that repeats, then the rest.
  const order = [...mine.slice(0, 2).map((id) => [STARTERS[id].now]), ...mine.slice(0, 1).map((id) => [STARTERS[id].repeat, true]),
    ...mine.slice(2).map((id) => [STARTERS[id].now]), ...mine.slice(1).map((id) => [STARTERS[id].repeat, true])];
  for (const [entry, repeats] of order) add(entry, repeats, Math.min(3, count));
  // The others from his abilities' own examples: not used yet first, in today's order.
  const others = shuffled(skills.filter(([id, , example]) => example && !NOT_STARTERS.has(id)), day + 1)
    .sort((a, b) => Number((counts?.[a[0]] || 0) > 0) - Number((counts?.[b[0]] || 0) > 0));
  for (const [id, , example] of others) {
    const own = { briefing: STARTERS.routines.repeat, telegram: STARTERS.telegram.now }[id];
    add(own || { label: example.replace(/\.$/, ''), ask: example, needs: SKILL_NEEDS[id] }, id === 'briefing');
  }
  // The one that needs setting up first goes last: what works now is what he sees first.
  return [...chips.filter((c) => !c.setup), ...chips.filter((c) => c.setup)];
}
