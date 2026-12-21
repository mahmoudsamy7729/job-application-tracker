# Follow-ups skill — design

Date: 2026-12-21 · Status: approved in chat; channel decided by the user: **email only**.

## Intent

After applying, the tracker goes quiet: nothing tells the user which applications need a nudge, which interview
needs a thank-you, or which company email is waiting for a reply. `/follow-ups` finds those and drafts short,
true emails the user sends themselves.

## Goals

- One command lists what is due, with a draft email for each one that has a real person to write to.
- Drafts go to Gmail as drafts (after one yes) or stay in chat when Gmail isn't connected.
- The tracker records a follow-up only once the user says it was sent.

## Non-goals

- LinkedIn messages or any channel other than email (user's call).
- Sending email, changing the inbox (labels, archive), or changing a job's status.
- A server change: the due rules use what `list_jobs` and `get_job` already return.

## Anti-goals

- A note on draft: any event resets `lastActivityAt`, so a note for a draft that was never sent would hide
  the job from "ghosted" (`toJob` in `server/src/jobs.ts`, `GHOST_DAYS` in `server/src/status.ts`).
- Writing to no-reply / notification addresses, or guessing an address.
- Invented details: interview topics, names or promises not in the job's history or the thread.

## Approaches considered

1. **Skill reads tracker + Gmail, drafts after one yes (picked).** No server change; uses the tools that
   exist.
2. **Server-side "due follow-ups" tool.** Cleaner rules in code, testable, but a server change for a list
   the skill can compute from `lastActivityAt` and notes.
3. **Drafts only in chat.** Simplest, but the user then copies every one into Gmail by hand. Kept as the
   fallback when Gmail isn't connected.

## Design

**What's due** (from `list_jobs` with `lastActivityAt`, and `get_job` history; "sent" = a note starting
`Follow-up sent` / `Thank-you sent`):

| Kind | When |
|---|---|
| First follow-up | status `applied`, 10+ days since `lastActivityAt`, no `Follow-up sent` note yet |
| Last follow-up | displayStatus `ghosted` (21+ days) and exactly one `Follow-up sent` note |
| Thank-you | status `interview`, the history says an interview took place in the last 7 days, no `Thank-you sent` note after it |
| Reply | a Gmail thread about a job in `applied` / `assessment` / `interview` whose newest message is from a person at the company, asks something, and has no reply from the user |

Two follow-ups sent and still nothing → not due; mention it once ("consider marking it withdrawn").

**Who to write to**, first match wins: the human sender of a Gmail thread about the job (not `no-reply`,
`noreply`, `notifications`, `donotreply`, `jobs-noreply`, or an ATS sender address) → an email address in the
posting text → a team inbox on the company's own domain from a thread (e.g. `recruitment@…`), flagged as
possibly unmonitored → an address in the job's notes. None → listed under "no one to write to"; never guessed.

**The draft:** English unless the thread or posting is in another language; subject continues the thread
(`Re: …`) or `Following up: <title> application`; 3–5 sentences: the role and when they applied, one true line
on fit (from the rating's strengths or the CV), a polite question. Thank-you mentions only what the history
records about the interview.

**Flow:** report all due items (kind, company, title, days, address) with each draft in chat → one question:
"create these as Gmail drafts?" → on yes, create drafts (as replies in their threads where there is one) →
when the user later says "sent Acme", add the `Follow-up sent <date> to <address>` (or `Thank-you sent`) note.

**Without Gmail:** only posting/notes addresses; drafts in chat; say how to connect Gmail (Settings →
Connectors → Gmail).

**Files:** `.claude/skills/follow-ups/SKILL.md`, `.agents/skills/follow-ups/SKILL.md` (pointer), README (Codex
table, "skills" count, usage bullet).

## Plan

1. Write the skill, its pointer and the README lines; commit `feat(skills): follow-ups skill`.
2. Dry run on today's data (13 `applied`, none ghosted yet): expect each job listed as due or with its due date,
   addresses only from Gmail/posting/notes, and no note or draft created without a yes. Fix the skill text for
   anything that goes wrong.
