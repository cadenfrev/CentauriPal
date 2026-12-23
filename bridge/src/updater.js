// Automatic updates for the Windows helper.
//
// New versions are published on GitHub as release "windows-<version>" by
// this repository's own "Windows installer" workflow, which also attaches a
// GitHub build attestation (Sigstore, keyless): Spoolink-Setup-<v>.exe and
// Spoolink-Setup-<v>.exe.sigstore.json. Before installing, the helper checks
// that the attestation is valid, was issued to that exact workflow on the
// main branch of this repository, and names the installer's SHA-256. A file
// uploaded by hand, built elsewhere or changed afterwards is refused. No
// signing key is kept anywhere.
//
// It never installs while a printer is printing, a model is slicing or a
// file is being sent. A small PowerShell script runs the installer quietly,
// checks the new version starts, and puts the old one back if it doesn't.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

export const REPO = 'cadenfrev/CentauriPal';
export const BUILDER = Object.freeze({
  issuer: 'https://token.actions.githubusercontent.com',
  identity: `https://github.com/${REPO}/.github/workflows/windows-installer.yml@refs/heads/main`,
});

const CHECK_EVERY = 6 * 3600e3;
const TRY_INSTALL_EVERY = 10 * 60e3;
const BUSY = ['printing', 'paused', 'pausing', 'preparing', 'stopping', 'busy'];

export function newer(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
}

