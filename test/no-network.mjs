// Loaded before the tests with `node --test --import ./test/no-network.mjs`: a test may talk to its own
// stand-in servers on this computer (loopback), but any call to another host throws at once. A missed
// stand-in then fails the test instead of quietly spending the owner's credit with OpenAI or OpenRouter,
// or calling GitHub from every Workshop run.
// Covered: fetch, WebSocket, net.connect / net.createConnection, tls.connect, and the http(s) agents.
// A test that puts its own stand-in in globalThis.fetch still works: the stand-in simply replaces this one.
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import tls from 'node:tls';

const LOOPBACK_NAMES = new Set(['localhost', 'localhost.', '::1', '0:0:0:0:0:0:0:1', '0.0.0.0', '::']);

/** Whether a host name or address is this computer. */
export function isLoopback(host) {
  let h = String(host ?? '').trim().toLowerCase();
  if (!h) return true;                       // Node's default host is localhost
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  h = h.replace(/%.*$/, '');                 // an IPv6 zone
  if (LOOPBACK_NAMES.has(h) || h.endsWith('.localhost')) return true;
  const v4 = h.replace(/^::ffff:/, '');
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(v4);
}

function refuse(what, host) {
  const err = new Error(`no-network: a test tried to reach ${host} with ${what}. Unit tests may only talk to this computer; give the code a stand-in instead (see test/no-network.mjs).`);
  err.code = 'ERR_FALCON_TEST_NO_NETWORK';
  return err;
}

function hostOfUrl(input) {
  try {
    const url = input instanceof URL ? input : new URL(typeof input === 'string' ? input : input?.url);
    if (url.protocol === 'data:' || url.protocol === 'blob:' || url.protocol === 'file:') return null;
    return url.hostname;
  } catch { return null; }   // not a URL the network would see: let the original say what is wrong
}

// ---- fetch ----
const realFetch = globalThis.fetch;
if (typeof realFetch === 'function') {
  const guardedFetch = function fetch(input, init) {
    const host = hostOfUrl(input);
    if (host !== null && !isLoopback(host)) return Promise.reject(refuse('fetch', host));
    return realFetch.call(this, input, init);
  };
  guardedFetch.noNetworkGuard = true;
  globalThis.fetch = guardedFetch;
}

// ---- WebSocket ----
const RealWebSocket = globalThis.WebSocket;
if (typeof RealWebSocket === 'function') {
  globalThis.WebSocket = class WebSocket extends RealWebSocket {
    constructor(url, protocols) {
      const host = hostOfUrl(url);
      if (host !== null && !isLoopback(host)) throw refuse('WebSocket', host);
      super(url, protocols);
    }
  };
}

// ---- net and tls ----
// The (options[, listener]), (port[, host][, listener]) and (path[, listener]) forms. A pipe or socket
// path (an options.path, or a string that is not a port) is local.
function hostOfConnect(args) {
  const [a, b] = args;
  if (a && typeof a === 'object') return a.path ? null : (a.host ?? a.hostname ?? 'localhost');
  if (typeof a === 'number' || (typeof a === 'string' && /^\d+$/.test(a))) return typeof b === 'string' ? b : 'localhost';
  return null;
}
function guard(fn, what) {
  const wrapped = function (...args) {
    const host = hostOfConnect(args);
    if (host !== null && !isLoopback(host)) throw refuse(what, host);
    return fn.apply(this, args);
  };
  Object.defineProperty(wrapped, 'name', { value: fn.name });
  return wrapped;
}
net.connect = guard(net.connect, 'net.connect');
net.createConnection = guard(net.createConnection, 'net.createConnection');
tls.connect = guard(tls.connect, 'tls.connect');
// http.Agent keeps its own reference to net.createConnection, taken when Node started.
http.Agent.prototype.createConnection = guard(http.Agent.prototype.createConnection, 'http');
if (https.Agent.prototype.createConnection) https.Agent.prototype.createConnection = guard(https.Agent.prototype.createConnection, 'https');
// `import { connect } from 'node:net'` sees the guarded versions too.
syncBuiltinESMExports();
