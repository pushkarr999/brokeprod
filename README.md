# Fault Line

A game-like site for learning from real tech outages, security breaches, vulnerabilities and supply chain attacks. Each incident is explained at three reading depths, replayed step by step, and turned into quiz and interview practice. See [the product spec](./Learn%20From%20Failure%20%E2%80%93%20Product%20Spec%20for%20Claude%20Code.md).

> "Fault Line" is a working name taken from the repo folder. The site name and domain are still open questions (spec §15).

## Run it

```bash
npm install
npm run dev          # http://localhost:4321 (search falls back to simple matching in dev)
npm run build        # static site in dist/ + Pagefind search index
npm run preview      # serve the production build (full-text search works here)
```

## Checks

```bash
npm run check        # astro check (types) + incident schema validation
npm run check:links  # schema validation + every source/go-deeper URL must return HTTP 200
npm run smoke        # desktop + mobile browser smoke test against a running preview
```

`npm run smoke` drives Chromium through `playwright-core`. It looks for a Playwright Chromium in `~/.cache/ms-playwright`, or set `CHROME_PATH`.

## Content

One YAML file per incident in [src/content/incidents/](src/content/incidents/). The schema lives in [src/lib/schema.ts](src/lib/schema.ts) and follows spec §5–6, with fixed vocabularies in [src/lib/taxonomy.ts](src/lib/taxonomy.ts).

Rules for every incident (spec §8–9 and §14):

- Use only facts from the cited sources. Anything unknown is written as `not disclosed`.
- Every URL must come from a page that was actually fetched, and must return HTTP 200 (`npm run check:links`).
- Each source records its `type` (postmortem, report, advisory, article, video), publisher and the date it was last checked.
- `status: published` puts it on the site; `reviewed_by_owner` stays `false` until the owner signs off.

The validator also checks that the id matches the filename, `date` matches `date_precision`, replay steps are numbered 1..n, every replay `connection` names a component used in that incident, at least 3 steps are marked `quick`, and quiz answers are in range.

**YAML gotchas:** quote any line that contains `: ` (colon + space), and don't put commas in replay component names: `connections: [A, B]` is a list.

## What's built (Phase 1)

- **Home:** four "worlds" (one per incident type) with incidents as numbered level tiles, ordered easiest first, plus a featured classic and the most recent incidents.
- **Incident page:** quick / engineer / deep-dive tabs (keyboard accessible, choice remembered), replay step list (quick depth shows key steps only), impact, lessons, quiz and interview answers behind reveal buttons, sources with check dates, and related incidents by shared root cause.
- **Explore:** a timeline from 1988 to today with markers sized by severity. Filter by type, root cause, company, technology, difficulty and era; the URL keeps the filter state so you can share it. Pagefind full-text search.
- **Seed archive:** 53 incidents, 1988–2025, written from official postmortems, government advisories (CISA, NVD, SEC, UK NAO), vendor reports and Wikipedia.

## Project layout

```
src/content/incidents/   incident YAML files
src/lib/                 schema, taxonomy, data helpers
src/pages/               index, explore, incidents/[id], 404
src/components/          cards, badges, severity meter, logo
src/styles/global.css    design tokens + RPG-window look
scripts/                 validate-incidents.mjs, smoke.mjs
```
