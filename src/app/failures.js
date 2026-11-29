// Adapted from Nod src/shared/model-quota.ts (Apache-2.0); changed: only the idea of modelFailureReason() (take the provider's own sentence for a details line), rewritten for the engine's error shapes.
// Why an AI request failed, in plain words. The engine passes on the AI service's error ({ type, code,
// message } and an HTTP status); each kind gets one sentence in English and Russian, plus a short masked
// "Details" line. The sentences never name the engine.

/** The engine's error from a failed response body or a stream error line, whatever its shape. */
export function engineError(body, status = 0) {
  let data = body;
  if (typeof body === 'string') {
    const text = body.trim();
    try { data = JSON.parse(text.slice(Math.max(0, text.search(/[[{]/)))); } catch { data = { message: text }; }
  }
  const error = (data && typeof data === 'object' && (data.error ?? data)) || {};
  const pick = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');
  return {
    type: pick(error.type) || pick(data?.type),
    code: pick(error.code) || pick(data?.code),
    message: typeof error === 'string' ? error : pick(error.message) || pick(data?.message),
    status: Number(status) || Number(error.status) || 0,
  };
}

/** One of: key_rejected, signin_expired, out_of_credit, rate_limited, too_long, model_unavailable, provider_down, or '' (unknown). */
export function failureKind(err, { chatgpt = false } = {}) {
  if (!err) return '';
  const { type = '', code = '', message = '', status = 0 } = err;
  const all = `${type} ${code} ${message}`.toLowerCase();
  if (/session_expired|token[_ ]expired|refresh token|sign in again|re-?authenticate/.test(all) && (chatgpt || /chatgpt|codex|openai/.test(all))) return 'signin_expired';
  if (/insufficient_quota|insufficient[_ ]credits?|billing|payment required|can only afford|credit balance/.test(all) || status === 402) return 'out_of_credit';
  if (/authentication_error|permission_error|invalid[_ ]api[_ ]key|incorrect api key|unauthori[sz]ed|invalid x-api-key/.test(all) || status === 401 || status === 403) return 'key_rejected';
  if (/rate_limit|rate limit|too many requests|overloaded_error|overloaded/.test(all) || status === 429) return 'rate_limited';
  if (/context_overflow|context[_ ]length|maximum context|too many tokens|prompt is too long/.test(all) || status === 413) return 'too_long';
  if (/model_not_found|model not found|no such model|does not exist|not a valid model|no endpoints found/.test(all) || status === 404) return 'model_unavailable';
  if (/api_error|server_error|internal server error|bad gateway|service unavailable|upstream/.test(all) || (status >= 500 && status < 600)) return 'provider_down';
  return '';
}

const SAY = {
  key_rejected: {
    en: (n) => `My AI service refused my key, ${n}. Please paste a new key in Settings, under AI key.`,
    ru: (n) => `Сервис ИИ не принял мой ключ, ${n}. Пожалуйста, вставьте новый ключ в Настройках, в разделе «Ключ ИИ».`,
  },
  signin_expired: {
    en: (n) => `My ChatGPT sign-in has expired, ${n}. Please sign in again in Settings, under AI key.`,
    ru: (n) => `Мой вход в ChatGPT истёк, ${n}. Пожалуйста, войдите снова в Настройках, в разделе «Ключ ИИ».`,
  },
  out_of_credit: {
    en: (n) => `My AI account has run out of credit, ${n}. Top it up with the company the key comes from, then ask me again.`,
    ru: (n) => `На моём счёте ИИ закончились деньги, ${n}. Пополните его у компании, которая выдала ключ, и спросите снова.`,
  },
  rate_limited: {
    en: (n) => `My AI service is busy right now, ${n}. Please ask again in a minute.`,
    ru: (n) => `Сервис ИИ сейчас перегружен, ${n}. Пожалуйста, спросите снова через минуту.`,
  },
  too_long: {
    en: (n) => `This conversation has grown too long for my AI, ${n}. Please start a new chat and ask again.`,
    ru: (n) => `Этот разговор стал слишком длинным для моего ИИ, ${n}. Пожалуйста, начните новый чат и спросите снова.`,
  },
  model_unavailable: {
    en: (n) => `The AI model I think with is not available at the moment, ${n}. Please choose another one in Settings, under AI key.`,
    ru: (n) => `Модель ИИ, с которой я работаю, сейчас недоступна, ${n}. Пожалуйста, выберите другую в Настройках, в разделе «Ключ ИИ».`,
  },
  provider_down: {
    en: (n) => `My AI service is having trouble on its side, ${n}. Please try again in a few minutes.`,
    ru: (n) => `У сервиса ИИ сейчас проблемы на его стороне, ${n}. Пожалуйста, попробуйте через несколько минут.`,
  },
};

/** The plain sentence for a kind, or '' when the kind is unknown (the caller keeps its old sentence). */
export function failureMessage(kind, { name = 'sir', russian = false } = {}) {
  const say = SAY[kind];
  return say ? say[russian ? 'ru' : 'en'](name) : '';
}

/** A one-line "Details" text: the provider's own sentence and code, masked, at most 200 characters. */
export function failureDetails(err, hide = (t) => t) {
  if (!err) return '';
  const sentence = String(err.message || '').replace(/\s+/g, ' ').replace(/open[- ]?claw/gi, 'engine').trim();
  const parts = [err.status ? `HTTP ${err.status}` : '', err.code || err.type || '', sentence].filter(Boolean);
  const line = hide(parts.join(' · '));
  return line.length > 200 ? `${line.slice(0, 197)}...` : line;
}
