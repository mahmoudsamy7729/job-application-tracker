# Cover letter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Save job-specific cover letters as markdown + PDF in `letters/`, show them on the job page with a Copy text
button, and add a `/cover-letter` skill that writes them.

**Architecture:** A `letter.ts` module beside `cv.ts` (reusing its path, listing and PDF code), a new
`cover_letter` event type that, like `cv`, no longer counts as activity, a `save_cover_letter` MCP tool, three
HTTP routes, one dashboard card, and a skill.

**Tech Stack:** Node 24 (TypeScript run directly), express 5, marked, headless Edge for PDF, node:test.

**Spec:** `docs/superpowers/specs/2026-12-21-cover-letter-design.md`

## Global Constraints

- Letters live in `letters/` at the repo root (git-ignored); never in `cvs/`.
- Event type string: `cover_letter`. Own documents (`cv`, `cover_letter`) don't count as activity.
- Routes: `/api/letters/:file` (PDF), `/api/letters/:file/text` (markdown, `text/plain; charset=utf-8`); file names
  only from the folder listing.
- `save_cover_letter` rejects markdown matching `/\[\s*\]/`.
- Tests: `cd server && npm test` and `npm run typecheck` pass; PDF tests skip when Edge is missing.

## Review Focus

1. A letter PDF must never appear as a CV (`cvs`, `hasCv`, `/api/jobs/:id/cv`) → Task 4 test.
2. `/api/letters/..%2F..` style names and a CV's file name → 404 → Task 4 test.
3. A text request for a known PDF whose `.md` was deleted → 404, not a crash → Task 4 test.
4. Arabic letter text renders right-to-left in the PDF (`unicode-bidi: plaintext`) → Task 2 render test asserts
   the rule is in the style.
5. Saving a CV/letter on an `applied` job doesn't make it un-ghosted → Task 1 test.

---

### Task 1: Own documents are not activity

**Files:** Modify `server/src/jobs.ts` (`SELECT_JOB` subquery, `EventType`); Test `server/test/jobs.test.ts`.

- [ ] Test `cv and cover_letter events do not count as activity`: upsert a job, set `applied`, add a note at T1,
  then `cv` and `cover_letter` events at T2 > T1 (use the repo's clock injection as other tests do): `lastActivityAt`
  = T1 and `lastEvent.type` = `note`; then a note at T3 → `lastActivityAt` = T3.
- [ ] Run → fails. Add `'cover_letter'` to `EventType`; add `AND e.type NOT IN ('cv', 'cover_letter')` to the
  last-event subquery. Run → passes. Commit `feat(jobs): saving a CV or letter is not activity`.

### Task 2: letter.ts

**Files:** Create `server/src/letter.ts`; Modify `server/src/cv.ts` (export `marked`, `linkify`, add exported
`freshPath(first: string): string`, use it in `saveTailoredCv`); Test `server/test/letter.test.ts`.

**Produces:** `renderLetterHtml(markdown: string): string`,
`saveCoverLetter(repo: JobsRepo, lettersDir: string, jobId: number, markdown: string, at?: Date): Promise<{ mdPath: string; pdfPath: string }>`,
`listCoverLetters(lettersDir: string): TailoredCv[]` (= `listTailoredCvs`).

- [ ] Tests: `renderLetterHtml` keeps line breaks inside a paragraph (`<br>`), separates paragraphs, contains
  `unicode-bidi: plaintext`, has no `<header>`; `saveCoverLetter` writes md + pdf and logs `cover_letter` with the
  PDF name (Edge skip); keeps versions (`-2` on same second); NotFoundError on a missing job; ValidationError on
  `[ ]` / `[   ]` placeholders; a saved letter is not in `listTailoredCvs(cvDir)` of a separate cvs dir.
- [ ] Run → fails; implement; run → passes; existing cv tests still pass. Commit `feat(server): cover letters as md + PDF`.

### Task 3: Timeline label

**Files:** Modify `server/public/view.js` (`EventType` typedef, `eventSummary`); Test `server/test/view.test.ts`.

- [ ] Test: `eventSummary({type:'cover_letter', text:'f.pdf'})` → `{ title: 'Cover letter saved', detail: 'f.pdf', tone: 'cv' }`.
- [ ] Implement; run; commit `feat(dashboard): cover letter events in the timeline`.

### Task 4: Deps, HTTP and MCP

**Files:** Modify `server/src/http.ts` (`AppDeps.lettersDir`, `sendPdf`, routes, `letters` on `/api/jobs/:id`),
`server/src/mcp.ts` (`save_cover_letter`), `server/src/index.ts`; Test `server/test/http.test.ts` (`withServer` 5th arg),
`server/test/mcp.test.ts`.

- [ ] Tests: job JSON lists `letters` newest first with `url` and `textUrl`; `cvs`/`hasCv` unchanged by a letter;
  `/api/letters/:file` serves a known letter and 404s for unknown, `..%2F` names and CV names; `/text` returns the
  markdown and 404s when the `.md` is missing; `save_cover_letter` is in the MCP tool list.
- [ ] Implement; `npm test` and `npm run typecheck` pass. Commit `feat(server): save_cover_letter tool and letter routes`.

### Task 5: Cover letter card

**Files:** Modify `server/public/app.js` (typedef `letters: CvFile & { textUrl }`, `letterCard(job)` after `cvCard`),
`server/public/app.css` only if needed.

- [ ] Implement the card per the spec (latest + View, Copy text with "Copied" for 2s, older versions, empty state
  and hint). Check it in the dashboard on a job with a letter (after Task 7) and one without.
- [ ] Commit `feat(dashboard): cover letter card with copy text`.

### Task 6: Skill, pointer, README, .gitignore

**Files:** Create `.claude/skills/cover-letter/SKILL.md`, `.agents/skills/cover-letter/SKILL.md`; Modify `README.md`,
`.gitignore` (`letters/`).

- [ ] Write the skill per the spec's Skill section; pointer like `.agents/skills/follow-ups/SKILL.md`; README row,
  "six" → "seven", usage bullet. `git check-ignore letters/x.pdf` prints the path. Commit `feat(skills): cover-letter skill`.

### Task 7: Real run

- [ ] Restart the server, run `/cover-letter` on one `saved` job, open the PDF from the job page, try Copy text.
  Fix and commit anything that goes wrong.
