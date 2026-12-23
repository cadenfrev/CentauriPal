import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Updater, newer, verifyAttestation, busyReason, updateScript, BUILDER } from '../src/updater.js';

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const statement = (digest, predicateType = 'https://slsa.dev/provenance/v1') => ({
  dsseEnvelope: { payloadType: 'application/vnd.in-toto+json', payload: Buffer.from(JSON.stringify({ _type: 'https://in-toto.io/Statement/v1', subject: [{ name: 'Spoolink-Setup-9.0.0.exe', digest: { sha256: digest } }], predicateType, predicate: {} })).toString('base64'), signatures: [] },
});

// Stands in for sigstore's verify: records the policy it was asked for.
function fakeSigstore({ fail = false } = {}) {
  const calls = [];
  const fn = async (bundle, opts) => { calls.push(opts); if (fail) throw new Error('certificate identity error'); };
  fn.calls = calls;
  return fn;
}

function fakeGithub({ version = '9.0.0', exe = Buffer.from('installer bytes'), bundleFor = null, noBundle = false } = {}) {
  const file = `Spoolink-Setup-${version}.exe`;
  const files = { [file]: exe };
  if (!noBundle) files[`${file}.sigstore.json`] = Buffer.from(JSON.stringify(statement(bundleFor ?? sha(exe))));
  const releases = [
    { tag_name: 'build-30', assets: [] },
    { tag_name: `windows-${version}`, draft: false, published_at: 'x', body: 'notes', assets: Object.keys(files).map((name) => ({ name, size: files[name].length, digest: name === file ? `sha256:${sha(exe)}` : undefined, browser_download_url: `https://dl/${name}` })) },
    { tag_name: 'windows-1.0.0', assets: [] },
  ];
  return async (url) => {
    const body = url.includes('api.github.com') ? Buffer.from(JSON.stringify(releases)) : files[url.replace('https://dl/', '')];
    return { ok: !!body, status: body ? 200 : 404, json: async () => JSON.parse(body.toString()), arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.length) };
  };
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'upd-'));
const quiet = { info() {}, warn() {} };

test('version compare', () => {
  assert.equal(newer('2.10.0', '2.9.9'), true);
  assert.equal(newer('2.6.0', '2.6.0'), false);
});

test('attestation must come from our release workflow and name this file', async () => {
  const sv = fakeSigstore();
  await verifyAttestation(statement('ab'.repeat(32)), 'ab'.repeat(32), { sigstoreVerify: sv });
  assert.equal(sv.calls[0].certificateIdentityURI, 'https://github.com/cadenfrev/CentauriPal/.github/workflows/windows-installer.yml@refs/heads/main');
  assert.equal(sv.calls[0].certificateIssuer, BUILDER.issuer);
  await assert.rejects(verifyAttestation(statement('cd'.repeat(32)), 'ab'.repeat(32), { sigstoreVerify: sv }), /different file/);
  await assert.rejects(verifyAttestation(statement('ab'.repeat(32), 'https://example.com/other'), 'ab'.repeat(32), { sigstoreVerify: sv }), /not a build provenance/);
  await assert.rejects(verifyAttestation(statement('ab'.repeat(32)), 'ab'.repeat(32), { sigstoreVerify: fakeSigstore({ fail: true }) }), /identity/);
});

test('finds, downloads and verifies an update; waits while a printer is busy', async () => {
  const exe = Buffer.from('installer bytes');
  const u = new Updater({ dataDir: tmp(), version: '2.6.0', log: quiet, fetchImpl: fakeGithub({ exe }), installDir: 'C:\\x', platform: 'win32', sigstoreVerify: fakeSigstore(), isBusy: () => "Hudson's P1S is printing." });
  const r = await u.check();
  assert.equal(r.error, null);
  assert.equal(r.available.version, '9.0.0');
  assert.deepEqual(fs.readFileSync(await u.download()), exe);
  assert.equal((await u.install()).status, 'waiting');
  await assert.rejects(u.install({ manual: true }), /printing/);
});

test('refuses updates without a valid attestation', async () => {
  const none = new Updater({ dataDir: tmp(), version: '2.6.0', log: quiet, fetchImpl: fakeGithub({ noBundle: true }), installDir: 'C:\\x', platform: 'win32', sigstoreVerify: fakeSigstore() });
  assert.match((await none.check()).error, /no build attestation/);

  const other = new Updater({ dataDir: tmp(), version: '2.6.0', log: quiet, fetchImpl: fakeGithub({ bundleFor: 'ee'.repeat(32) }), installDir: 'C:\\x', platform: 'win32', sigstoreVerify: fakeSigstore() });
  await other.check();
  await assert.rejects(other.download(), /couldn't be verified.*different file/);

  const forged = new Updater({ dataDir: tmp(), version: '2.6.0', log: quiet, fetchImpl: fakeGithub(), installDir: 'C:\\x', platform: 'win32', sigstoreVerify: fakeSigstore({ fail: true }) });
  await forged.check();
  await assert.rejects(forged.download(), /couldn't be verified/);
});

test('no update when current, and only installed Windows copies update', async () => {
  const u = new Updater({ dataDir: tmp(), version: '9.0.0', log: quiet, fetchImpl: fakeGithub(), platform: 'linux', sigstoreVerify: fakeSigstore() });
  const r = await u.check();
  assert.equal(r.available, null);
  assert.equal(r.canSelfUpdate, false);
});

test('busy reasons and the update script', () => {
  const registry = { list: [{ id: 'a', name: 'A1' }], status: () => ({ state: 'printing' }) };
  assert.match(busyReason({ registry, slicer: { jobs: [] } }), /A1 is printing/);
  assert.match(busyReason({ registry: { list: [] }, slicer: { jobs: [{ state: 'slicing' }] } }), /slicing/);
  assert.equal(busyReason({ registry: { list: [{ id: 'a' }], status: () => ({ state: 'idle' }) }, slicer: { jobs: [] } }), null);
  const s = updateScript({ installDir: "C:\\Users\\o'neil\\AppData\\Local\\CentauriAnywhere", exe: 'C:\\u\\Spoolink-Setup-9.0.0.exe', version: '9.0.0', resultFile: 'C:\\r.json' });
  assert.match(s, /o''neil/);
  assert.match(s, /'\/S'/);
  assert.match(s, /Copy-Item \(Join-Path \$prev/);
});
