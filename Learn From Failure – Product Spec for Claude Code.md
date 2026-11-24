# Learn From Failure – Product Spec for Claude Code

A game-like website where students, junior developers and interview preppers learn from real tech outages, security breaches and exploits. Think "Duolingo for postmortems": every incident is explained clearly, replayed step by step, and turned into interview practice.

## 1. Goals

- Make major outages and security incidents easy and fun to understand, for anyone learning tech.
- Focus on interview prep: every incident teaches system design, reliability and security thinking that comes up in interviews.
- Feel like a game: interactive, rewarding, progress you can see, while staying simple and user friendly.
- Run almost entirely on automation. The owner has at most about one hour per week, mainly to approve new content.
- Side project with an audience. No monetisation planned. Target: first 1,000 users.
- Launch with a large archive: incidents from the early internet (e.g. 1988 Morris worm) up to today, so there is plenty to read from day one.

## 2. Audience

- **Primary:** students and junior developers preparing for interviews (backend, SRE, DevOps, security).
- **Secondary:** engineers who want to grow their knowledge, and curious tech people.
- Assume readers know basic programming but not deep infrastructure. Explain jargon inline.

## 3. Scope

- **In:** outages (cloud, CDN, DNS, software bugs), security incidents (breaches, ransomware, social engineering), vulnerabilities and exploits (Heartbleed, Log4Shell), supply chain attacks (SolarWinds, xz, npm worms).
- **Out (for now):** live "outage happening now" explainers, "same bug different decade" pages, "could this happen to you" stack checker, daily newsletter sending, monetisation.

## 4. Design principles: it should feel like a game

- **Progress everywhere:** XP for reading, levels, badges, a visible map of what you've explored.
- **Interactive, not walls of text:** replays you step through, predictions you make, questions you answer.
- **Short sessions win:** an incident can be finished in 2 to 10 minutes depending on reading depth.
- **Friendly first:** no login required to start. Progress saves locally; an optional account syncs it later.
- **Clear visual identity:** each incident type has its own colour (e.g. outage blue, vulnerability amber, attack red, supply chain green). Playful but clean, readable on phones.
- **Never fake facts:** game elements decorate the learning; the content itself must be accurate and sourced.

## 5. Incident content model

Each incident is one file (Markdown with YAML frontmatter, or JSON) in the repo. Fields:

- `id`, `title`, `date`, `date_precision` (day or month)
- `type`: outage | vulnerability | attack | supply\_chain
- `companies`, `technologies` (e.g. DNS, BGP, Node, Kubernetes)
- `root_causes`: from a fixed list (config pushed globally, latent bug, memory safety, injection / unsafe parsing, stolen credentials, social engineering, poisoned dependency, unpatched flaw, operator mistake, dates/time/certificates, network control plane, missing MFA, insecure defaults, dependency cascade, not disclosed)
- `severity`: 1 to 5 (drives size on timeline and XP reward)
- `difficulty`: beginner | intermediate | advanced
- **Three reading depths:**
  - `depth_quick`: the 60-second version, plain language, for anyone
  - `depth_engineer`: the technical explanation, 3 to 5 minutes
  - `depth_deep`: deep dive, timeline, detailed mechanism, quotes from the postmortem
- `replay_steps`: ordered list for the replay player (see section 6)
- `impact`: who was affected, duration, cost if known
- `lessons`: 3 to 5 short takeaways
- `interview_questions`: 3 to 5 questions, each with type (system design, behavioural, security, debugging), a model answer, and key points the answer should hit
- `quiz`: 3 to 5 multiple-choice questions with explanations
- `go_deeper`: links section (see section 8)
- `sources`: official postmortem and reporting used to write it
- `status`: draft | published, plus `reviewed_by_owner` flag

## 6. Animated failure replay

The AI never draws animations. It writes a structured list of steps, and one reusable replay player on the site animates any list the same way. This keeps quality consistent and generation reliable.

**Replay data per step:**

