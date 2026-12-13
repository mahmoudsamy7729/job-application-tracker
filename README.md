# MY-Tracker

Tracks the jobs you apply to. A Chrome extension saves the job you're looking at with one click;
a small local server keeps them in a database on your PC and lets Claude read and update them
(through MCP), match your Gmail replies to them, and make a tailored CV as a PDF for each job.

Everything stays on your computer: `data/tracker.db` (jobs), `cvs/` (tailored CVs).

## Setup (once)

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
   choose the `extension` folder, then pin *MY-Tracker* to the toolbar.
4. **Connect Claude Code:** open a Claude Code session in this folder. `.mcp.json` registers
   `my-tracker`; approve it when asked. To have it in every folder instead (needs the `claude` CLI):
   ```powershell
   claude mcp add --transport http --scope user my-tracker http://127.0.0.1:4177/mcp
   ```
5. **Connect Gmail** in Claude (Settings → Connectors → Gmail) so Claude can read your replies.

## Daily use

- **On a job page:** click the MY-Tracker icon → check the fields → choose *Applied already* or
  *Apply later* → **Save**. If the server is off, the job waits in the extension (a number on the icon)
  and is sent automatically later.
- **Tailor a CV first:** save with *Apply later*, then ask Claude
  *"Tailor my CV for the Acme job"*. It gives you a PDF in `cvs/`. Apply with it, then save the page
  again with *Applied already* (or tell Claude *"I applied to the Acme job"*).
- **Catch up on replies:** *"Check my emails from the last week and update my jobs."*
- **Dashboard:** open <http://127.0.0.1:4177/> — counts per status, every job with search and filters,
  and a page per job where you can change the status, add notes, open the tailored CV and see the timeline.
  It only works on this computer.
- **Let Claude find jobs:** pick your target countries in the dashboard (**Settings** →
  <http://127.0.0.1:4177/#/settings>), then in a Claude Code session in this folder say *"find me jobs"*
  or run `/job-search`. Claude searches LinkedIn in your browser (Claude in Chrome, signed in to
  LinkedIn), slowly and with a small cap so it stays close to normal browsing, for recent jobs that fit
  your base CV, saves the good ones as *Saved* with a note on why they fit, and lists what it skipped and why. It only reads LinkedIn; it never applies or messages anyone. You can
  override for one run: *"find Python jobs in Germany posted today"*. The fit rules are plain text in
  `.claude/skills/job-search/SKILL.md` if you want to change them.
- **Ask Claude where you stand:** *"Which jobs are in interview?"*, *"Which applications ghosted me?"*
  (no news for 21+ days).

The first time, give Claude your CV: *"Here's my CV, save it as my base CV"* (paste the text or attach it).

## Development

```powershell
cd server; npm test; npm run typecheck
cd extension; npm test
```
