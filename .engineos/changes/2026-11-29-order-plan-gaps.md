---
name: 2026-11-29-order-plan-gaps
status: done
owner: Ricardo Fagmer
spec: docs/specs/2026-11-29-video-order-and-claude-code-session-design.md
domain: llm
security_review: pending
risk: medium
new_feature: true
release: false
---

## What
Fourth slice of ADR 0013: closes the gaps the plan review found. One routing rule on every
screen (`routeOrder`), the wizard draft kept with the active order on the api, editable roles from
the wizard to the package, golden files of the package text, refused tool calls on the run
timeline, reasons for unused items, and a prompt `audience` field.

## Why
The owner asked to fix everything the review of 2026-11-29 listed as missing in phases 1 to 6.
Screens still routed cart items with their own rules, the draft lived in one browser tab, roles
could not be changed, the package text had no golden test, and a denied command left no trace.

## Scope
- `packages/shared/src/orders/`: `order-items.ts` (`routeOrder`, roles of rows, conflicts for
  screens), `order-draft.ts` (draft schema, draft route body), roles on order items, `itemRoleOf`,
  `allowedRolesOf`, `unused` in the report, golden files; `roles` on `CreateRunRequest` and
  `run.json`; `audience` on prompt details; `cartConflicts` removed from recipes.
- `packages/core`: run draft keeps `roles` for its own references; seed prompts carry `audience`.
- `apps/api`: `PUT /orders/active/draft`; each PUT keeps the other part of the order.
- `apps/watcher`: package uses the run's role choices; permission denials reported; unused
  reasons quoted in the owner's stop; mock reports carry `unused: []`.
- `apps/web`: checkout, cart tiles, wizard, new-run form and recipe fill read `routeOrder`;
  wizard draft synced with the api; role selector at review; "Adicionar ao pedido", "Gerar vídeo";
  boundary and routing tests.
- `seeds/prompts/*.prompt.json`: `audience: internal-agent`.

## Security
- Role choices are an enum per ref, capped at 50 and limited to the run's references; a choice a
  version does not allow is ignored, never an error.
- The draft body is the same strict schema the browser uses, bounded, behind the session guard and
  the `Origin` allowlist; nothing of it is logged.
- A denied call shows the tool and at most 160 characters of its command or path on the run
  timeline, never file contents.

## Verification
- `@studio/shared` 556 tests, `@studio/web` 34, `@studio/watcher` 627 (12 failures need the macOS
  sandbox), api store tests 5. Typecheck and lint pass everywhere except `@studio/api`, which
  still lacks `credentials/pair-throttle.ts` (not committed; see the plan status).
- Not run here: core tests against SQLite (no Prisma engine in this sandbox) and a real session.
