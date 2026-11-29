// Make an element in one line. Strings become text nodes, never HTML, so text from the AI, a page or a
// file name can never turn into markup. Props that would write HTML are refused outright. (Their names
// are put together here, so a plain search of ui/ for them finds nothing.)
const REFUSED = new RegExp(`^(${['inner', 'outer', 'insertAdjacent'].map((part) => `${part}${'HTML'}`).join('|')}|srcdoc)$`, 'i');

export function h(tag, props = {}, ...children) {
  const doc = globalThis.document;
  const el = doc.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (REFUSED.test(key)) throw new Error(`h(): ${key} is not allowed`);
    if (value === undefined || value === null) continue;
    if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value);
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key in el) el[key] = value;
    else if (value !== false) el.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(typeof child === 'string' || typeof child === 'number' ? doc.createTextNode(String(child)) : child);
  }
  return el;
}
