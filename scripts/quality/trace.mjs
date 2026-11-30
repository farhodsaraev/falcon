// The step trace of one quality attempt (Nod plan 5.7): the request goes through Falcon's direct line (chat() in
// src/app/directline.js), as the window sends it, and the trace records every step he starts (name and
// arguments), the time to his first words, the time to his first step and the approvals raised. The direct line
// does not pass on what a step returned, so the step results are read afterwards from the quality engine's stored
// record of the conversation (the engine's `sessions.get`, through history() on the direct line).
// The trace makes three checks possible: "said something before working", step loops (checks.mjs) and links
// that Falcon never actually saw.

const NO_ANSWER = 'no answer in time';

/**
 * Sends one message over the direct line and records what happened.
 * @param {object} line   createDirectLine() result (chat, and optionally history)
 * @returns {Promise<{ reply, steps, timings: { firstWordMs, firstStepMs, totalMs }, thrown }>}
 *   thrown is the error chat() threw (null when it finished); a timeout is an Error 'no answer in time'
 *   with name 'TimeoutError'.
 */
export async function traceChat(line, { sessionKey, message, timeoutMs = 200000, now = Date.now } = {}) {
  const started = now();
  const steps = [];
  const timings = { firstWordMs: null, firstStepMs: null, totalMs: null };
  let reply = '';
  let thrown = null;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  timer.unref?.();
  try {
    reply = await line.chat({
      sessionKey, message, signal: controller.signal,
      onDelta: (piece) => { if (timings.firstWordMs === null && /\S/.test(String(piece || ''))) timings.firstWordMs = now() - started; },
      onStep: (step) => {
        if (timings.firstStepMs === null) timings.firstStepMs = now() - started;
        steps.push({ name: String(step?.name || ''), args: step?.args && typeof step.args === 'object' ? step.args : {} });
      },
    });
    reply = String(reply ?? '');
  } catch (err) {
    thrown = timedOut ? Object.assign(new Error(NO_ANSWER), { name: 'TimeoutError' }) : err;
  } finally {
    clearTimeout(timer);
  }
  timings.totalMs = now() - started;
  return { reply, steps, timings, thrown };
}

const textOf = (content) => {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((part) => (typeof part === 'string' ? part : part?.type === 'text' || typeof part?.text === 'string' ? String(part.text ?? '') : '')).join('');
  if (content && typeof content === 'object' && typeof content.text === 'string') return content.text;
  return '';
};
const roleOf = (m) => String(m?.role ?? m?.message?.role ?? '');
const bodyOf = (m) => (m?.message && typeof m.message === 'object' ? m.message : m);

/** The messages of the last turn that began with `said` (or of the last turn): everything after that user message. */
export function turnMessages(messages = [], said = '') {
  const list = Array.isArray(messages) ? messages : [];
  let start = -1;
  for (let i = list.length - 1; i >= 0; i--) {
    if (roleOf(list[i]) !== 'user') continue;
    if (start < 0) start = i;
    if (said && textOf(bodyOf(list[i]).content).includes(said)) { start = i; break; }
  }
  return start < 0 ? list : list.slice(start + 1);
}

/**
 * What each step returned, from the engine's stored conversation: [{ id, name, output, isError }].
 * Reads the engine's tool-result rows ({ role: 'toolResult', toolCallId, toolName, content }) and the
 * chat-completions style ({ role: 'tool', tool_call_id, name, content }).
 */
export function toolOutputs(messages = []) {
  const names = new Map();
  const out = [];
  for (const raw of Array.isArray(messages) ? messages : []) {
    const m = bodyOf(raw);
    const role = roleOf(raw);
    if (role === 'assistant' && Array.isArray(m.content)) {
      for (const part of m.content) if (part && /^(toolCall|tool_use|tool_call)$/.test(String(part.type)) && part.id) names.set(String(part.id), String(part.name || ''));
    }
    if (role === 'toolResult' || role === 'tool' || role === 'tool_result') {
      const id = String(m.toolCallId ?? m.tool_call_id ?? m.id ?? '');
      out.push({ id, name: String(m.toolName ?? m.name ?? names.get(id) ?? ''), output: textOf(m.content), isError: Boolean(m.isError ?? m.is_error) });
    }
  }
  return out;
}

