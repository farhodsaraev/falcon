// Adapted from Nod src/server/redaction.ts, src/server/redaction-spans.ts and src/shared/environment-secrets.mjs (Apache-2.0); changed: types removed, no imports and no Buffer (so the same file runs inside the engine add-on), "[hidden]" in place of "[redacted]", spans carry a kind, privateRoute and the payload size cut dropped, Telegram bot tokens, sk-or-v1 keys, Windows home folder, e-mail, IP addresses, Luhn-checked card numbers, sign-in code/state values and hidden format characters added, known secrets matched in their JSON, URL and form encodings (after credentialVariants() in src/server/discovered-connections.ts), redactUrl() after redactBrowserUrl() in src/providers/agent-browser/index.ts, errorDetails() after the cause walk in desktop/main/lifecycle.mjs, a report mode, and every function returns "[hidden]" instead of throwing.

const HIDDEN = '[hidden]';
const SPAN_LIMIT = 4096;
const MATCH_LIMIT = 8192;
const MIN_SECRET = 8;

// ---- Field names that hold secrets (Nod's tuned list, plus codeverifier) ----
const secretNames =
  'password|passwd|pwd|passphrase|secret|clientsecret|authorization|proxyauthorization|cookie|setcookie|apikey|xapikey|xauthtoken|xcsrftoken|csrftoken|sessiontoken|accesskey|privatekey|signingkey|masterkey|vaultkey|token|accesstoken|refreshtoken|idtoken|bottoken|credential|credentials|otp|otpcode|verificationcode|totp|totpsecret|cvv|cvc|pan|cardnumber|codeverifier';
const secretKey = new RegExp(`^(?:${secretNames})$`, 'i');
const secretSuffix = new RegExp(
  `(?:${secretNames
    .split('|')
    .map((name) => `${name.length < 5 ? '(?:^|_)' : ''}${name.split('').join('_*')}`)
    .join('|')})$`,
  'i',
);
const fieldCharacters = String.raw`[\p{L}\p{N}_.$-]`;
const fieldIdentifier = new RegExp(`^${fieldCharacters}+$`, 'u');
const assignmentPrefix = new RegExp(
  String.raw`((["']?)(?<!${fieldCharacters})(${fieldCharacters}+)\2\s*[:=]\s*)`,
  'gu',
);
const assignmentValue = /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|[^\s,;}&]+/y;

// ---- Nod's text patterns ----
const privateKeyStart = '-----BEGIN [^-]*PRIVATE KEY-----';
const bearerToken = /\bBearer\s+[A-Za-z0-9+/_.=:~-]+/gi;
const basicToken = /\bBasic\s+([A-Za-z0-9+/_.=:-]+)/gi;
const privateHeader =
  /\b(?:authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token)\s*:\s*[^\r\n]+/gi;
