# One-command install — design

Approved in conversation on 2026-12-14.

## Intent

Installing MY-Tracker today means following six README steps by hand. The user wants anyone (likely other
job seekers they share it with) to run one command and have everything done: clone, install, start the
server, connect Claude, and go straight into `/setup`.

## Goals

- `scripts/install.ps1`, run as one PowerShell line:
  `irm https://raw.githubusercontent.com/mahmoudsamy7729/job-application-tracker/main/scripts/install.ps1 | iex`
  1. Check for git and Node 24 or newer. If one is missing (or Node is older), ask (y/n), then install it with
     `winget` (`Git.Git`, `OpenJS.NodeJS.LTS`) and reload PATH in the same window. If the person says no, or
     there is no winget, say what to install and stop.
  2. Clone into `%USERPROFILE%\MY-Tracker` (a `-Dir` parameter / `MYTRACKER_DIR` changes it). If that folder is
     already a clone of this repo, `git pull --ff-only` instead. If it exists and is something else, stop.
  3. `npm ci` in `server`, then the existing `scripts/install-startup.ps1` (starts the server now and at every
     login). Check that `/api/health` says ok.
  4. If the `claude` CLI is on PATH: register `my-tracker` for every folder
     (`claude mcp add --transport http --scope user my-tracker http://127.0.0.1:4177/mcp`, skipped if it is
     already there), then start `claude "/setup"` in the folder.
     Without the CLI (desktop-app users): print the folder and say to open it in Claude's Code tab and type
     `/setup` (the repo's `.mcp.json` connects the server there).
- If someone asks Claude "install MY-Tracker from <repo URL>", Claude runs the same script. The README says how,
  and the setup skill points to the script when the project isn't on the computer yet.
- Running it again is safe: it updates the clone and skips steps already done.

## Non-goals / anti-goals

- Loading the browser extension or connecting Gmail (cannot be automated; `/setup` explains them).
- macOS / Linux (the startup script is Windows-only today).
- Installing Claude Code itself.
- Anything that needs admin rights, or installing without asking.

## Approaches

- **PowerShell bootstrap script that ends in `claude "/setup"` (picked):** truly one command, and the last step
  opens a fresh Claude session in the folder, which is the only way the `my-tracker` tools and the project
  skills are loaded.
- **A prompt pasted into Claude that clones and installs:** works from the desktop app, but that session can't
  see the new MCP server or skills, so the person still has to open a new session; kept as a second way in
  that simply runs the same script.
- **A Claude Code plugin:** would ship the skills and MCP config, but the server still has to be cloned and
  started; more moving parts for no gain.

## Left to the builder

- Exact wording of messages (plain English; Claude speaks the user's language once `/setup` starts).
- How PATH is reloaded after winget (read Machine + User `Path` from the environment).
- Whether `-Dir` and `-NoLaunch` (skip starting Claude, for tests) are parameters or environment variables:
  `irm | iex` can't pass parameters, so support environment variables.
