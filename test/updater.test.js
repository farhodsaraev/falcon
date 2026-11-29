import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { versionParts, compareVersions, latestTag, latestRelease, validateManifest, checkZip, pickUpdate } from '../src/app/updater.js';

const COMMIT = 'a'.repeat(40);
const SHA = 'b'.repeat(64);
const good = (over = {}) => ({ version: '0.4.1', commit: COMMIT, engine: '2026.11.5', zip: { name: 'falcon-0.4.1.zip', size: 1234, sha256: SHA }, notes: 'Fixes.', ...over });
const LATEST = 'https://github.com/farhodsaraev/falcon/releases/latest/download/release-win32.json';
const redirect = (location, status = 302) => new Response(null, { status, headers: location ? { location } : {} });

// A stand-in for fetch: routes by exact address; records what was asked for.
function fakeFetch(routes) {
  const asked = [];
  const impl = async (url, options) => {
    asked.push({ url: String(url), redirect: options?.redirect });
    const route = routes[String(url)];
    if (!route) return new Response('not found', { status: 404 });
    return typeof route === 'function' ? route() : route;
  };
  return Object.assign(impl, { asked });
}
const releaseRoutes = (manifest, tag = 'falcon-v0.4.1') => ({
  [LATEST]: () => redirect(`https://github.com/farhodsaraev/falcon/releases/download/${tag}/release-win32.json`),
  [`https://github.com/farhodsaraev/falcon/releases/download/${tag}/release-win32.json`]: () => redirect('https://release-assets.githubusercontent.com/x/1?sig=abc'),
  'https://release-assets.githubusercontent.com/x/1?sig=abc': () => new Response(JSON.stringify(manifest), { status: 200 }),
});

test('versions: only plain X.Y.Z, compared part by part', () => {
  assert.deepEqual(versionParts('0.10.3'), [0, 10, 3]);
  for (const bad of ['', '1.2', '1.2.3.4', 'v1.2.3', '01.2.3', '1.2.3-beta', ' 1.2.3', 1, null, '99999999999999999999.0.0']) {
    assert.throws(() => versionParts(bad), /invalid/, String(bad));
  }
  assert.equal(compareVersions('0.10.0', '0.9.9'), 1);
  assert.equal(compareVersions('0.4.1', '0.4.1'), 0);
  assert.equal(compareVersions('0.4.0', '0.4.1'), -1);
  assert.equal(compareVersions('1.0.0', '0.99.99'), 1);
  assert.throws(() => compareVersions('0.4.0', 'nope'));
});

test('pickUpdate: newer is taken, same and older are refused unless forced, dev ignores releases', () => {
  assert.deepEqual(pickUpdate({ current: '0.4.0', manifest: good() }), { update: true, channel: 'stable', reason: 'newer', version: '0.4.1' });
  assert.equal(pickUpdate({ current: '0.4.1', manifest: good() }).reason, 'same');
  assert.equal(pickUpdate({ current: '0.4.1', manifest: good() }).update, false);
  const older = pickUpdate({ current: '0.5.0', manifest: good() });
  assert.deepEqual([older.update, older.reason, older.downgrade], [false, 'downgrade', true]);
  const forced = pickUpdate({ current: '0.5.0', manifest: good(), force: true });
  assert.deepEqual([forced.update, forced.reason, forced.downgrade], [true, 'forced', true]);
  assert.deepEqual(pickUpdate({ current: '0.5.0', manifest: good(), channel: 'dev' }), { update: true, channel: 'dev', reason: 'dev' });
  assert.deepEqual(pickUpdate({ current: '0.4.0', manifest: null }), { update: false, channel: 'stable', reason: 'no-release' });
  assert.equal(pickUpdate({ current: '', manifest: good() }).reason, 'unknown-current');
  assert.throws(() => pickUpdate({ current: '0.4.0', manifest: good(), channel: 'beta' }), /channel/);
});

