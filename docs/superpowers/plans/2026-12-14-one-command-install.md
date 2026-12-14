# One-command install Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One PowerShell line installs MY-Tracker (tools, clone, dependencies, server, Claude connection) and opens Claude on `/setup`.

**Architecture:** A self-contained `scripts/install.ps1` (it must work through `irm | iex`, so no other files) made of small functions plus a main block. A plain PowerShell test script dot-sources it with main switched off and checks the pure functions; an end-to-end run in a scratch folder checks the rest.

**Tech Stack:** Windows PowerShell 5.1, git, Node 24+, winget, Claude Code CLI (optional).

**Spec:** `docs/superpowers/specs/2026-12-14-one-command-install-design.md`

## Global Constraints

- Command: `irm https://raw.githubusercontent.com/mahmoudsamy7729/job-application-tracker/main/scripts/install.ps1 | iex`
- Default folder `%USERPROFILE%\MY-Tracker`; Node 24 or newer; winget ids `Git.Git`, `OpenJS.NodeJS.LTS`.
- Never install anything without a y/n answer; no admin rights; Windows only.
- Options are environment variables (`irm | iex` can't pass parameters): `MYTRACKER_DIR` (folder),
  `MYTRACKER_REPO` (clone source, default `https://github.com/mahmoudsamy7729/job-application-tracker.git`),
  `MYTRACKER_NO_LAUNCH=1` (don't start Claude), `MYTRACKER_NO_MAIN=1` (define functions only, for tests).
- Health check: `http://127.0.0.1:4177/api/health` returns `ok: true`. MCP URL `http://127.0.0.1:4177/mcp`.

## Review Focus

- Folder exists but isn't a clone of this repo (e.g. an old download): stop with a clear message, never delete or overwrite it.
- Clone has local changes or a diverged branch: `git pull --ff-only` fails; say so and continue with the code as it is (the server can still start).
- Node present but too old (e.g. v20): treated as missing, offered the upgrade.
- winget missing (older Windows): say what to install by hand, with links, and stop.
- `my-tracker` already registered in Claude: don't add it twice (`claude mcp get my-tracker` succeeds → skip).

---

### Task 1: install.ps1 functions and their tests

**Files:**
- Create: `scripts/install.ps1`
- Test: `scripts/test/install.tests.ps1`

**Interfaces:**
- Produces (all in `install.ps1`):
  - `Test-NodeVersion([string]$VersionText) -> bool` — true for `v24.0.0` and newer, false for older, empty or junk.
  - `Get-InstallDir -> string` — `$env:MYTRACKER_DIR` if set, else `Join-Path $env:USERPROFILE 'MY-Tracker'`.
  - `Get-RepoUrl -> string` — `$env:MYTRACKER_REPO` if set, else the GitHub URL above.
  - `Get-FolderState([string]$Dir, [string]$RepoUrl) -> 'missing' | 'clone' | 'other'` — `clone` when `$Dir\.git` exists and `git -C $Dir remote get-url origin` equals `$RepoUrl` ignoring case, a trailing `/` and `.git`.
  - `Update-SessionPath` — sets `$env:Path` from Machine + User `Path`.

- [ ] **Step 1: Write the failing tests** in `scripts/test/install.tests.ps1`: set `$env:MYTRACKER_NO_MAIN='1'`, dot-source `..\install.ps1`, a tiny `Assert-Equal($actual, $expected, $name)` that counts failures and `exit 1` at the end if any. Cases:
  - `Test-NodeVersion 'v24.20.0'` → `$true`; `'v26.1.0'` → `$true`; `'v20.11.1'` → `$false`; `''` → `$false`; `'node: not found'` → `$false`.
  - `Get-InstallDir` with `MYTRACKER_DIR='C:\x'` → `'C:\x'`; unset → `"$env:USERPROFILE\MY-Tracker"`.
  - `Get-FolderState` on a new temp path → `'missing'`; on a temp folder with a file → `'other'`; on a temp `git init` with origin `https://github.com/mahmoudsamy7729/job-application-tracker` → `'clone'` for RepoUrl `https://github.com/mahmoudsamy7729/job-application-tracker.git`; same folder with origin `https://github.com/someone/else.git` → `'other'`.
- [ ] **Step 2: Run, expect failure:** `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\test\install.tests.ps1` → error, install.ps1 missing.
- [ ] **Step 3: Write the functions** in `scripts/install.ps1`, with `if ($env:MYTRACKER_NO_MAIN -eq '1') { return }` after them.
- [ ] **Step 4: Run the tests** → all pass, exit 0.
- [ ] **Step 5: Commit** `feat(install): install script helpers with tests`.

### Task 2: install.ps1 main flow

**Files:**
- Modify: `scripts/install.ps1`

**Interfaces:**
- Consumes: Task 1 functions; existing `scripts/install-startup.ps1` (run with `powershell -ExecutionPolicy Bypass -File`).

- [ ] **Step 1: Write the main block**, in order, each step printing one line ("[1/5] Checking git and Node…"):
  1. Windows check (`$env:OS -eq 'Windows_NT'`), else stop.
  2. Tools: for git (`git --version`) and Node (`Test-NodeVersion (node --version)`), if missing → no winget: print what to install (git-scm.com, nodejs.org) and stop; else `Read-Host` y/n → `winget install --id <id> -e --accept-source-agreements --accept-package-agreements`, `Update-SessionPath`, check again; still missing → say "open a new PowerShell window and run the command again" and stop.
  3. Folder: `missing` → `git clone`; `clone` → `git pull --ff-only` (on failure warn and continue); `other` → stop and name the folder and the `MYTRACKER_DIR` option.
  4. `npm ci` in `server` (fail → stop with npm's output), then `install-startup.ps1`, then health check (3 tries, 2 s apart; fail → point to `data\server.log` and stop).
  5. Claude: `claude` on PATH → `claude mcp get my-tracker` fails → `claude mcp add --transport http --scope user my-tracker http://127.0.0.1:4177/mcp`; then unless `MYTRACKER_NO_LAUNCH=1`, `Set-Location` the folder and run `claude "/setup"`. No CLI → print: open Claude, Code tab, choose the folder (print the path), type `/setup`. Always print the dashboard link `http://127.0.0.1:4177/`.
  Wrap the whole main in a function called at the end so `irm | iex` stops cleanly on errors (`throw` inside, one `catch` that prints the message in red) without closing the person's window.
- [ ] **Step 2: Run the unit tests again** → still pass.
- [ ] **Step 3: End-to-end run in a scratch folder** — back up `"$([Environment]::GetFolderPath('Startup'))\MY-Tracker.vbs"`, run with `MYTRACKER_DIR=<scratch>\mt`, `MYTRACKER_REPO=D:\work\MY-Tracker`, `MYTRACKER_NO_LAUNCH=1`; expect clone, `npm ci`, "Server is already running", health ok, the no-CLI message. Run again → "pull" path, same end. Point `MYTRACKER_DIR` at a folder with a stray file → stops with the "not a MY-Tracker folder" message. Restore the `.vbs` backup and check it matches the original.
- [ ] **Step 4: Commit** `feat(install): one-command install script`.

### Task 3: README and setup skill

**Files:**
- Modify: `README.md` (Setup section), `.claude/skills/setup/SKILL.md` (step 1)

- [ ] **Step 1: README** — new "Quick install (one command)" at the top of Setup: the command, what it does in 5 bullets, requirements (Windows, winget for missing tools), an "Or paste this into Claude" prompt that names the command and says to set `MYTRACKER_NO_LAUNCH=1` and then open a new session in the folder for `/setup`, and that the manual steps below still work.
- [ ] **Step 2: setup skill** — in step 1, when `server/src/index.ts` isn't in the session's folder, run the one-line command with `$env:MYTRACKER_NO_LAUNCH='1'` (Claude is already running), then tell the user to open a new session in the printed folder and type `/setup`, and stop. (A Claude session outside the repo has no project skills, so the README's "tell Claude" line spells out the command itself rather than relying on this skill.)
- [ ] **Step 3: Commit** `docs: one-command install in README and setup skill`.
