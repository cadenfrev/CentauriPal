// Pairing a phone with a short code instead of typing the long token.
//
// The setup page (only reachable on the computer itself) shows a 6-digit
// code and a QR code. The phone sends the code to /api/pair and gets the
// real token back, plus every address it can use to reach this computer:
// its home network address and, if Tailscale Funnel is on, its public one.
import os from 'node:os';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';

const CODE_TTL_MS = 10 * 60_000;
const MAX_TRIES = 5;
const MAX_FAILURES_PER_HOUR = 20;

export class Pairing {
  constructor({ token, port, log = console }) {
    this.token = token;
    this.port = port;
    this.log = log;
    this.code = null;
    this.expires = 0;
    this.tries = 0;
    this.failures = []; // times of wrong guesses, for the hourly limit
    this.lastPaired = null;
  }

  // Called by the setup page on this computer. A code only exists while that
  // page is open (it asks every few seconds), so nobody on the internet can
  // pair while you aren't looking at it.
  current() {
    if (!this.code || Date.now() > this.expires) this.rotate();
    return { code: this.code, expiresAt: this.expires };
  }

  rotate() {
    this.code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    this.expires = Date.now() + CODE_TTL_MS;
    this.tries = 0;
  }

  burn() {
    this.code = null;
    this.expires = 0;
    this.tries = 0;
  }

  locked() {
    const hourAgo = Date.now() - 60 * 60_000;
    this.failures = this.failures.filter((t) => t > hourAgo);
    return this.failures.length >= MAX_FAILURES_PER_HOUR;
  }

  // True on a match. A few wrong guesses burn the code, and too many in an
  // hour stop pairing for a while, so the code can't be guessed even though
  // the bridge is reachable from the internet.
  check(given) {
    if (this.locked()) return false;
    if (!this.code || Date.now() > this.expires) return false;
    const g = String(given || '').replace(/\D/g, '');
    const ok = g.length === 6 && crypto.timingSafeEqual(Buffer.from(g), Buffer.from(this.code));
    if (ok) {
      this.burn();
      this.lastPaired = Date.now();
      return true;
    }
    this.failures.push(Date.now());
    if (++this.tries >= MAX_TRIES) {
      this.log.info?.('[pair] too many wrong codes, made a new one');
      this.burn();
    }
    return false;
  }
}

// Requests from the computer itself, not ones relayed in by Tailscale
// Funnel (which also arrive from 127.0.0.1, but carry forwarding headers).
export function isLocalRequest(req) {
  const ip = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  const loop = ip === '127.0.0.1' || ip === '::1';
  const proxied = req.headers['x-forwarded-for'] || req.headers['tailscale-funnel-request'] || req.headers['cf-connecting-ip'] || req.headers['forwarded'];
  return loop && !proxied;
}

export function lanUrls(port) {
  const out = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    if (/tailscale|vethernet|docker|vmware|virtualbox|wsl|zerotier|loopback/i.test(name)) continue;
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)) out.push(`http://${a.address}:${port}`);
    }
  }
  return out;
}

// ---------- Tailscale ----------

const TS_PATHS = {
  win32: ['C:\\Program Files\\Tailscale\\tailscale.exe', 'C:\\Program Files (x86)\\Tailscale\\tailscale.exe'],
  darwin: ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale'],
  linux: ['/usr/bin/tailscale', '/usr/local/bin/tailscale'],
};

export function findTailscale() {
  if (process.env.TAILSCALE_BIN) return process.env.TAILSCALE_BIN;
  return (TS_PATHS[process.platform] || []).find((p) => fs.existsSync(p)) || 'tailscale';
}

function run(bin, args, timeout = 8000) {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout, windowsHide: true }, (err, stdout, stderr) => resolve({ err, out: String(stdout || ''), errOut: String(stderr || '') }));
  });
}

