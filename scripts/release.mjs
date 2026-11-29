// Adapted from Nod .github/scripts/desktop-release.mjs (Apache-2.0); changed: runs on the maker's PC, builds one zip with git archive from a falcon-vX.Y.Z tag, writes release-win32.json, re-checks the files (the verifyDownloads idea) and only prints the gh commands.
// Makes a pinned Falcon release (plan item 0.2). On the maker's PC only:
//
//   node scripts/release.mjs falcon-v0.4.1 --install-test-passed <Actions run URL, or yes> [--notes "..." | --notes-file notes.txt]
//   node scripts/release.mjs --check <folder with the downloaded release-win32.json and zip>
//
// It refuses uncommitted changes, a HEAD that is not the tag's commit, a package.json whose version is not
// the tag's, and any failing test. The Windows install test runs in GitHub Actions, so the maker confirms
// it passed for this commit with --install-test-passed. It writes dist/release/<tag>/ and prints the
// commands to publish; it never publishes, pushes or calls GitHub itself.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MANIFEST_NAME, DEFAULT_REPO, checkZip, sha256File, validateManifest, versionParts, zipName } from '../src/app/updater.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fail = (message) => { console.error(`release: ${message}`); process.exit(1); };
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function parseArgs(argv) {
  const out = { tag: '', installTest: '', notes: '', notesFile: '', check: '', repo: DEFAULT_REPO };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => { const v = argv[++i]; if (v === undefined) fail(`${arg} needs a value.`); return v; };
    if (arg === '--install-test-passed') out.installTest = value();
    else if (arg === '--notes') out.notes = value();
    else if (arg === '--notes-file') out.notesFile = value();
    else if (arg === '--check') out.check = value();
    else if (arg === '--repo') out.repo = value();
    else if (arg.startsWith('--')) fail(`unknown option ${arg}`);
    else if (!out.tag) out.tag = arg;
    else fail(`unexpected argument ${arg}`);
  }
  return out;
}

/** The verifyDownloads idea: the files as published (downloaded again) must match the manifest. */
async function checkFolder(dir) {
  const manifestFile = path.join(dir, MANIFEST_NAME);
  let manifest;
  try { manifest = validateManifest(JSON.parse(fs.readFileSync(manifestFile, 'utf8'))); } catch (err) { fail(`${manifestFile}: ${err.message}`); }
  const result = await checkZip(path.join(dir, manifest.zip.name), manifest);
  if (!result.ok) fail(result.error);
  console.log(`ok  ${manifest.zip.name} matches ${MANIFEST_NAME} (Falcon ${manifest.version}, ${manifest.zip.size} bytes, sha256 ${manifest.zip.sha256})`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.check) return checkFolder(path.resolve(args.check));

  const match = /^falcon-v(\d+\.\d+\.\d+)$/.exec(args.tag);
  if (!match) fail('give the release tag, e.g. falcon-v0.4.1');
  const version = match[1];
  try { versionParts(version); } catch (err) { fail(err.message); }
  if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(args.repo)) fail('the --repo name is invalid.');
  const installTest = args.installTest.trim();
  if (!(installTest === 'yes' || /^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/actions\/runs\/\d+(\/job\/\d+)?$/.test(installTest))) {
    fail('the Windows install test runs in GitHub Actions. Pass --install-test-passed <run URL> (or yes) once it passed for this commit.');
  }
  let notes = args.notes;
  if (args.notesFile) notes = fs.readFileSync(path.resolve(args.notesFile), 'utf8');
  notes = notes.replace(/\r\n/g, '\n').trim();
  if (!notes) fail('give plain release notes with --notes "..." or --notes-file <file>.');
  if (notes.length > 4000) fail('the notes are longer than 4000 characters.');

  // Only a clean tree, on exactly the tagged commit, is what the tests below prove.
  const clean = () => git('status', '--porcelain', '--untracked-files=normal') === '';
  if (!clean()) fail('there are uncommitted changes. Commit or remove them first.');
  let commit;
  try { commit = git('rev-parse', '--verify', `refs/tags/${args.tag}^{commit}`); } catch { fail(`no tag ${args.tag}. Make it with: git tag ${args.tag} <commit>`); }
  if (git('rev-parse', 'HEAD') !== commit) fail(`HEAD is not the commit of ${args.tag}. Check it out first: git checkout ${args.tag}`);
  let described;
  try { described = JSON.parse(git('show', `${commit}:package.json`)); } catch { fail('package.json at the tag could not be read.'); }
  if (described.version !== version) fail(`package.json at the tag says version ${described.version}, not ${version}.`);
  const engine = String(described.falconEngine || '');

  console.log(`release: running the tests on ${commit.slice(0, 12)}...`);
  const tests = fs.readdirSync(path.join(root, 'test')).filter((name) => name.endsWith('.test.js')).sort().map((name) => path.join('test', name));
  if (!tests.length) fail('no tests found.');
  const run = spawnSync(process.execPath, ['--test', ...tests], { cwd: root, stdio: 'inherit', windowsHide: true });
  if (run.status !== 0) fail('the tests did not all pass, so no release was made.');
  if (!clean()) fail('the tests left changes in the working tree; clean them up and run again.');

  const outDir = path.join(root, 'dist', 'release', args.tag);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const zip = path.join(outDir, zipName(version));
  git('archive', '--format=zip', `--prefix=falcon-${version}/`, '-o', zip, commit);
  const manifest = validateManifest({
    version,
    commit,
    engine,
    zip: { name: zipName(version), size: fs.statSync(zip).size, sha256: await sha256File(zip) },
    notes,
  }, { version });
  const manifestFile = path.join(outDir, MANIFEST_NAME);
  fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  fs.writeFileSync(path.join(outDir, 'notes.md'), `${notes}\n\nInstall test: ${installTest}\nSource commit: ${commit}\n`);
  await checkFolder(outDir);

  const rel = (file) => path.relative(root, file).split(path.sep).join('/');
  const check = `dist/release/${args.tag}/downloaded`;
  console.log(`
release: ready in ${rel(outDir)}  (nothing was published)

To publish, run these yourself:
  git push origin ${args.tag}
  gh release create ${args.tag} ${rel(zip)} ${rel(manifestFile)} --repo ${args.repo} --title "Falcon ${version}" --notes-file ${rel(path.join(outDir, 'notes.md'))} --draft --verify-tag
  gh release download ${args.tag} --repo ${args.repo} --dir ${check} --clobber
  node scripts/release.mjs --check ${check}
  gh release edit ${args.tag} --repo ${args.repo} --draft=false --latest

Then set "version": "${version}" in package.json on main (it already is at the tag), so 0.4.x copies see the update.`);
}

main().catch((err) => fail(err.message));
