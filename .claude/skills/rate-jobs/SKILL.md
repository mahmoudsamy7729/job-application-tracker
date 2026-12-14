---
name: rate-jobs
description: Rate the user's saved jobs in MY-Tracker against their CV and job-search profile — a score out of 100 and a decision (apply as is / tailor the CV first / skip) — and save the rating so the dashboard shows and sorts by it. Use when the user says "rate my jobs", "/rate-jobs", "which jobs should I apply to?", "should I apply to the Acme job?", "is it worth tailoring my CV for X?", or "rate them all again".
---

# Rate jobs

Read the jobs saved in MY-Tracker, compare each one with the user's CV and profile, and give it a score out of
100 with a plain decision. Save every rating with `save_rating`: the dashboard shows it as a coloured badge,
sorts by it (**Best match**), and shows the details on the job's page. You only read jobs and write ratings:
never change a job's status, add notes, tailor a CV, or open a browser.

## What you need

The `my-tracker` MCP server (tools `get_base_cv`, `get_search_settings`, `list_jobs`, `get_job`,
`save_rating`). If those tools are missing, the local server is not running: tell the user to start it and stop.

## Which jobs

| Request | Jobs to rate |
|---|---|
| "rate my jobs", `/rate-jobs` (default) | status `saved` with `rating: null` |
| one job by company or title ("rate the Acme job", "should I apply to Acme?") | that job, whatever its status, even if already rated |
| "rate them all again", "re-rate" | every `saved` job |

If several jobs match a name, rate them all and say so. If none match, list the saved jobs' companies and ask.
If nothing is left to rate, say so and show the existing ratings, best first.

## Steps

1. **Load context.** Call `get_base_cv` and `get_search_settings`. If there is no CV text (or it points to a
   PDF that hasn't been turned into text yet), do what `get_base_cv` says, as in the job-search skill's step 1;
   if there is no CV at all, ask the user to upload it in the dashboard (Settings) and stop. Note
   `profile` and each country's `needsVisa`.
2. **Pick the jobs** with `list_jobs` (see the table above).
3. **Rate each job.** Call `get_job` for its full description, then score it with the rubric below against
   the CV. A job with an empty description can't be rated fairly: skip it and say so.
4. **Save it** with `save_rating`: `{ id, score, decision, summary, strengths, gaps, cvTips }`.
5. **Report** in the user's language: one table, best first — score, decision, company, title, one-line
   reason. Under it, for each **tailor** job, one line on what to change in the CV. End with the dashboard link
   http://127.0.0.1:4177/ and, if any job is **tailor**, offer: "want me to tailor your CV for <company>?"

## Rubric (100 points)

| Part | Points | Full marks when |
|---|---|---|
| Stack and skills | 40 | The posting's main language, framework and tools are all on the CV, used in recent roles. Count the must-haves more than the nice-to-haves. |
| Experience and level | 25 | The years and seniority asked match `profile.yearsExperience` (or the CV). Lose points per year short; a level above the user (Staff/Principal for under 8 years, Lead for under 5) loses most of them. |
| Domain | 15 | The product area (e.g. fintech, e-commerce, developer tools) matches the CV's recent work. |
| Visa, location and language | 20 | The country has `needsVisa: false`, or the posting says it sponsors / offers relocation / is a known sponsor; the place and workplace type suit the user; every required language is in `profile.languages`. |

**Blockers cap the score at 30**, whatever else fits. They are the job-search skill's skip rules
(`.claude/skills/job-search/SKILL.md`, "Fit rules"): no sponsorship or a local right-to-work requirement in a
country with `needsVisa: true`; a required language the user doesn't have; a remote role open only to residents
of a country that isn't `profile.livesIn`; or a different field altogether. A job the job search would skip
never scores 75 or more.

Be honest and specific: every strength and gap names something in the posting and something in the CV (or its
absence). Don't round everything to 70–80; use the whole range.

## Decision

- **skip**: score under 50.
- **tailor**: score 50 or more, and the CV doesn't already make the case: the posting's top 2–3 asks are
  missing from the CV's summary and recent roles, sit only in an old role or a skills list, or are worded
  differently. `cvTips` says concretely what to bring forward, reword or cut (from what is really in the CV;
  never invent experience). Most 50–74 jobs end up here.
- **apply**: score 75 or more, and the CV as it is already shows the posting's top asks up front. `cvTips`
  stays empty.

## Fields

- `summary`: one line, the main reason for the score (e.g. "Node.js APIs match your last two roles; they sponsor").
- `strengths`, `gaps`: up to 6 short items each, most important first.
- `cvTips`: required for **tailor**, up to ~600 characters.
