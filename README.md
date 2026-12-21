# MY-Tracker

### Optional JobSpy search

From the repository root on Windows with Python 3.13, run

```powershell
python -m venv .venv-jobspy
.\.venv-jobspy\Scripts\python.exe -m pip install python-jobspy==1.5.0
```

Restart the tracker server and reconnect MCP after adding the tools. Choose a country already selected in Settings. JobSpy supports LinkedIn, Indeed, Glassdoor, Bayt, ZipRecruiter, Google Jobs (`google_jobs`), HelloWork (`hellowork`, FR) and SEEK (`seek`, also JobStreet and JobsDB in Asia). Each board's countries are switched in Settings → Countries per site under "Through JobSpy". A usual `/job-search` run searches every board in the countries left on there, next to the browser sites; LinkedIn through JobSpy runs only when asked, with LinkedIn's switches.

Google Jobs uses JobSpy only and may return no readable data. Google Careers (`google`) stays in the browser. Site availability, location precision, dates and descriptions vary. JobSpy uses scraping and does not require tracker credentials or CV data.

`search_jobspy` takes site, title and country code, with optional limit (15 by default) and postedWithin (day, week, month). The limit applies before filtering. It returns untracked cards as `rows` under `columns`, each with short `signals` found in the posting text (visa wording, required languages, the language it is written in, years of experience asked) so the assistant can skip clear misfits without reading them. Full-description searches request at most 10 postings. LinkedIn requests at most 40 and ZipRecruiter at most 80 per call, so the waits between result pages fit in the 50-second time limit. A posting counts as already tracked when its link matches, or its company and title match in the same city (a location that names only a country or remote matches any city). Check `counts` for the effective limit, fetched rows, exclusions and returned cards. Check `warning` even when results are present. Stop on access denial or rate limiting (HTTP 403 or 429).

The server keeps up to 40 batches for 15 minutes. Batches with warnings, including short LinkedIn searches, keep their candidate references but are never reused for an identical search. Read a shortlisted ref with `get_jobspy_candidate` (the text without boilerplate, cut at 6000 characters unless `full: true`), then use `save_jobspy_candidate` with an optional `note` only for verified matches with complete descriptions; it saves the whole text. Restarting clears references. Search and review never write to the tracker.

Tracks the jobs you apply to. A Chrome extension saves the job you're looking at with one click;
a small local server keeps them in a database on your PC and lets Codex or Claude read and update them
(through MCP), match your Gmail replies to them, and make a tailored CV as a PDF for each job.

Local storage (the connected assistant may process content remotely): `data/tracker.db` (jobs), `cvs/` (tailored CVs).

## Codex on Windows

Already running the tracker? Open this repository as a trusted project in Codex and start a new chat here. The project config registers the local HTTP MCP server and Codex discovers six skills. No Claude installation or global MCP change is needed. Existing jobs and CVs stay in the same tracker.

For a new local checkout use Node 24+ and run the following in PowerShell from the repo root. Keep the server running.

```powershell
cd server
npm ci
npm start
```

To start at login instead, after installing dependencies run `powershell -ExecutionPolicy Bypass -File scripts/install-startup.ps1` from the repository root. The full Windows installer below also accepts `$env:MYTRACKER_CLIENT = 'codex'` when installing from a version containing these files. It skips Claude registration and launch. The default prefers Claude when both are installed.

| In a new Codex chat | Action |
|---|---|
| `$tracker-setup` | Check existing setup, import your chosen CV and set countries and visa preferences. |
| `$job-search @Chrome Use parallel agents to find frontend jobs in Germany this week` | Search selected sources in separate tabs where supported. Save matching jobs only. |
| `$rate-jobs` | Score saved jobs against the same rubric as Claude. |
| `$interview-prep Prepare me for the Northline interview` | Write a prep file: likely questions, true answers from your CV, questions to ask. |
| `$follow-ups` | List applications that need an email now and draft them. Nothing is sent. |
| `$tracker-jobs Tailor my CV for the Northline job` | Create a separate PDF version for a tracked role. |
| `$tracker-jobs Review Gmail replies from this week and suggest updates` | Use Gmail connected to Codex. Ask explicitly to apply the changes. |

