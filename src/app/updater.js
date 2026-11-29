// Adapted from Nod desktop/main/updates.mjs (Apache-2.0); changed: Falcon's falcon-vX.Y.Z tags and release-win32.json manifest, injected fetch, one zip with size and SHA-256, downgrade rule, no signing or Mac/Linux paths.
// Pinned releases (plan item 0.2). Falcon finds his newest published release through GitHub's
// "latest release" link, without the GitHub API, checks every field of its release-win32.json, and
// checks the zip's size and SHA-256 fingerprint before anything is unpacked. A release is made on the
// maker's PC by scripts/release.mjs, only from a tested, tagged commit.
import crypto from 'node:crypto';
import fs from 'node:fs';

export const MANIFEST_NAME = 'release-win32.json';
export const DEFAULT_REPO = 'farhodsaraev/falcon';
export const TAG_PREFIX = 'falcon-v';
export const MAX_JSON_BYTES = 2 * 1024 * 1024;
export const MAX_ZIP_BYTES = 200 * 1024 * 1024;
const TIMEOUT_MS = 30_000;
const MAX_REDIRECTS = 3;
const REDIRECTS = [301, 302, 303, 307, 308];

const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const tagPattern = /^falcon-v((0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*))$/;
const repoPattern = /^[A-Za-z0-9-]+\/[A-Za-z0-9][A-Za-z0-9._-]*$/;
const commitPattern = /^[a-f0-9]{40}$/;
const sha256Pattern = /^[a-f0-9]{64}$/;
// The same shape src/app/engine.js accepts for a pinned engine version.
const enginePattern = /^\d{4}\.\d{1,2}\.\d{1,3}(?:-[\w.]{1,20})?$/;

/** [major, minor, patch] of a plain X.Y.Z version; throws on anything else. */
export function versionParts(value) {
  if (typeof value !== 'string' || value.length > 40 || !versionPattern.test(value)) throw new Error('The Falcon version is invalid.');
  const parts = value.split('.').map(Number);
  if (parts.some((part) => !Number.isSafeInteger(part))) throw new Error('The Falcon version is invalid.');
  return parts;
}

/** -1, 0 or 1, comparing two X.Y.Z versions part by part; throws when either is invalid. */
export function compareVersions(left, right) {
  const a = versionParts(left);
  const b = versionParts(right);
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return Math.sign(a[i] - b[i]);
  return 0;
}

/** Only https addresses without a user name, password or fragment. */
function https(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error('The Falcon release address is invalid.');
  return url.href;
}

const timeout = (signal) => AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(TIMEOUT_MS)]);

/** Reads JSON, following at most 3 checked redirects, within 30 s, and refusing more than 2 MB. */
async function json(url, fetchImpl, signal) {
  let address = https(url);
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    const response = await fetchImpl(address, {
      signal: timeout(signal),
      headers: { accept: 'application/octet-stream, application/json', 'user-agent': 'falcon-assistant' },
      redirect: 'manual',
    });
    if (REDIRECTS.includes(response.status)) {
      address = https(new URL(response.headers.get('location') || '', address).href);
      await response.body?.cancel();
      continue;
    }
    if (!response.ok) throw new Error(`The Falcon release could not be read (HTTP ${response.status}).`);
    if (!response.body) throw new Error('The Falcon release file is empty.');
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_JSON_BYTES) throw new Error('The Falcon release file is too large.');
    const chunks = [];
    let bytes = 0;
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > MAX_JSON_BYTES) throw new Error('The Falcon release file is too large.');
      chunks.push(chunk);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new Error('The Falcon release file is not valid JSON.'); }
  }
  throw new Error('The Falcon release address redirected too many times.');
}

/**
 * The newest release's tag, from where github.com/<repo>/releases/latest/download/release-win32.json
 * points. Null when the repository has no release yet (404). Throws on anything unexpected.
 */
export async function latestTag({ repo = DEFAULT_REPO, fetchImpl = fetch, signal } = {}) {
  if (!repoPattern.test(repo)) throw new Error('The Falcon repository name is invalid.');
  const alias = `https://github.com/${repo}/releases/latest/download/${MANIFEST_NAME}`;
  const response = await fetchImpl(alias, { signal: timeout(signal), redirect: 'manual', headers: { 'user-agent': 'falcon-assistant' } });
  await response.body?.cancel();
  if (response.status === 404) return null;
  if (response.status >= 400) throw new Error(`The latest Falcon release could not be looked up (HTTP ${response.status}).`);
  const location = response.headers.get('location');
  if (response.status !== 302 || !location) throw new Error('The latest Falcon release is invalid.');
  const target = new URL(location, alias);
  const prefix = `/${repo}/releases/download/`;
  const rest = target.pathname.startsWith(prefix) ? target.pathname.slice(prefix.length) : '';
  const slash = rest.indexOf('/');
  const tag = slash > 0 ? rest.slice(0, slash) : '';
  if (target.protocol !== 'https:' || target.hostname !== 'github.com' || (target.port && target.port !== '443')
    || target.username || target.password || target.search || target.hash
    || slash < 1 || rest.slice(slash + 1) !== MANIFEST_NAME || tag.length > 70 || !tagPattern.test(tag)) {
    throw new Error('The latest Falcon release is invalid.');
  }
  versionParts(tag.slice(TAG_PREFIX.length));
  return tag;
}

