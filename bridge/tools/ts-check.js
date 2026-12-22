// Used by the Windows installer's "Away from home" page to check and fix
// each Tailscale step. Prints one line: STATE|detail
//   NOTAILSCALE|            Tailscale isn't installed
//   SIGNIN|                 installed, not signed in
//   FUNNEL|<approval link>  signed in, Funnel not on yet (link if Tailscale gave one)
//   READY|<https address>   Funnel is on: the app works from anywhere
// Usage: node ts-check.js check | login | funnel   [port]
import { spawn } from 'node:child_process';
import { tailscaleState, enableFunnel, findTailscale } from '../src/pairing.js';

const [action = 'check', portArg] = process.argv.slice(2);
const port = Number(portArg) || 8787;
const say = (state, detail = '') => { process.stdout.write(`${state}|${detail}\n`); process.exit(0); };

async function state() {
  const ts = await tailscaleState(port).catch(() => ({ installed: false }));
  if (!ts.installed) return ['NOTAILSCALE'];
  if (!ts.loggedIn) return ['SIGNIN'];
  if (!ts.funnel) return ['FUNNEL'];
  return ['READY', ts.url];
}

// Starts Tailscale's sign-in and hands back the link to open. The CLI keeps
// waiting in the background and finishes by itself once you sign in.
function login() {
  return new Promise((resolve) => {
    let text = '';
    let child;
    try {
      child = spawn(findTailscale(), ['up', '--timeout=0s'], { windowsHide: true, detached: true });
    } catch { resolve(null); return; }
    const done = (v) => { resolve(v); try { child.stdout.destroy(); child.stderr.destroy(); child.unref(); } catch {} };
    const onData = (d) => {
      text += d;
      const link = text.match(/https:\/\/login\.tailscale\.com\/\S+/)?.[0];
      if (link) done(link);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', () => done(null));
    child.on('close', () => done(null));
    setTimeout(() => done(null), 20_000);
  });
}

const [st, detail] = await state();
if (action === 'login' && st === 'SIGNIN') {
  const link = await login();
  say('SIGNIN', link || '');
}
if (action === 'funnel' && st === 'FUNNEL') {
  const r = await enableFunnel(port);
  if (r.ok) { const [s2, d2] = await state(); say(s2, d2 || ''); }
  say('FUNNEL', r.link || '');
}
say(st, detail || '');
