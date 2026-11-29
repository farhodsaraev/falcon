// Adapted from Nod src/server/personal-data.ts and src/server/redaction.ts (Apache-2.0); changed: types removed, no imports (so the same file runs in the engine add-on and the server), cardIssuer() gains Uzcard 8600, Humo 9860 and Mir 2200-2204, cardNumber()/iban() also scan a longer text, token shapes gain sk-or-v1 and Telegram bot tokens, and secretKind() names which secret a text holds.
// Shapes of secrets Falcon must never type for the owner: card numbers (issuer prefix and Luhn check),
// bank account numbers (IBAN, mod-97 check), keys and tokens, and secret values the caller already knows.
// Pure functions only. The gate (guard.js) uses them; index.js calls register(), which has nothing to do.

const ibanLengths = Object.fromEntries(
  'AD24 AE23 AL28 AT20 AZ28 BA20 BE16 BG22 BH22 BI27 BR29 BY28 CH21 CR22 CY28 CZ24 DE22 DJ27 DK18 DO28 EE20 EG29 ES24 FI18 FK18 FO18 FR27 GB22 GE22 GI23 GL18 GR27 GT28 HN28 HR21 HU28 IE22 IL23 IQ23 IS26 IT27 JO30 KW30 KZ20 LB28 LC32 LI21 LT20 LU20 LV21 LY25 MC27 MD24 ME22 MK19 MN20 MR27 MT31 MU30 NI28 NL18 NO15 OM23 PK24 PL28 PS29 PT25 QA29 RO24 RS22 RU33 SA24 SC31 SD18 SE24 SI19 SK24 SM27 SO23 ST25 SV28 TL23 TN24 TR26 UA29 VA22 VG24 XK20 YE30'
    .split(' ')
    .map((entry) => [entry.slice(0, 2), Number(entry.slice(2))]),
);

export function luhn(digits) {
  let sum = 0;
  for (let index = 0; index < digits.length; index++) {
    let digit = Number(digits[digits.length - 1 - index]);
    if (index % 2) digit = digit * 2 > 9 ? digit * 2 - 9 : digit * 2;
    sum += digit;
  }
  return sum % 10 === 0;
}

/** True when the digits start like a card of a known issuer (Visa, Mastercard, Amex, ..., Uzcard, Humo, Mir). */
export function cardIssuer(digits) {
  const two = Number(digits.slice(0, 2));
  const three = Number(digits.slice(0, 3));
  const four = Number(digits.slice(0, 4));
  return (
    digits[0] === '4' ||
    (two >= 51 && two <= 55) ||
    (four >= 2221 && four <= 2720) ||
    two === 34 ||
    two === 37 ||
    (three >= 300 && three <= 305) ||
    two === 36 ||
    two === 38 ||
    four === 6011 ||
    two === 65 ||
    (three >= 644 && three <= 649) ||
    (four >= 3528 && four <= 3589) ||
    two === 62 ||
    two === 50 ||
    (two >= 56 && two <= 69) ||
    // Falcon's additions: Uzcard, Humo and Mir.
    four === 8600 ||
    four === 9860 ||
    (four >= 2200 && four <= 2204)
  );
}

/** One candidate (spaces and dashes allowed): 13-19 digits, a known issuer and a valid Luhn digit. */
export function cardNumber(candidate) {
  if (typeof candidate !== 'string') return false;
  const digits = candidate.replace(/[\s-]/g, '');
  if (!/^\d{13,19}$/.test(digits)) return false;
  return cardIssuer(digits) && luhn(digits);
}

function mod97(value) {
  let remainder = 0;
  for (const char of value) {
    const code = char >= 'A' && char <= 'Z' ? String(char.charCodeAt(0) - 55) : char;
    for (const digit of code) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder;
}

/** One candidate: an IBAN of the right length for its country with a valid mod-97 check. */
export function iban(candidate) {
  if (typeof candidate !== 'string') return false;
  const compact = candidate.replace(/[ -]/g, '').toUpperCase();
  return (
    /^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(compact) &&
    ibanLengths[compact.slice(0, 2)] === compact.length &&
    mod97(compact.slice(4) + compact.slice(0, 4)) === 1
  );
}

// Token shapes (redaction.ts, plus OpenRouter keys and Telegram bot tokens).
const TOKEN = new RegExp(
  String.raw`\b(?:sk-or-v1-[A-Za-z0-9]{20,}|sk-(?:proj-|ant-)?[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{12,}|(?:AKIA|ASIA)[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|glpat-[A-Za-z0-9_-]{20,}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b` +
    String.raw`|(?<!\d)\d{6,12}:AA[A-Za-z0-9_-]{30,40}(?![A-Za-z0-9_-])` +
    String.raw`|-----BEGIN [^-]*PRIVATE KEY-----` +
    String.raw`|\bBearer\s+[A-Za-z0-9+/_.=:~-]{16,}`,
);

export function tokenShape(text) {
  return typeof text === 'string' && TOKEN.test(text);
}

const CARD_RUN = /(?<![\w-])\d(?:[ -]?\d){12,18}(?![\w-])/g;
const IBAN_RUN = /\b[A-Za-z]{2}\d{2}(?:[ -]?[A-Za-z0-9]){11,30}\b/g;
const MIN_KNOWN = 6;

/**
 * Which kind of secret the text holds: 'card', 'iban', 'token', 'known', or '' when none.
 * knownSecrets: values the caller knows are secret (a saved password, a key); matched exactly.
 */
export function secretKind(text, { knownSecrets = [] } = {}) {
  if (typeof text !== 'string' || !text) return '';
  const sample = text.length > 20000 ? text.slice(0, 20000) : text;
  for (const known of Array.isArray(knownSecrets) ? knownSecrets : []) {
    if (typeof known === 'string' && known.trim().length >= MIN_KNOWN && sample.includes(known.trim())) return 'known';
  }
  if (tokenShape(sample)) return 'token';
  for (const match of sample.matchAll(CARD_RUN)) if (cardNumber(match[0])) return 'card';
  for (const match of sample.matchAll(IBAN_RUN)) if (ibanPrefix(match[0])) return 'iban';
  return '';
}

// A run of letters and digits may carry words after the IBAN ("GB82 WEST ... 32 please"): try each shorter run.
export function ibanPrefix(run) {
  const parts = String(run).split(/[ -]+/).filter(Boolean);
  for (let k = parts.length; k >= 1; k--) if (iban(parts.slice(0, k).join(''))) return parts.slice(0, k).join(' ');
  return '';
}

export function isSecret(text, options) {
  return secretKind(text, options) !== '';
}

// index.js registers every part; the detectors have no hooks of their own.
export function register() {}