// { installed, loggedIn, name, funnel, url }
export async function tailscaleState(port) {
  if (process.env.PUBLIC_URL) return { installed: true, loggedIn: true, funnel: true, url: process.env.PUBLIC_URL.replace(/\/+$/, ''), manual: true };
  const bin = findTailscale();
  const st = await run(bin, ['status', '--json']);
  if (st.err && /ENOENT|not recognized|not found/i.test(`${st.err.message} ${st.errOut}`)) return { installed: false };
  let status;
  try { status = JSON.parse(st.out); } catch { return { installed: true, loggedIn: false }; }
  const name = String(status?.Self?.DNSName || '').replace(/\.$/, '');
  const loggedIn = status?.BackendState === 'Running' && !!name;
  if (!loggedIn) return { installed: true, loggedIn: false };
  const fs_ = await run(bin, ['funnel', 'status', '--json']);
  let funnel = false;
  try {
    const j = JSON.parse(fs_.out || '{}');
    const allow = j.AllowFunnel || {};
    const web = JSON.stringify(j.Web || {});
    funnel = Object.keys(allow).some((k) => allow[k] && k.startsWith(name)) && web.includes(`:${port}`);
  } catch { /* older tailscale */ }
  return { installed: true, loggedIn: true, name, funnel, url: funnel ? `https://${name}` : null };
}

// The link Tailscale prints for a step that needs you: approving Funnel or
// HTTPS for the tailnet (login.tailscale.com/f/...), or a help page such as
// tailscale.com/s/no-funnel when the tailnet's policy blocks Funnel.
export function tailscaleLink(text) {
  const urls = String(text).match(/https:\/\/[^\s"'<>]*tailscale\.com\/[^\s"'<>]*/g) || [];
  const u = urls.find((x) => x.includes('login.tailscale.com')) || urls[0];
  return u ? u.replace(/[.,;:)\]]+$/, '') : null;
}

// Starts Tailscale's sign-in and hands back the link to open. The CLI keeps
// running in the bridge and finishes by itself once you sign in.
let loginRun = null;
export function startTailscaleLogin() {
  if (loginRun && Date.now() - loginRun.at < 5 * 60_000 && loginRun.link) return Promise.resolve(loginRun.link);
  return new Promise((resolve) => {
    let text = '';
    let done = false;
    let child;
    const finish = (link) => { if (!done) { done = true; if (link) loginRun = { link, at: Date.now() }; resolve(link); } };
    try {
      child = spawn(findTailscale(), ['up', '--timeout=0s'], { windowsHide: true });
    } catch { finish(null); return; }
    const killer = setTimeout(() => child.kill(), 15 * 60_000);
    const onData = (d) => {
      text += d;
      const link = text.match(/https:\/\/login\.tailscale\.com\/\S+/)?.[0];
      if (link) finish(link);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', () => { clearTimeout(killer); finish(null); });
    child.on('close', () => { clearTimeout(killer); loginRun = null; finish(null); });
    setTimeout(() => finish(null), 20_000);
  });
}

// Turns on Funnel for the bridge port. The first time, Tailscale may print a
// link to approve Funnel for the tailnet; that link is passed back.
// Runs `tailscale funnel --bg PORT`. When Funnel still has to be allowed for
// the tailnet the CLI prints an approval link and waits; we hand the link back
// right away and leave the CLI waiting (up to 10 minutes) so it finishes by
// itself once the link is approved.
export function enableFunnel(port) {
  return new Promise((resolve) => {
    let text = '';
    let done = false;
    const finish = (r) => { if (!done) { done = true; resolve(r); } };
    let child;
    try {
      child = spawn(findTailscale(), ['funnel', '--bg', String(port)], { windowsHide: true });
    } catch (e) {
      finish({ ok: false, link: null, message: String(e.message || e) });
      return;
    }
    const killer = setTimeout(() => child.kill(), 10 * 60_000);
    const onData = (d) => {
      text += d;
      const link = tailscaleLink(text);
      if (link) finish({ ok: false, pending: true, link, message: text.trim().slice(0, 600) });
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (e) => { clearTimeout(killer); finish({ ok: false, link: null, message: String(e.message || e) }); });
    child.on('close', (code) => {
      clearTimeout(killer);
      finish({ ok: code === 0, link: null, message: text.trim().slice(0, 600) });
    });
    setTimeout(() => finish({ ok: false, pending: true, link: null, message: text.trim().slice(0, 600) || 'Still waiting for Tailscale...' }), 25_000);
  });
}
