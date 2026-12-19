// Link previews for model pages, used in Home Wi-Fi mode where there is no
// bridge to fetch them. Mirrors bridge/src/links.js.
const SITES: [RegExp, string][] = [
  [/(^|\.)printables\.com$/, 'Printables'],
  [/(^|\.)makerworld\.com$/, 'MakerWorld'],
  [/(^|\.)thingiverse\.com$/, 'Thingiverse'],
  [/(^|\.)thangs\.com$/, 'Thangs'],
  [/(^|\.)cults3d\.com$/, 'Cults'],
  [/(^|\.)myminifactory\.com$/, 'MyMiniFactory'],
  [/(^|\.)grabcad\.com$/, 'GrabCAD'],
  [/(^|\.)crealitycloud\.com$/, 'Creality Cloud'],
  [/(^|\.)nexprint\.com$/, 'Nexprint'],
];

export function siteFor(hostname: string) {
  const h = hostname.toLowerCase().replace(/^www\./, '');
  return SITES.find(([re]) => re.test(h))?.[1] || h;
}

export function parseLink(raw: string): URL {
  let s = String(raw || '').trim();
  if (!s) throw new Error('Paste a link to a model page');
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  let u: URL;
  try { u = new URL(s); } catch { throw new Error("That doesn't look like a link"); }
  if (!['http:', 'https:'].includes(u.protocol) || !u.hostname.includes('.')) throw new Error("That doesn't look like a link");
  u.hash = '';
  return u;
}

export function titleFromUrl(u: URL) {
  const segs = u.pathname.split('/').filter(Boolean).map((x) => { try { return decodeURIComponent(x); } catch { return x; } });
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

const decode = (s: string) => s
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#x27;|&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));

export function readMeta(html: string, base: URL) {
  const head = html.slice(0, 400_000);
  const meta: Record<string, string> = {};
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const key = (tag.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i) || [])[1];
    const content = (tag.match(/\bcontent\s*=\s*["']([^"']*)["']/i) || [])[1];
    if (key && content != null && !(key.toLowerCase() in meta)) meta[key.toLowerCase()] = decode(content).trim();
  }
  const titleTag = (head.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1];
  let image: string | null = meta['og:image'] || meta['og:image:url'] || meta['twitter:image'] || null;
  if (image) { try { image = new URL(image, base).toString(); } catch { image = null; } }
  if (image && !/^https?:/.test(image)) image = null;
  let title: string | null = meta['og:title'] || meta['twitter:title'] || (titleTag ? decode(titleTag).trim() : null);
  if (title) title = title.replace(/\s*[|\-–—]\s*(printables(\.com)?|makerworld|thingiverse|thangs|cults|myminifactory|bambu lab)[^|]*$/i, '').trim();
  return { title: title || null, image, description: meta['og:description'] || meta.description || null };
}

export async function fetchPreview(raw: string) {
  const u = parseLink(raw);
  const base = { url: u.toString(), site: siteFor(u.hostname), title: titleFromUrl(u), image: null as string | null, description: null as string | null };
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(u.toString(), { signal: controller.signal, headers: { Accept: 'text/html' } });
    const html = await res.text();
    clearTimeout(timer);
    if (!res.ok) return base;
    const meta = readMeta(html, u);
    if (!meta.title || /just a moment|attention required|access denied|captcha/i.test(meta.title)) return base;
    return { ...base, title: meta.title.slice(0, 200), image: meta.image, description: meta.description?.slice(0, 300) || null };
  } catch {
    return base;
  }
}
