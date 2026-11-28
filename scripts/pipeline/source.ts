#!/usr/bin/env node
// Save source documents and "Go deeper" links for an incident being written. No AI here:
// every URL is fetched now, must return HTTP 200, and its readable text is saved, so the writer
// works only from pages that really exist.
//
//   node scripts/pipeline/source.ts add  <slug> <url> [--official]   save a source (S1, S2 ...)
//   node scripts/pipeline/source.ts link <slug> <url>                add a verified Go deeper link
//   node scripts/pipeline/source.ts show <slug>                      list what's saved
//
// --official marks a first-party postmortem the host list doesn't know (e.g. a company's own
// engineering blog). Known vendors, status pages and authorities are detected automatically.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fetchDoc, isOfficialUrl, isReputableUrl, factsSufficient, publisherFor } from './lib/sources.ts';
import { fetchText, htmlToText, decodeEntities, todayISO } from './lib/http.ts';
import { normalizeUrl } from './lib/existing.ts';
import { workDir, loadSources, loadLinks, writeJson, type SourceMeta } from './lib/work.ts';
import type { Link } from './lib/assemble.ts';

const MAX_SOURCES = 5;
const MAX_LINKS = 6;

export interface StepResult { ok: boolean; message: string }

const factsLine = (metas: SourceMeta[]) =>
  factsSufficient(metas)
    ? 'Facts rule: met (an official source, or two established outlets).'
    : 'Facts rule: NOT met yet. Needs one official postmortem/advisory, or two established outlets.';

export async function addSource(slug: string, url: string, forceOfficial = false): Promise<StepResult> {
  const dir = workDir(slug);
  const metas = loadSources(slug);
  if (metas.some((m) => normalizeUrl(m.url) === normalizeUrl(url))) return { ok: true, message: `Already saved.\n${factsLine(metas)}` };
  if (metas.length >= MAX_SOURCES) return { ok: false, message: `Already ${MAX_SOURCES} sources; that is plenty.` };
  const id = `S${metas.length + 1}`;
  const doc = await fetchDoc(url, id, forceOfficial || isOfficialUrl(url));
  if (!doc) return { ok: false, message: `Not usable: the page did not return HTTP 200 with readable text (or is under 600 characters). Try another URL.` };
  if (!doc.official && isOfficialUrl(doc.url)) doc.official = true; // redirected onto an official host
  if (metas.some((m) => normalizeUrl(m.url) === normalizeUrl(doc.url))) return { ok: true, message: `Already saved (same page after redirect).\n${factsLine(metas)}` };
  const header = `# ${doc.title}\nURL: ${doc.url}\nPublisher: ${doc.publisher}\nOfficial: ${doc.official ? 'yes' : 'no'}\nFetched: ${todayISO()}\n\n`;
  writeFileSync(join(dir, `${id}.md`), header + doc.text + '\n');
  const meta: SourceMeta = { id, url: doc.url, title: doc.title, publisher: doc.publisher, official: doc.official, fetched: todayISO(), chars: doc.text.length };
  metas.push(meta);
  writeJson(join(dir, 'sources.json'), metas);
  return {
    ok: true,
    message: `${id} saved: ${doc.title} (${doc.publisher}, ${doc.official ? 'official' : 'not official'}, ${doc.text.length} chars) -> ${join(dir, `${id}.md`)}\n${factsLine(metas)}`,
  };
}

export async function addLink(slug: string, url: string): Promise<StepResult> {
  const dir = workDir(slug);
  const links = loadLinks(slug);
  if (links.some((l) => normalizeUrl(l.url) === normalizeUrl(url))) return { ok: true, message: 'Already added.' };
  if (links.length >= MAX_LINKS) return { ok: false, message: `Already ${MAX_LINKS} links.` };
  if (loadSources(slug).some((m) => normalizeUrl(m.url) === normalizeUrl(url))) return { ok: false, message: 'That page is already a source; sources are listed separately.' };
  let link: Link;
  if (/^https?:\/\/(www\.|m\.)?(youtube\.com\/watch\?v=|youtu\.be\/)/.test(url)) {
    // YouTube's oEmbed endpoint is free and only answers 200 for real, public videos.
    const res = await fetchText(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`, { accept: 'application/json' });
    if (!res.ok) return { ok: false, message: `Video not found or not public (HTTP ${res.status}).` };
    const v = JSON.parse(res.body) as { title: string; author_name: string };
    const id = url.match(/(?:v=|youtu\.be\/)([\w-]{6,})/)?.[1];
    link = { title: decodeEntities(v.title), url: `https://www.youtube.com/watch?v=${id}`, type: 'video', source: `YouTube (${v.author_name})`, checked: todayISO() };
  } else {
    if (!isOfficialUrl(url) && !isReputableUrl(url)) {
      return { ok: false, message: 'Go deeper links must be official pages or established outlets (see the host lists in scripts/pipeline/lib/sources.ts).' };
    }
    const res = await fetchText(url);
    if (!res.ok) return { ok: false, message: `Link does not return HTTP 200 (got ${res.status}).` };
    const title = htmlToText(res.body).title || res.finalUrl;
    link = { title, url: res.finalUrl, type: isOfficialUrl(res.finalUrl) ? 'report' : 'article', source: publisherFor(res.finalUrl, title), checked: todayISO() };
  }
  links.push(link);
  writeJson(join(dir, 'links.json'), links);
  return { ok: true, message: `Link added: ${link.title} (${link.source}, ${link.type})` };
}

export function show(slug: string): string {
  const metas = loadSources(slug);
  const links = loadLinks(slug);
  return [
    `Sources for ${slug}:`,
    ...metas.map((m) => `  ${m.id}  ${m.official ? 'official ' : 'outlet   '} ${m.title} (${m.publisher})  ${m.url}`),
    factsLine(metas),
    `Go deeper links: ${links.length}`,
    ...links.map((l) => `  ${l.type.padEnd(8)} ${l.title} (${l.source})`),
  ].join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [cmd, slug, url] = process.argv.slice(2);
  const usage = 'usage: source.ts add <slug> <url> [--official] | link <slug> <url> | show <slug>';
  if (!slug || (cmd !== 'show' && !url)) { console.log(usage); process.exit(2); }
  let r: StepResult;
  if (cmd === 'add') r = await addSource(slug, url, process.argv.includes('--official'));
  else if (cmd === 'link') r = await addLink(slug, url);
  else if (cmd === 'show') r = { ok: true, message: show(slug) };
  else { console.log(usage); process.exit(2); }
  console.log(r.message);
  process.exit(r.ok ? 0 : 1);
}