Use @Chrome in the desktop app with its Chrome integration connected. The MY-Tracker extension is for manual saves and for collecting LinkedIn jobs (Daily use below); the job search judges those without a browser. Browser availability, sign-in and parallel workers depend on the session. Without parallel workers the search runs sequentially. Do not assume Claude's Brave connection transfers to Codex.

Check `codex mcp get my-tracker` from the trusted project if you use the CLI. If the server is healthy but `set_site_countries` is missing, restart the old server from this checkout (for the login launcher, sign out and back in), then start a fresh chat. A missing project registration usually means the wrong folder or an untrusted project.

## Quick install (one command)

On Windows, paste this into PowerShell:

```powershell
irm https://raw.githubusercontent.com/mahmoudsamy7729/job-application-tracker/main/scripts/install.ps1 | iex
```

It:
- checks for git and Node 24+, and offers to install them with `winget` if they're missing (it asks first);
- downloads MY-Tracker into `%USERPROFILE%\MY-Tracker`, or updates the copy you already have (running it again is safe);
- installs the server and starts it, now and at every login;
- connects Claude Code to it;
- opens Claude on `/setup`, which asks for your CV and the countries you want. If you use the Claude desktop app
  instead of the `claude` command, it tells you which folder to open in the Code tab, where you type `/setup`.

To install somewhere else, first run `$env:MYTRACKER_DIR = 'D:\MY-Tracker'` in the same window.

Already in Claude Code? Just say:

> Install MY-Tracker from https://github.com/mahmoudsamy7729/job-application-tracker

**For Claude:** to install, run the PowerShell command above. It notices it's running inside Claude Code and
doesn't start another Claude. When it's done, tell the user the folder it printed: they open a new Claude Code
session there and type `/setup` (the new session is what loads the `my-tracker` tools and the skills).

Loading the browser extension and connecting Gmail stay manual (steps 3 and 5 below); `/setup` explains them.

## Setup by hand (once)

1. **Install dependencies** (Node 24 is required):
   ```powershell
   cd server; npm install
   ```
2. **Run the server at login** (also starts it now):
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\install-startup.ps1
   ```
   Check: <http://127.0.0.1:4177/api/health> shows `{"ok":true}`. Logs: `data\server.log`.
   Remove with `-Uninstall`.
3. **Load the extension:** open `chrome://extensions`, turn on *Developer mode*, click *Load unpacked*,
   choose the `extension` folder, then pin *MY-Tracker* to the toolbar. Load it in the browser where you are
   signed in to LinkedIn: it asks to read `linkedin.com` for **Collect LinkedIn jobs** (below). After updating
   the folder, click the reload icon on its card and accept the new permission.
4. **Connect Codex or Claude Code:** For Codex follow the project setup above. For Claude Code, open a Claude Code session in this folder. `.mcp.json` registers
   `my-tracker`; approve it when asked. To have it in every folder instead (needs the `claude` CLI):
   ```powershell
   claude mcp add --transport http --scope user my-tracker http://127.0.0.1:4177/mcp
   ```
