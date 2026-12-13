# MY-Tracker — Job Application Tracker (Design)

Date: 2026-12-13 · Status: approved

## Intent

The user is job hunting (goal: the best job that lets them relocate abroad) while working full time.
They lose track of which jobs they applied to and don't keep up with the replies in Gmail.
MY-Tracker records every application in one place, and lets Claude keep each application's status
current from Gmail and tailor the CV to each job.

## Goals

- One click in Chrome saves the job on the current page: title, company, URL, description.
- Claude can list, read and update tracked jobs through an MCP server.
- Claude reads Gmail (via the user's Gmail connector) and updates statuses through the MCP.
- Claude tailors the CV to a specific job using the job description and a stored base CV, and the
  result comes out as a ready-to-upload PDF.
- Flow supports "save now, tailor the CV, apply later": a job can be saved before applying.

## Non-goals (for now)

- Automatic detection of "applied" (planned later, starting with LinkedIn Easy Apply).
- The extension does not read email, call an AI, or tailor CVs. It is only a capture tool.
- No cloud, accounts, or multi-device sync.

## Anti-goals

- Losing a save silently (e.g. server not running) — a failed save must be visible and retried.
- Data leaving the user's machine except through Claude itself.

## Approaches considered

1. **Button + local server + MCP over HTTP (chosen).** Extension posts to one local Node process
   that stores data in SQLite and also exposes the MCP over Streamable HTTP. One process, one DB.
2. Auto-detect apply on every site. Rejected for v1: every ATS (Workday, Greenhouse, company pages)
   differs, so jobs would be missed silently. LinkedIn auto-detect comes later.
3. MCP reads Gmail itself via Google OAuth. Rejected: Claude already reads Gmail through its
   connector; keeping OAuth out of the MCP keeps it small.

## Design

### Chrome extension (Manifest V3)
- Clicking the toolbar icon opens a popup pre-filled from the current page:
  title, company, URL, description, plus source site and today's date.
- A choice next to Save: **"Applied already"** (default) or **"Apply later"** (status `saved`).
  Saving a `saved` job again with "Applied already" moves it to `applied`.
- Extraction: site-specific selectors for LinkedIn first, then generic fallbacks
  (JSON-LD `JobPosting`, `og:` meta tags, `<h1>`, page text). The user can edit every field before saving.
- **Save** posts to `http://localhost:<port>/api/jobs`. If the server is unreachable, the job is
  queued in `chrome.storage.local`, the popup says so, and the queue is retried on the next popup open
  and periodically.
- Saving the same URL twice updates the existing job instead of duplicating it.

### Local server (Node 24 + TypeScript, `node:sqlite`)
- One process: REST endpoints for the extension + MCP endpoint (Streamable HTTP) for Claude.
- Starts at Windows login (Startup shortcut / scheduled task).
- Data file in the project's `data/` folder (git-ignored).

### Data
- `jobs`: id, title, company, url (unique), description, source, location (optional),
  status, created_at, applied_at (null while `saved`), updated_at.
- `events`: job_id, at, type (status_change / note / email / cv), text — the job's history.
- `base_cv`: the user's base CV as markdown (single row).
- Status values: `saved → applied → assessment → interview → offer`, or `rejected`, `withdrawn`.
  `ghosted` is computed on read: `applied` with no activity for 21 days, counted from the day
  they actually applied (or the latest event, whichever is later).

### MCP tools
`list_jobs(status?, company?, search?)`, `get_job(id)`, `update_status(id, status, note?)`,
`add_note(id, text)`, `find_jobs_for_email(sender, subject)` (match by company/domain),
`get_base_cv()`, `set_base_cv(markdown)`, `save_tailored_cv(id, markdown)` (renders the markdown
into a clean single-column, text-based (ATS-friendly) HTML template, prints it to PDF with headless
Microsoft Edge, saves `.md` + `.pdf` under `cvs/`, logs an event, returns the PDF path).

### Daily use
- "Check my new emails and update the jobs" → Claude searches Gmail, matches each email to a job,
  calls `update_status` with a note quoting the email subject.
- Save a job with "Apply later" → "Tailor my CV for the Acme job" → Claude reads the job + base CV,
  writes the tailored CV, and gives back the PDF path → user applies with that PDF → saves again
  with "Applied already" (or tells Claude "I applied to it").

## Constraints

- Windows 11, Node 24 available (built-in SQLite, no native modules).
- Gmail access depends on the user connecting the Gmail connector in Claude.

## Left to the builder (calls made by Claude, correctable)

- Port number, folder layout, exact LinkedIn selectors.
- CV template look (if the user shares their current CV design, the template should follow it).
- PDF via the Edge already installed with Windows 11 (`EDGE_PATH` env overrides), so no extra download.
- MCP transport is Streamable HTTP so the same always-running process serves both the extension and Claude.
