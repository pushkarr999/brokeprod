#!/usr/bin/env node
// Monthly link re-check (spec section 8): every source and go-deeper URL must still return 200.
// Writes pipeline/out/link-report.md and exits 1 if any link is dead, so the workflow can open
// an issue. With --update-checked, refreshes the `checked:` dates in files whose links all passed
// (a line-level edit, so hand-written formatting is untouched).
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { load as yamlLoad } from 'js-yaml';
import { checkUrl, todayISO } from './lib/http.ts';
import { INCIDENT_DIR } from './lib/existing.ts';
import { OUT_DIR } from './lib/summary.ts';

const update = process.argv.includes('--update-checked');
const files = readdirSync(INCIDENT_DIR).filter((f) => f.endsWith('.yaml')).sort();
const dead: { file: string; url: string; status: number }[] = [];
let checked = 0;
let refreshed = 0;

for (const f of files) {
  const path = join(INCIDENT_DIR, f);
  const raw = readFileSync(path, 'utf8');
  const d = yamlLoad(raw) as { sources: { url: string }[]; go_deeper?: { url: string }[] };
  const urls = [...d.sources, ...(d.go_deeper ?? [])].map((l) => l.url);
  const statuses = await Promise.all(urls.map((u) => checkUrl(u)));
  checked += urls.length;
  statuses.forEach((s, i) => { if (s !== 200) dead.push({ file: f, url: urls[i], status: s }); });
  if (update && statuses.every((s) => s === 200)) {
    const next = raw.replace(/^(\s*checked:\s*)"?\d{4}-\d{2}-\d{2}"?\s*$/gm, `$1${todayISO()}`);
    if (next !== raw) { writeFileSync(path, next); refreshed++; }
  }
}

const lines = [`## Monthly link check ${todayISO()}`, '', `Checked ${checked} links across ${files.length} incidents.`, ''];
if (dead.length) {
  lines.push(`**${dead.length} dead link(s)** need a replacement from a real, fetched page (never a guessed URL):`, '', '| Incident | URL | Status |', '|---|---|---|');
  for (const x of dead) lines.push(`| \`${x.file.replace('.yaml', '')}\` | ${x.url} | ${x.status || 'no response'} |`);
} else {
  lines.push('All links returned HTTP 200.');
}
if (update) lines.push('', `Refreshed checked dates in ${refreshed} file(s).`);
mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(`${OUT_DIR}/link-report.md`, lines.join('\n') + '\n');
console.log(lines.join('\n'));
process.exit(dead.length ? 1 : 0);
