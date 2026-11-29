---
name: 2026-11-29-claude-code-session-stage
status: done
owner: Ricardo Fagmer
spec: docs/specs/2026-11-29-video-order-and-claude-code-session-design.md
domain: llm
security_review: pending
risk: high
new_feature: true
release: false
---

## What
First slice of ADR 0013: a `session` stage in which the watcher runs the Claude Code signed in on
the Mac over a package holding every item of the order, voices the script between turns, checks
that every item was used, and hands the video to `qa` and `package`. The wizard now pins the
cart's template, voice, brand kit and music and reads the checkout's instructions and site.

## Why
The owner's goal (2026-11-29): every asset selected becomes part of the prompt and Claude Code makes
the video from all of it. Before this change the export had no files, no brief and no analyses, and
the internal agents ran with no skills, no files and a 16-reference cap.

## Scope
- `packages/shared/src/orders/` (new): roles, `resolveOrder`, package file schemas, use check,
  `CLAUDE.md` / `PROMPT.md` text, asset fact lines; `session` stage id and the recipe rule.
- `apps/watcher/src/stages/session/` and `executors/session.executor.ts` (new); executor factory,
  mock behaviour, latest-video, brief template, `claudeCodeBinary` on the provider modes.
- `packages/core/src/agents/index.ts`: exports the Claude Code CLI runner.
- `apps/web`: wizard cart seed (`wizard-cart.ts`), stage labels, recipe defaults; CLI stage labels.
- `seeds/recipes/claude-code-session-9x16.recipe.json` (new), seeds README, RUN-FORMAT, ADR 0013.

## Checklist
- [x] Video order roles and resolver, with tests
- [x] Package text and use check, with tests
- [x] `session` stage id, recipe rule, labels in pt-BR, en and es
- [x] Package builder: copies, skills whole, analyses, biometric voice never copied
- [x] Live turns with closed permissions, voicing between turns, one extra turn for missing items
- [x] Mock path (slate video) and fixture-world mock behaviour
- [x] Wizard pins from the cart; checkout instructions and site reach the wizard
- [x] Seed recipe

## What was made
See Scope. Tests: `packages/shared/src/orders/orders.test.ts` (19),
`apps/watcher/src/stages/__tests__/session.executor.test.ts` (8, with a fake `claude` CLI),
`apps/web/src/features/wizard/wizard-cart.test.ts` (5).

### Second slice (2026-11-29)
- `GET`/`PUT /orders/active` (`apps/api/src/orders/`), `@studio/shared/orders` `ActiveOrder`
  schemas, BFF rows and client methods; `cart-sync.ts` keeps the cart and checkout texts in step.
- `plan` writes the recipe default plan for session recipes (no Planner call).
- Checkout: "Prompt do vídeo" export removed (4 files deleted); "Criar vídeo" opens the wizard,
  which starts on a Claude Code preset.
- `studio doctor`: `claude code` line.

## Not done
- `studio voice speak` and `studio render` CLI commands; the session renders with ffmpeg.
- Retiring the five agents (phase 6); the plan stage still calls the planner.
- A real run against the installed Claude Code: the CLI flags are not observed yet.

## User checklist
- [ ] Run one real order on the Mac with `ENGINEOS_VIDEO_CREATOR_CLAUDE_MODE=live` and
  `ENGINEOS_VIDEO_CREATOR_CLAUDE_ENGINE=claude-code`, recipe "Claude Code 9:16"; check the flags
  with `claude --help` first.
- [ ] Confirm whether the organization account may run these sessions (ADR 0011, ADR 0013).
- [ ] Security review: an unattended session with ffmpeg and file writes, fed by third-party text.
- [ ] `studio catalog seed` to load the new recipe.

## Verification
- ran: `pnpm --filter @studio/shared test` exit 0 (2026-11-29), 542 tests
- ran: `node --import tsx --test src/stages/__tests__/session.executor.test.ts` in `apps/watcher` exit 0 (2026-11-29)
- ran: `pnpm --filter @studio/watcher test` (2026-11-29): 622 of 635 pass; the 12 `hyperframes.handlers` failures also fail on `main` here (no ffmpeg in this sandbox)
- ran: `tsc --noEmit` in shared, core, watcher, web, cli, api (2026-11-29): no new error; the old test-file errors of core, cli and api remain
- ran: eslint on every changed file (2026-11-29) exit 0
- ran: `node --import tsx --test src/orders/active-order.store.test.ts` in `apps/api` exit 0 (2026-11-29), 4 tests
- ran: `pnpm --filter @studio/cli test` (2026-11-29): 360 of 422 pass, the same 62 failures as without this change

## Human decisions
- 2026-11-29 | Ricardo Fagmer | product direction | approved | "implement the new flow"

## Changes registered
See the PR diff.

## Notes
The flags in `apps/watcher/src/stages/session/claude-session.ts` come from the CLI reference, not
from an observed run.
