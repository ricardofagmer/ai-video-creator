---
name: 2026-11-29-phase-0-video-order-decisions
status: done
owner: Ricardo Fagmer
spec: docs/specs/2026-11-29-video-order-and-claude-code-session-design.md
domain: docs
security_review: not-required
risk: low
new_feature: false
release: false
---

## What
Phase 0 of the video order plan: the decisions D1 to D7 written down as ADR 0013, the design and
plan as a spec, the new terms in `CONTEXT.md`, and the status of ADR 0002, ADR 0011 and the cart
spec brought up to date. No code changed.

## Why
A review of `15c216a` found that the cart export and the wizard are two exits with different rules,
and neither lets Claude Code make the video from everything the owner selected. The owner decided
how to fix it on 2026-11-29; this records those decisions before any code moves.

## Scope
- `docs/adr/0013-claude-code-session-engine.md` (new)
- `docs/specs/2026-11-29-video-order-and-claude-code-session-design.md` (new)
- `CONTEXT.md`
- `docs/adr/0002-mastra-claude-api.md`, `docs/adr/0011-claude-code-engine.md` (status lines)
- `docs/specs/2026-11-23-asset-cart-and-checkout-design.md` (amendment note)

## Checklist
- [x] ADR 0013 with D1 to D7
- [x] Design and plan spec with the 12 findings and phases 0 to 6
- [x] Glossary: video order, role, resolver, package, session, use check
- [x] ADR 0011 accepted; ADR 0002 and 0011 marked to be superseded by ADR 0013
- [x] Cart spec amended (skills reach planner and reviewer; superseded by the video order)

## What was made
Added ADR 0013 and the design spec, extended `CONTEXT.md`, and updated three status lines.

## Not done
Phases 1 to 6 (code). Next: phase 1, the video order.

## User checklist
- [ ] Confirm whether video sessions may run on the organization account signed in to Claude Code
  on the Mac (ADR 0011, ADR 0013 consequences), or sign Claude Code in to a personal account.
- [ ] Review and merge the PR.

## Verification
- [validation] not required — documentation only, no code or configuration changed.

## Human decisions
- 2026-11-29 | Ricardo Fagmer | product direction | approved | D1 one engine: the watcher runs Claude Code, the five agents are retired
- 2026-11-29 | Ricardo Fagmer | security | approved | D2 closed permissions (package folder; Bash for studio, ffmpeg, ffprobe)
- 2026-11-29 | Ricardo Fagmer | privacy | approved | D3 ElevenLabs and the clone through `studio voice speak`, never the recording or its path
- 2026-11-29 | Ricardo Fagmer | design | approved | D4 copy assets, symbolic link above ~500 MB
- 2026-11-29 | Ricardo Fagmer | design | approved | D5 `studio render` default, other engines allowed and recorded
- 2026-11-29 | Ricardo Fagmer | design | approved | D6 automatic return to the review
- 2026-11-29 | Ricardo Fagmer | product direction | approved | D7 every selected item is part of the prompt and required

## Changes registered
See the PR diff: 2 files added, 4 files modified.

## Notes
The plan is also kept as a Claude doc ("AI Video Creator — Diagnóstico e plano de refatoração").
</content>
