# Dashboard — design

Approved visual design: Figma file "MY-Tracker — Dashboard"
(https://www.figma.com/design/G6gTmqbmBHokJyJOkHJgX1), screens **Dashboard** and **Job detail**.

## Why
The user tracks applications with the extension and Claude, but has no place to see them all at once.
The dashboard is a local page at `http://127.0.0.1:4177/` that shows every job, where it stands, and
what happened to it, and lets the user change a status or add a note without asking Claude.

## Goals
- Overview: one count card per status (All, Saved, Applied, Assessment, Interview, Offer, Rejected, Ghosted);
  clicking a card filters the table.
- Table: job title + company, location, status pill, applied date, last update (latest event text + relative time),
  CV PDF link. Search (title, company, description), status filter, sort (newest first / oldest first / last update).
- Job detail (click a row): title, company · location · source, status picker, "Open posting",
  description, notes (add a note), details card, tailored CV card (open the PDF), timeline of events.
- Works offline, local only, no build step.

## Non-goals
- No login, no remote access, no editing title/company/description, no deleting jobs, no Kanban (later).
- No CV generation from the page (Claude does that through MCP).

## Anti-goals
- Any other website being able to read or change the data (keep the Origin and Host guards).
- Job text scraped from websites being run as HTML in the dashboard.

## Approaches
1. **Vanilla HTML/CSS/JS served by the existing Express server (picked).** No build, no new dependencies,
   matches the extension's style. Cost: hand-written DOM code.
2. React/Vite app: nicer components, but adds a build step and many dependencies on a very slow network.
3. Server-rendered HTML: no client JS, but inline status change and filtering need full reloads.

## Decisions
- API added: `GET /api/jobs/:id`, `POST /api/jobs/:id/status`, `POST /api/jobs/:id/notes`,
  `GET /api/jobs/:id/cv` (streams that job's tailored PDF; no file path comes from the request).
- Each job in the API gains `lastEvent` (latest event or null) and `hasCv` (tailored PDF exists).
- Origin guard also allows the dashboard's own origin: an `Origin` equal to `http://<Host>`
  (Host is already restricted to 127.0.0.1 / localhost / [::1]).
- Static files from `server/public/`, sent with a strict Content-Security-Policy (`default-src 'self'`).
- All job data is put in the page with `textContent`, never `innerHTML`.
- Page logic that has no DOM (filter, sort, counts, labels, relative time) lives in `public/view.js`
  and is unit-tested with node:test; the DOM is checked live in the browser.

## Left to the builder
Exact relative-time wording, empty states, and small spacing details, following the Figma file.
