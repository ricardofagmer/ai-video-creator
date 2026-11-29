# Video order and Claude Code session — design and plan

Date: 2026-11-29 · Owner: Ricardo Fagmer · Status: accepted (decisions D1 to D7, owner, 2026-11-29)
Decision record: ADR 0013. Change record: `.engineos/changes/2026-11-29-phase-0-video-order-decisions.md`.

## Problem

The owner's goal: pick assets in a cart (prompts, skills, images, reference videos with their AI
analysis, sites, voices, music, templates, brand kits), finish a wizard, and get an excellent video
made by Claude Code from everything picked. The code at `15c216a` does not do that.

| # | Finding | Evidence |
|---|---|---|
| 1 | The exported prompt names assets by `assetId@version` only; no path, no way to resolve one. | `cart-video-prompt.ts`; `AssetStorageView` hides store paths; no CLI command resolves a ref |
| 2 | The wizard takes every cart item as a run reference; cart template, voice, brand kit and music are never pinned. | `useWizardDraft.ts` (`runReferencesFromCart(..., new Set())`), `choicesWithPipelinePins` reads `pipelineItems` only |
| 3 | The wizard ignores the checkout instructions and site; only `/execucoes/nova?carrinho=1` reads them. | `NewRunForm.tsx` is the only reader of `cartInstructionsActions` |
| 4 | The exported prompt has no brief; the brief lives only in the wizard, which exports nothing. | `cart-video-prompt.ts`, `wizard-start.ts` |
| 5 | Reference video and site analyses reach the internal agents but not the exported prompt. | `reference-analyses-input.ts`, `cart-asset-details.ts` |
| 6 | Voices are exported as type and provider only; no `modelIdRef`, no `voiceModelId`; the clone is "unused". | `cart-asset-details.ts`, `cart-bindings.ts` |
| 7 | Skills travel as `SKILL.md` text only; the Claude Code engine runs with `--setting-sources ""`. | `cart-asset-content.ts`, `claude-code.adapter.ts` |
| 8 | Catalog prompts are written for internal packets (`DirectorPacket`, `inputs.capturesIndex`). | `seeds/prompts/director-prompt.md` |
| 9 | Runs accept 50 refs; agents read 16 (6,000 chars each) and 5 writer skills, silently. | `generator.packets.ts`, `owner-references-input.ts` |
| 10 | Composition conflicts block saving a preset but not copying or exporting the prompt. | `CartVideoPrompt.tsx` |
| 11 | Cart, checkout texts and wizard draft live in browser storage only. | `cart-store.ts`, `wizard-storage.ts` |
| 12 | No test covers cart, checkout, prompt or wizard. | 3 test files in `apps/web` |

## Decisions (owner, 2026-11-29)

| # | Decision |
|---|---|
| D1 | One engine: the watcher runs a Claude Code session over the package; the five agents are retired. |
| D2 | Closed permissions: read/write in the package only; Bash for `studio`, `ffmpeg`, `ffprobe`; no MCP; turn limit and deadline. |
| D3 | Voices: ElevenLabs and the owner's clone, both through `studio voice speak`; no key, recording or path in the package. |
| D4 | Assets are copied into the package; symbolic link above ~500 MB. |
| D5 | `studio render` is the default; another engine is allowed and named in `report.json`. |
| D6 | The watcher imports `output/final.mp4` and opens the review. |
| D7 | Every selected item is part of the prompt and required; nothing is "reference only". |

## Components

- `VideoOrderSchema` (`packages/shared/src/orders/`): `brief`, `items[]` (`ref`, `role`),
  `instructions`, `siteUrl`, `musicChoice`, immutable version per compile.
- `resolveOrder(order, catalogFacts)` (`packages/shared`): one pure function replacing
  `cartDestinations`, `fillSlotsFromCart`, `runReferencesFromCart`, `choicesWithPipelinePins` and
  the watcher's caps. Output: each item's final role, or excluded with a reason (`inactive`,
  `duplicate-kind`), plus conflicts.
- `HandoffCompiler` (`packages/core/src/handoff/`): the package layout of ADR 0013 decision 3.
- `ClaudeCodeSessionRunner` (`apps/watcher`): one session per run; `stream-json` events feed the
  run timeline. Confirm flag names with `claude --help` on the installed version first.
- CLI: `studio voice speak`, `studio render`, `studio handoff complete`, `studio order show`.
- Use check: `report.json` against `manifest.json`; a missing item gets one more session turn with
  the list, then the run waits for the owner.

