// Automatic updates for the Windows helper.
//
// New versions are published on GitHub as release "windows-<version>" with
// three files: the installer, latest.json (version, file name, SHA-256,
// size) and latest.json.sig, an Ed25519 signature of latest.json made in
// GitHub Actions with a key only the project owner holds. The helper only
// installs a file whose manifest is signed by that key and whose SHA-256
// matches, so a changed or swapped download is refused.
//
// It never installs while a printer is printing, a model is slicing or a
// file is being sent. A small PowerShell script runs the installer quietly,
// checks the new version starts, and puts the old one back if it doesn't.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

export const REPO = 'cadenfrev/CentauriPal';
export const UPDATE_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAV+ZbAa2xAgsfq8IF8zUbBSwx+SdXqwbT5f2Y/yvwVJ0=
-----END PUBLIC KEY-----`;

const CHECK_EVERY = 6 * 3600e3;
const TRY_INSTALL_EVERY = 10 * 60e3;
const BUSY = ['printing', 'paused', 'pausing', 'preparing', 'stopping', 'busy'];

export function newer(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
}

export function verifyManifest(manifestBuf, sigB64, publicKey = UPDATE_PUBLIC_KEY) {
  try {
    const sig = Buffer.from(String(sigB64).trim(), 'base64');
    return sig.length === 64 && crypto.verify(null, manifestBuf, crypto.createPublicKey(publicKey), sig);
  } catch { return false; }
}

export class Updater {
  constructor({ dataDir, version, log = console, fetchImpl = fetch, isBusy = () => null, installDir = null, platform = process.platform, publicKey = UPDATE_PUBLIC_KEY }) {
    this.publicKey = publicKey;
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
      const asset = (n) => best.r.assets.find((a) => a.name === n);
      const mf = asset('latest.json'), sig = asset('latest.json.sig');
      if (!mf || !sig) throw new Error(`Version ${best.v} isn't signed, so it won't be installed automatically`);
      const manifestBuf = await this.get(mf.browser_download_url, 'buf');
      const sigText = (await this.get(sig.browser_download_url, 'buf')).toString('utf8');
      if (!verifyManifest(manifestBuf, sigText, this.publicKey)) throw new Error(`The signature on version ${best.v} doesn't match, so it won't be installed`);
      const manifest = JSON.parse(manifestBuf.toString('utf8'));
      if (manifest.version !== best.v || !/^Spoolink-Setup-[\d.]+\.exe$/.test(manifest.file) || !/^[a-f0-9]{64}$/.test(manifest.sha256)) throw new Error('The update description is not valid');
      const exe = asset(manifest.file);
      if (!exe) throw new Error(`The installer for ${best.v} is missing`);
      this.state.available = { version: best.v, file: manifest.file, sha256: manifest.sha256, size: manifest.size, url: exe.browser_download_url, notes: String(manifest.notes || '').slice(0, 2000), publishedAt: best.r.published_at };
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
    if (fs.existsSync(dest) && sha256(fs.readFileSync(dest)) === a.sha256) return dest;
    this.state.status = 'downloading'; this.save();
    try {
      const buf = await this.get(a.url, 'buf');
      if ((a.size && buf.length !== a.size) || sha256(buf) !== a.sha256) throw new Error('The download was changed or cut short, so it was thrown away');
      fs.writeFileSync(dest, buf);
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
