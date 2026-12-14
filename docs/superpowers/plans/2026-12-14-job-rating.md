# Job rating Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Claude rates saved jobs 0–100 against the CV, with a decision (apply / tailor / skip); the dashboard shows and sorts by it.

**Architecture:** A nullable JSON `rating` column on `jobs`, written by a new MCP tool `save_rating` and carried on every job the repo returns. The dashboard reads it from the existing `/api/jobs` endpoints. A project skill drives the rating.

**Tech Stack:** Node 24 (`node:sqlite`, `node:test`), TypeScript, Express 5, MCP SDK, zod, plain JS dashboard.

**Spec:** `docs/superpowers/specs/2026-12-14-job-rating-design.md`

## Global Constraints

- Decisions: `apply` | `tailor` | `skip`. Bands: green 75+, amber 50–74, red under 50.
- Score is a whole number 0–100. `cvTips` required (non-empty) when decision is `tailor`.
- Rating never changes a job's status and adds no timeline event.
- Existing databases must gain the column without losing data.

## Review Focus

- An existing `tracker.db` without the column: server starts and old jobs read `rating: null` (Task 1 test: open a DB made with the old schema).
- A stored rating that is malformed JSON: job still loads, `rating: null` (Task 1 test).
- Re-rating replaces the old rating and does not touch `updatedAt`/status (Task 1 test).
- Unrated jobs under "Best match" sort go last, not first (Task 3 test).
- `save_rating` on an unknown id errors, nothing stored (Task 2 test).

---

### Task 1: Rating in the repo

**Files:** Modify `server/src/db.ts`, `server/src/jobs.ts`; Test `server/test/jobs.test.ts`

**Interfaces — Produces:**
- `export type Decision = 'apply' | 'tailor' | 'skip'`
- `export type Rating = { score: number; decision: Decision; summary: string; strengths: string[]; gaps: string[]; cvTips: string; ratedAt: string }`
- `Job.rating: Rating | null`
- `repo.setRating(id: number, input: Omit<Rating, 'ratedAt'>): Job` — throws `NotFoundError` / `ValidationError`.

- [ ] Tests: `setRating stores a rating on the job` (score 82, decision apply → `get(id).rating` equals input plus `ratedAt` = clock ISO; `list()` carries it); `new jobs have no rating` (`rating === null`); `setRating replaces the old rating and leaves status alone`; `setRating validates` (score 101, 2.5, decision 'maybe', tailor with empty cvTips, empty summary → ValidationError); `setRating on a missing job throws NotFoundError`; `a malformed stored rating reads as null` (raw `UPDATE jobs SET rating='{'`); `openDb adds the rating column to an old database` (temp file DB created with the old `CREATE TABLE jobs` without `rating`, insert a row, then `openDb` + repo → `list()[0].rating === null`).
- [ ] Run `npm test` in `server` → new tests fail.
- [ ] Implement: `rating TEXT` in the `CREATE TABLE`; in `openDb`, after `SCHEMA`, `ALTER TABLE jobs ADD COLUMN rating TEXT` when `PRAGMA table_info(jobs)` lacks it. `toJob` parses the column (null on bad JSON or wrong shape). `setRating` trims and validates: summary 1–300 chars; strengths/gaps 0–6 items each ≤200 chars (use `cleanList`); cvTips ≤600 chars; writes JSON without touching `updated_at`.
- [ ] `npm test` and `npm run typecheck` pass.
- [ ] Commit `feat(server): store a match rating on each job`.

### Task 2: `save_rating` MCP tool

**Files:** Modify `server/src/mcp.ts`; Test `server/test/mcp.test.ts`

**Interfaces — Consumes:** `repo.setRating`. **Produces:** tool `save_rating({ id, score, decision, summary, strengths, gaps, cvTips? })` → the job summary (no description) with its rating.

- [ ] Tests: tool list now thirteen names including `save_rating`; `save_rating stores the rating and list_jobs returns it`; `save_rating refuses tailor without cvTips` (isError, `rating` still null); `save_rating on an unknown job errors`.
- [ ] Run → fail.
- [ ] Implement with zod: score `int().min(0).max(100)`, decision enum, summary string, strengths/gaps `array(string)`, cvTips optional (default ''). Description says: rate a saved job against the CV; a new rating replaces the old; never changes status.
- [ ] Tests + typecheck pass. Commit `feat(mcp): save_rating tool`.

### Task 3: Dashboard Match column, sort and card

**Files:** Modify `server/public/view.js`, `server/public/app.js`, `server/public/app.css`; Test `server/test/view.test.ts`

**Interfaces — Produces (view.js):** `matchBand(score: number): 'good'|'fair'|'poor'` (≥75, ≥50, else); `decisionLabel(d): string` → `'Apply'`, `'Tailor CV, then apply'`, `'Skip'`; `sortJobs(jobs, 'match')` = highest score first, unrated last, ties newest first. `Job` typedef gains `rating`.

- [ ] Tests: `matchBand` at 75/74/50/49; `decisionLabel` for the three; `sortJobs match puts best first and unrated last`.
- [ ] Run → fail; implement in `view.js`; pass.
- [ ] `app.js`: sort option `Best match` (`value: 'match'`); a `Match` column (`c-match`, after Status) showing a badge `.match.m-<band>` with the score and the decision as its title, or `—`; a `matchCard(job)` placed above `cvCard` on the job page — score badge, decision label, summary, Strengths and Gaps lists, "What to change in your CV" when cvTips is set, `Rated <date>`; when unrated, the line *Ask Claude: “rate my jobs”.* `app.css`: add the column to the row grid (`56px`), hide it on the narrow layout only if needed, badge colours from existing offer/assessment/rejected variables.
- [ ] Check in the browser (`http://127.0.0.1:4177/`) with a rated and an unrated job; `npm test`, typecheck pass.
- [ ] Commit `feat(dashboard): show and sort by match rating`.

### Task 4: The `rate-jobs` skill and README

**Files:** Create `.claude/skills/rate-jobs/SKILL.md`; Modify `README.md`

- [ ] Skill: triggers (`/rate-jobs`, "rate my jobs", "should I apply to the Acme job?"); needs `my-tracker` tools; inputs (default: saved + unrated; one job by name; "again" = re-rate saved); steps: load `get_base_cv`, `get_search_settings`, `list_jobs({status:'saved'})`; for each job `get_job`, score with the rubric (40/25/15/20, blocker cap 30, fit rules from the job-search skill by reference), choose the decision per the spec, `save_rating`; report table best first and the dashboard link. Never changes status, never browses.
- [ ] README: a "Rate your saved jobs" bullet under Daily use.
- [ ] Commit `feat(skill): rate saved jobs against the CV`.
