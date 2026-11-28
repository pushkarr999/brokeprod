// Fetching pages, extracting readable text, and checking that links return HTTP 200.

export const BROWSER_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
// Some sites (e.g. sec.gov) reject browser-like bots but accept a declared bot UA.
export const BOT_UA = 'BrokeProdLinkChecker/1.0 (+https://github.com/pushkarr999/brokeprod)';

export interface Fetched {
  ok: boolean;
  status: number;
  finalUrl: string;
  contentType: string;
  body: string;
}

export async function fetchText(url: string, opts: { ua?: string; timeoutMs?: number; accept?: string } = {}): Promise<Fetched> {
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      headers: {
        'User-Agent': opts.ua ?? BROWSER_UA,
        Accept: opts.accept ?? 'text/html,application/xhtml+xml,application/xml,application/json;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en',
      },
      signal: AbortSignal.timeout(opts.timeoutMs ?? 30000),
    });
    const body = await res.text();
    return { ok: res.status === 200, status: res.status, finalUrl: res.url || url, contentType: res.headers.get('content-type') ?? '', body };
  } catch (e) {
    return { ok: false, status: 0, finalUrl: url, contentType: '', body: String((e as Error)?.message ?? e) };
  }
}

/** HTTP 200 check with a bot-UA retry. Returns the final status. */
export async function checkUrl(url: string): Promise<number> {
  const attempt = async (ua: string) => {
    try {
      const res = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': ua, Accept: 'text/html,*/*' }, signal: AbortSignal.timeout(30000) });
      await res.body?.cancel();
      return res.status;
    } catch {
      return 0;
    }
  };
  const first = await attempt(BROWSER_UA);
  return first === 200 ? 200 : attempt(BOT_UA);
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
export function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}

/** Crude but dependable HTML -> readable text: drops scripts/nav/footers, keeps headings and list items. */
export function htmlToText(html: string): { title: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = decodeEntities((titleMatch?.[1] ?? '').replace(/\s+/g, ' ').trim());
  // prefer <article> or <main> when present
  const scope = html.match(/<article[\s\S]*<\/article>/i)?.[0] ?? html.match(/<main[\s\S]*<\/main>/i)?.[0] ?? html;
  let t = scope
    .replace(/<(script|style|noscript|svg|nav|footer|header|form|iframe)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(h[1-4])[^>]*>/gi, '\n## ')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<(br|p|div|tr|pre|blockquote|section)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  t = decodeEntities(t)
    .replace(/[ \t ]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .replace(/^\s*-\s*$/gm, '')
    .trim();
  return { title, text: t };
}

export function hostname(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

export function todayISO(d = new Date()): string {
  return d.toISOString().slice(0, 10);
}