/**
 * Checks every field of a release-win32.json. Returns a clean copy:
 * { version, commit, engine, zip: { name, size, sha256 }, notes }. Unknown extra fields are ignored,
 * so a later release may add some without breaking older copies of Falcon. Throws on any problem.
 * @param {unknown} value parsed JSON
 * @param {{version?: string}} expect the version the tag names, when known
 */
export function validateManifest(value, { version } = {}) {
  const bad = (what) => { throw new Error(`The Falcon release file is invalid (${what}).`); };
  if (!value || typeof value !== 'object' || Array.isArray(value)) bad('not an object');
  const m = value;
  if (typeof m.version !== 'string' || !versionPattern.test(m.version) || m.version.length > 40) bad('version');
  versionParts(m.version);
  if (version !== undefined && m.version !== version) bad('version does not match the release tag');
  if (typeof m.commit !== 'string' || !commitPattern.test(m.commit)) bad('commit');
  if (typeof m.engine !== 'string' || !enginePattern.test(m.engine)) bad('engine');
  const zip = m.zip;
  if (!zip || typeof zip !== 'object' || Array.isArray(zip)) bad('zip');
  if (typeof zip.name !== 'string' || zip.name !== zipName(m.version)) bad('zip name');
  if (typeof zip.size !== 'number' || !Number.isSafeInteger(zip.size) || zip.size < 1 || zip.size > MAX_ZIP_BYTES) bad('zip size');
  if (typeof zip.sha256 !== 'string' || !sha256Pattern.test(zip.sha256)) bad('zip sha256');
  if (typeof m.notes !== 'string' || m.notes.length > 4000) bad('notes');
  return { version: m.version, commit: m.commit, engine: m.engine, zip: { name: zip.name, size: zip.size, sha256: zip.sha256 }, notes: m.notes };
}

/** The zip's file name inside a release. */
export const zipName = (version) => `falcon-${version}.zip`;
/** Where a release's files are downloaded from. */
export const releaseFileUrl = (repo, tag, name) => `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(name)}`;

/**
 * The newest published release, its manifest checked: { version, commit, engine, zip, notes, tag, zipUrl },
 * or null when there is no release yet. `tag` pins one release (e.g. 'falcon-v0.4.1') instead of the latest.
 * Throws when the release exists but anything about it is wrong.
 */
export async function latestRelease({ repo = DEFAULT_REPO, fetchImpl = fetch, signal, tag } = {}) {
  if (!repoPattern.test(repo)) throw new Error('The Falcon repository name is invalid.');
  if (tag !== undefined && !tagPattern.test(String(tag))) throw new Error('The Falcon release tag is invalid.');
  const found = tag ?? await latestTag({ repo, fetchImpl, signal });
  if (!found) return null;
  const version = found.slice(TAG_PREFIX.length);
  const manifest = validateManifest(await json(releaseFileUrl(repo, found, MANIFEST_NAME), fetchImpl, signal), { version });
  return { ...manifest, tag: found, zipUrl: releaseFileUrl(repo, found, manifest.zip.name) };
}

/** SHA-256 of a file, read in pieces. */
export function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(file).on('error', reject).on('data', (chunk) => hash.update(chunk)).on('end', () => resolve(hash.digest('hex')));
  });
}

/**
 * Checks a downloaded zip against its manifest: first its size, then its SHA-256.
 * @returns {Promise<{ok: true} | {ok: false, error: string}>}
 */
export async function checkZip(file, manifest) {
  const want = manifest?.zip;
  if (!want || !Number.isSafeInteger(want.size) || typeof want.sha256 !== 'string' || !sha256Pattern.test(want.sha256)) {
    return { ok: false, error: 'The release file does not describe its zip.' };
  }
  let size;
  try { size = fs.statSync(file).size; } catch { return { ok: false, error: 'The downloaded Falcon zip is missing.' }; }
  if (size !== want.size) return { ok: false, error: `The downloaded Falcon zip is incomplete or changed (${size} bytes, expected ${want.size}).` };
  if (await sha256File(file) !== want.sha256) return { ok: false, error: 'The downloaded Falcon zip did not match its checksum.' };
  return { ok: true };
}

/**
 * Whether to move to the release. A downgrade (or the same version again) is refused unless `force`;
 * the 'dev' channel always takes the newest files from main and ignores releases.
 * @returns {{update: boolean, channel: 'stable'|'dev', reason: string, version?: string, downgrade?: boolean}}
 *   reason: 'dev' | 'no-release' | 'newer' | 'same' | 'downgrade' | 'forced' | 'unknown-current'
 */
export function pickUpdate({ current, manifest, force = false, channel = 'stable' } = {}) {
  if (channel === 'dev') return { update: true, channel: 'dev', reason: 'dev' };
  if (channel !== 'stable') throw new Error('The update channel is invalid.');
  if (!manifest) return { update: false, channel, reason: 'no-release' };
  const version = manifest.version;
  versionParts(version);
  let order;
  try { order = compareVersions(version, current); } catch { return { update: true, channel, reason: 'unknown-current', version }; }
  if (order > 0) return { update: true, channel, reason: 'newer', version };
  if (force) return { update: true, channel, reason: 'forced', version, downgrade: order < 0 };
  return { update: false, channel, reason: order === 0 ? 'same' : 'downgrade', version, downgrade: order < 0 };
}
