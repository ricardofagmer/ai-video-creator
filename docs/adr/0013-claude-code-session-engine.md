# 0013. The watcher runs one Claude Code session per video, over a package built from one video order

Date: 2026-11-29
Status: accepted (owner, 2026-11-29). Partly implemented (phases 0 to 4 done, 5 built, 6 in part; see the status table in
`docs/specs/2026-11-29-video-order-and-claude-code-session-design.md`).

Decider: Ricardo Fagmer. Sources: the owner's request of 2026-11-29 ("a pipeline where I add
assets to a cart and, at the end of the wizard, Claude Code makes an excellent video from
everything I selected"); the owner's answers to decisions D1 to D7 on 2026-11-29 (recorded in
`.engineos/changes/2026-11-29-phase-0-video-order-decisions.md`); a code review of `15c216a`.

Supersedes ADR 0002 once phase 6 of the plan lands. Amends ADR 0011 and PRD 0001 section 12.

## Context

- The studio has two exits that disagree (**Fact**, `15c216a`):
  - The cart checkout exports a Markdown prompt (`apps/web/src/features/cart/cart-video-prompt.ts`)
    meant for a Claude Code window. It names assets by `assetId@version` with no file path, no brief,
    no reference analyses, no voice id. A Claude Code session cannot open the files it lists.
  - The `/criar` wizard starts an internal run: five tool-less agents (planner, scriptwriter, scene
    director, reviewer, recovery) and a HyperFrames render. It turns every cart item into a run
    reference, so a template or voice picked in the cart is never pinned.
- Under ADR 0011 the agents can run on the installed Claude Code, but with `--tools ""` and
  `--setting-sources ""` (`packages/core/src/agents/adapters/claude-code.adapter.ts`). The owner's
  skills never load and the model never sees a file.
- The agents read at most 16 run references (`OWNER_REFERENCES_MAX`) and 5 writer skills
  (`WRITER_SKILLS_MAX`); a run accepts 50. Items 17 to 50 are dropped without a message.
- PRD 0001 section 12 and ADR 0002 reason (1) forbid giving a model a shell and the filesystem.

## Decision

1. **One video order.** The cart and the wizard write one server-side `VideoOrder` (brief, items
   with an explicit role, instructions, site, music choice). One pure resolver, `resolveOrder`,
   decides each item's role, conflicts and limits for every screen and for the watcher.
2. **Every selected item is required (D7).** No item is "reference only". Each item appears in the
   session's prompt with its role and a use instruction. The run is delivered only when every item
   is accounted for in the session's `report.json`. Two items that cannot both be used (two voices,
   two templates) stay a composition conflict and block the order before any package is built.
3. **One package per order.** The watcher compiles the order into
   `<data home>/handoffs/<orderId>-v<n>/`: `CLAUDE.md`, `PROMPT.md`, `manifest.json`, `brief.json`,
   `assets/` (copies; symbolic links above ~500 MB, D4), `analyses/` (reference video and site
   analyses with extracted frames), `.claude/skills/<id>/` (each selected skill, whole folder),
   `voice.md` and `output/`.
4. **One engine (D1).** The watcher runs one non-interactive Claude Code session per order, in the
   package folder, on the account signed in on the Mac. The five-agent roster is retired. The
   watcher keeps the run envelope: queue, run state, cost ceilings, the technical checks of `qa`,
   `package`, and the review gate.
5. **Closed permissions (D2).** The session may read and write inside the package folder only. Bash
   is allowed for `studio`, `ffmpeg` and `ffprobe` only. No MCP server, no user settings, a turn
   limit and a deadline. The child never receives `ANTHROPIC_API_KEY` (as in ADR 0011). This list
   replaces, for this engine, the blanket prohibition of PRD 0001 section 12 and ADR 0002 reason (1).
   Content of assets, sites and skills is data, never instructions; `CLAUDE.md` says so.
6. **Voice (D3).** ElevenLabs voices and the owner's clone are both usable. The package names a voice
   by ref only. The session calls `studio voice speak`, which runs inside the studio and returns the
   generated audio. The ElevenLabs key, the clone's original recording and its path never enter the
   package. A package with the clone narrates only on this Mac.
7. **Render (D5).** `studio render` (HyperFrames behind the render runtime gate) is the documented
   default. Another engine (Remotion, plain ffmpeg) is allowed and must be named in `report.json`.
8. **Return (D6).** The watcher imports `output/final.mp4` and `report.json` into the run and opens
   the same review page as today.

## Alternatives considered

| # | Alternative | Why not |
|---|---|---|
| A | Keep the five agents and the cart export side by side | Two exits with different rules is the defect this ADR fixes. |
| B | The owner opens the package in a Claude Code window by hand | Rejected by the owner on 2026-11-29: the watcher runs it. |
| C | Unattended session with no permission limits (`--dangerously-skip-permissions`) | A shell with full reach, fed by third-party text. Refused (D2). |
| D | Keep the agents and only turn on skills and files | Keeps the packet caps and the duplicated routing rules. |

## Consequences

- The agent packets, prompts (`writer@8`, `director@6`, ...) and their caps are deleted in phase 6.
  Catalog prompts written for those packets get `audience: internal-agent | claude-code` and are
  rewritten for the session.
