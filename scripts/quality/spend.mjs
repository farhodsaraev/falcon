// Adapted from Nod evals/src/spend.ts (Apache-2.0); changed: prices come from Falcon's priceFor() and costs from
// costOf() in src/app/repair.js; the worst case of one request is counted from a fixed context and output size per
// model call instead of the request body; the budget is checked before each request (it must fit the worst case,
// not just be unspent); usage comes from the chat-completions reply, and a reply without usage counts its worst
// case, marked 'estimated'; every kind of call (canary, case, judge, simulated user) shares one budget.
import { costOf, priceFor } from '../../src/app/repair.js';

const SCALE = 1_000_000;
export const validCost = (usd) => typeof usd === 'number' && Number.isFinite(usd) && usd >= 0;
/** Whole millionths of a dollar, rounded up, so sums of small costs do not drift. */
export const units = (usd) => Math.ceil(usd * SCALE);
export const dollarsOf = (u) => u / SCALE;
/** Dollars for people: rounded up to the cent. */
export const money = (usd) => `$${(Math.ceil(Math.round(usd * SCALE) / 10000) / 100).toFixed(2)}`;

// One model call is counted as at most this much text read and written. Falcon's engine sends his rules, skills
// and the conversation with each call, so the context is large; cached reading is counted at the full price.
export const CALL_CONTEXT_TOKENS = 40000;
export const CALL_OUTPUT_TOKENS = 4000;

const validPrice = (price) => Boolean(price) && [price.input, price.output, price.cacheRead, price.cacheWrite].every(validCost);

/** The most one request of `calls` model calls can cost, in US dollars, with 10% more; null with no valid price. */
export function worstCaseUsd(price, { calls = 1, contextTokens = CALL_CONTEXT_TOKENS, outputTokens = CALL_OUTPUT_TOKENS } = {}) {
  if (!validPrice(price)) return null;
  const inputRate = Math.max(price.input, price.cacheRead, price.cacheWrite);
  return calls * (contextTokens * inputRate + outputTokens * price.output) * 1.1;
}

/** The token use in a chat-completions reply, as costOf() takes it, or null when the reply has none. */
export function usageFromReply(body) {
  const u = body?.usage;
  if (!u || typeof u !== 'object') return null;
  const prompt = Number(u.prompt_tokens ?? u.input_tokens);
  const output = Number(u.completion_tokens ?? u.output_tokens);
  if (!Number.isFinite(prompt) || !Number.isFinite(output)) return null;
  const cacheRead = Number(u.prompt_tokens_details?.cached_tokens ?? u.cache_read_input_tokens ?? 0) || 0;
  const cacheWrite = Number(u.prompt_tokens_details?.cache_write_tokens ?? u.cache_creation_input_tokens ?? 0) || 0;
  return { input: Math.max(0, prompt - cacheRead - cacheWrite), output, cacheRead, cacheWrite };
}

/**
 * What one reply cost: { usd, estimated, tokens }.
 * - usage in the reply and a known price: worked out with costOf() (or the service's own non-zero cost).
 * - usage but no known price: usd null, which stops the run (spending that cannot be counted).
 * - no usage: the worst case that was allowed for it, marked estimated.
 */
export function replyCost(body, price, worstUsd) {
  const use = usageFromReply(body);
  if (!use) return { usd: validCost(worstUsd) ? worstUsd : null, estimated: true, tokens: 0 };
  const tokens = use.input + use.output + use.cacheRead + use.cacheWrite;
  const reported = Number(body.usage.cost);
  if (Number.isFinite(reported) && reported > 0) return { usd: reported, estimated: false, tokens };
  const usd = validPrice(price) ? costOf(use, price) : null;
  return { usd: validCost(usd) ? usd : null, estimated: false, tokens };
}

/** The price of a model per token, from OpenRouter's published list; null when it is not known. */
export const loadPrice = (model, { price = priceFor } = {}) => price(model);

/** The spending of one run against its budget (in dollars), kept in whole micro-dollars. */
export function createSpend(budgetUsd) {
  const budgetUnits = units(budgetUsd);
  let spent = 0;
  let unpriced = false;
  let estimated = false;
  const byKind = {};
  const seen = [];   // real (reported, not guessed) costs of whole requests, in units
  return {
    /** Whether a request whose worst case is `worstUsd` may start: it must fit in the money left. */
    canStart(worstUsd) {
      return !unpriced && validCost(worstUsd) && spent + units(worstUsd) <= budgetUnits;
    },
    /** Counts one call: { kind: 'canary' | 'case' | 'judge' | 'user', usd, estimated }. */
    add({ kind = 'case', usd, estimated: guessed = false }) {
      if (!validCost(usd)) { unpriced = true; return; }
      spent += units(usd);
      byKind[kind] = (byKind[kind] || 0) + units(usd);
      if (guessed) estimated = true;
      else if (kind === 'case' || kind === 'canary') seen.push(units(usd));
    },
    /**
     * The worst case to plan the next request with: after one real cost, five times it; after two or more, three
     * times the dearest of them; never more than the theoretical worst case. The budget stays a hard cap.
     */
    learnedWorst(theoreticalUsd) {
      if (!seen.length || !validCost(theoreticalUsd)) return theoreticalUsd;
      // One real cost seen: five times it; two or more: three times the dearest.
      return Math.min(theoreticalUsd, dollarsOf(Math.max(...seen) * (seen.length === 1 ? 5 : 3)));
    },
    spentUsd: () => dollarsOf(spent),
    leftUsd: () => dollarsOf(Math.max(0, budgetUnits - spent)),
    budgetUsd: () => dollarsOf(budgetUnits),
    unpriced: () => unpriced,
    estimated: () => estimated,
    byKind: () => Object.fromEntries(Object.entries(byKind).map(([k, u]) => [k, dollarsOf(u)])),
  };
}

/** The plan shown before a run: how many requests, and the most they can cost together (no retries). */
export function planRun(requests, price) {
  let total = 0;
  for (const r of requests) {
    const worst = worstCaseUsd(price, { calls: r.calls });
    if (worst === null) return null;
    total += units(worst);
  }
  const worstUsd = dollarsOf(total);
  return { requests: requests.length, worstUsd, text: `about ${requests.length} requests, at most ${money(worstUsd)}` };
}
