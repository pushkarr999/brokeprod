# Broke Prod launch kit

Drafts for launch posts (spec section 13). Post them yourself. Every number here was checked against the archive on 28 November 2026: 53 incidents, 1988 to 2025, 159 interview questions, 212 quiz questions, 70 cited sources. Update the numbers if the archive has grown when you post.

## Before you post

- [ ] **Spot-check content.** No entry has `reviewed_by_owner: true` yet. Read a few you know well (for example Knight Capital, CrowdStrike, Log4Shell, xz) against their linked sources. "Every fact is sourced" is the pitch, so make sure it's true before strangers check.
- [ ] Open the site on your phone and play one incident end to end: read, replay, quiz, interview.
- [ ] Paste one incident link into a LinkedIn or X draft and check that the share image shows.
- [ ] Have an hour free after posting to answer comments. Early replies matter most.

## Show HN

**Title** (80 characters max):

```
Show HN: Broke Prod – learn from real outages and breaches through replays
```

**Text:**

```
I built Broke Prod, a free site that turns real tech failures into short, interactive lessons: 53 incidents from the 1988 Morris worm to the November 2025 Cloudflare outage.

Each incident has:
- three reading depths (a 1-minute version, an engineer version, and a deep dive with a timeline)
- a step-by-step replay of how the failure spread, with an optional "what breaks next?" prediction mode
- a quiz, and interview questions with model answers you can rate yourself on

It's aimed at students and junior engineers preparing for backend, SRE and security interviews, so there's also a practice page with all 159 interview questions in one deck.

The rule I care about most: every fact comes from the incident's official postmortem, advisory or established reporting, and each page links its sources. Anything the sources don't say is marked "not disclosed". New incidents are drafted by an AI writer that only sees fetched source pages, then checked by scripts (schema, duplicates, live links) and reviewed by me before they're published.

There's a light game layer (XP, levels from Intern to Principal, badges), and no login. Progress stays in your browser.

Static Astro site on Cloudflare Pages; the code is on GitHub: https://github.com/pushkarr999/brokeprod

https://brokeprod.pages.dev

I'd love feedback on accuracy, and on which incidents you'd want added.
```

## Reddit

Read each subreddit's rules before posting. Several only allow self-promotion in specific threads or on certain days. Post as yourself, say you built it, and stay in the comments.

**r/sre or r/devops**

Title: `I turned 53 real postmortems into interactive replays and interview practice (free, no login)`

```
I've been collecting public postmortems (Cloudflare, AWS, Knight Capital, CrowdStrike, GitHub, Facebook's BGP outage and more) and turned them into short, interactive lessons: three reading depths, a step-by-step replay of how the failure cascaded, a quiz, and interview questions with model answers.

Everything is written only from the official postmortem or advisory, linked on each page, with "not disclosed" wherever the sources are silent.

It's free with no login: https://brokeprod.pages.dev

Which postmortems would you add? I'm especially after ones with good public write-ups.
```

**r/cscareerquestions or r/learnprogramming** (check the rules; use the weekly thread if self-promotion isn't allowed in posts)

```
For anyone prepping system design or SRE interviews: I built a free practice site from real incidents. There are 159 interview questions taken from 53 real outages and breaches (like "design a deploy process where a half-applied deploy could be catastrophic", from Knight Capital's $460M loss). You answer, reveal a model answer, and rate yourself. Each question links to the incident it comes from, explained in one minute or in depth.

https://brokeprod.pages.dev/interview/

No login, no paywall. Feedback welcome, especially if a model answer is wrong.
```

**r/netsec** has strict rules about original technical content. Skip it unless you have a specific deep dive (for example the xz backdoor page) that fits them.

## dev.to

**Title:** `One server missed a deploy and it cost $460 million: what Knight Capital teaches about deploys`

**Tags:** `devops`, `sre`, `career`, `interview`

```
On 1 August 2012, the US trading firm Knight Capital lost more than $460 million in about 45 minutes. That was enough to push the company into a rescue deal within days.

## What happened

Knight was rolling out new trading code to eight servers. A technician copied it to only seven. The eighth still had old, long-retired code called "Power Peg".

The new code reused an old on/off flag that used to turn on Power Peg. When trading started, orders carrying that flag reached the eighth server and woke up the old code. Power Peg had been broken years earlier and no longer knew when to stop, so it kept sending orders into the market.

## What to take from it

- Automate deploys and verify every target got the same version. Manual copying with no review fails silently.
- Delete dead code instead of leaving it callable, and never reuse old flags with new meanings.
- Build kill switches and output-vs-input sanity checks into systems that act autonomously.
- Have an incident-response plan. Under pressure, Knight's rollback made things worse.

## The interview question

> Design a deployment process for a fleet of servers where a partially applied deploy could be catastrophic.

You can step through the failure, try the quiz and practise this answer here: https://brokeprod.pages.dev/incidents/knight-capital-2012/

Source: the SEC's order against Knight Capital (Release No. 34-70694), https://www.sec.gov/files/litigation/admin/2013/34-70694.pdf

*I built Broke Prod, a free site with 53 incidents like this one, each written only from its official sources.*
```

## LinkedIn and X

Ready-to-paste posts for every incident are at https://brokeprod.pages.dev/drafts/. For launch day, use the site's own share image (it shows automatically for the home page link):

```
I built Broke Prod: a free way to learn from the internet's worst days.

53 real outages, breaches and exploits, from the 1988 Morris worm to the 2025 Cloudflare outage. Each one is explained in a minute or in depth, replayed step by step, and turned into interview questions with model answers.

Every fact comes from the official postmortem or advisory, linked on the page.

No login, no paywall: https://brokeprod.pages.dev

#SRE #DevOps #CyberSecurity #SystemDesign #InterviewPrep
```