- `order`, `time` (relative, e.g. "T+0", "T+12 min")
- `component`: which part of the system (e.g. "DNS automation", "DynamoDB endpoint", "EC2", "Users")
- `component_kind`: from a fixed icon set (server, database, dns, load\_balancer, cdn, network, user, attacker, code, config, ci\_pipeline, package, device, cloud\_region)
- `state`: healthy | degraded | failing | down | compromised | recovering
- `caption`: one or two plain sentences on what happens at this step
- `connections`: which components this step affects (draws arrows)

**Player behaviour:**

- Shows components as nodes in a simple diagram; each step changes node colours and animates arrows.
- Controls: next, previous, play, speed, restart. Keyboard and swipe on mobile.
- **Predict mode (game element):** before revealing a step, ask "What breaks next?" with 3 options; correct guesses earn XP.
- Works at all three reading depths: fewer steps for quick, full steps for deep.
- Falls back to a plain numbered list if JavaScript or the diagram fails.
- Owner suspicion noted: if replays prove unreliable, phase 1 can ship the step list as an animated timeline (no diagram), and the full diagram player comes later.

## 7. Game mechanics

- **XP:** reading an incident (scaled by depth and severity), finishing a replay, answering quiz and interview questions, correct predictions.
- **Levels with incident-themed names:** Intern, Junior Engineer, On-Call Engineer, SRE, Senior SRE, Incident Commander, Principal.
- **Badges:** per root cause family (e.g. "DNS Detective", "Config Survivor", "Supply Chain Sleuth"), per era ("Internet Archaeologist" for pre-2000), for streaks later.
- **World map / skill tree:** categories shown as regions or tracks (Cloud outages, Security breaches, Exploits, Supply chain). Incidents are levels inside them, unlocked in a suggested order from beginner to advanced. Nothing is ever locked hard: users can jump anywhere.
- **Quiz after each incident:** 3 to 5 questions, instant feedback with explanation.
- **Interview mode:** a separate practice screen that serves interview questions across incidents, user types or thinks of an answer, then reveals the model answer and key points, and self-rates (got it / partly / missed). Later: AI feedback on typed answers.
- **Progress saving:** localStorage first, optional account (email magic link or GitHub login) to sync across devices.
- **Daily habit (later phase):** streaks, incident of the day, daily quiz.

## 8. Go deeper: further reading and videos

Every incident ends with a "Go deeper" section:

- **Official postmortem** (always first, when one exists)
- **Deep-dive articles** from reputable engineering blogs and reporting
- **YouTube videos** explaining the incident (conference talks, explainer channels)
- **Related incidents** on the site with the same root cause

Rules for the pipeline:

- Never invent URLs. Every link must come from a real search result or feed.
- Check every link returns HTTP 200 before publishing; re-check all links monthly and flag dead ones.
- Find videos via the YouTube Data API search (free quota) using the incident name; keep only videos whose title clearly matches the incident.
- Store link title, type (postmortem, article, video), source name and date checked.

## 9. Data sources

Only publish incidents backed by an official postmortem or solid reporting, so the AI explains facts, not guesses.

- **Official postmortems and status pages (RSS where available):** Cloudflare blog, AWS Post-Event Summaries, Google Cloud status incidents, Azure status history, GitHub blog and availability reports, Atlassian, Slack, Fastly, Meta engineering.
- **Security:** CISA Known Exploited Vulnerabilities catalogue (JSON feed), NVD for CVE details, vendor advisories (GitHub Security Advisories), trusted reporting feeds such as BleepingComputer and The Record.
- **Backfill archive:** Dan Luu's post-mortems list on GitHub, k8s.af, Wikipedia lists of major outages and data breaches, plus the 52 incidents already drafted in the earlier Incident Atlas prototype as a seed.

## 10. Content pipeline (automated, weekly)

1. **Fetch (weekly cron, GitHub Actions):** read all feeds, collect items since the last run.
2. **Filter:** keep items that look like major incidents (severity heuristics: big company, wide impact, CVSS 9+, on CISA KEV). Skip duplicates of existing incidents.
3. **Wait for facts:** if no postmortem or solid reporting exists yet, put it in a "watch" queue and retry next week.
4. **Generate:** call the Claude API with the sources' text and a strict JSON schema to fill every field in section 5, including replay steps, quiz and interview questions. The prompt must say: use only facts in the provided sources; mark unknowns as not disclosed.
5. **Find links:** run search for further articles and YouTube videos; verify each URL.
6. **Validate:** schema check, all links live, replay step count within limits, no empty fields.
7. **Open a pull request** with the new incident files and a short summary. The owner reviews and merges in minutes; merging publishes the site automatically.