test('manifest: every field is checked', () => {
  assert.deepEqual(validateManifest(good(), { version: '0.4.1' }), good());
  assert.deepEqual(validateManifest({ ...good(), extra: 1 }), good(), 'unknown fields are dropped, not trusted');
  const bad = {
    'not an object': [null, [], 'x', 3],
    'version mismatch': [good({ version: '0.4.2', zip: { name: 'falcon-0.4.2.zip', size: 1, sha256: SHA } })],
    'version shape': [good({ version: 'v0.4.1' }), good({ version: 41 })],
    commit: [good({ commit: 'abc' }), good({ commit: 'A'.repeat(40) }), good({ commit: 123 })],
    engine: [good({ engine: 'latest' }), good({ engine: 2026 }), good({ engine: '' })],
    'zip missing': [good({ zip: undefined }), good({ zip: null }), good({ zip: [] })],
    'zip name': [good({ zip: { name: '../evil.zip', size: 1, sha256: SHA } }), good({ zip: { name: 'falcon-0.4.0.zip', size: 1, sha256: SHA } })],
    'zip size': [good({ zip: { name: 'falcon-0.4.1.zip', size: '1234', sha256: SHA } }), good({ zip: { name: 'falcon-0.4.1.zip', size: 0, sha256: SHA } }),
      good({ zip: { name: 'falcon-0.4.1.zip', size: 1.5, sha256: SHA } }), good({ zip: { name: 'falcon-0.4.1.zip', size: 500 * 1024 * 1024, sha256: SHA } })],
    'zip sha256': [good({ zip: { name: 'falcon-0.4.1.zip', size: 1, sha256: 'B'.repeat(64) } }), good({ zip: { name: 'falcon-0.4.1.zip', size: 1 } })],
    notes: [good({ notes: undefined }), good({ notes: 5 }), good({ notes: 'x'.repeat(4001) })],
  };
  for (const [what, cases] of Object.entries(bad)) {
    for (const value of cases) assert.throws(() => validateManifest(value, { version: '0.4.1' }), /invalid/, what);
  }
  for (const field of ['version', 'commit', 'engine', 'zip', 'notes']) {
    const missing = good();
    delete missing[field];
    assert.throws(() => validateManifest(missing), /invalid/, `missing ${field}`);
  }
});

test('latest release: found through the redirect, its manifest checked, no GitHub API', async () => {
  const fetchImpl = fakeFetch(releaseRoutes(good()));
  const release = await latestRelease({ fetchImpl });
  assert.equal(release.version, '0.4.1');
  assert.equal(release.tag, 'falcon-v0.4.1');
  assert.equal(release.zipUrl, 'https://github.com/farhodsaraev/falcon/releases/download/falcon-v0.4.1/falcon-0.4.1.zip');
  assert.ok(fetchImpl.asked.every((a) => a.redirect === 'manual'), 'every redirect is checked by Falcon');
  assert.ok(!fetchImpl.asked.some((a) => new URL(a.url).host === 'api.github.com'));
});

test('latest release: none published yet is null, not an error', async () => {
  assert.equal(await latestRelease({ fetchImpl: fakeFetch({}) }), null);
  await assert.rejects(latestRelease({ fetchImpl: fakeFetch({ [LATEST]: () => new Response('', { status: 500 }) }) }), /HTTP 500/);
});

test('latest release: the redirect must point at a falcon-vX.Y.Z tag on https://github.com:443, without query or fragment', async () => {
  const base = 'https://github.com/farhodsaraev/falcon/releases/download';
  const badTargets = [
    'https://evil.example/farhodsaraev/falcon/releases/download/falcon-v0.4.1/release-win32.json',     // bad host
    'http://github.com/farhodsaraev/falcon/releases/download/falcon-v0.4.1/release-win32.json',       // not https
    'https://github.com:8443/farhodsaraev/falcon/releases/download/falcon-v0.4.1/release-win32.json', // bad port
    'https://user:pw@github.com/farhodsaraev/falcon/releases/download/falcon-v0.4.1/release-win32.json',
    `${base}/falcon-v0.4.1/release-win32.json?x=1`,                                                  // query string
    `${base}/falcon-v0.4.1/release-win32.json#x`,                                                    // fragment
    `${base}/v0.4.1/release-win32.json`,                                                             // bad tag
    `${base}/falcon-v0.4/release-win32.json`,
    `${base}/falcon-v0.4.1-beta/release-win32.json`,
    `${base}/falcon-v01.4.1/release-win32.json`,
    `${base}/falcon-v0.4.1/other.json`,                                                              // other file
    'https://github.com/someone/else/releases/download/falcon-v0.4.1/release-win32.json',             // other repo
  ];
  for (const target of badTargets) {
    await assert.rejects(latestTag({ fetchImpl: fakeFetch({ [LATEST]: () => redirect(target) }) }), /invalid/, target);
  }
  await assert.rejects(latestTag({ fetchImpl: fakeFetch({ [LATEST]: () => redirect(`${base}/falcon-v0.4.1/release-win32.json`, 301) }) }), /invalid/, 'only a 302');
  await assert.rejects(latestTag({ fetchImpl: fakeFetch({ [LATEST]: () => redirect('') }) }), /invalid/, 'no location');
  await assert.rejects(latestTag({ fetchImpl: fakeFetch({ [LATEST]: () => new Response('{}', { status: 200 }) }) }), /invalid/, 'no redirect at all');
  assert.equal(await latestTag({ fetchImpl: fakeFetch({ [LATEST]: () => redirect(`${base}/falcon-v0.4.1/release-win32.json`) }) }), 'falcon-v0.4.1');
  await assert.rejects(latestTag({ repo: 'bad repo', fetchImpl: fakeFetch({}) }), /repository/);
});

