---
name: session-report
description: Use when asked why an agent session was expensive, slow or kept missing the prompt cache, what a session cost, or which recent sessions cost the most, from Langfuse traces (traces-langfuse tools).
---

# Session report

Run the script. Do not investigate by hand: paging observations and reading tool calls costs a hundred requests, pulls private content into your context, and still misses calls that were never traced.

No `traces-langfuse` tools in `execute`? Say so and stop.

## Run

| Asked about | Script | Set |
| --- | --- | --- |
| This session | `scripts/report.codemode.js` | `SESSION = 'current'` (in a subagent this is the subagent's own session) |
| A named session or CI run | `scripts/report.codemode.js` | `SESSION = '<its id>'` (a `ses_…` id, or the whole Langfuse id `owner/repo:…`) |
| The most expensive sessions | `scripts/top-sessions.codemode.js` | `DAYS = N` |

Read the file, then send its whole text to `execute`, changing only the constants at the top. Code Mode cannot read files or import, so it has to be pasted. Run it alone: parallel Langfuse requests get HTTP 429. The report uses at most 80 requests; the ranking uses one.

After a ranking, leave the report's `DAYS` at 14, whatever window the ranking used.

## Answer

- First a few lines: what stands out, and what to do about each.
- Then only the flagged rows that support those lines. No per-call table unless asked.
- Keep the report's "probably", its "no cost" and its limits. A call with no cost is unpriced, never $0. A guess of your own is labelled as a guess.
- Never quote message text, tool arguments or tool results. The script returns sizes and tool names; do not fetch content yourself, even to explain a row.
