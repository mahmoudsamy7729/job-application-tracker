# Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local dashboard at `http://127.0.0.1:4177/` with the overview and job-detail screens from the approved Figma design.

**Architecture:** Express (existing) gains four JSON routes and serves `server/public/` as static files. The page is vanilla JS with hash routing (`#/` and `#/job/<id>`); pure logic sits in `public/view.js`, DOM code in `public/app.js`.

**Tech Stack:** Node 24 type-stripped TypeScript, express 5, node:sqlite, node:test; vanilla HTML/CSS/JS.

**Spec:** `docs/superpowers/specs/2026-12-13-dashboard-design.md`

## Global Constraints
- No new npm dependencies.
- Server binds 127.0.0.1 only; Host guard and Origin guard stay in front of every route.
- Job data reaches the DOM only through `textContent` / attribute setters, never `innerHTML`.
- Static responses carry `Content-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'`.
- Status colours and labels match the Figma variables (`status/<name>/fg|bg`).

## Review Focus
- A job description containing `<script>`/`<img onerror>` must render as plain text.
- A page on another site must not be able to POST a status or note (Origin `https://evil.example` → 403), while the dashboard's own origin is allowed.
- `GET /api/jobs/:id/cv` for a job with no PDF → 404, never another file.
- Non-numeric or unknown ids → 404 on every `:id` route; invalid status / empty note → 400.
- Ghosted jobs: counted under Ghosted, not Applied, and the status picker still shows the stored status.

---

### Task 1: Repo — latest event on every job
**Files:** Modify `server/src/jobs.ts`; Test `server/test/jobs.test.ts`
- Produces: `Job.lastEvent: { at: string; type: EventType; text: string } | null`.
- [ ] Test `list and get include the latest event`: new job → `lastEvent === null`; after `addEvent(id,'note','hi')` then `updateStatus(id,'interview')` → `lastEvent.type === 'status_change'` and `text === 'applied → interview'`.
- [ ] Run → FAIL. Implement via correlated subqueries in `SELECT_JOB` (`ORDER BY at DESC, id DESC LIMIT 1`). Run → PASS.

### Task 2: HTTP — detail, status, notes, CV, own origin
**Files:** Modify `server/src/http.ts`; Test `server/test/http.test.ts`
- Consumes: `repo.get/updateStatus/addEvent`, `tailoredCvPath(cvDir, job)` from `cv.ts`.
- Produces routes: `GET /api/jobs/:id` → `{...job, events, hasCv}`; `POST /api/jobs/:id/status {status, note?}` → job; `POST /api/jobs/:id/notes {text}` → 201 event; `GET /api/jobs/:id/cv` → `application/pdf`. `GET /api/jobs` items gain `hasCv`.
- [ ] Tests: detail 200 with events; unknown id and `abc` → 404 on all four routes; status change 200 and bad status 400; note 201 and blank note 400; cv 404 without file, 200 `application/pdf` with a file written at `tailoredCvPath(...).replace(.md,.pdf)`; list item `hasCv` true/false; own origin `http://127.0.0.1:<port>` allowed on POST status, `https://evil.example` 403 and data unchanged.
- [ ] Run → FAIL. Implement; origin guard allows `origin === 'http://' + req.headers.host`. Run → PASS, `npm run typecheck` clean.

### Task 3: Static page + view logic
**Files:** Create `server/public/index.html`, `server/public/app.css`, `server/public/app.js`, `server/public/view.js`; Modify `server/src/http.ts`; Test `server/test/view.test.ts`, `server/test/http.test.ts`
- `view.js` exports: `STATUS_ORDER`, `statusLabel(s)`, `countByStatus(jobs)`, `filterJobs(jobs, {status, search})`, `sortJobs(jobs, mode)` (`newest|oldest|updated`), `relativeTime(iso, now)`, `eventTitle(event)`.
- [ ] view tests: counts put ghosted jobs under `ghosted` only and `all` = length; filter by status + case-insensitive search over title/company/description; three sort modes; relativeTime → `just now`, `5 min ago`, `3 hours ago`, `yesterday`, `4 days ago`, date beyond 30 days; eventTitle for each event type.
- [ ] http test: `GET /` → 200 HTML with the CSP header; `GET /app.js` → 200.
- [ ] Run → FAIL. Implement view.js, static serving with CSP, and the page following the Figma screens. Run → PASS.

### Task 4: Live check
- [ ] Restart the server, open `http://127.0.0.1:4177/` in the browser pane, check both screens against Figma, change a status and add a note, confirm they persist and that a description with HTML shows as text.