**Backfill job:** a one-off script that runs the same pipeline over the archive list in batches (e.g. 25 incidents per run), so the site launches with hundreds of incidents from 1988 to today. Owner spot-checks rather than reviewing each.

## 11. Site pages and features

- **Home:** hero with the world map, "continue where you left off", featured classic, newest incidents, signup box.
- **Incident page:** depth toggle (quick / engineer / deep), replay player, impact, lessons, quiz, interview questions, go deeper, related incidents.
- **Explore:** timeline view (1988 to today) and filters by type, root cause, company, technology, difficulty, era. Full-text search.
- **Interview mode:** practice questions across all incidents, filter by topic.
- **Profile:** XP, level, badges, progress per category.
- **Email signup box from day one:** collect emails only. Sending ("classic incident of the day" from the archive, plus a "new this week" line) starts once there are about 1,000 signups.
- **SEO basics:** one static page per incident, clean URLs (/incidents/aws-us-east-1-2025), Open Graph images generated per incident for sharing.

## 12. Tech stack and cost

- **Site:** Astro (static, fast, Markdown-friendly) with small interactive islands (React or Svelte) for the replay player, quizzes and progress.
- **Content:** incident files in the GitHub repo; site rebuilds on merge.
- **Hosting:** Cloudflare Pages or Vercel free tier.
- **Pipeline:** GitHub Actions weekly cron; Claude API for generation.
- **Search:** Pagefind (static, free).
- **Accounts (later):** Supabase free tier for login and synced progress.
- **Email signups:** Buttondown or Resend free tier, or a simple form to Supabase.
- **Estimated cost:** about $0 hosting; a few dollars a month for weekly AI calls; one-off backfill maybe $10 to $40 depending on archive size.

## 13. Growth plan to 1,000 users

- Lead with interview prep: every incident becomes a LinkedIn / X post or carousel, hooked on its interview question.
- Share deep dives on Reddit (r/sre, r/devops, r/cscareerquestions, r/learnprogramming) and dev.to.
- Show HN launch once there are 30+ polished incidents with working replays.
- Shareable replays: generate a short GIF or video of each replay for social posts.
- SEO: target searches like "what caused the AWS outage" and "Log4Shell explained".
- Automate social drafts in the pipeline so posting takes minutes.

## 14. Build phases

1. **Phase 1, foundation:** Astro site, incident schema, incident page with three depths, timeline explore page, search, seed with the 52 existing incidents.
2. **Phase 2, game:** replay player (start with animated timeline, then diagram), quiz, XP and levels saved locally, badges.
3. **Phase 3, automation:** weekly pipeline with pull requests, link finding and verification, backfill job to hundreds of incidents.
4. **Phase 4, interview mode and growth:** interview practice screen, OG images, social post drafts, email signup box, launch.
5. **Phase 5, later:** accounts and sync, streaks and daily habit, newsletter sending after 1,000 signups.

### How Claude Code should work through the phases

- Read this whole spec first, then write a short plan for Phase 1 only.
- Build one phase at a time, in order. Do not start the next phase until the current one is finished and working.
- Within a phase, work in small steps: build, run, test, then commit with a clear message.
- At the end of each phase: run the site locally, check every feature in that phase works on desktop and mobile, write a short summary of what was built and anything left open, then stop and wait for the owner's go-ahead before the next phase.
- When something needs the owner (API keys, accounts, domain, a design choice from the open questions), pause and ask instead of guessing.
- Keep content accurate: never invent incident facts or URLs, even in seed or test data.

## 15. Open questions

- Site name and domain.
- Visual style for the game look (pixel art, cartoon, clean modern).
- How hard should levels gate content, if at all?
- AI feedback on typed interview answers: worth the API cost later?
