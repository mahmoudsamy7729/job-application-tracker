# First-run setup — design

## Intent

MY-Tracker was built for one person and still assumes it: the job-search skill hard-codes his job titles,
languages (English, Arabic), stack (Python, PHP/Laravel) and visa situation, the default target countries are
his, and the base CV only gets in by asking Claude to read a PDF. The owner now wants other people to clone the
repo and use it. A new user should open the dashboard once, be walked through what the tracker needs to know
about them, and end with a tracker and a job search that work for *them*.

## Goals

- On first open of the dashboard, a setup wizard replaces the overview until it is finished or skipped.
- The wizard collects the base CV (PDF upload) and target countries. The job-search profile (titles, years
  of experience, languages, stack, country of residence) is **filled by Claude from the CV, once**; the user
  only reviews it and answers the one thing a CV doesn't say: whether they need visa sponsorship.
- It shows a checklist of the parts that live outside the dashboard (Claude, extension, Gmail), with a status
  the server can actually observe and the steps to fix each one.
- Everything the wizard sets stays editable afterwards on the Settings page.
- The job-search skill reads the profile instead of carrying one person's rules.

## Non-goals

- Accounts, logins or several users on one install: one install is one person, as today.
- Installing anything from the browser (Node, the startup task, the extension, the MCP registration). The
  wizard explains these; the README still drives them.
- Parsing PDFs on the server.
- Asking for the user's name: nothing uses it; tailored CVs take it from the CV.

## Anti-goals (a failure even if it works)

- The existing user (the owner) loses data or is forced through the wizard with blank fields: his CV, jobs and
  countries are already set and must carry over.
- The wizard claims something is connected when the server cannot know it (Gmail).
- A CV upload can be abused from another website (the existing Host/Origin guards must cover it).

## Approaches considered

1. **Wizard in the dashboard, Claude converts the CV later (chosen).** The dashboard stores the uploaded PDF;
   `get_base_cv` tells Claude to read that file and call `set_base_cv` the first time. No new dependency;
   Claude already reads PDFs well.
2. Wizard plus a PDF text-extraction library on the server. Gives text immediately, but adds a dependency and
   produces worse markdown (layout, columns) than Claude does.
3. Setup only through Claude ("set me up" in chat). Nothing to build in the dashboard, but a new user has no
   obvious starting point and nothing shows what is missing.

## Decisions

### Data (all in the existing `settings` table unless noted)

- `profile` (JSON): `{ titles: string[], yearsExperience: number | null, languages: string[],
  skills: string[], needsSponsorship: boolean | null, livesIn: string, filledBy: 'claude' | 'user' | null,
  filledAt: ISO time | null }`. Titles are free text (1–60 chars each, at most 8); languages at most 10;
  skills (main stack and domains, e.g. "Python", "FastAPI", "RAG", "legal-tech") at most 20; `livesIn` is a
  free-text country name (the user may live outside the 26 target countries).
- `setup_done` (`true` once the user finishes or skips the wizard).
- `seen` (JSON): `{ claude?: ISO time, extension?: ISO time, gmail?: ISO time, gmailConfirmed?: boolean }`.
- The uploaded PDF is a file, `data/base-cv.pdf` (data/ is already git-ignored), plus `base_cv_pdf_at`
  (ISO time of the upload). The markdown stays in `base_cv`; `set_base_cv` also records `base_cv_text_at`.
- Default target countries become empty (`[]`) for fresh installs. Installs that already stored a selection
  keep it.

### Existing installs

`setup_done` is missing on an existing install. The wizard opens only when `setup_done` is unset **and** the
install looks new: no base CV text and no jobs. Otherwise the server treats setup as done, and the Settings
page shows what is still empty (e.g. the profile) with a notice on the overview ("Finish setting up your job
search profile") instead of forcing the wizard.

### Who fills the profile: Claude, once, from the CV

The server can't call Claude, so the profile is filled the first time Claude works with the tracker after a
CV is uploaded:
- New MCP tool `set_profile` (same fields as the profile, all optional except titles). `needsSponsorship` is
  accepted only with `confirmedByUser: true`, i.e. the user said it in the conversation; Claude never guesses it).
- When the profile has no titles, `get_base_cv`, `get_search_settings` and the job-search skill tell Claude:
  after reading the CV, infer the profile from it — 2–5 job titles the person fits (from their recent roles
  and stack), total years of professional experience, the languages listed, main skills, and the country they
  live in — call `set_profile`, and tell the user what it filled.
- "Once" means: Claude fills it only while it has no titles. After that only the user changes it (the
  Settings form, or by asking Claude, which then calls `set_profile` on their request). Replacing the CV
  doesn't refill the profile; the Settings page offers "Refill from CV", which clears the titles so Claude
  fills it again next time.
- `filledBy`/`filledAt` show "Filled by Claude from your CV on …" so the user knows to check it.

### Wizard (dashboard route `#/setup`)