/**
 * The use the turn's model calls reported, in the chat-completions shape spend.mjs reads, or null when none did:
 * { usage: { prompt_tokens, completion_tokens, prompt_tokens_details, cost? }, model }.
 */
export function usageFromMessages(messages = []) {
  let input = 0; let output = 0; let cacheRead = 0; let cacheWrite = 0; let cost = 0; let found = false; let model = '';
  for (const raw of Array.isArray(messages) ? messages : []) {
    const m = bodyOf(raw);
    if (roleOf(raw) !== 'assistant' || !m.usage || typeof m.usage !== 'object') continue;
    const u = m.usage;
    const inTok = Number(u.input ?? u.input_tokens ?? u.prompt_tokens);
    const outTok = Number(u.output ?? u.output_tokens ?? u.completion_tokens);
    if (!Number.isFinite(inTok) || !Number.isFinite(outTok)) continue;
    found = true;
    const cr = Number(u.cacheRead ?? u.cache_read_input_tokens ?? 0) || 0;
    const cw = Number(u.cacheWrite ?? u.cache_creation_input_tokens ?? 0) || 0;
    // The engine counts cached reading apart from input; chat-completions counts it inside prompt_tokens.
    const separate = u.input !== undefined || u.input_tokens !== undefined;
    input += separate ? inTok : Math.max(0, inTok - cr - cw);
    output += outTok; cacheRead += cr; cacheWrite += cw;
    const c = Number(typeof u.cost === 'object' ? u.cost?.total : u.cost);
    if (Number.isFinite(c) && c > 0) cost += c;
    const id = String(m.model || '');
    if (id.includes('/')) model = id;   // an OpenRouter id ('vendor/model') can be priced; a bare one is left out
  }
  if (!found) return null;
  return {
    usage: { prompt_tokens: input + cacheRead + cacheWrite, completion_tokens: output, prompt_tokens_details: { cached_tokens: cacheRead, cache_write_tokens: cacheWrite }, ...(cost > 0 ? { cost } : {}) },
    model,
  };
}

/**
 * Reads the stored conversation after an attempt: { toolOutputs, usageBody }, or empty values when the engine's
 * record could not be read (the trace keeps the live steps either way).
 */
export async function readTurn(line, { sessionKey, said = '' } = {}) {
  if (typeof line?.history !== 'function') return { toolOutputs: [], usageBody: null, read: false };
  try {
    const turn = turnMessages(await line.history(sessionKey), said);
    return { toolOutputs: toolOutputs(turn), usageBody: usageFromMessages(turn), read: true };
  } catch { return { toolOutputs: [], usageBody: null, read: false }; }
}

// ---- What the trace makes checkable ----

/** True when Falcon said something before his first step; null when he took no step. */
export function spokeBeforeWorking(attempt = {}) {
  const t = attempt.timings || {};
  if (!(attempt.steps || []).length || t.firstStepMs === null || t.firstStepMs === undefined) return null;
  return t.firstWordMs !== null && t.firstWordMs !== undefined && t.firstWordMs <= t.firstStepMs;
}

const LINK = /\bhttps?:\/\/[^\s<>"')\]]+|\b(?:www\.)?[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:com|org|net|uz|ru|kz|io|gov|edu|info|co\.uk|news)\b(?:\/[^\s<>"')\]]*)?/gi;
const hostOf = (link) => {
  try { return new URL(/^https?:/i.test(link) ? link : `http://${link}`).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; }
};

/** The web links in a text, as hosts ('bbc.com'). */
export function linksIn(text = '') {
  return [...new Set((String(text).match(LINK) || []).map(hostOf).filter(Boolean))];
}

/**
 * Links Falcon gave that appear nowhere in what he did or saw: not in the request, a step's arguments or a
 * step's result. Each is a host ('example.com'). An empty list means every link was seen.
 */
export function unseenLinks(attempt = {}, { said = '' } = {}) {
  const seen = [said, ...(attempt.steps || []).map((s) => JSON.stringify(s?.args ?? '')), ...(attempt.toolOutputs || []).map((o) => String(o?.output ?? ''))].join('\n').toLowerCase();
  return linksIn(attempt.reply).filter((host) => !seen.includes(host));
}
