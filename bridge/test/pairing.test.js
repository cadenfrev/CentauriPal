import test from 'node:test';
import assert from 'node:assert/strict';
import { Pairing, isLocalRequest } from '../src/pairing.js';

const quiet = { info() {} };
const req = (ip, headers = {}) => ({ socket: { remoteAddress: ip }, headers });

test('the right code pairs once', () => {
  const p = new Pairing({ token: 't', port: 8787, log: quiet });
  const { code } = p.current();
  assert.match(code, /^\d{6}$/);
  assert.equal(p.check(code.slice(0, 3) + ' ' + code.slice(3)), true);
  assert.ok(p.lastPaired);
  assert.equal(p.check(code), false, 'a used code stops working');
});

test('no code works until the setup page asks for one', () => {
  const p = new Pairing({ token: 't', port: 8787, log: quiet });
  for (let i = 0; i < 10; i++) assert.equal(p.check(String(i).repeat(6)), false);
  assert.equal(p.code, null);
});

test('five wrong guesses burn the code', () => {
  const p = new Pairing({ token: 't', port: 8787, log: quiet });
  const { code } = p.current();
  const wrong = code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) assert.equal(p.check(wrong), false);
  assert.equal(p.check(code), false);
});

test('too many wrong guesses in an hour lock pairing', () => {
  const p = new Pairing({ token: 't', port: 8787, log: quiet });
  for (let round = 0; round < 4; round++) {
    const { code } = p.current();
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) p.check(wrong);
  }
  const { code } = p.current();
  assert.equal(p.check(code), false, 'locked even with the right code');
  p.failures = p.failures.map((t) => t - 61 * 60_000);
  assert.equal(p.check(code), true, 'unlocks after an hour');
});

test('expired codes do not work', () => {
  const p = new Pairing({ token: 't', port: 8787, log: quiet });
  const { code } = p.current();
  p.expires = Date.now() - 1;
  assert.equal(p.check(code), false);
});

test('setup page is only for this computer', () => {
  assert.equal(isLocalRequest(req('127.0.0.1')), true);
  assert.equal(isLocalRequest(req('::ffff:127.0.0.1')), true);
  assert.equal(isLocalRequest(req('::1')), true);
  assert.equal(isLocalRequest(req('192.168.1.20')), false);
  assert.equal(isLocalRequest(req('127.0.0.1', { 'x-forwarded-for': '1.2.3.4' })), false);
  assert.equal(isLocalRequest(req('127.0.0.1', { 'tailscale-funnel-request': '?1' })), false);
});
