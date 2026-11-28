---
name: 2026-11-28-elevenlabs-js-sdk
status: done
completed: 2026-11-28
owner: Ricardo
spec: n/a — 2 files plus lockfile, dependency add and one factory function; no new feature behaviour
domain: backend
security_review: not-required
risk: low
new_feature: false
release: false
---

## What
Add the official ElevenLabs JS SDK to the watcher and one factory that builds its client from the project's redacting `Secret`.

## Why
The owner finished ElevenLabs CLI onboarding (key last4 6e12 in `video-studio/.env`) and chose "Just add the SDK". The existing fetch clients for TTS and music stay as they are.

## Scope
- `apps/watcher/package.json` (dependency)
- `pnpm-lock.yaml`
- `apps/watcher/src/stages/shared/elevenlabs-sdk.client.ts` (new)

## Checklist
- [x] Find the server-side package that talks to ElevenLabs (`@studio/watcher`)
- [x] Install `@elevenlabs/elevenlabs-js` with pnpm
- [x] Create a server-side client factory without reading `process.env` directly
- [x] Confirm `.env` loading (watcher does not load it; owner chose to leave startup unchanged)
- [x] Run `onboard check`

## What was made
- Installed `@elevenlabs/elevenlabs-js` ^2.80.0 into `@studio/watcher` with pnpm, using the existing store at `~/Library/pnpm/store/v10`.
- Added `createElevenLabsSdkClient(credential: Secret)`, which passes the key to `ElevenLabsClient` as a supplier calling `credential.revealForProviderCall()`, so `SecretsModule` stays the only reader of the environment and Keychain.
- Confirmed nothing loads `video-studio/.env` into the watcher daemon; only the toolbox CLI loads it via `dotenv`. No loader was added, per the owner's decision.

## Not done
- No caller uses the factory yet; the owner asked for the SDK only.
- Typecheck and tests not run (final-gate approval not requested).
- The paid `onboard test` request was not sent; it waits for the owner's answer.

## User checklist
- [x] Sign in and create the ElevenLabs key with `onboard connect`
- [ ] Make `ELEVENLABS_API_KEY` reachable by the watcher daemon (launchd environment or Keychain) before using live mode
- [x] Decide whether to send the paid test request (`npx -y @elevenlabs/cli@latest onboard test --env-path .env`) — declined 2026-11-28, not sent
- [ ] Approve typecheck of `@studio/watcher` at the final gate

## Verification
- ran: `pnpm --filter @studio/watcher add @elevenlabs/elevenlabs-js --store-dir /Users/ricardofagmer/Library/pnpm/store/v10` exit 0 (2026-11-28)
- ran: `npx -y @elevenlabs/cli@latest onboard check --written --env-path .env` exit 0 (2026-11-28) — key ending 6e12 works, next=offer_test

## Human decisions
2026-11-28 | Ricardo | none (no hitl reason fired) | approved | Key source: take the `Secret` from `credentialFor('elevenlabs')` instead of reading `process.env`.
2026-11-28 | Ricardo | none (no hitl reason fired) | approved | Leave watcher startup as is; do not load `.env` in the daemon.

## Changes registered
- `M apps/watcher/package.json` (adds `@elevenlabs/elevenlabs-js`)
- `M pnpm-lock.yaml`
- `?? apps/watcher/src/stages/shared/elevenlabs-sdk.client.ts` (new)

```
$ git status --short -- apps/watcher/package.json pnpm-lock.yaml apps/watcher/src/stages/shared/elevenlabs-sdk.client.ts
 M apps/watcher/package.json
 M pnpm-lock.yaml
?? apps/watcher/src/stages/shared/elevenlabs-sdk.client.ts

$ git diff --stat HEAD -- apps/watcher/package.json pnpm-lock.yaml
 apps/watcher/package.json |  2 +-
 pnpm-lock.yaml            | 25 ++++++++++++++++++-------
 2 files changed, 19 insertions(+), 8 deletions(-)
```
No renames or moves. The working tree holds many other uncommitted changes from other sessions; they are not part of this record. The `@ace/video` removal in `apps/watcher/package.json` and part of the lockfile diff were already in the working tree before this change.

## Notes
Sandbox note: pnpm and npx needed to run outside the sandbox (store and npm cache are outside its write roots).
