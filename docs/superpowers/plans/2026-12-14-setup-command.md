# Setup command Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `/setup` lets Claude do first-run setup from chat.
**Architecture:** Four MCP tools over existing repo methods; the CV PDF save and the setup status move into shared helpers used by HTTP and MCP.
**Tech Stack:** Node 24, TypeScript, Express 5, MCP SDK, zod, node:test.
**Spec:** `docs/superpowers/specs/2026-12-14-setup-command-design.md`

## Global Constraints

- PDF: `%PDF-` header, ≤ 5 MB (`CV_PDF_MAX`), saved as `dataDir/base-cv.pdf` atomically.
- Countries and visa answers are saved only with `confirmedByUser: true`.

## Review Focus

- `import_cv_pdf` with a relative path, a missing file, a non-PDF, a >5 MB file → error, existing CV untouched.
- `set_target_countries` with an unknown code → error, old countries kept.
- `set_target_countries` with `[]` → allowed? No: refuse (setup needs at least one country).
- `finish_setup` before CV/profile/countries exist → still marks done (the user may finish later) but `left` lists them.
- Dashboard upload still works after the refactor (existing http tests).

---

### Task 1: Shared helpers + tools

**Files:** Modify `server/src/cv.ts`, `server/src/http.ts`, `server/src/mcp.ts`; Test `server/test/mcp.test.ts`

**Produces:** `storeBaseCvPdf(repo: JobsRepo, dataDir: string, body: Buffer): void` (throws `ValidationError`), `CV_PDF_MAX` and `CV_PDF_NAME` move to `cv.ts` (re-exported from http.ts); `setupStatus(deps): SetupStatus` in `http.ts` exported, with `left: string[]`.

- [ ] Tests (mcp.test.ts): tool list has 17 names; `import_cv_pdf copies a PDF and get_base_cv then asks to read it`; `import_cv_pdf refuses relative, missing, non-PDF and too-big files`; `set_target_countries saves countries and visa answers`; `…refuses without confirmedByUser, with unknown codes, or empty`; `get_setup_status lists what is left`; `finish_setup marks setup done and records gmail when connected`.
- [ ] Fail → implement → `npm test`, `npm run typecheck` pass → commit `feat(mcp): setup tools`.

### Task 2: Skill + docs

**Files:** Create `.claude/skills/setup/SKILL.md`; Modify `.claude/skills/job-search/SKILL.md`, `README.md`

- [ ] Skill steps per spec; job-search "Setup only" points to `/setup`; README step 6 mentions `/setup`.
- [ ] Commit `feat(skill): /setup does first-run setup from chat`.