| Kind | How it enters the prompt | How the watcher checks it |
|---|---|---|
| Prompt | Full text in `PROMPT.md` (the `claude-code` audience version) | `report.json` says where it was followed |
| Skill | Whole folder in `.claude/skills/`, named as required | Skill load seen in the stream |
| Template | Template role; `render.json` uses its composition | `render.json` names it |
| Voice | `voice.md` with the `studio voice speak` call | Narration generated with that ref |
| Brand kit | Colors, fonts, captions and tone in `CLAUDE.md` | `report.json` lists where applied |
| Image | File in `assets/images/` with the scene it belongs to | Scene and time it appears |
| Reference video | Style analysis + extracted frames in `analyses/` | What was taken from the style |
| Music, sfx | File + role (track, effect at second X) | The mix includes the file |
| Site | Analysis + captures in `analyses/` | What came from the site |

## Plan

Every phase ends with its tests run.

0. **Decisions and vocabulary.** ADR 0013, `CONTEXT.md` glossary, ADR 0011 accepted, cart spec
   corrected. (This change.)
1. **One video order** (needs 0). Schema, Prisma table and migration, `/orders` routes, web reads
   and writes the active order; one-time migration of `studio.cart.v1` and `studio.wizard.v1`.
   Done when an item added in the catalog shows in the wizard in another tab, and a reload or
   another browser keeps the order.
2. **One resolver** (needs 1). Done when table tests cover findings 1 to 12 and a boundary test
   forbids routing rules outside `resolveOrder`.
3. **Package compiler** (needs 2). Done when a golden-file test passes and every order item
   appears in `PROMPT.md` with role and use instruction.
4. **Wizard as the single flow** (needs 2). Steps: idea, references, assets (roles editable),
   voice and style, review (conflicts, `PROMPT.md` and `manifest.json` preview), one **Gerar
   vídeo** button. The cart becomes "Adicionar ao pedido"; `CartVideoPrompt` is removed.
5. **Watcher runs Claude Code** (needs 3). Done when a real order becomes `final.mp4` with nobody
   opening Claude Code, narration (ElevenLabs and clone) leaves no key, recording or path in the
   package, and a command outside the list is denied and logged.
6. **Use check, retire the agents, tests** (needs 5). Done when an unused asset blocks delivery
   and shows in the review with the reason, nothing imports the five agents, and CI runs the web
   tests.

## Status (2026-11-29, after the fourth slice)

| Phase | State | What is in `main` | What is missing |
|---|---|---|---|
| 0 | Done | ADR 0013, glossary, ADR 0011 accepted, cart spec corrected | — |
| 1 | Done | `GET`/`PUT /orders/active` and `PUT /orders/active/draft` keep the cart items (with their default role), the checkout texts and the wizard's draft (brief, references, pins, music choice, roles) in `<data home>/orders/active.json`; each PUT keeps the other's part; the browser copies are caches | A JSON file stands in for a Prisma table (one order per studio) |
| 2 | Done | `routeOrder` (`packages/shared/src/orders/order-items.ts`, over `resolveOrder`) decides pins, references, exclusions and conflicts for checkout, cart tiles, the wizard (cart seed and pipeline pins), the new-run form and the recipe editor's fill; `cartConflicts` and the destination rules are gone; a boundary test in `apps/web` fails on a screen that routes by status or sensitivity | — |
| 3 | Done | Package built by the watcher with every item in `PROMPT.md` (role and use instruction); golden files in `packages/shared/src/orders/__golden__/` | Lives in `apps/watcher/src/stages/session/`, folder `handoffs/<runId>/<NN>-session-a<attempt>/` (see ADR 0013, fourth slice) |
| 4 | Done | Wizard review lists every item with its role and lets the owner change the role where an item can be used two ways; the choice travels in `CreateRunRequest.roles` and `run.json` `roles` to the package; "Adicionar ao pedido"; one "Gerar vídeo" button | — |
| 5 | Built, not proven | Session stage end to end; refused tool calls (`permission_denials`) go on the run timeline | A real run on the Mac; `studio voice speak` and `studio render` (turns and `ffmpeg` stand in) |
| 6 | Partly | The report may list `unused` items with a reason, and the owner's stop quotes it; catalog prompts carry `audience`, and the seed prompts are marked `internal-agent` so the session is told to read their intent | Retiring the five agents and their caps waits for a real run (rollback path of ADR 0013) |

Blocking `main` outside this plan: `apps/api/src/install/credentials/pair-throttle.ts` was never
committed (a `credentials*` ignore rule hid it); the api does not build until it is.

## Non-goals

- Windows, the portal and the installer.
- An MCP server for the studio tools (possible later, ADR 0011 decision 8).
- Changing the HyperFrames render runtime gate.

## Risks

- Unattended shell fed by third-party text: closed permissions, package-only writes, denied
  commands logged, `CLAUDE.md` states that asset content is data.
- Organization account (ADR 0011): owner to confirm.
- Shared usage limit with the owner's interactive work: one session at a time, pause on limit.
- "Used" is declared by the session: check what can be proven, quote the rest in the review.
