# Job rating — design

Approved in conversation on 2026-12-14.

## Intent

The user has many saved jobs and wants to know which ones are worth their time. A new skill has Claude read the
jobs from the tracker, compare each with the user's CV and job-search profile, and give it a score out of 100
with a plain decision, including whether to tailor the CV before applying. The score shows in the dashboard so
the user can sort jobs by it.

## Goals

- A project skill, `.claude/skills/rate-jobs/SKILL.md`, started with `/rate-jobs` or "rate my jobs".
  By default it rates every job with status `saved` that has no rating yet. "Rate the Acme job" rates one job;
  "rate them all again" re-rates every saved job.
- Each rating has: a score (0–100), a decision, a one-line summary, strengths, gaps, and (when the decision is
  "tailor") what to change in the CV for this job.
- Three decisions:
  - **apply**: score 75 or more, and the base CV already shows what this job asks for most. Apply as it is.
  - **tailor**: score 50 or more, but the CV should be tailored first (the job's main asks are missing from
    the CV's summary or recent roles, or buried). The rating says what to bring forward.
  - **skip**: score under 50.
- Score breakdown (the skill's rubric): stack and skills 40, experience and level 25, domain 15, visa,
  location and language 20. A blocker from the job-search fit rules (no sponsorship in a country where the
  user needs a visa, a required language the user lacks, a remote role locked to another country) caps the
  score at 30, whatever else fits.
- Dashboard: a **Match** column in the job list (a coloured badge: green 75+, amber 50–74, red under 50, "—"
  when unrated) and a **Best match** sort option. On the job page, a **Match** card above the tailored-CV card:
  score, decision, summary, strengths, gaps, CV tips, and when it was rated.
- The skill ends with a table in chat, best first: score, decision, company, title, one-line reason.

## Non-goals

- Changing a job's status. Rating only reads and writes the rating.
- Rating jobs automatically when they are saved (the extension or `/job-search`). Possible later.
- Keeping a history of old ratings. A new rating replaces the old one.
- Tailoring the CV. The rating only says whether to; the user asks for it as before.

## Anti-goals

- Scores that disagree with `/job-search`'s fit rules: a job search would skip must not score 75+.
- Made-up strengths: every strength and gap points at something in the posting and the CV.

## Approaches

- **A rating stored on the job (picked).** A nullable `rating` column (JSON text) on `jobs`, set by a new MCP
  tool `save_rating`. Every API and MCP job result carries it, so the list can show and sort by it with no new
  endpoint. Small, and a re-rating just overwrites it.
- **A separate ratings table with history.** Keeps every rating over time. More schema and code for a history
  nobody asked for.
- **A note only.** No server change, but the dashboard can't show or sort by the score. The user asked for it
  in the dashboard.

## The how (as decided)

- `jobs.rating` TEXT NULL, added by a migration for existing databases (`ALTER TABLE` when the column is
  missing). Shape: `{ score, decision, summary, strengths[], gaps[], cvTips, ratedAt }`.
- MCP `save_rating({ id, score, decision, summary, strengths, gaps, cvTips? })` validates and stores it
  (`ratedAt` set by the server). `cvTips` is required when the decision is `tailor`.
- `list_jobs` returns `rating` with each job, so the skill can find unrated ones.

## Left to the builder

- Exact validation limits (list lengths, text lengths).
- Badge and card styling, following the dashboard's existing look.
- The skill's wording, reusing the fit rules from `.claude/skills/job-search/SKILL.md` by reference rather
  than copying them.
