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
npm run test:game    # unit tests: game rules (streaks, daily picks, sync merge) and account handlers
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

New incidents are written by **Claude Code on the owner's Claude Pro subscription**. There is no API key and no per-token bill. Only the writing step uses AI. Fetching feeds, checking duplicates, saving sources, validating and checking links are plain scripts. You review and merge pull requests; merging publishes.

| Workflow | When | What it does |
|---|---|---|
| `collect.yml` | daily | Reads every feed and caches the last 10 days of items (news feeds only list their latest few stories). |
| `weekly.yml` | Sundays 02:00 IST | Builds the candidate list, runs Claude Code to write up to 3 incidents, then opens a PR with a review summary. |
| `link-check.yml` | 1st of the month | Re-checks every link. Opens an issue for dead ones and a PR refreshing `checked` dates. |
| `ci.yml` | every PR / push | Type check, schema check, pipeline tests, site build, and HTTP 200 check on links in changed files. |

**How a run works:**

1. **Candidates** ([candidates.ts](scripts/pipeline/candidates.ts), no AI). The list covers incidents still on the watch list, then fresh items from 11 feeds and the daily inbox, then the next entries from the backfill queue (292 historic postmortems from curated lists). The feeds are Cloudflare, Google Cloud, AWS post-event summaries, GitHub availability, Meta, Slack, Azure, CISA KEV, GitHub critical advisories, BleepingComputer and The Record. Duplicates of existing incidents are dropped.
2. **Judging** (Claude Code). Each candidate is written, watched (major but no solid facts yet; retried for up to 6 runs) or skipped. Decisions are recorded with [decide.ts](scripts/pipeline/decide.ts) in `pipeline/state.json` and `pipeline/backfill-progress.json`.
3. **Sources** ([source.ts](scripts/pipeline/source.ts), no AI). Every source URL is fetched, must return HTTP 200, and its text is saved to `pipeline/work/<slug>/S1.md`. The facts rule is checked: one official source, or two established outlets.
4. **Writing** (Claude Code). The writer drafts every field from the saved source text only, with unknowns as "not disclosed", following [.claude/commands/write-incidents.md](.claude/commands/write-incidents.md).
5. **Links** (source.ts). Go-deeper links must be live, from official or established hosts, and about the incident. YouTube videos are verified through YouTube's free oEmbed endpoint. URLs never come from model memory.
6. **Finish** ([finish.ts](scripts/pipeline/finish.ts), no AI). The site's strict schema, a duplicate check, a topic check on links and a live link check all run, then the incident file is written. The writer fixes any listed problems and re-runs.
7. **PR**: the new files, plus a summary listing sources and the writer's "check before merging" notes.

**Write incidents yourself** (also uses your Pro plan). Open Claude Code in this folder and run:

```
/write-incidents            # batch: up to 3 from the candidate list
/write-incidents 5          # batch: up to 5
/write-incidents Cloudflare outage December 2025   # one incident by name
```

Then review the new files in `src/content/incidents/`, commit and push.

**Other commands:**

```bash
npm run test:pipeline              # unit + integration tests (stubbed network, no AI)
npm run pipeline:candidates        # build today's candidate list (add -- --dry-run to leave state.json alone)
npm run pipeline:backfill-status   # how much of the backfill queue is left
node scripts/pipeline/backfill.ts build   # rebuild the backfill queue from the curated lists
npm run pipeline:links             # monthly link check
```

**Setup (owner):**

1. In Settings → Actions → General, allow GitHub Actions to create and approve pull requests.
2. On your machine, run `claude setup-token`. Add the token it prints as the repository secret `CLAUDE_CODE_OAUTH_TOKEN`.
3. Optional secrets:
   - `YOUTUBE_API_KEY`: a free key that adds a search for explainer videos.
   - `PIPELINE_PR_TOKEN`: a fine-grained token with contents and pull-request write access, so CI also runs on the bot's PRs. PRs opened with the default token skip CI.

**Usage limits:** the weekly run shares your Pro plan's usage limits with your own Claude chats. That's why it writes at most 3 incidents and runs overnight. If the limit is hit mid-run, whatever finished still goes into the PR. Start a run by hand from the Actions tab (Weekly incident writer → Run workflow) to choose a different number.

## What's built (Phase 4): interview mode and growth

- **Interview practice** (`/interview/`): all 159 interview questions in one deck, filtered by question type, world and difficulty. You can type an answer, reveal the model answer next to it, and rate yourself for XP. Keyboard shortcuts work, and there's an end-of-deck summary with a "practise the ones I missed" button. It's a plain list without JavaScript.
- **Share images**: a 1200×630 retro card for each incident, and one for the site, rendered at build time with satori and resvg ([src/lib/og.ts](src/lib/og.ts)). The fonts are vendored in `src/assets/fonts` under the OFL. Every page has `og:image` and `twitter:card` tags.
- **Social drafts** (`/drafts/`, noindex, not linked): a ready-to-paste LinkedIn and X post for each incident, built only from its own fields ([src/lib/social.ts](src/lib/social.ts)). The weekly PR summary includes drafts for new incidents.
- **Email signup**: a box on the home page and a compact one on other pages. Addresses go to the Cloudflare D1 database `brokeprod-signups` through the Pages Function [functions/api/subscribe.ts](functions/api/subscribe.ts), with a honeypot, validation and de-duplication. Nothing is sent until about 1,000 signups. Check with `npm run signups:count` or `npm run signups:export` (needs `wrangler login`).
- **Launch kit**: Show HN, Reddit, dev.to and LinkedIn drafts, plus a pre-launch checklist, in [docs/launch-kit.md](docs/launch-kit.md).

