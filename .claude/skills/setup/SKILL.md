---
name: setup
description: Set up MY-Tracker from the chat — start the local server if needed, import the user's CV PDF, turn it into text, fill the job-search profile, save the target countries and visa needs the user gives, explain the two steps only the user can do (browser extension, Gmail), and mark setup done. Use when the user says "/setup", "set up the tracker", "set up my job search", "do the setup for me", or asks to finish the dashboard's first-run setup. Safe to run again: it skips what is already done.
---

# Setup

Do the dashboard's first-run setup (http://127.0.0.1:4177/#/setup/1) from the chat. Do every step you can;
for the two you can't (loading the browser extension, connecting Gmail in Claude), tell the user exactly what to
click. Talk to the user in their language. Never guess the CV file, the countries, or visa needs: ask.

## 1. The server

Call `get_setup_status`. If the `my-tracker` tools are missing or the call fails, the local server is not
running or this session isn't connected to it:

- If you have a shell in the MY-Tracker folder: if `server/node_modules` is missing, run `npm install` in
  `server` (Node 24 is required; if `node --version` is lower, tell the user to install Node 24 and stop). Then
  run `powershell -ExecutionPolicy Bypass -File scripts\install-startup.ps1` (starts it now and at every
  login) and check `http://127.0.0.1:4177/api/health` returns `{"ok":true}`.
- Then tell the user to reconnect the `my-tracker` MCP server (approve it when asked, or `/mcp` → reconnect in
  Claude Code) and say `/setup` again, and stop: the tools only appear after that.
- If this session's folder isn't MY-Tracker (there is no `server/src/index.ts`), install it first: in
  PowerShell run `$env:MYTRACKER_NO_LAUNCH = '1'; irm https://raw.githubusercontent.com/mahmoudsamy7729/job-application-tracker/main/scripts/install.ps1 | iex`.
  If it stops because git or Node 24 is missing, give the user its message (where to get it) and stop. Otherwise tell the
  user to open a new Claude Code session in the folder it printed and type `/setup` there, and stop.
- Without a shell: point the user to the README's Quick install (or steps 1–4) and stop.

Read `left` in the status: it lists the steps still open. Skip every step below that isn't in it, unless the
user asked to redo it.

## 2. The CV

- Ask for the path to their CV PDF. If they don't know it, you may look for `*.pdf` files in the MY-Tracker
  folder and their Documents/Downloads/Desktop folders whose names suggest a CV (cv, resume, السيرة); show what
  you found and let them pick. Never import a file they didn't confirm.
- `import_cv_pdf` with the absolute path. Then `get_base_cv`: it asks you to read the PDF; write it out as
  faithful markdown (every fact, nothing added) and save it with `set_base_cv`.
- If the CV already exists and the user didn't ask to replace it, keep it.

## 3. The profile

If `left` says the profile is empty, fill it from the CV as `get_base_cv` describes: 2–5 job titles the person
fits, total years of professional experience, languages, main skills, and the country they live in. Save it
with `set_profile`. Show it to the user in a few lines and say they can change any of it (tell you, or
Settings in the dashboard).

## 4. Target countries and visas

- Call `get_search_settings` for `available` (the supported countries). Ask which countries they want to work
  in. Match their answer to codes; if one isn't supported, say so and offer the closest supported ones.
- For each chosen country ask whether they need visa sponsorship to work there. Suggest the default (no in the
  country they live in, yes elsewhere) but save only their answer.
- `set_target_countries` with the codes, the `needsVisa` answers, and `confirmedByUser: true`.

## 5. What only the user can do

Explain these two briefly, numbered, in their language; don't try to do them yourself (browsers don't let
anyone automate `chrome://extensions`, and connectors need the user's own sign-in):

1. **Browser extension** (saves any job page in one click): open `chrome://extensions` (or `brave://extensions`),
   turn on *Developer mode*, *Load unpacked*, choose the `extension` folder of MY-Tracker, then pin *MY-Tracker*.
   Skip this if `seen.extension` is set.
2. **Gmail** (so Claude can match replies to jobs): in Claude, Settings → Connectors → Gmail. Skip this if
   Gmail tools are available to you right now (then it's already connected).

## 6. Finish

Call `finish_setup`, with `gmailConnected: true` only if Gmail tools are available to you in this session. Then
report in a short list what you did, what is left (from `left`, in plain words), and the dashboard link
http://127.0.0.1:4177/. Suggest next steps: `/job-search` to find jobs, `/rate-jobs` to rate the saved ones.
