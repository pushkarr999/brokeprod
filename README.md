# Broke Prod

A game-like site for learning from real tech outages, security breaches, vulnerabilities and supply chain attacks. Each incident is explained at three reading depths, replayed step by step, and turned into quiz and interview practice. See [the product spec](./Learn%20From%20Failure%20%E2%80%93%20Product%20Spec%20for%20Claude%20Code.md).

> Live at **https://brokeprod.pages.dev** (Cloudflare Pages, deployed from `main`). `brokeprod.com` is available if a custom domain is wanted later.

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

## What's built (Phase 2)

- **Replay player** (spec §6):
  - **Display:** a diagram of the incident's components drawn with 8×8 pixel-art icons, coloured by state as the failure spreads, with arrows to what each step affects. A clickable step timeline sits underneath.
  - **Controls:** play/pause, next, previous, restart and speed. Keyboard (← → space Home) and swipe on touch screens.
  - **Predict mode:** asks "What breaks next?" before failing steps. The options come from the incident's own components, generated at build time, and the hint arrows are hidden until you answer.
  - **Depth and fallback:** quick depth plays the key steps only. The server-rendered step list stays as the no-JavaScript fallback.
- **Quiz:** clickable answers with instant feedback and explanations, saved per incident.
- **Interview prep:** after revealing the model answer, rate yourself got it / partly / missed.
- **XP and levels** (Intern → Principal), saved in `localStorage`:

  | Action | XP |
  |---|---|
  | Read a depth to the end (quick 10, engineer 20, deep 30) | × 0.8 to 1.6 by severity |
  | Finish a replay | 15 |
  | Correct prediction | 5 |
  | Correct quiz answer | 10 |
  | Interview self-rating (got it / partly / missed) | 10 / 6 / 3 |

  Each award counts once per incident. Reading XP needs the end of the text on screen and a minimum time on the tab, based on its length.
- **Badges:** 21 badges covering root-cause families, the pre-2000 era, completing each world, and skills (predictions, quiz, interview, deep dives).
- **Progress everywhere:** a level and XP bar in the header, pop-ups for XP, level-ups and badges, stars on cleared tiles and timeline entries, and a "continue / up next" card on the home page. The profile page shows your level ladder, stats, progress per world, badges, incidents in progress, and a reset button.

An incident counts as **cleared** once you've read at least one depth and answered every quiz question.

Rules live in [src/lib/game.ts](src/lib/game.ts) (pure, shared). Browser storage and awards are in [src/scripts/progress.ts](src/scripts/progress.ts), and the player is [src/scripts/replay.ts](src/scripts/replay.ts).

## What's built (Phase 3): content automation

Everything runs in GitHub Actions. You review and merge pull requests; merging publishes.

| Workflow | When | What it does |
|---|---|---|
| `collect.yml` | daily | Reads every feed and caches the last 10 days of items (news feeds only list their latest few stories). |
| `weekly.yml` | Mondays 06:00 UTC | The spec §10 pipeline, then opens a PR with new incident files and a review summary. |
| `backfill.yml` | manual | Runs the same pipeline over 292 archive postmortems, 25 per run, and opens one PR per batch. |
| `link-check.yml` | 1st of the month | Re-checks every link. Opens an issue for dead ones and a PR refreshing `checked` dates. |
| `ci.yml` | every PR / push | Type check, schema check, pipeline tests, site build, and HTTP 200 check on links in changed files. |

**Weekly pipeline** ([scripts/pipeline/run.ts](scripts/pipeline/run.ts)):

1. **Fetch:** 11 verified feeds (Cloudflare, Google Cloud, AWS post-event summaries, GitHub availability, Meta, Slack, Azure, CISA KEV, GitHub critical advisories, BleepingComputer, The Record), plus the daily inbox.
2. **Filter:** drop duplicates of existing incidents (same URL, same CVE, or similar title + company + date). Score each item with keyword heuristics. Then Claude triages the shortlist into generate / watch / skip.
3. **Wait for facts:** a real web search looks for the official postmortem or advisory. An entry is generated only with at least one official source or two established outlets. Otherwise it goes to the watch queue in `pipeline/state.json` for up to 6 weeks.
4. **Generate:** Claude writes every field from the fetched source text only, as structured output, with unknowns as "not disclosed". The prompt includes the house style and an example entry.
5. **Links:** go-deeper articles come only from search results (never model text) and must return HTTP 200 and match the incident. YouTube videos come from the Data API and are kept only if the title clearly matches.
6. **Validate:** the site's strict schema, with one repair round, then live link checks.
7. **PR:** files, plus a summary listing sources and the model's "check before merging" notes.

**Run locally:**

```bash
npm run test:pipeline                 # unit + integration tests (fake Claude, no network)
npm run pipeline:dry                  # read live feeds, show the shortlist; no API calls, no writes
ANTHROPIC_API_KEY=... npm run pipeline:weekly -- --max 2 --budget 2
node scripts/pipeline/backfill.ts build                       # rebuild the archive queue
ANTHROPIC_API_KEY=... node scripts/pipeline/backfill.ts run --batch 3 --budget 3
npm run pipeline:links                # monthly link check
```

**Setup (owner):**

1. Push the repo to GitHub.
2. In Settings → Actions → General, allow GitHub Actions to create pull requests.
3. Add repository secrets:
   - `ANTHROPIC_API_KEY` (required).
   - `YOUTUBE_API_KEY` (optional; videos are skipped without it).
   - `PIPELINE_PR_TOKEN` (optional). A fine-grained token with contents and pull-request write access, so CI also runs on the bot's PRs; PRs opened with the default token skip CI.
4. Connect the repo to Cloudflare Pages or Vercel (build command `npm run build`, output `dist`) so merges publish automatically.

**Model and cost:**

- The default model is `claude-sonnet-5-5`, with server-side fallbacks for refusals. Override it with the `PIPELINE_MODEL` env var (for example `claude-opus-5-5`). If you change it, update the price constants in `scripts/pipeline/lib/claude.ts` so the budget cap stays accurate.
- The pipeline calls the Claude API, which is billed separately from a Claude Pro/Max subscription and needs API credits.
- Each run stops at a budget cap: weekly $5, backfill $40 by default. It writes whatever finished before the cap.
- The system prompt is cached across incidents in a run.

## Project layout

```
src/content/incidents/   incident YAML files
src/lib/                 schema, taxonomy, data helpers
src/pages/               index, explore, incidents/[id], 404
src/components/          cards, badges, severity meter, logo
src/scripts/             client code: progress store, incident page, replay player, pixel icons
src/styles/              global.css (tokens + RPG windows), game.css (quiz, player, game UI)
scripts/                 validate-incidents.mjs, smoke.mjs
scripts/pipeline/        weekly run, daily collect, backfill, link check, lib/, tests
pipeline/                state.json (watch queue), backfill queue + progress
.github/workflows/       ci, collect, weekly, backfill, link-check
```
