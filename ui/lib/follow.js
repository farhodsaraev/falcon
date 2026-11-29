// Adapted from Nod src/web/pages/chat.tsx (Apache-2.0); changed: the stick-to-bottom follow and the count of new answers rewritten as a small controller for one scrolling box, without React
// Keeps the conversation at its newest line, but only while the owner is at the bottom (within 2 px) and
// has no text selected there. Scrolling up to read or copy older text stops the following; the window then
// counts new answers so it can offer a way back. While voice is on, and right after the owner sends or
// speaks, it always follows.
export const NEAR_PX = 2;

export const distanceFromBottom = (box) => box.scrollHeight - box.scrollTop - box.clientHeight;

function selectedInside(box) {
  try {
    const selection = globalThis.getSelection?.();
    return Boolean(selection && selection.toString() && box.contains(selection.anchorNode));
  } catch { return false; }
}

export function createFollow(box, {
  watch = Array.from(box.children || []),
  onChange = () => {},
  selected = selectedInside,
  Observer = globalThis.ResizeObserver,
} = {}) {
  let stick = true;
  let always = false;
  let count = 0;
  let last = '';
  const away = () => !stick && distanceFromBottom(box) > NEAR_PX;
  const report = () => {
    const now = { away: away(), count };
    const key = `${now.away}:${now.count}`;
    if (key === last) return;
    last = key;
    onChange(now);
  };
  const toBottom = () => { box.scrollTop = box.scrollHeight; };
  // The owner moved the view: follow again only once he is back at the bottom.
  const onScroll = () => {
    stick = distanceFromBottom(box) <= NEAR_PX;
    if (stick) count = 0;
    report();
  };
  // Something in the conversation changed size: new text, a picture loaded, a step appeared.
  const onResize = () => {
    if ((stick || always) && !selected(box)) toBottom();
    report();
  };
  box.addEventListener('scroll', onScroll, { passive: true });
  const observer = Observer ? new Observer(onResize) : null;
  if (observer) for (const el of [box, ...watch]) observer.observe(el);

  return {
    // After the owner sends or speaks: back to the newest line, and follow from here.
    force() { stick = true; count = 0; toBottom(); report(); },
    // While voice is on, the newest line always stays in view.
    setAlways(on) { always = Boolean(on); if (always) { stick = true; count = 0; toBottom(); } report(); },
    // A finished answer (or a picture, or a notice): counted when the owner is reading further up.
    newAnswer() { if (!stick && !always) { count += 1; report(); } },
    toLatest() { stick = true; count = 0; toBottom(); report(); },
    // For a change no observer sees (or where there is no ResizeObserver): follow now if following.
    check: onResize,
    state: () => ({ stick, always, count, away: away() }),
    stop() { observer?.disconnect(); box.removeEventListener('scroll', onScroll); },
  };
}
