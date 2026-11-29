# Video Studio

A local studio that turns recipes and catalog assets into finished videos through staged runs, and publishes them to connected platforms.

## Language

### Video order (ADR 0013)

**Video order**:
The one server-side record of what the owner picked for one video: the brief, the items with their roles, the instructions, the site and the music choice. The cart and the wizard both write it.
_Avoid_: Cart, draft, checkout, preset

**Role**:
What one order item does in the video: `template`, `voice`, `brand-kit`, `music`, `sfx`, `skill`, `prompt`, `visual`, `style-reference` or `site`. Every item has exactly one.
_Avoid_: Destination, slot (a slot is a recipe binding), reference (as a role)

**Resolver**:
The one pure function, `resolveOrder`, that gives each order item its final role or a reason it is excluded, plus the conflicts. No other code decides where an item goes.
_Avoid_: Bindings fill, cart destinations, mapping

**Package**:
The folder compiled from one video order version, in which the watcher runs the Claude Code session: `CLAUDE.md`, `PROMPT.md`, `manifest.json`, `assets/`, `analyses/`, `.claude/skills/`, `voice.md`, `output/`.
_Avoid_: Handoff bundle, export, prompt file

**Session**:
The one non-interactive Claude Code process the watcher runs over a package, with closed permissions, on the account signed in on the Mac.
_Avoid_: Agent call, Claude Code window

**Use check**:
The watcher's comparison of the session's `report.json` with the package's `manifest.json`: every order item must be accounted for before the run is delivered.
_Avoid_: Must-use rule, reviewer check

### HyperFrames engine

**Render runtime**:
The complete set of resolved paths, programs and ports a HyperFrames process is started with.
_Avoid_: Render config, environment, settings

**Render runtime gate**:
The single decision of whether a HyperFrames render may start, answered as a render runtime or one refusal reason.
_Avoid_: Pre-start checks, preflight, readiness check

**Refusal reason**:
The one named cause for which the render runtime gate declines to start a render.
_Avoid_: Error code, failure kind

**Trace**:
The owner-run network observation of a sandboxed render that gates the engine being enabled.
_Avoid_: Network test, dry run
