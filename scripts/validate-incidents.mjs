#!/usr/bin/env node
// Validates every incident file against the schema, plus cross-file checks.
// Usage: node scripts/validate-incidents.mjs [--links] [files...]
//   --links  also request every URL and fail on anything that is not HTTP 200.
import { readFileSync, readdirSync } from 'node:fs';
import { join, basename } from 'node:path';
import { load as yamlLoad } from 'js-yaml';
import { incidentSchema } from '../src/lib/schema.ts';

const DIR = 'src/content/incidents';
const args = process.argv.slice(2);
const checkLinks = args.includes('--links');
const only = args.filter((a) => !a.startsWith('--'));
const files = (only.length ? only : readdirSync(DIR).filter((f) => f.endsWith('.yaml')).map((f) => join(DIR, f))).sort();

let errors = 0;
const fail = (file, msg) => { errors++; console.error(`✗ ${basename(file)}: ${msg}`); };
const ids = new Map();
const parsed = [];

for (const file of files) {
  let raw;
  try { raw = yamlLoad(readFileSync(file, 'utf8')); } catch (e) { fail(file, `YAML: ${e.message}`); continue; }
  const r = incidentSchema.safeParse(raw);
  if (!r.success) {
    for (const issue of r.error.issues) fail(file, `${issue.path.join('.')}: ${issue.message}`);
    continue;
  }
  const d = r.data;
  if (basename(file, '.yaml') !== d.id) fail(file, `id "${d.id}" does not match filename`);
  if (ids.has(d.id)) fail(file, `duplicate id, also in ${ids.get(d.id)}`);
  ids.set(d.id, file);
  const urls = [...d.sources, ...d.go_deeper].map((l) => l.url);
  if (new Set(urls).size !== urls.length) fail(file, 'duplicate URL across sources/go_deeper');
  parsed.push({ file, d });
}

if (checkLinks) {
  const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
  const jobs = parsed.flatMap(({ file, d }) => [...d.sources, ...d.go_deeper].map((l) => ({ file, url: l.url })));
  // Some sites (e.g. sec.gov) reject browser-like bots but accept a declared bot UA, so try both.
  const BOT_UA = 'FaultLineLinkChecker/1.0 (+https://example.com)';
  const statusOf = async (url, ua) => {
    const res = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': ua, Accept: 'text/html,*/*' }, signal: AbortSignal.timeout(30000) });
    await res.body?.cancel();
    return res.status;
  };
  const check = async ({ file, url }) => {
    try {
      let status = await statusOf(url, UA);
      if (status !== 200) status = await statusOf(url, BOT_UA);
      if (status !== 200) fail(file, `HTTP ${status} ${url}`);
    } catch (e) { fail(file, `fetch failed ${url}: ${e.cause?.code ?? e.message}`); }
  };
  for (let i = 0; i < jobs.length; i += 8) await Promise.all(jobs.slice(i, i + 8).map(check));
  console.log(`checked ${jobs.length} links`);
}

console.log(`${parsed.length}/${files.length} incident files valid${errors ? `, ${errors} problem(s)` : ''}`);
process.exit(errors ? 1 : 0);