Four steps, each skippable, with Back/Next and a "Skip setup" link:
1. **Your CV** — upload a PDF (max 5 MB, `application/pdf` only). After upload: "Claude will read it the first
   time it needs it." If text already exists (existing install), show that it's set and offer to replace.
2. **Your profile** — if it's still empty: "Open Claude Code in this folder and say *set up my job search*:
   Claude reads your CV and fills this in." The step refreshes itself every few seconds (`GET /api/setup`)
   and shows the profile as soon as Claude has filled it, as editable chips and fields. Either way, it asks
   the one question the CV can't answer: "Do you need visa sponsorship to work in your target countries?"
   Yes / No. The user can also fill the fields by hand and skip Claude.
3. **Countries** — the existing country grid.
4. **Connections** — a checklist (below), then "Finish", which sets `setup_done` and goes to the overview.

Every step saves when the user presses Next, so closing the tab halfway loses nothing.

### Connections checklist

| Item | Status shown | How the server knows |
|---|---|---|
| Server | Running | You're looking at the page |
| Claude | Connected / last used, or "Not yet" | Time of the last request to `/mcp` |
| Extension | Seen / last used, or "Not yet" | Time of the last request whose Origin is `chrome-extension://…` |
| Gmail | "Used by Claude on …", or "I've connected it" (self-ticked), or "Not yet" | Time of the last `find_jobs_for_email` call; otherwise the user's own tick |

Each "Not yet" shows the steps (from the README). Times are recorded at most once a minute to avoid a write
per request.

### API

- `GET /api/setup` → `{ setupDone, cv: { pdf: boolean, pdfAt, text: boolean, textAt }, profile, countries:
  string[], seen }`.
- `PUT /api/profile` with the profile object → 400 JSON on bad input (same style as `/api/settings`); sets
  `filledBy: 'user'` when the user edits fields. `DELETE /api/profile/fill` clears the inferred fields (keeps
  `needsSponsorship`) for "Refill from CV".
- `PUT /api/cv` with body `application/pdf` (raw, ≤ 5 MB) → stores the file; 400 if it doesn't start with
  `%PDF-`; 413 JSON if too large.
- `GET /api/cv` → the stored PDF (for a "view" link), 404 if none.
- `PUT /api/setup` `{ done: true }` and `PUT /api/setup` `{ gmailConfirmed: boolean }`.
- All behind the existing Host and Origin guards (the dashboard's own origin is allowed; other sites are not).

### MCP

- `get_base_cv`: if text exists and is not older than the PDF, return it. If a PDF is newer than the text (or
  there is no text), return an instruction: "The user's CV is the PDF at `<absolute path>`. Read it, write it
  out as faithful markdown (keep every fact, no additions), call `set_base_cv`, then continue."
- `get_search_settings` also returns `profile`. If the profile has no titles, the note tells Claude to fill it
  from the CV (see "Who fills the profile"). If `needsSponsorship` is null, the note tells Claude to ask the
  user and save the answer with `set_profile` (`confirmedByUser: true`).

### Settings page

Grows from "Search settings" into one Settings page with sections: CV (upload/replace, view PDF, edit the
markdown text in a textarea and save), Job search profile, Target countries, Connections (the same checklist),
and "Run setup again".

### Skill

- Keywords: the profile titles (fall back to asking the user if empty).
- Fit rules become profile-driven: skip "no sponsorship" postings only if `needsSponsorship` is true; skip
  postings that require a language not in `languages`; experience: skip when the posting asks for more than
  `yearsExperience + 2` years, or `yearsExperience + 1` for senior/lead roles, and note a stretch otherwise;
  remote roles limited to residents count only if the user lives there (`livesIn`).
- "Strong signals" come from `profile.skills` (filled from the CV) rather than a fixed list.
- The rule text stays in SKILL.md, written generically, so a user can still edit it.

### README

Setup section: after installing, "open the dashboard and follow the setup". Daily use unchanged.

## Left to the builder

- Exact layout and copy of the wizard, within the existing dashboard style (`h()` builder, no innerHTML).
- How chips are built.
- Test structure, following the existing node:test files.

## Calls made after the builder check (Claude's calls; change any of them)

- **Stack and title filters in the skill stay, written generically:** skip titles far from the profile titles or
  above the user's experience (e.g. Staff/Principal/Director when they have under 8 years), and postings whose
  main stack isn't in `profile.skills`/the CV.
- **CV text API:** `GET /api/cv/text` and `PUT /api/cv/text { markdown }` for the Settings textarea; saving
  records `base_cv_text_at` like `set_base_cv` does.
- **Existing CV text with no timestamp** counts as current until a PDF is uploaded; after an upload the PDF is
  newer, so Claude re-reads it.
- **Upload parsing:** `PUT /api/cv` uses its own raw body parser (`application/pdf`, 5 MB) and returns JSON 413
  when too large; the global JSON limit stays as is.
- **Extension status:** the extension only calls the server when it saves a job, so "Seen" turns on after the
  first save; the "Not yet" text says "Save any job with the extension and this turns green". No extension change.
