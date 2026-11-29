// The approval prompt: Falcon asks before he runs something unfamiliar. The server pushes each request
// at once and sends every pending one again when the live feed reconnects (after a reload, say), so the
// same request can arrive twice: it is shown once. A plugin approval (an add-on asking) shows its own
// title and description; a command is described in plain words, the exact command one click away.
import { falcon, UNAUTHORIZED } from './bridge.js';
import { h } from './lib/h.js';
import { $, address } from './state.js';

// Says in plain words what a command would do, with the thing it touches in bold.
function describeCommand(command) {
  const c = String(command || '');
  const last = (re) => { const m = c.match(re); return m ? m[m.length - 1].replace(/^["']|["']$/g, '') : ''; };
  const leaf = (p) => p.split(/[\\/]/).filter(Boolean).pop() || p;
  const target = last(/"[^"]+"|'[^']+'|[A-Za-z]:\\[^\s"']+|\/[^\s"']+\.[a-z0-9]{1,6}/gi);
  const host = (c.match(/https?:\/\/([^\s/"']+)/i) || [])[1] || '';
  const rules = [
    [/\b(remove-item|del|erase|rmdir|rd|rm)\b/i, 'delete', target && leaf(target)],
    [/\b(move-item|move|mv|rename-item|ren)\b/i, 'move or rename', target && leaf(target)],
    [/\b(copy-item|copy|cp|xcopy|robocopy)\b/i, 'copy', target && leaf(target)],
    [/\b(new-item|mkdir|md|touch)\b/i, 'create', target && leaf(target)],
    [/\b(winget|choco|scoop|brew|apt|npm|pip|pip3|msiexec)\b.*\b(install|add)\b/i, 'install software', ''],
    [/\b(curl|wget|invoke-webrequest|invoke-restmethod|iwr|irm)\b/i, 'contact a website', host],
    [/\b(shutdown|restart-computer|stop-computer|reboot)\b/i, 'shut down or restart this computer', ''],
    [/\b(stop-process|taskkill|kill|pkill)\b/i, 'close a running program', ''],
    [/\b(reg|set-itemproperty|defaults write|netsh|sc|set-service)\b/i, 'change a system setting', ''],
    [/\b(start-process|start|open|explorer)\b/i, 'open', target && leaf(target)],
    [/\b(ipconfig|ifconfig|whoami|hostname|systeminfo|get-process|tasklist|ps|netstat|ping)\b/i, 'read information about this computer', ''],
  ];
  const [, verb, what] = rules.find(([re]) => re.test(c)) || [null, 'run a command on this computer', ''];
  const parts = [`Falcon wants to ${verb}`];
  if (what) parts.push(': ', h('b', {}, what));
  parts.push('.');
  return parts;
}

// The answers the engine accepts for this request, in the order the buttons appear; today's two if it
// does not say.
const LABELS = { deny: 'Don\'t allow', 'allow-once': 'Allow once', 'allow-always': 'Always allow this' };
function decisionsFor(request) {
  const offered = Array.isArray(request.allowedDecisions) ? request.allowedDecisions.filter((d) => LABELS[d]) : [];
  const list = offered.length ? offered : ['allow-once', 'deny'];
  return ['deny', ...list.filter((d) => d !== 'deny')];   // refusing is always possible
}

const waiting = new Map();      // approval id → request, in the order they came
let current = null;
let answering = false;
let returnFocus = null;

export function addApproval(request) {
  if (!request || !request.id) return;
  if (waiting.has(request.id)) { waiting.set(request.id, { ...waiting.get(request.id), ...request }); return; }
  waiting.set(request.id, request);
  if (!current) showNext();
}
// Answered elsewhere (Telegram, another window) or expired.
export function removeApproval(id) {
  waiting.delete(id);
  if (current && current.id === id) { current = null; answering = false; showNext(); }
}

function showNext() {
  const wasOpen = !$('approval').hidden;
  current = waiting.values().next().value || null;
  $('approval').hidden = !current;
  $('approval-message').textContent = '';
  if (!current) {
    // The focus goes back to where the owner was before the prompt opened.
    if (wasOpen) {
      const back = returnFocus;
      returnFocus = null;
      if (back && back !== document.body && back.isConnected && typeof back.focus === 'function' && !back.closest('[hidden]')) back.focus();
      else if (!$('screen-main').hidden) $('ask-text').focus();
    }
    return;
  }
  if (!wasOpen) returnFocus = document.activeElement;
  const plugin = current.kind === 'plugin';
  $('approval-title').textContent = `Shall I proceed, ${address()}?`;
  if (plugin) {
    $('approval-plain').replaceChildren(current.title || 'An add-on asks for your permission.');
    $('approval-note').textContent = current.description || '';
    $('approval-note').hidden = !current.description;
    document.querySelector('.card-details').hidden = true;
  } else {
    $('approval-plain').replaceChildren(...describeCommand(current.summary));
    $('approval-note').hidden = true;
    $('approval-text').textContent = current.summary || '';
    const details = document.querySelector('.card-details');
    details.hidden = false;
    details.open = false;
  }
  $('approval').dataset.severity = current.severity || '';
  $('approval-buttons').replaceChildren(...decisionsFor(current).map((decision) => h('button', {
    type: 'button',
    id: decision === 'deny' ? 'deny' : decision === 'allow-once' ? 'allow' : 'allow-always',
    className: decision === 'deny' ? 'ghost' : decision === 'allow-once' ? 'primary' : 'ghost',
    onclick: () => answer(decision),
  }, LABELS[decision])));
  $('deny').focus();
}

async function answer(decision) {
  if (!current || answering) return;
  const request = current;
  answering = true;
  for (const button of $('approval-buttons').children) button.disabled = true;
  $('approval-message').textContent = '';
  let ok = false;
  let lockedOut = false;
  try { ok = (await falcon.answerApproval(request.id, decision, request.kind)).ok !== false; } catch (error) { lockedOut = error?.status === 401; }
  if (current !== request) return;          // it was settled elsewhere meanwhile
  answering = false;
  if (ok) { waiting.delete(request.id); current = null; showNext(); return; }
  // The answer was lost: the prompt stays, so the job does not wait for nothing.
  for (const button of $('approval-buttons').children) button.disabled = false;
  $('approval-message').textContent = lockedOut ? UNAUTHORIZED : 'Your answer did not reach me. Please press it again.';
  $('deny').focus();
}

// Escape refuses only when the focus is inside the prompt; elsewhere in the window it does nothing here.
$('approval').addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && current && $('approval').contains(document.activeElement)) { event.preventDefault(); answer('deny'); }
});