5. **Connect Gmail** in Claude (Settings → Connectors → Gmail) so Claude can read your replies.
6. **Finish setup:** the quickest way is `/setup` in a Claude Code session in this folder. Claude imports your
   CV PDF (give it the path), fills your job-search profile from it (job titles, experience, languages, skills
   and where you live), asks which countries you want and whether you need a visa in each, and tells you the two
   steps only you can do (the extension above and Gmail). Or do it by hand in the dashboard
   (<http://127.0.0.1:4177/>): the first time, it walks you through the same steps. With each target country you tick
   whether you need a visa there (it starts ticked everywhere except where you live). You can change all of it
   later under **Settings**.

## Daily use

- **On a job page:** click the MY-Tracker icon → check the fields → choose *Applied already* or
  *Apply later* → **Save**. If the server is off, the job waits in the extension (a number on the icon)
  and is sent automatically later.
- **Collect LinkedIn jobs:** click the MY-Tracker icon → **Collect LinkedIn jobs**. The extension reads
  LinkedIn's job search for your target countries and job titles in a background tab, at a person's pace (it
  waits 5–10 seconds between pages), opens the promising jobs within your Settings limits, and stores them. No
  AI runs while it browses. It stops at once on a LinkedIn security check and leaves the tab open for you.
  Then ask Claude or Codex to search your jobs: LinkedIn's part only judges what was collected.
- **Tailor a CV first:** save with *Apply later*, then ask Claude
  *"Tailor my CV for the Acme job"*. It gives you a PDF in `cvs/` (asking again makes a new version; the
  old ones stay). Apply with it, then save the page
  again with *Applied already* (or tell Claude *"I applied to the Acme job"*).
- **Catch up on replies:** *"Check my emails from the last week and update my jobs."*
- **Dashboard:** open <http://127.0.0.1:4177/> — counts per status, every job with search and filters,
  a page per job where you can change the status, add notes, view that job's tailored CVs and see the timeline,
  and a **My CV** page that shows your own CV (a tailored CV never replaces it). It only works on this computer.
- **Let Claude find jobs:** once setup is done (CV, profile and target countries in **Settings** →
  <http://127.0.0.1:4177/#/settings>), say *"find me jobs"* in a Claude Code session in this folder
  or run `/job-search`. Claude searches LinkedIn in your browser (Claude in Chrome, signed in to
  LinkedIn), slowly and with a cap so it stays close to normal browsing (set how many jobs it reads and keeps under
  **Settings → Search limits**), for recent jobs that fit
  your CV and profile. At the same time it reads the public job sites: Google Careers, Hacker News "Who is hiring",
  Workable (jobs from every company on Workable), Arbeitnow (Germany, UK, France, Switzerland, with a visa
  sponsorship filter), Relocate.me (jobs with relocation help), Arbeitsagentur (Germany's federal job board),
  MyCareersFuture (Singapore), Sponsored Jobs UK (employers licensed to sponsor UK visas) Landing.jobs
  (Portugal, Poland) and Dice (US, with a "willing to sponsor" filter). None needs an account. Each site gets its own
  Claude agent and its own browser tab, so they all run together (LinkedIn's agent on Opus, the others on
  Sonnet), and each site searches only the countries it has jobs in. Under **Settings → Countries per site** you
  pick which of your countries each site searches (all on by default). It saves the good ones as
  *Saved* with a note on why they fit, skips a job already saved from another site, and lists what it skipped and why.
  It only reads these sites; it never applies or messages anyone. You can
  override for one run: *"find Python jobs in Germany posted today"*, *"only Arbeitnow"*, *"skip Relocate.me"*. Change what it looks for in your
  profile (Settings); the fit rules themselves are plain text in `.claude/skills/job-search/SKILL.md`.
- **Rate your saved jobs:** say *"rate my jobs"* or run `/rate-jobs`. Claude scores each saved job out of 100
  against your CV and profile and says whether to apply as is, tailor your CV first (and what to change), or skip it.
  The score shows in the job list (sort by *Best match*) and the details on each job's page. Ask about one job with
  *"should I apply to the Acme job?"*. It never changes a job's status; the rubric is plain text in
  `.claude/skills/rate-jobs/SKILL.md`.
- **Prepare for an interview:** say *"prepare me for the Acme interview"* or run `/interview-prep`. Claude reads the
  posting, the CV you sent and the job's rating and history, and writes `prep/<id>-<company>-...md`: likely
  questions per interview stage, questions on your CV's claims and gaps with true STAR answers from that CV, questions
  to ask them, and a 60-second intro. It adds a short note on the job and never changes its status. `prep/` is
  git-ignored.
- **Follow up:** say *"who should I follow up with?"* or run `/follow-ups`. Claude lists applications quiet for 10+
  days, ghosted ones that had one follow-up, interviews that need a thank-you, and company emails waiting on your
  reply; finds a real person's address (Gmail thread, posting or notes, never guessed) and drafts short emails.
  It creates Gmail drafts only after you say yes and never sends. Tell it *"sent the Acme follow-up"* and it notes
  it on the job.
- **Ask Claude where you stand:** *"Which jobs are in interview?"*, *"Which applications ghosted me?"*
  (no news for 21+ days).

Your CV comes from the PDF you upload in the dashboard; Claude turns it into text the first time it needs it.
You can check and fix that text under **Settings → Your CV**.

## Development

```powershell
cd server; npm test; npm run typecheck
cd extension; npm test
```

## License

MY-Tracker is released under the [MIT License](LICENSE): you may use, copy, modify, merge, publish, distribute,
sublicense and sell it, as long as the copyright notice and the license text stay with every copy. It comes with no
warranty.

The country flags in `server/public/flags/` are third-party work under their own MIT license
([server/public/flags/LICENSE](server/public/flags/LICENSE)).