// Checks a Sigstore bundle from GitHub's attest-build-provenance: valid
// signature and transparency log entry, issued to our release workflow,
// and its statement names this exact file. Throws if anything is off.
export async function verifyAttestation(bundle, sha256hex, { cachePath, sigstoreVerify } = {}) {
  const verify = sigstoreVerify || (await import('sigstore')).verify;
  const policy = { certificateIssuer: BUILDER.issuer, certificateIdentityURI: BUILDER.identity, tufCachePath: cachePath, timeout: 20000 };
  try {
    await verify(bundle, policy);
  } catch (e) {
    // Sigstore's trust root couldn't be refreshed (offline, or a network that
    // blocks it): check against the copy built into the library instead.
    if (!/TUF/i.test(`${e.name} ${e.code} ${e.message}`) || sigstoreVerify) throw e;
    await verifyWithBuiltInRoot(bundle);
  }
  const env = bundle?.dsseEnvelope;
  if (!env?.payload) throw new Error('The attestation has no statement');
  const statement = JSON.parse(Buffer.from(env.payload, 'base64').toString('utf8'));
  if (!/^https:\/\/slsa\.dev\/provenance\//.test(statement.predicateType || '')) throw new Error('The attestation is not a build provenance');
  if (!(statement.subject || []).some((x) => x?.digest?.sha256 === sha256hex)) throw new Error('The attestation is for a different file');
  return statement;
}

// The same check against the Sigstore trust root that ships inside the
// library, for when the live one can't be fetched.
export async function verifyWithBuiltInRoot(bundle) {
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const seeds = JSON.parse(fs.readFileSync(path.join(path.dirname(require.resolve('@sigstore/tuf')), '..', 'seeds.json'), 'utf8'));
  const root = JSON.parse(Buffer.from(seeds['https://tuf-repo-cdn.sigstore.dev'].targets['trusted_root.json'], 'base64').toString('utf8'));
  const { TrustedRoot } = require('@sigstore/protobuf-specs');
  const { toTrustMaterial, Verifier, toSignedEntity } = require('@sigstore/verify');
  const { bundleFromJSON } = require('@sigstore/bundle');
  const verifier = new Verifier(toTrustMaterial(TrustedRoot.fromJSON(root)));
  verifier.verify(toSignedEntity(bundleFromJSON(bundle)), { subjectAlternativeName: BUILDER.identity, extensions: { issuer: BUILDER.issuer } });
}

export class Updater {
  constructor({ dataDir, version, log = console, fetchImpl = fetch, isBusy = () => null, installDir = null, platform = process.platform, sigstoreVerify = null }) {
    this.sigstoreVerify = sigstoreVerify;
    this.tufCache = path.join(dataDir, 'sigstore');
    this.dir = path.join(dataDir, 'updates');
    this.file = path.join(dataDir, 'update.json');
    this.version = version;
    this.log = log;
    this.fetch = fetchImpl;
    this.isBusy = isBusy;
    this.platform = platform;
    // Only an installed copy (from Spoolink-Setup.exe) can update itself.
    this.installDir = installDir;
    this.state = { auto: true, lastCheck: null, available: null, status: 'idle', error: null, lastResult: null };
    try { Object.assign(this.state, JSON.parse(fs.readFileSync(this.file, 'utf8'))); } catch { /* first run */ }
    this.readResult();
    if (['downloading', 'installing'].includes(this.state.status)) this.state.status = 'idle';
    if (this.state.available && !newer(this.state.available.version, this.version)) { this.state.available = null; this.state.status = 'idle'; }
    this.save();
  }

  // What happened to the last update, written by the update script (it
  // finishes after the new version has started, so look again later too).
  readResult() {
    try {
      const f = path.join(this.dir, 'result.json');
      const r = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
      fs.rmSync(f, { force: true });
      this.state.lastResult = r;
      if (r.ok) { this.log.info?.(`[update] now on ${this.version}`); this.state.status = 'idle'; this.state.available = null; }
      else { this.log.warn?.(`[update] the update to ${r.version} didn't start, so the previous version was put back`); this.state.status = 'failed'; this.state.error = `The update to ${r.version} didn't start, so the previous version was put back.`; this.state.auto = this.state.auto; this.state.failedVersion = r.version; }
      this.save();
    } catch { /* none */ }
  }

  get canSelfUpdate() { return this.platform === 'win32' && !!this.installDir; }

  save() {
    try { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file, JSON.stringify(this.state, null, 2)); } catch { /* not important */ }
  }

  info() {
    this.readResult();
    return { version: this.version, canSelfUpdate: this.canSelfUpdate, ...this.state, busy: this.isBusy() };
  }

  setAuto(on) { this.state.auto = !!on; this.save(); return this.info(); }

  start() {
    const tick = () => this.check().catch(() => {}).then(() => this.maybeInstall());
    this.timers = [setTimeout(tick, 2 * 60e3), setInterval(tick, CHECK_EVERY), setInterval(() => this.maybeInstall(), TRY_INSTALL_EVERY)];
    for (const t of this.timers) t.unref?.();
  }
  stop() { for (const t of this.timers || []) { clearTimeout(t); clearInterval(t); } }

  async get(url, type = 'json') {
    const res = await this.fetch(url, { headers: { 'User-Agent': 'Spoolink-updater', Accept: type === 'json' && url.includes('api.github.com') ? 'application/vnd.github+json' : '*/*' }, redirect: 'follow' });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    return type === 'json' ? res.json() : Buffer.from(await res.arrayBuffer());
  }

  // Finds the newest signed release. Doesn't download the installer.
  async check() {
    this.state.lastCheck = new Date().toISOString();
    try {
      const releases = await this.get(`https://api.github.com/repos/${REPO}/releases?per_page=20`);
      const best = releases
        .map((r) => ({ r, v: (String(r.tag_name).match(/^windows-(\d+\.\d+\.\d+)$/) || [])[1] }))
        .filter((x) => x.v && !x.r.draft && newer(x.v, this.version))
        .sort((a, b) => (newer(a.v, b.v) ? -1 : 1))[0];
      if (!best) { this.state.available = null; if (this.state.status !== 'installing') this.state.status = 'idle'; this.state.error = null; this.save(); return this.info(); }
      const file = `Spoolink-Setup-${best.v}.exe`;
      const exe = best.r.assets.find((a) => a.name === file);
      const att = best.r.assets.find((a) => a.name === `${file}.sigstore.json`);
      if (!exe) throw new Error(`The installer for ${best.v} is missing`);
      if (!att) throw new Error(`Version ${best.v} has no build attestation, so it won't be installed automatically`);
      const assetSha = String(exe.digest || '').replace(/^sha256:/, '');
      this.state.available = { version: best.v, file, size: exe.size, sha256: /^[a-f0-9]{64}$/.test(assetSha) ? assetSha : null, url: exe.browser_download_url, attestationUrl: att.browser_download_url, notes: String(best.r.body || '').slice(0, 2000), publishedAt: best.r.published_at };
      this.state.error = null;
      if (!['ready', 'installing'].includes(this.state.status) || this.state.readyVersion !== best.v) this.state.status = 'available';
    } catch (e) {
      this.state.error = e.message;
      this.log.warn?.(`[update] ${e.message}`);
    }
    this.save();
    return this.info();
  }

  async download() {
    const a = this.state.available;
    if (!a) throw Object.assign(new Error('Spoolink is up to date'), { status: 409 });
    fs.mkdirSync(this.dir, { recursive: true });
    const dest = path.join(this.dir, a.file);
    if (fs.existsSync(dest) && this.state.verified === `${a.version}:${sha256(fs.readFileSync(dest))}`) return dest;
    this.state.status = 'downloading'; this.save();
    try {
      const buf = await this.get(a.url, 'buf');
      const sum = sha256(buf);
      if ((a.size && buf.length !== a.size) || (a.sha256 && sum !== a.sha256)) throw new Error('The download was changed or cut short, so it was thrown away');
      const bundle = JSON.parse((await this.get(a.attestationUrl, 'buf')).toString('utf8'));
      try {
        await verifyAttestation(bundle, sum, { cachePath: this.tufCache, sigstoreVerify: this.sigstoreVerify });
      } catch (e) {
        throw new Error(`The update couldn't be verified as built by Spoolink's release workflow, so it wasn't installed (${e.message})`);
      }
      fs.writeFileSync(dest, buf);
      this.state.verified = `${a.version}:${sum}`;
      this.state.status = 'ready'; this.state.readyVersion = a.version; this.state.error = null;
      return dest;
    } catch (e) {
      this.state.status = 'available'; this.state.error = e.message;
      throw e;
    } finally { this.save(); }
  }

  // Installs now if nothing is going on; otherwise says why it waits.
  async install({ manual = false } = {}) {
    if (manual) this.state.failedVersion = null;
    if (!this.canSelfUpdate) throw Object.assign(new Error('Only Spoolink installed with Spoolink-Setup.exe on Windows can update itself. Download the new installer from GitHub instead.'), { status: 400 });
    const busy = this.isBusy();
    if (busy) { this.state.status = 'waiting'; this.state.error = null; this.save(); if (manual) throw Object.assign(new Error(`${busy} Spoolink will update once that's done.`), { status: 409 }); return this.info(); }
    const exe = await this.download();
    const again = this.isBusy();
    if (again) { this.state.status = 'waiting'; this.save(); return this.info(); }
    const script = path.join(this.dir, 'run-update.ps1');
    fs.writeFileSync(script, updateScript({ installDir: this.installDir, exe, version: this.state.available.version, resultFile: path.join(this.dir, 'result.json') }));
    this.state.status = 'installing'; this.save();
    this.log.info?.(`[update] installing ${this.state.available.version}`);
    const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script], { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    return this.info();
  }

  async maybeInstall() {
    if (!this.state.auto || !this.canSelfUpdate || !this.state.available) return;
    if (this.state.failedVersion === this.state.available.version) return; // tried and rolled back: wait for the next version or a manual try
    try { await this.install(); } catch (e) { this.log.warn?.(`[update] ${e.message}`); }
  }
}

