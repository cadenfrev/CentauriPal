// Link previews for model pages (Printables, MakerWorld, Thingiverse, ...).
// We read the page's Open Graph tags for a title and picture. If a site blocks
// us, we still save the link with a title guessed from the URL.
import dns from 'node:dns/promises';
import net from 'node:net';

export const SITES = [
  { host: /(^|\.)printables\.com$/, site: 'Printables' },
  { host: /(^|\.)makerworld\.com$/, site: 'MakerWorld' },
  { host: /(^|\.)thingiverse\.com$/, site: 'Thingiverse' },
  { host: /(^|\.)thangs\.com$/, site: 'Thangs' },
  { host: /(^|\.)cults3d\.com$/, site: 'Cults' },
  { host: /(^|\.)myminifactory\.com$/, site: 'MyMiniFactory' },
  { host: /(^|\.)grabcad\.com$/, site: 'GrabCAD' },
  { host: /(^|\.)crealitycloud\.com$/, site: 'Creality Cloud' },
  { host: /(^|\.)nexprint\.com$/, site: 'Nexprint' },
];

export function siteFor(hostname) {
  const h = hostname.toLowerCase().replace(/^www\./, '');
  return SITES.find((s) => s.host.test(h))?.site || h;
}

export function parseLink(raw) {
  let s = String(raw || '').trim();
  if (!s) throw Object.assign(new Error('Paste a link to a model page'), { status: 400 });
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch { throw Object.assign(new Error('That doesn\'t look like a link'), { status: 400 }); }
  if (!['http:', 'https:'].includes(u.protocol) || !u.hostname.includes('.')) throw Object.assign(new Error('That doesn\'t look like a link'), { status: 400 });
  u.hash = '';
  return u;
}

// "/model/123456-articulated-dragon" -> "Articulated dragon"
export function titleFromUrl(u) {
  const segs = u.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const thing = segs.find((x) => /^thing:\d+$/.test(x));
  if (thing) return `Thing ${thing.slice(6)}`;
  for (let i = segs.length - 1; i >= 0; i--) {
    const words = segs[i].replace(/^\d+[-_]?/, '').replace(/\.(html?|php)$/, '').replace(/[-_+]+/g, ' ').trim();
    if (words && !/^(models?|en|de|fr|es|files?|details?|designs?)$/i.test(words) && /[a-z]/i.test(words)) {
      return words[0].toUpperCase() + words.slice(1);
    }
  }
  return siteFor(u.hostname);
}

function isPrivate(ip) {
  if (net.isIPv6(ip)) {
    const l = ip.toLowerCase();
    if (l.startsWith('::ffff:')) return isPrivate(l.slice(7));
    return l === '::1' || l === '::' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80');
  }
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

const decode = (s) => s
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#x27;|&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));

export function readMeta(html, base) {
  const head = html.slice(0, 400_000);
  const meta = {};
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const key = (tag.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i) || [])[1];
    const content = (tag.match(/\bcontent\s*=\s*["']([^"']*)["']/i) || [])[1];
    if (key && content != null && !(key.toLowerCase() in meta)) meta[key.toLowerCase()] = decode(content).trim();
  }
  const titleTag = (head.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1];
  let image = meta['og:image'] || meta['og:image:url'] || meta['twitter:image'] || null;
  if (image) { try { image = new URL(image, base).toString(); } catch { image = null; } }
  if (image && !/^https?:/.test(image)) image = null;
  let title = meta['og:title'] || meta['twitter:title'] || (titleTag ? decode(titleTag).trim() : null);
  // Drop " | Printables.com", " - Thingiverse" and similar suffixes.
  if (title) title = title.replace(/\s*[|\-–—]\s*(printables(\.com)?|makerworld|thingiverse|thangs|cults|myminifactory|bambu lab)[^|]*$/i, '').trim();
  return { title: title || null, image, description: meta['og:description'] || meta.description || null };
}

export async function fetchPreview(rawUrl, { timeoutMs = 8000 } = {}) {
  const u = parseLink(rawUrl);
  const base = { url: u.toString(), site: siteFor(u.hostname), title: titleFromUrl(u), image: null, description: null };
  try {
    let current = u;
    for (let hop = 0; hop < 4; hop++) {
      // Never let a link make the bridge talk to the home network.
      const addrs = net.isIP(current.hostname) ? [{ address: current.hostname }] : await dns.lookup(current.hostname, { all: true });
      if (!addrs.length || addrs.some((a) => isPrivate(a.address))) return base;
      const res = await fetch(current, {
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CentauriAnywhere/1.3; link preview)', Accept: 'text/html,application/xhtml+xml' },
      });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        current = new URL(res.headers.get('location'), current);
        if (!['http:', 'https:'].includes(current.protocol)) return base;
        continue;
      }
      if (!res.ok || !(res.headers.get('content-type') || '').includes('html')) return base;
      const reader = res.body.getReader();
      let html = '';
      const dec = new TextDecoder();
      while (html.length < 400_000) {
        const { done, value } = await reader.read();
        if (done) break;
        html += dec.decode(value, { stream: true });
        if (/<\/head>/i.test(html)) break;
      }
      reader.cancel().catch(() => {});
      const meta = readMeta(html, current);
      // Bot walls return pages titled "Just a moment..." etc.
      const blocked = !meta.title || /just a moment|attention required|access denied|captcha/i.test(meta.title);
      return {
        ...base,
        title: blocked ? base.title : meta.title.slice(0, 200),
        image: blocked ? null : meta.image,
        description: blocked ? null : meta.description?.slice(0, 300) || null,
      };
    }
  } catch { /* offline or blocked: keep the guess from the URL */ }
  return base;
}
