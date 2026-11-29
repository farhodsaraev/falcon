// Speed marks: how quickly the window answers, measured by the window itself and kept on this PC only
// (the last 50 results). Nothing is sent anywhere. Settings > About shows them as one line.
export const SPEED_KEY = 'falcon-speed';
const KEEP = 50;

export function createSpeed({ prefs, clock = () => globalThis.performance?.now?.() ?? Date.now(), mark = (name) => { try { globalThis.performance?.mark?.(name); } catch { /* no marks */ } } } = {}) {
  let run = null;
  let longTasks = 0;
  let longest = 0;
  const load = () => { const list = prefs?.getJSON(SPEED_KEY, []); return Array.isArray(list) ? list : []; };
  const keep = (result) => { const list = [...load(), result].slice(-KEEP); prefs?.setJSON(SPEED_KEY, list); return list; };
  return {
    // The owner pressed Send (or spoke): the clock starts.
    begin() { mark('falcon-submit'); run = { started: clock(), longTasks, longest: 0 }; },
    // First step, first answer text, reveal done: each counted once per request.
    point(name) {
      if (!run || run[name] !== undefined) return;
      mark(`falcon-${name}`);
      run[name] = Math.round(clock() - run.started);
    },
    end(extra = {}) {
      if (!run) return null;
      const result = { at: Date.now(), kind: 'answer', ...extra };
      for (const name of ['step', 'text', 'shown']) if (run[name] !== undefined) result[name] = run[name];
      result.longTasks = longTasks - run.longTasks;
      if (run.longest) result.longest = Math.round(run.longest);
      run = null;
      keep(result);
      return result;
    },
    // The main screen is on show: how long since the window began to load.
    ready() { mark('falcon-main-ready'); keep({ at: Date.now(), kind: 'ready', ms: Math.round(clock()) }); },
    // Script runs that block the window for more than 50 ms.
    longTask(ms) { longTasks += 1; longest = Math.max(longest, ms); if (run) run.longest = Math.max(run.longest || 0, ms); },
    observe(Observer = globalThis.PerformanceObserver) {
      try {
        const watcher = new Observer((list) => { for (const entry of list.getEntries()) this.longTask(entry.duration); });
        watcher.observe({ type: 'longtask', buffered: true });
        return watcher;
      } catch { return null; /* this browser does not report long tasks */ }
    },
    results: load,
    line: () => speedLine(load()),
  };
}

const median = (values) => {
  const sorted = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const secs = (ms) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

// One plain line from the kept results, typical (median) values.
export function speedLine(results) {
  const answers = results.filter((r) => r && r.kind === 'answer');
  const ready = results.filter((r) => r && r.kind === 'ready');
  if (!answers.length && !ready.length) return 'No speed measurements yet.';
  const parts = [];
  if (answers.length) {
    const step = median(answers.map((r) => r.step));
    const text = median(answers.map((r) => r.text));
    const shown = median(answers.map((r) => r.shown));
    const timings = [step !== null && `first step ${secs(step)}`, text !== null && `first words ${secs(text)}`, shown !== null && `shown in full ${secs(shown)}`].filter(Boolean);
    parts.push(`Last ${answers.length} ${answers.length === 1 ? 'answer' : 'answers'}${timings.length ? `: ${timings.join(', ')}` : ''}`);
    const slow = answers.reduce((sum, r) => sum + (r.longTasks || 0), 0);
    parts.push(slow ? `${slow} slow ${slow === 1 ? 'moment' : 'moments'} in the window` : 'no slow moments in the window');
  }
  const opened = median(ready.map((r) => r.ms));
  if (opened !== null) parts.push(`main screen ready in ${secs(opened)}`);
  return `${parts.join('; ')}.`;
}
