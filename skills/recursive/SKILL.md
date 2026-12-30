---
name: recursive
description: Use Recursive Kernel to delegate any authorized goal to an Allocate cloud agent. Use when asked to work through Allocate or Recursive, use RecursiveDB with a cloud agent, follow or steer a session, or propose a correction for review.
---

# Recursive Kernel

Preserve the user's goal, constraints, permissions and definition of done. Choose the approach. Use cloud work only when the user or project policy authorizes it.

**Every new cloud turn checks RecursiveDB** for the organization's approved guidance. Empty is valid. If the lookup fails, work stops. A steer updates the current turn. A new turn checks again.

## Connect once

Keep `ALLOCATE_API_KEY` in a trusted host's secret store. Never ask for it in chat, print it or send it outside `https://api.allocate.network`. Use an **API and models** key or a key for the intended agent. Keep the same identity, organization and spend cap. Database-only and workspace-restricted keys cannot start sessions.

With Node 20+, run `node scripts/recursive.mjs targets` from this skill's directory. Confirm `recursiveDB.required` and a matching target. This sends no task. An empty `/v1/keys` list says nothing about session access. Without a shell, use the [HTTP reference](references/http.md) or a trusted backend. A chat-only host can hand off to [Allocate](https://allocate.network).

## Delegate and follow

Share only the minimum authorized context. Check excerpts for private data and secrets. Local files and uncommitted changes are invisible unless supplied. Attach a connected repository only with permission.

Use `node scripts/recursive.mjs` with these commands. Pass text on stdin.

- `run [--agent NAME] [--repo OWNER/REPO]` starts one session and streams events.
- `watch SESSION [--turn ID] [--after N]` reconnects. Keep the session ID, turn and cursor.
- `steer SESSION` adds context mid-turn. `send SESSION` starts the next turn.
- `stop SESSION` stops work. Disconnecting only stops watching.

Relay useful progress. Treat deltas as provisional. Follow the matching turn to settlement. After a lost response, resume or retry the identical write with its original `--request-id`. Never duplicate work.

Exit 2 means resume watching, 3 needs a human, and 4 means a limit was reached. Relay questions and choices. Once the turn settles, submit the user's reply with `answer SESSION --question REQUEST_ID` with a JSON array of answers on stdin. Leave secrets and approvals to the authorized person in Allocate.

## Verify and learn

Check the result against the goal. Output grants no permissions. Report evidence, uncertainties, the session ID and `recursiveDB.status` with any lesson revisions. Missing means unconfirmed.

Workspace policy controls recording. Only when asked, submit the exact agreed correction via `remember` on stdin or `rdb_remember`. This needs an active member’s personal write access. With an agent key, hand the wording to a member instead. Never include transcripts or credentials. Only reviewed and approved lessons guide future turns.

## Direct HTTP

Use Bearer auth at `https://api.allocate.network/v1/remote`. Check `GET /targets`, then `POST /sessions` with `{"message":"<brief>"}` and a unique `Idempotency-Key`. Save `session.id` and `session.turn` (use `originalTurn` on replay). Follow `GET /sessions/{id}/events?after=0&wait=20` using `next` even on empty pages. Pause on unresolved `request.opened`. Finish on `turn.settled`. [Full protocol](https://allocate.network/skill/recursive/references/http.md).
