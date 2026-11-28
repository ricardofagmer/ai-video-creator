---
name: 2026-11-27-source-url-music-fallback
status: active
owner: Ricardo
spec: n/a — owner chose "Build now, no spec" on 2026-11-27; fix to existing research and music stages
domain: general
security_review: pending
risk: medium
new_feature: false
release: false
---

## What
The research stage reads what the source URL really says, and the music stage finishes when ElevenLabs refuses to generate a track.

## Why
Run 01M8FYN63T1HGQM3SDHT5P7NF1 used a private GitHub URL. Research read GitHub's 404 page and the video had no real content. Music then stopped at waiting: no catalog track matched "acoustic-guitar", ElevenLabs refused, and the HTTP status was thrown away.

## Scope
- apps/watcher/src/stages/process/runner/guarded-page.ts: `read` gets the landed document's HTTP status.
- apps/watcher/src/stages/process/runner/browser.handlers.ts, tool-runner.protocol.ts: page-text returns `httpStatus`.
- apps/watcher/src/stages/executors/github-repo-source.ts (new): github.com repo links read via the public GitHub API (description + README).
- apps/watcher/src/stages/executors/research.executor.ts: GitHub branch; page HTTP >= 400 stops the run for the owner.
- apps/watcher/src/stages/music/elevenlabs-music.client.ts, music-generation.ts, music-auto.ts: status code kept; fatal refusal falls back to any catalog track.
- apps/watcher/src/stages/shared/stage-texts.ts: new pt-BR texts.

## Checklist
- [x] Unreadable source page (HTTP >= 400) stops the run with a clear message
- [x] GitHub repo URL reads README and description through the public API; 404 stops and asks
- [x] ElevenLabs refusal logs the HTTP status and falls back to a catalog track
- [x] Rebuilt watcher dist; restarted watcher
- [ ] Final checks (typecheck, tests) — pending owner approval
- [ ] Security review — pending

## What was made
- Research reads a github.com repository through api.github.com (no credential, no redirects, 256 KB and 2 MB size caps), falling back to the page on rate limit or outage. A 404 (private or missing repo) stops the run with "O repositório ... não foi encontrado na API pública do GitHub".
- Any other source page answering HTTP 400 or above stops the run with "A página do sourceUrl respondeu HTTP <status>".
- ElevenLabs music refusals report "(HTTP <status>)" in the run log and the pick reason, then use a catalog track (any category). Only when the catalog is empty does the run stop.
- Smoke check 2026-11-27: the built reader returned ok for public expressjs/express (10 429 chars) and missing for a nonexistent repo.

## Not done
- No new run started (paid); run 01M8FYN63T1HGQM3SDHT5P7NF1 left waiting by owner choice.
- Typecheck and tests not run; no unit tests added for the new paths.
- The real ElevenLabs status for this account is still unknown until a new run hits the generation.

## User checklist
- [ ] Start a new video with a public URL (or make cash-clock public) and confirm research reads it
- [ ] Check the run log for "ElevenLabs ... (HTTP <status>)" if music falls back, and fix the plan/model if needed
- [ ] Approve final typecheck and tests when ready

## Verification
- [validation] pending — final-stage user approval required
- manual: built module smoke check against api.github.com (2026-11-27)

## Human decisions
- 2026-11-27 | Ricardo | bad source handling | approved "Stop and ask"
- 2026-11-27 | Ricardo | GitHub URL | approved "README via GitHub API"
- 2026-11-27 | Ricardo | music failure | approved "Catalog fallback + log status"
- 2026-11-27 | Ricardo | run 01M8FYN63T1HGQM3SDHT5P7NF1 | "Leave it, new run later"
- 2026-11-27 | Ricardo | planning | "Build now, no spec"
- 2026-11-27 | Ricardo | final checks | refused ("Not now") | typecheck and tests stay pending

## Changes registered
Not a git repository; no git status or diff available. Files listed under Scope.
