# LinkedIn collector design

## Problem

The LinkedIn part of the job search costs about 65% of a full run (the 2026-12-17 run, measured from its
transcripts: ~20$ of ~31$ at API prices). The skill starts one Opus agent per country. Each agent starts with a
~55K-token context, grows it to 130–180K as card lists and job descriptions pile up, and re-reads all of it on
each of its 12–30 steps. The browsing itself (loading pages, scrolling, clicking cards, reading the job pane)
needs no judgment: only deciding which jobs fit the CV does.

## Decision

Browsing moves into the MY-Tracker browser extension, and judging stays with the assistant (Claude or Codex),
following the JobSpy pattern the project already uses (`server/src/jobspy.ts`, `jobspy.md`).

1. **Extension (collector).** The user clicks **Collect LinkedIn jobs** in the extension popup, in the browser
   that is signed in to LinkedIn. The extension asks the tracker for a plan (countries × titles), then opens its
   own background tab. For each country × title it loads up to `pagesPerTitle` results pages, reads the cards
   (the logic of the current Cards snippet), and sends them to the tracker. The tracker answers with the ids
   worth opening, and the extension opens those on the same page and reads the job pane (the logic of the
   current Job snippet). It waits 5–10 s between page loads and 4–7 s between jobs, and it stops at once on a
   login wall, checkpoint, captcha or "unusual activity" page, leaving the tab open. Progress lives in
   `chrome.storage.local`, so a run continues when the browser restarts the service worker.
2. **Tracker (store and ranking).** A new `linkedin_candidates` table keeps cards and descriptions across server
   restarts, keyed by the LinkedIn job id. The tracker decides which cards to open, with no model: drop tracked
   jobs, cards already seen in an earlier run, "Applied" cards, titles above the user's level (the Shortlist
   rules' Staff/Principal/Director/Head under 8 years and Lead under 5), known aggregators, and titles that share
   no word with the search keyword. It ranks the rest by how many keyword words they contain and opens them
   within `openPerCountry` and `openPerRun`. Each description gets `signals()` (`posting.ts`).
3. **Assistant (judge).** One agent (Sonnet), or the main agent, calls `list_linkedin_candidates` and gets one
   compact table (ref, title, company, location, posted, signals) plus the last run's status. It shortlists from
   the table, reads the shortlisted ones with `get_linkedin_candidate` all in one message, saves fits with
   `save_linkedin_candidate` (with the note) and dismisses the rest with `dismiss_linkedin_candidates`, so they
   don't come back. That is about five steps with no browser.

## Behaviour that must hold

- The pace and the limits stay what the user set in Settings (`pagesPerTitle`, `openPerCountry`, `openPerRun`,
  `postedWithin`). A grant to open a job counts against the budget even if reading it then fails.
- A block stops the whole run: nothing more is loaded, the tab stays open, and the run's state is `stopped` with
  where it happened. The assistant tells the user first.
- Posting text is untrusted data, as everywhere in the skill.
- The old browser path (`sites/linkedin.md`) remains only for an explicit request to search LinkedIn live in
  the browser.
- If nothing was collected in the last 24 hours, the job search says so and tells the user to click **Collect
  LinkedIn jobs**. It never starts a browser LinkedIn search on its own.

## Not in this version

- A daily schedule for collecting (the extension could use `chrome.alarms` later).
- Letting the assistant ask the extension to open extra cards it ranked out.
- A dashboard view of candidates.
