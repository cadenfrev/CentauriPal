import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Updater, newer, verifyManifest, busyReason, updateScript } from '../src/updater.js';

// A throwaway key made for these tests, not the real update key.
const KEY = JSON.parse(fs.readFileSync(new URL('./fixtures/test-update-key.json', import.meta.url), 'utf8'));

function fakeGithub({ version = '9.0.0', exe = Buffer.from('installer bytes'), sign = KEY.private, tamper = false } = {}) {
  const manifest = Buffer.from(JSON.stringify({ version, file: `Spoolink-Setup-${version}.exe`, size: exe.length, sha256: crypto.createHash('sha256').update(exe).digest('hex') }));
  const sig = crypto.sign(null, manifest, crypto.createPrivateKey(sign)).toString('base64');
  const files = { 'latest.json': manifest, 'latest.json.sig': Buffer.from(sig), [`Spoolink-Setup-${version}.exe`]: tamper ? Buffer.from('evil') : exe };
  const releases = [
    { tag_name: 'build-30', assets: [] },
    { tag_name: `windows-${version}`, draft: false, published_at: 'x', assets: Object.keys(files).map((name) => ({ name, browser_download_url: `https://dl/${name}` })) },
    { tag_name: 'windows-1.0.0', assets: [] },
  ];
  return async (url) => {
    const body = url.includes('api.github.com') ? Buffer.from(JSON.stringify(releases)) : files[url.replace('https://dl/', '')];
    return { ok: !!body, status: body ? 200 : 404, json: async () => JSON.parse(body.toString()), arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.length) };
  };
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'upd-'));
const quiet = { info() {}, warn() {} };

test('version compare and signature check', () => {
  assert.equal(newer('2.10.0', '2.9.9'), true);
  assert.equal(newer('2.6.0', '2.6.0'), false);
  const m = Buffer.from('{"version":"1"}');
  const sig = crypto.sign(null, m, crypto.createPrivateKey(KEY.private)).toString('base64');
  assert.equal(verifyManifest(m, sig, KEY.public), true);
  assert.equal(verifyManifest(Buffer.from('{"version":"2"}'), sig, KEY.public), false);
  assert.equal(verifyManifest(m, sig), false); // the real key didn't sign it
});

test('an update signed by another key is refused', async () => {
  const u = new Updater({ dataDir: tmp(), version: '2.6.0', log: quiet, fetchImpl: fakeGithub(), installDir: 'C:\\x', platform: 'win32' });
  const r = await u.check();
  assert.match(r.error, /signature/);
  assert.equal(r.available, null);
});

test('with the right key: available, downloads, and waits while busy', async () => {
  const dir = tmp();
  const exe = Buffer.from('installer bytes');
  const u = new Updater({ dataDir: dir, version: '2.6.0', log: quiet, fetchImpl: fakeGithub({ exe }), installDir: 'C:\\x', platform: 'win32', publicKey: KEY.public, isBusy: () => 'Hudson\'s P1S is printing.' });
  const r = await u.check();
  assert.equal(r.error, null);
  assert.equal(r.available.version, '9.0.0');
  const file = await u.download();
  assert.deepEqual(fs.readFileSync(file), exe);
  const w = await u.install();
  assert.equal(w.status, 'waiting');
  await assert.rejects(u.install({ manual: true }), /printing/);

  const bad = new Updater({ dataDir: tmp(), version: '2.6.0', log: quiet, fetchImpl: fakeGithub({ tamper: true }), installDir: 'C:\\x', platform: 'win32', publicKey: KEY.public });
  await bad.check();
  await assert.rejects(bad.download(), /changed or cut short/);
});

test('no update when already current, and only installed Windows copies update', async () => {
  const u = new Updater({ dataDir: tmp(), version: '9.0.0', log: quiet, fetchImpl: fakeGithub(), publicKey: KEY.public, platform: 'linux' });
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
