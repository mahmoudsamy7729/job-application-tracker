# Setup command — design

Approved in conversation on 2026-12-14.

## Intent

First-run setup today means clicking through the dashboard wizard (CV upload, profile, countries, connections).
The user wants one command, `/setup`, where Claude does it from the chat: everything Claude can do, it does;
the two things only the user can do (loading the browser extension, connecting Gmail in Claude) it explains.

## Goals

- Project skill `.claude/skills/setup/SKILL.md`, started with `/setup`, "set up the tracker", "set up my job
  search". Steps: make sure the server runs (install/start it if not), import the CV PDF from a path the user
  gives (or one PDF found in the project folder, after the user confirms it), turn it into text, fill the
  profile, ask which countries and whether a visa is needed in each, save them, explain the extension and
  Gmail steps, mark setup done, link the dashboard. Steps already done are skipped (re-running is safe).
- New MCP tools:
  - `get_setup_status()` — what `/api/setup` returns, plus the target countries with `needsVisa`, plus `left`:
    the steps still open in plain words.
  - `import_cv_pdf({ path })` — copy a local PDF (absolute path, `%PDF-` header, ≤ 5 MB) to the dashboard's CV
    slot, exactly as the dashboard upload does. Returns the status; `get_base_cv` then asks Claude to read it.
  - `set_target_countries({ countries, needsVisa?, confirmedByUser })` — replace the target countries; only the
    user's own answer (`confirmedByUser: true`, as `set_visa_needs`).
  - `finish_setup({ gmailConnected? })` — mark setup done (the dashboard stops showing the wizard);
    `gmailConnected: true` only when Gmail tools are available in Claude's session. Returns what is still open.

## Non-goals / anti-goals

- Loading the extension or connecting Gmail for the user (not possible; never try to drive `chrome://`).
- Guessing countries or visa needs from the CV. Changing jobs. Removing the dashboard wizard.

## Approaches

- **MCP tools + skill (picked):** works from any Claude client connected to the server, validated server-side,
  same as the other tools.
- **Skill calls the HTTP API with curl:** no server change, but only works where Claude has a shell, and the CV
  upload needs the file bytes posted by hand.
- **Skill only, user uploads the PDF:** the user still opens the dashboard; misses the point.

## The how

- Move the dashboard's PDF-saving code (checks + atomic write + `recordCvPdfUpload`) into one function in
  `cv.ts`, used by both `PUT /api/cv` and `import_cv_pdf`. Same 5 MB limit and `%PDF-` check.
- `get_setup_status` and `/api/setup` share one builder.
- `job-search`'s "Setup only" section points to the new skill.
