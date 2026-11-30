// Adapted from Nod evals/src/aggregate.ts (Apache-2.0); changed: plain JavaScript; only choose, passAtK, passPowK
// (here passHatK), wilson and a small summarise() over Falcon's attempt records; a run is contaminated when 30% or
// more of its attempts were the service's fault (blame 'service').
//
// Honest numbers for repeated quality runs. Pure functions: nothing is read, written or sent.
//   pass@1  the chance that one try passes (passed / completed tries)
//   pass@k  the chance that at least one of k tries passes
//   pass^k  the chance that all k tries pass ("passes every time")
//   Wilson  the margin of error around a pass rate (95% by default)
//
// summarise(results, { k }) takes attempt records ({ caseId, outcome: 'passed'|'failed'|'incomplete', blame }) and
// returns { cases: { [caseId]: Summary }, overall: Summary }, where
//   Summary = { attempts, completed, passed, incomplete, serviceBlamed, passRate, passEveryTime, passAtK,
//               wilson: { low, high } | null, contaminated }
// Incomplete tries are left out of the rates. passEveryTime is pass^k with k = the given k, or else the fewest
// completed tries of any case; overall it is the mean over cases. Rates are null when there is nothing to count.

export const CONTAMINATED_SHARE = 0.3;

function choose(n, k) {
  if (k < 0 || k > n) return 0;
  let value = 1;
  for (let i = 1; i <= k; i++) value = (value * (n - k + i)) / i;
  return value;
}

/** pass@1 from n completed tries with c passes; null with no tries. */
export const passAt1 = (n, c) => (n > 0 ? c / n : null);

/** pass@k, the unbiased estimator; null when there are fewer than k tries. */
export function passAtK(n, c, k) {
  if (n < k) return null;
  return 1 - choose(n - c, k) / choose(n, k);
}

/** pass^k: the chance that k tries drawn from these all pass; null when there are fewer than k tries. */
export function passHatK(n, c, k) {
  if (n < k) return null;
  return choose(c, k) / choose(n, k);
}

/** The Wilson score interval around successes / n: { low, high }, or null with n = 0. */
export function wilson(successes, n, z = 1.96) {
  if (!n) return null;
  const p = successes / n;
  const denominator = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denominator;
  const margin = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denominator;
  return { low: Math.max(0, center - margin), high: Math.min(1, center + margin) };
}

function tally(items, k) {
  const completed = items.filter((r) => r.outcome !== 'incomplete');
  const passed = completed.filter((r) => r.outcome === 'passed').length;
  const serviceBlamed = items.filter((r) => r.blame === 'service').length;
  return {
    attempts: items.length,
    completed: completed.length,
    passed,
    incomplete: items.length - completed.length,
    serviceBlamed,
    passRate: passAt1(completed.length, passed),
    passEveryTime: passHatK(completed.length, passed, k),
    passAtK: passAtK(completed.length, passed, k),
    wilson: wilson(passed, completed.length),
    contaminated: items.length > 0 && serviceBlamed / items.length >= CONTAMINATED_SHARE,
  };
}

/** Per case and overall numbers for a list of attempt records. */
export function summarise(results = [], { k } = {}) {
  const byCase = new Map();
  for (const r of results) {
    const id = String(r?.caseId ?? r?.name ?? '');
    if (!byCase.has(id)) byCase.set(id, []);
    byCase.get(id).push(r);
  }
  const fewest = Math.min(...[...byCase.values()].map((items) => items.filter((r) => r.outcome !== 'incomplete').length));
  const kk = Number.isInteger(k) && k > 0 ? k : Math.max(1, Number.isFinite(fewest) ? fewest : 1);
  const cases = {};
  for (const [id, items] of byCase) cases[id] = tally(items, kk);
  const overall = tally(results, kk);
  const every = Object.values(cases).map((c) => c.passEveryTime).filter((v) => v !== null);
  overall.passEveryTime = every.length ? every.reduce((a, b) => a + b, 0) / every.length : null;
  const atK = Object.values(cases).map((c) => c.passAtK).filter((v) => v !== null);
  overall.passAtK = atK.length ? atK.reduce((a, b) => a + b, 0) / atK.length : null;
  return { k: kk, cases, overall };
}
