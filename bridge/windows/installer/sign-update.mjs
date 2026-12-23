// Writes latest.json (version, installer name, SHA-256, size) next to the
// installer and signs it with the update key from SPOOLINK_UPDATE_KEY.
// Run in GitHub Actions; the key is a repository secret, never in the repo.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const [dir, version] = process.argv.slice(2);
const key = process.env.SPOOLINK_UPDATE_KEY;
if (!key) { console.log('SPOOLINK_UPDATE_KEY is not set: this release will not update installed copies automatically.'); process.exit(0); }
const file = `Spoolink-Setup-${version}.exe`;
const buf = fs.readFileSync(path.join(dir, file));
const manifest = Buffer.from(JSON.stringify({
  version, file, size: buf.length,
  sha256: crypto.createHash('sha256').update(buf).digest('hex'),
  notes: process.env.UPDATE_NOTES || '',
}, null, 2));
const sig = crypto.sign(null, manifest, crypto.createPrivateKey(key.replace(/\\n/g, '\n'))).toString('base64');
// The signature must match the key the helper trusts.
const pub = fs.readFileSync(new URL('../../src/updater.js', import.meta.url), 'utf8').match(/-----BEGIN PUBLIC KEY-----[\s\S]+?-----END PUBLIC KEY-----/)[0];
if (!crypto.verify(null, manifest, crypto.createPublicKey(pub), Buffer.from(sig, 'base64'))) { console.error('The update key does not match the public key in updater.js'); process.exit(1); }
fs.writeFileSync(path.join(dir, 'latest.json'), manifest);
fs.writeFileSync(path.join(dir, 'latest.json.sig'), sig);
console.log(`Signed ${file}`);