export function busyReason({ registry, slicer, queue }) {
  if (slicer?.jobs?.some((j) => j.state === 'queued' || j.state === 'slicing')) return 'A model is slicing.';
  if (slicer?.jobs?.some((j) => j.print && ['uploading', 'starting'].includes(j.print.state))) return 'A file is being sent to a printer.';
  for (const p of registry?.list || []) {
    const st = registry.status(p.id)?.state;
    if (BUSY.includes(st)) return `${p.name} is printing.`;
  }
  return null;
}

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

// PowerShell: back up, install quietly, check the new version answers,
// and put the old files back if it doesn't.
export function updateScript({ installDir, exe, version, resultFile }) {
  const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
  return `$ErrorActionPreference = 'Continue'
$inst = ${q(installDir)}
$exe = ${q(exe)}
$want = ${q(version)}
$result = ${q(resultFile)}
$prev = Join-Path $inst 'previous'
function Health { try { (Invoke-RestMethod -Uri 'http://localhost:8787/api/health' -TimeoutSec 3).version } catch { $null } }
function StopBridge {
  try { Invoke-RestMethod -Method Post -Uri 'http://localhost:8787/setup/quit' -TimeoutSec 3 | Out-Null } catch {}
  Start-Sleep -Seconds 2
  Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -like (Join-Path $inst 'node\\*') } | Stop-Process -Force -ErrorAction SilentlyContinue
}
Start-Sleep -Seconds 2
if (Test-Path $prev) { Remove-Item $prev -Recurse -Force -ErrorAction SilentlyContinue }
New-Item -ItemType Directory -Path $prev | Out-Null
foreach ($p in @('bridge', 'node', 'start-bridge.vbs', 'open-spoolink.vbs')) {
  $src = Join-Path $inst $p
  if (Test-Path $src) { Copy-Item $src -Destination $prev -Recurse -Force }
}
$proc = Start-Process -FilePath $exe -ArgumentList '/S' -PassThru -Wait
$ok = $false
for ($i = 0; $i -lt 45; $i++) {
  Start-Sleep -Seconds 2
  if ((Health) -eq $want) { $ok = $true; break }
}
if (-not $ok) {
  StopBridge
  foreach ($p in @('bridge', 'node')) { $d = Join-Path $inst $p; if (Test-Path $d) { Remove-Item $d -Recurse -Force -ErrorAction SilentlyContinue } }
  Copy-Item (Join-Path $prev '*') -Destination $inst -Recurse -Force
  Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\\wscript.exe') -ArgumentList '//nologo', ('"' + (Join-Path $inst 'start-bridge.vbs') + '"')
}
$r = @{ ok = $ok; version = $want; at = (Get-Date).ToString('o'); exitCode = $proc.ExitCode } | ConvertTo-Json
Set-Content -Path $result -Value $r -Encoding UTF8
if ($ok) { Remove-Item $prev -Recurse -Force -ErrorAction SilentlyContinue }
Remove-Item $exe -Force -ErrorAction SilentlyContinue
`;
}
