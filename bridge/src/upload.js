// Sending sliced files to printers.
//
// Centauri Carbon: plain HTTP on port 80, POST /uploadFile/upload as
// multipart form data in 1 MiB chunks, every chunk carrying the whole
// file's MD5 (format from Elegoo's elegoo-link SDK, as documented by
// pycentauri). It runs apart from the SDCP socket, so it can't upset a print.
//
// Bambu Lab: FTPS (implicit TLS, port 990) as user bblp with the access
// code, onto the SD card.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { Client as FtpClient } from 'basic-ftp';

const CHUNK = 1024 * 1024;

function md5File(file) {
  const h = crypto.createHash('md5');
  h.update(fs.readFileSync(file));
  return h.digest('hex');
}

export async function uploadElegoo({ ip, port = 80, file, remoteName, onProgress, fetchImpl = fetch }) {
  const size = fs.statSync(file).size;
  if (!size) throw new Error('The sliced file is empty');
  const md5 = md5File(file);
  const uuid = crypto.randomUUID().replace(/-/g, '');
  const fd = fs.openSync(file, 'r');
  try {
    for (let offset = 0; offset < size; offset += CHUNK) {
      const len = Math.min(CHUNK, size - offset);
      const chunk = Buffer.alloc(len);
      fs.readSync(fd, chunk, 0, len, offset);
      const form = new FormData();
      form.append('Check', '1');
      form.append('S-File-MD5', md5);
      form.append('Offset', String(offset));
      form.append('Uuid', uuid);
      form.append('TotalSize', String(size));
      form.append('File', new Blob([chunk], { type: 'application/octet-stream' }), remoteName);
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 60_000);
      let res;
      try {
        res = await fetchImpl(`http://${ip}:${port}/uploadFile/upload`, { method: 'POST', body: form, signal: ctrl.signal });
      } catch (e) {
        throw new Error(`Couldn't reach the printer to send the file (${e.name === 'AbortError' ? 'timed out' : e.message})`);
      } finally { clearTimeout(t); }
      const text = await res.text();
      let body = null;
      try { body = JSON.parse(text); } catch { /* not JSON */ }
      if (!res.ok || body?.code !== '000000') {
        throw new Error(`The printer refused the file upload${body?.messages ? `: ${JSON.stringify(body.messages)}` : res.ok ? '' : ` (HTTP ${res.status})`}`);
      }
      onProgress?.((offset + len) / size);
    }
  } finally {
    fs.closeSync(fd);
  }
  return remoteName;
}

export async function uploadBambu({ ip, accessCode, port = 990, file, remoteName, onProgress, timeoutMs = 120_000 }) {
  const client = new FtpClient(timeoutMs);
  const size = fs.statSync(file).size;
  try {
    await client.access({
      host: ip, port, user: 'bblp', password: accessCode,
      secure: 'implicit',
      secureOptions: { rejectUnauthorized: false, maxVersion: 'TLSv1.2' },
    });
    if (onProgress) client.trackProgress((info) => onProgress(Math.min(1, info.bytes / size)));
    await client.uploadFrom(file, `/${path.basename(remoteName)}`);
  } catch (e) {
    const msg = /530|login/i.test(e.message) ? 'The printer rejected the access code' : e.message;
    throw new Error(`Couldn't send the file to the printer: ${msg}`);
  } finally {
    client.close();
  }
  return remoteName;
}