## What's built (Phase 5): streaks, daily habit, accounts and sync

- **Streaks:** a day counts when you earn any XP. Your streak is the number of days in a row, using your local date. It stays alive until the end of a day you missed, so "yesterday" still counts until midnight. The header shows `▲n` (dimmed when today isn't done yet), and a pop-up appears when the first XP of a day extends it.
- **Daily page** (`/daily/`):
  - **Streak card:** your streak, the last 7 days, and your best run.
  - **Incident of the day:** clear it on the day for **+25 XP**. The pick walks a fixed shuffle of the archive, so nothing repeats until every incident has had a turn.
  - **Daily quiz:** 3 questions from 3 different incidents. You get 10 XP per correct answer and 20 XP for finishing.
  - Everyone gets the same picks on the same date. They are chosen in the browser from `/data/quiz.json`, so the static site rolls over at midnight without a rebuild.
- **Home:** a "Today's on-call shift" card with the incident of the day, your streak and the daily quiz button.
- **Profile:** current and best streak, days active, daily quizzes finished, and a 12-week activity calendar.
- **Four streak badges:** On-Call Rotation (3 days), Week On Call (7), Pager Veteran (30) and Daily Standup (10 daily quizzes).

The rules are pure functions in [src/lib/game.ts](src/lib/game.ts), tested in [scripts/test/game.test.ts](scripts/test/game.test.ts). Progress gains two optional fields, `days` and `daily`. Saved progress from earlier versions keeps working unchanged.

### Accounts and sync (GitHub login)

Sign-in is optional. The game still runs from `localStorage`, and an account keeps that copy merged across devices.

- **Sign in:** the profile page has a "Sign in with GitHub" button. Signing in adds this browser's progress to the account, so nothing earned before signing in is lost.
- **Sync:** after that, each change is pushed about 1.5 seconds later, and every page load pulls in progress from other devices.
- **Merging:** everything earned on either device is kept. If two devices answered the same question, the first saved answer wins. XP is rebuilt from the records ([`mergeProgress`](src/lib/game.ts)). A reset wipes the account too, and other devices follow it on their next load. A browser signing in for the first time still brings its own progress along.
- **Conflicts:** saves are versioned. A stale save gets HTTP 409, and the browser fetches, merges and retries.
- **Privacy:** we store only the GitHub user id, username and avatar URL. There is no email, and the GitHub token is used once and discarded. Sessions are 90-day HttpOnly, Secure, SameSite=Lax cookies, and only a SHA-256 hash of each session token is stored. Writes from other origins are refused. "Delete account" removes the user, their sessions and their saved progress.
- **Storage:** the same D1 database as signups, bound as `DB`. The `users`, `sessions` and `progress` tables are created automatically on first use (see [db/schema.sql](db/schema.sql)).
- **Code:**
  - Handlers live in [src/lib/accounts.ts](src/lib/accounts.ts), behind thin wrappers in `functions/api/`: `auth/github/login`, `auth/github/callback`, `auth/logout`, `account` (GET and DELETE) and `progress` (GET and PUT).
  - The browser side is [src/scripts/sync.ts](src/scripts/sync.ts).
  - Tests in [scripts/test/accounts.test.ts](scripts/test/accounts.test.ts) run every handler against a real SQLite database with GitHub stubbed.
- **Before setup:** until the GitHub secrets are set, `/api/account` reports `configured: false` and the profile hides the account box.

**Setup (owner, once):**

1. Create a GitHub OAuth app in GitHub → Settings → Developer settings → OAuth Apps → New OAuth App, with these values:
   - Homepage URL: `https://brokeprod.pages.dev`
   - Authorization callback URL: `https://brokeprod.pages.dev/api/auth/github/callback`
2. Copy its Client ID, then generate a client secret.
3. In Cloudflare → Workers & Pages → brokeprod → Settings → Variables and Secrets, add these for Production:
   - `GITHUB_CLIENT_ID`
   - `GITHUB_CLIENT_SECRET` (type: Secret)
4. Redeploy so the Functions pick up the secrets (Deployments → latest → Retry deployment, or push any commit).

Sign-in only works on the production URL, because a GitHub OAuth app allows one callback URL.

**Still open in Phase 5:** newsletter sending, which waits for about 1,000 signups.

## Project layout

```
src/content/incidents/   incident YAML files
src/lib/                 schema, taxonomy, data helpers
src/pages/               index, explore, daily, interview, profile, drafts, incidents/[id], og/[id].png, data/*.json, 404
src/components/          cards, badges, severity meter, logo
src/scripts/             client code: progress store, account sync, incident page, replay player, pixel icons
src/styles/              global.css (tokens + RPG windows), game.css (quiz, player, game UI)
scripts/                 validate-incidents.mjs, smoke.mjs; test/ (game rule unit tests)
scripts/pipeline/        candidates, source, finish, decide, summarize, collect, backfill queue, link check, lib/, tests
pipeline/                state.json (watch queue), backfill queue + progress; work/ (local, ignored)
.claude/commands/        write-incidents.md: the writer's instructions (weekly run and /write-incidents)
functions/api/           Cloudflare Pages Functions: subscribe (signups), auth/github/*, auth/logout, account, progress
db/                      schema.sql (D1 tables: signups, users, sessions, progress)
docs/                    launch-kit.md
.github/workflows/       ci, collect, weekly, link-check
```