const privateQuery =
  /([?&#](?:access_token|refresh_token|id_token|token|code|code_verifier|state|key|api_key|apikey|secret|password|session|session_id|sessionid|signature|sig|x-amz-signature|x-amz-credential|x-amz-security-token|x-goog-signature|x-goog-credential)=)[^\s&"'<>]*/gi;
const privateUserInfo = /(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi;
const base64Data = /\bdata:[^,\s]+;base64,[A-Za-z0-9+/=]+/g;

const tokenShapes =
  String.raw`\b(?:sk-or-v1-[A-Za-z0-9]{20,}|sk-(?:proj-|ant-)?[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{12,}|(?:AKIA|ASIA)[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|glpat-[A-Za-z0-9_-]{20,}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b` +
  String.raw`|(?<!\d)\d{6,12}:AA[A-Za-z0-9_-]{30,40}(?![A-Za-z0-9_-])` +
  `|${privateKeyStart}`;

// ---- Falcon's additions ----
const homeSep = String.raw`(?:\\\\|\\|/)`;
const homeName = String.raw`[^\\/"'\s<>:*?|]+`;
const homeFolder = new RegExp(
  String.raw`(?:\b[A-Za-z]:${homeSep}|(?<![\w.])/[A-Za-z]/)Users${homeSep}${homeName}(?:(?: ${homeName}){1,2}(?=[\\/]))?`,
  'gi',
);
const email = /(?<![\w.%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,24}\b/g;
const octet = String.raw`(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)`;
const ipv4 = new RegExp(String.raw`(?<![\w.])(?:${octet}\.){3}${octet}(?![\w]|\.\d)`, 'g');
const ipv6 =
  /(?<![\w:])(?:(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,6}:(?:[0-9a-fA-F]{1,4}(?::[0-9a-fA-F]{1,4}){0,5})?)(?![\w:])/g;
const cardNumber = /(?<![\w-])[2-6]\d(?:[ -]?\d){11,17}(?![\w-])/g;
const signInLine =
  /oauth|authori[sz]e|callback|redirect_uri|code_verifier|code_challenge|pkce|sign[\s_-]?in|log[\s_-]?in|token endpoint/i;
const signInValue = /(?<![\w-])(?:code|code_verifier|state)(\s*["']?\s*[:=]\s*["']?)([^\s&"',;}<>]+)/gi;
const keepCode = /^(?:[A-Z][A-Z0-9_]{2,}|\d{3})$/;
const formatChar =
  /(?!‍)\p{Cf}|(?<!\p{Extended_Pictographic}[\u{FE0F}\u{1F3FB}-\u{1F3FF}]?)‍/gu;

// ---- Spans (from redaction-spans.ts) ----
function addSpan(spans, start, end, kind) {
  if (end <= start) return;
  if (spans.length >= SPAN_LIMIT) throw new Error('Redaction span limit exceeded.');
  spans.push({ start, end, kind });
}

function eachMatch(input, pattern, visit, overlapping = false) {
  const expression = new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, '') + 'g');
  let count = 0;
  for (let match = expression.exec(input); match; match = expression.exec(input)) {
    if (++count > MATCH_LIMIT) throw new Error('Redaction match limit exceeded.');
    visit(match);
    if (overlapping || !match[0].length)
      expression.lastIndex =
        match.index + (expression.unicode && (input.codePointAt(match.index) ?? 0) > 0xffff ? 2 : 1);
  }
}

const rank = (kind) => (kind === 'format' ? 0 : kind === 'home' ? 1 : 2);

function mergeSpans(spans) {
  const merged = [];
  for (const span of [...spans].sort((a, b) => a.start - b.start || b.end - a.end)) {
    const previous = merged[merged.length - 1];
    if (!previous || span.start >= previous.end) merged.push({ ...span });
    else {
      previous.end = Math.max(previous.end, span.end);
      if (rank(span.kind) > rank(previous.kind)) previous.kind = span.kind;
    }
  }
  return merged;
}

function renderSpan(input, span) {
  if (span.kind === 'home') return '~';
  if (span.kind === 'format')
    return [...input.slice(span.start, span.end)]
      .map((c) => `\\u{${c.codePointAt(0).toString(16).toUpperCase()}}`)
      .join('');
  return HIDDEN;
}

function renderSpans(input, spans) {
  let result = '';
  let offset = 0;
  for (const span of spans) {
    result += input.slice(offset, span.start) + renderSpan(input, span);
    offset = span.end;
  }
  return result + input.slice(offset);
}

// ---- Rules ----
function secretField(key) {
  if (typeof key !== 'string') return false;
  if (secretKey.test(key.replace(/[^a-z0-9]/gi, ''))) return true;
  return (
    fieldIdentifier.test(key) &&
    secretSuffix.test(
      key
        .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1_$2')
        .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1_$2')
        .replace(/[^a-z0-9]/gi, '_'),
    )
  );
}

function validBasic(token) {
  try {
    const decoded = atob(token);
    const encoded = btoa(decoded);
    return decoded.includes(':') && (token === encoded || token === encoded.replace(/=+$/u, ''));
  } catch {
    return false;
  }
}

function luhn(digits) {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

function assignmentSpans(input, spans) {
  const prefix = new RegExp(assignmentPrefix);
  const value = new RegExp(assignmentValue);
  let count = 0;
  for (let match = prefix.exec(input); match; match = prefix.exec(input)) {
    if (++count > MATCH_LIMIT) throw new Error('Redaction match limit exceeded.');
    if (!secretField(match[3])) continue;
    value.lastIndex = prefix.lastIndex;
    const found = value.exec(input);
    if (!found) continue;
    addSpan(spans, found.index, value.lastIndex, 'field');
    prefix.lastIndex = value.lastIndex;
  }
}

function signInSpans(input, spans) {
  let lineStart = 0;
  for (const line of input.split('\n')) {
    if (signInLine.test(line))
      eachMatch(line, signInValue, (match) => {
        if (keepCode.test(match[2])) return;
        const start = lineStart + match.index + match[0].length - match[2].length;
        addSpan(spans, start, start + match[2].length, 'sign-in');
      });
    lineStart += line.length + 1;
  }
}

// Known secrets: the value and its JSON, URL and form encodings (credentialVariants()).
function secretVariants(secret) {
  const variants = new Set();
  if (typeof secret !== 'string') return variants;
  for (const value of new Set([secret, secret.trim()])) {
    if (value.length < MIN_SECRET) continue;
    variants.add(value);
    variants.add(JSON.stringify(value).slice(1, -1));
    try {
      variants.add(encodeURIComponent(value));
      variants.add(encodeURIComponent(value).replace(/%20/g, '+'));
      variants.add(encodeURI(value));
    } catch {}
    try {
      variants.add(new URLSearchParams({ v: value }).toString().slice(2));
    } catch {}
  }
  return variants;
}

function compileKnown(secrets) {
  const all = new Set();
  for (const secret of Array.isArray(secrets) ? secrets : [])
    for (const variant of secretVariants(secret)) all.add(variant);
  if (!all.size) return null;
  const parts = [...all]
    .sort((a, b) => b.length - a.length)
    .map((value) =>
      value
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/%[0-9A-F]{2}/g, (code) => code.replace(/[A-F]/g, (l) => `[${l}${l.toLowerCase()}]`)),
    );
  return new RegExp(parts.join('|'), 'g');
}

function computeSpans(input, known) {
  const spans = [];
  const whole = (pattern, kind = 'secret', overlapping = true) =>
    eachMatch(input, pattern, (m) => addSpan(spans, m.index, m.index + m[0].length, kind), overlapping);
  const suffix = (pattern, trailing = 0) =>
    eachMatch(
      input,
      pattern,
      (m) => addSpan(spans, m.index + m[1].length, m.index + m[0].length - trailing, 'secret'),
      true,
    );
  let keyEnd = 0;
  eachMatch(input, new RegExp(privateKeyStart, 'g'), (match) => {
    if (match.index < keyEnd) return;
    const bodyStart = match.index + match[0].length;
    const endMarker = match[0].replace('-----BEGIN ', '-----END ');
    const end = input.indexOf(endMarker, bodyStart);
    const nested = input.indexOf('-----BEGIN ', bodyStart);
    keyEnd = end >= 0 && (nested < 0 || nested > end) ? end + endMarker.length : input.length;
    addSpan(spans, match.index, keyEnd, 'secret');
  });
  whole(bearerToken);
  eachMatch(
    input,
    basicToken,
    (m) => {
      if (validBasic(m[1])) addSpan(spans, m.index, m.index + m[0].length, 'secret');
    },
    true,
  );
  whole(privateHeader);
  whole(new RegExp(tokenShapes, 'g'));
  suffix(privateQuery);
  suffix(privateUserInfo, 1);
  assignmentSpans(input, spans);
  signInSpans(input, spans);
  whole(base64Data, 'binary');
  if (known) whole(known, 'known');
  whole(homeFolder, 'home', false);
  whole(email, 'email', false);
  eachMatch(input, ipv4, (m) => {
    if (/^(?:127\.|0\.0\.0\.0$)/.test(m[0])) return;
    addSpan(spans, m.index, m.index + m[0].length, 'ip');
  });
  whole(ipv6, 'ip', false);
  eachMatch(input, cardNumber, (m) => {
    const digits = m[0].replace(/\D/g, '');
    if (digits.length >= 13 && digits.length <= 19 && luhn(digits))
      addSpan(spans, m.index, m.index + m[0].length, 'card');
  });
  whole(formatChar, 'format', false);
  return mergeSpans(spans);
}

function asText(value) {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint')
    return String(value);
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  const json = JSON.stringify(value);
  return typeof json === 'string' ? json : String(value);
}

function reportTrim(text) {
  return text
    .replace(/"[^"\n]{60,}"/g, '"[text removed]"')
    .split('\n')
    .map((line) => {
      if (line.length <= 300) return line;
      let cut = line.lastIndexOf(' ', 100);
      if (cut < 40) cut = 100;
      return `${line.slice(0, cut)} [long text removed]`;
    })
    .join('\n');
}

function redactWith(value, known, mode) {
  try {
    const input = asText(value);
    const out = renderSpans(input, computeSpans(input, known));
    return mode === 'report' ? reportTrim(out) : out;
  } catch {
    return HIDDEN;
  }
}

// ---- Public API ----
export function secretTextSpans(text, { knownSecrets = [] } = {}) {
  let input = '';
  try {
    input = asText(text);
    return computeSpans(input, compileKnown(knownSecrets));
  } catch {
    return [{ start: 0, end: typeof input === 'string' ? input.length : 0, kind: 'error' }];
  }
}

export function redactText(text, { knownSecrets = [], mode = 'normal' } = {}) {
  try {
    return redactWith(text, compileKnown(knownSecrets), mode);
  } catch {
    return HIDDEN;
  }
}

export function createRedactor({ knownSecrets = [] } = {}) {
  const secrets = Array.isArray(knownSecrets) ? [...knownSecrets] : [];
  let known;
  let compiled = false;
  const pattern = () => {
    if (!compiled) {
      known = compileKnown(secrets);
      compiled = true;
    }
    return known;
  };
  const text = (value, { mode = 'normal' } = {}) => {
    try {
      return redactWith(value, pattern(), mode);
    } catch {
      return HIDDEN;
    }
  };
  const deep = (value) => {
    try {
      const seen = new WeakSet();
      const visit = (item, depth) => {
        if (depth > 64) return '[truncated]';
        if (typeof item === 'string') {
          const trimmed = item.trim();
          if ((trimmed.startsWith('{') || trimmed.startsWith('[')) && trimmed.length < 1_000_000) {
            let parsed;
            let ok = false;
            try {
              parsed = JSON.parse(trimmed);
              ok = parsed !== null && typeof parsed === 'object';
            } catch {}
            if (ok) return JSON.stringify(visit(parsed, depth + 1));
          }
          return text(item);
        }
        if (item === null || item === undefined || typeof item === 'boolean') return item;
        if (typeof item === 'number') return item;
        if (typeof item === 'bigint') return text(String(item));
        if (typeof item !== 'object') return undefined;
        if (seen.has(item)) return '[circular]';
        seen.add(item);
        if (item instanceof Error) return errorDetails(item, { knownSecrets: secrets });
        if (ArrayBuffer.isView(item) || item instanceof ArrayBuffer) return '[binary omitted]';
        if (item instanceof Date) return Number.isFinite(item.getTime()) ? item.toISOString() : null;
        if (Array.isArray(item)) {
          if (item.length > 1 && typeof item[0] === 'string' && secretField(item[0]))
            return [text(item[0]), HIDDEN, ...item.slice(2).map(() => HIDDEN)];
          return item.map((entry) => visit(entry, depth + 1));
        }
        const result = {};
        const namedSecret = typeof item.name === 'string' && secretField(item.name);
        for (const [key, entry] of Object.entries(item)) {
          const safe =
            (secretField(key) || (namedSecret && key === 'value')) &&
            entry !== null &&
            entry !== undefined &&
            entry !== ''
              ? HIDDEN
              : visit(entry, depth + 1);
          Object.defineProperty(result, text(key), {
            value: safe,
            enumerable: true,
            writable: true,
            configurable: true,
          });
        }
        return result;
      };
      return visit(value, 0);
    } catch {
      return HIDDEN;
    }
  };
  const add = (secret) => {
    try {
      if (typeof secret === 'string' && secret.trim().length >= MIN_SECRET && !secrets.includes(secret)) {
        secrets.push(secret);
        compiled = false;
      }
    } catch {}
  };
  return { text, deep, add };
}

export function errorDetails(err, opts = {}) {
  try {
    const parts = [];
    const seen = new Set();
    let current = err;
    for (let link = 0; link <= 3 && current !== undefined && current !== null; link++) {
      if (typeof current === 'object' || typeof current === 'function') {
        if (seen.has(current)) break;
        seen.add(current);
      }
      parts.push(describe(current));
      current = typeof current === 'object' ? current.cause : undefined;
    }
    const line = parts.filter(Boolean).join(' <- caused by: ').replace(/\s+/g, ' ').trim();
    return redactText(line.length > 2000 ? `${line.slice(0, 2000)} ...` : line, opts) || 'Unknown error';
  } catch {
    return HIDDEN;
  }
}

function describe(error) {
  if (typeof error !== 'object' && typeof error !== 'function') return String(error).slice(0, 500);
  const name = typeof error.name === 'string' && error.name !== 'Error' ? `${error.name}: ` : '';
  let message = typeof error.message === 'string' ? error.message : '';
  if (!message && !name) message = asText(error);
  let text = `${name}${message}`.trim().slice(0, 500);
  if (error.code !== undefined && error.code !== null && !text.includes(String(error.code)))
    text += ` (code ${error.code})`;
  const status = error.status ?? error.statusCode;
  if (Number.isInteger(status) && !text.includes(String(status))) text += ` (HTTP ${status})`;
  if (Array.isArray(error.errors) && error.errors.length)
    text += ` [${error.errors
      .slice(0, 3)
      .map((inner) => (inner && typeof inner === 'object' ? inner.message || inner.code : String(inner)))
      .filter(Boolean)
      .join('; ')}]`;
  return text;
}

const sensitiveParam =
  /token|secret|passw|pwd|session|signature|apikey|credential|ticket|assertion|authorization|^(?:key|code|codeverifier|state|sig|otp|auth)$/i;
const sensitiveName = (name) => sensitiveParam.test(String(name).replace(/[-_]/g, ''));

export function redactUrl(url) {
  try {
    const raw = asText(url);
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      return redactText(raw);
    }
    parsed.username = '';
    parsed.password = '';
    const mark = '__falcon_hidden__';
    for (const name of [...parsed.searchParams.keys()])
      if (sensitiveName(name)) parsed.searchParams.set(name, mark);
    if (parsed.hash)
      parsed.hash = parsed.hash.slice(1).replace(/(^|[?&])([^=&?]+)=([^&]*)/g, (all, lead, name) => {
        let decoded = name;
        try {
          decoded = decodeURIComponent(name);
        } catch {
          return `${lead}${name}=${mark}`;
        }
        return sensitiveName(decoded) ? `${lead}${name}=${mark}` : all;
      });
    return redactText(parsed.href.split(mark).join(HIDDEN));
  } catch {
    return HIDDEN;
  }
}