test('latest release: a manifest that does not match its tag is refused', async () => {
  await assert.rejects(latestRelease({ fetchImpl: fakeFetch(releaseRoutes(good(), 'falcon-v0.4.2')) }), /does not match/);
  await assert.rejects(latestRelease({ fetchImpl: fakeFetch(releaseRoutes({ ...good(), commit: 'x' })) }), /commit/);
  const notJson = fakeFetch({ ...releaseRoutes(good()), 'https://release-assets.githubusercontent.com/x/1?sig=abc': () => new Response('<html>', { status: 200 }) });
  await assert.rejects(latestRelease({ fetchImpl: notJson }), /JSON/);
});

test('latest release: at most 3 redirects, each to https', async () => {
  const manifestUrl = 'https://github.com/farhodsaraev/falcon/releases/download/falcon-v0.4.1/release-win32.json';
  const chain = (hops) => {
    const routes = { [LATEST]: () => redirect(manifestUrl) };
    let from = manifestUrl;
    for (let i = 1; i <= hops; i++) { const to = `https://cdn.example/${i}`; routes[from] = (() => { const t = to; return () => redirect(t); })(); from = to; }
    routes[from] = () => new Response(JSON.stringify(good()), { status: 200 });
    return fakeFetch(routes);
  };
  assert.equal((await latestRelease({ fetchImpl: chain(3) })).version, '0.4.1');
  await assert.rejects(latestRelease({ fetchImpl: chain(4) }), /too many/);
  const toHttp = fakeFetch({ [LATEST]: () => redirect(manifestUrl), [manifestUrl]: () => redirect('http://cdn.example/plain') });
  await assert.rejects(latestRelease({ fetchImpl: toHttp }), /address is invalid/);
});

test('latest release: a manifest over 2 MB is refused', async () => {
  const big = { ...good(), padding: 'x'.repeat(2 * 1024 * 1024 + 10) };
  await assert.rejects(latestRelease({ fetchImpl: fakeFetch(releaseRoutes(big)) }), /too large/);
  const declared = fakeFetch({ ...releaseRoutes(good()), 'https://release-assets.githubusercontent.com/x/1?sig=abc': () => new Response('{}', { status: 200, headers: { 'content-length': String(3 * 1024 * 1024) } }) });
  await assert.rejects(latestRelease({ fetchImpl: declared }), /too large/);
});

test('latest release: a pinned tag skips the lookup; a bad tag is refused', async () => {
  const routes = releaseRoutes(good());
  delete routes[LATEST];
  assert.equal((await latestRelease({ tag: 'falcon-v0.4.1', fetchImpl: fakeFetch(routes) })).version, '0.4.1');
  await assert.rejects(latestRelease({ tag: 'falcon-v0.4.1/../x', fetchImpl: fakeFetch(routes) }), /tag/);
});

test('checkZip: size first, then the SHA-256 fingerprint', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'falcon-updater-'));
  try {
    const file = path.join(dir, 'falcon-0.4.1.zip');
    const bytes = Buffer.from('falcon zip bytes');
    fs.writeFileSync(file, bytes);
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    const manifest = good({ zip: { name: 'falcon-0.4.1.zip', size: bytes.length, sha256 } });
    assert.deepEqual(await checkZip(file, manifest), { ok: true });
    const wrongSize = await checkZip(file, good({ zip: { name: 'falcon-0.4.1.zip', size: bytes.length + 1, sha256 } }));
    assert.equal(wrongSize.ok, false);
    assert.match(wrongSize.error, /incomplete/);
    const wrongSum = await checkZip(file, good({ zip: { name: 'falcon-0.4.1.zip', size: bytes.length, sha256: 'c'.repeat(64) } }));
    assert.equal(wrongSum.ok, false);
    assert.match(wrongSum.error, /checksum/);
    assert.equal((await checkZip(path.join(dir, 'missing.zip'), manifest)).ok, false);
    assert.equal((await checkZip(file, {})).ok, false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