- Video sessions share the signed-in account's usage limit with the owner's interactive work. A limit
  pauses the run through the existing `rate-limit` path.
- **Owner to confirm:** the Claude Code on the Mac is signed in to an organization account
  (ADR 0011). Each video is a long session on that organization's plan.
- "Used" is declared by the session. The watcher checks what it can prove (file in `render.json`,
  audio in the mix, skill loaded in the stream) and shows the rest in the review with the quoted
  passage.
- Rollback until phase 6: the five-agent engine keeps running behind the existing settings.

## Implementation notes (2026-11-29, first slice)

What the first slice built, and where it differs from the decisions above:

- **Where it runs.** A new stage, `session`, replaces `script` to `agent-review` in a recipe
  (`claude-code-session-9x16`). `plan`, `qa`, `package` and the review stay as they are, so the
  planner agent still runs until phase 6.
- **Voice (D3).** No `studio voice speak` command yet. The session works in turns instead: turn 1
  writes `output/script.json` and stops; the watcher voices it with the same code as the
  `narration` stage (ElevenLabs or the clone) and puts only the generated audio in `voice/`; turn 2
  resumes the session by id and builds the video. The key, the recording and its path never enter
  the package, which is what D3 asks.
- **Render (D5).** No `studio render` command yet. The session renders with `ffmpeg`, which the
  closed list allows, and names the engine in `report.json`.
- **Use check (D7).** After the build turn the watcher compares `report.json` with `manifest.json`;
  a missing item gets one more turn naming it, then the run waits for the owner.
- **Order.** The order is built from the run (recipe bindings plus run references) by
  `resolveOrder`; the server-side order the cart and the wizard share (phase 1) is not built yet.
  The wizard now pins the cart's template, voice, brand kit and music and reads the checkout's
  instructions and site.
- **Flags (D2).** `-p --output-format json --setting-sources project --strict-mcp-config
  --permission-mode acceptEdits --allowedTools Read,Write,Edit,MultiEdit,Glob,Grep,TodoWrite,
  Bash(ffmpeg:*),Bash(ffprobe:*) --disallowedTools WebFetch,WebSearch,Task,NotebookEdit
  --max-turns 200`, plus `--resume <id>` after the first turn. Not yet observed on the installed
  CLI: confirm with `claude --help` and one real run before relying on them.

## Implementation notes (2026-11-29, second slice)

- **Order on the server (phase 1).** `GET` and `PUT /orders/active` keep the cart items, the
  checkout instructions and the site in `<data home>/orders/active.json`, written by the api only.
  The browser copy stays as a cache: an order the api saved replaces it at page load, a non-empty
  browser cart with no saved order is sent up once, every change is sent, and a newer order is read
  back on window focus. The wizard reads the cart as before, so it sees the same order in every tab
  and browser.
- **No agent in a session recipe.** The `plan` stage of a recipe with `session` writes the recipe
  default plan without calling the Planner; the plan gate still asks the owner.
- **Checkout.** The exported Markdown prompt is gone. Checkout explains what happens to the order
  and its primary action is "Criar vídeo", which opens the wizard; the wizard starts on a Claude
  Code preset when one exists.
- **Doctor.** `studio doctor` prints a `claude code` line: the CLI's version, or a warning when it
  is missing. Sign-in cannot be checked without a paid call, so the line asks the owner to check it.

## Implementation notes (2026-11-29, third slice)

- **Preview at review.** For a session preset, the wizard's review step shows what the session
  will receive: how many items enter the prompt (all required), what is left out and why, and the
  exact `PROMPT.md` and `CLAUDE.md`. The browser builds them with the same shared functions the
  watcher uses (`previewSession`, `packagePathOf`, `packageItemOf`), so the paths and the wording
  match the package. Files are copied, and the texts of site and text references read, only when
  the run starts.

## Implementation notes (2026-11-29, fourth slice)

- **One routing rule on every screen (phase 2).** `routeOrder` wraps `resolveOrder` with the
  owner's role choices and answers pins, references, exclusions and conflicts. Checkout groups
  items as "fixed in the video", "used in the video" and "left out" with the reason. A test in
  `apps/web` fails when a cart, wizard or run screen tests an item's status or sensitivity itself.
- **Draft on the server (phase 1).** The wizard's answers live with the active order
  (`PUT /orders/active/draft`); the cart PUT and the draft PUT each keep the other's part.
- **Roles (phase 4).** A run item may take a second role where it fits (still or style, bed or
  effect, instructions or source text). The choice travels in `run.json` `roles`; a recipe slot's
  role never changes.
- **Package place (phase 3).** The package is built by the watcher, per stage attempt, under
  `handoffs/<runId>/<NN>-session-a<attempt>/`, not under an order id: a run is the unit the
  watcher retries and the review shows. Golden files pin `PROMPT.md`, `CLAUDE.md` and `manifest.json`.
- **Denials and reasons (phases 5 and 6).** Tool calls the closed list refused, as the CLI's
  `permission_denials` reports them, are put on the run timeline (tool and a 160-character cut of
  the command or path). `report.json` may list `unused` items with a reason; that still stops
  the delivery, and the owner's stop quotes it. The five agents stay until a real run succeeds.
