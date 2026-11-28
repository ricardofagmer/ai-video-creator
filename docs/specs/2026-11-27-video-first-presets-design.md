# Video-first presets

Date: 2026-11-27. Status: accepted (owner decisions in session, 2026-11-27).

## Problem

Create video and Presets both asked the owner to build a recipe up front, so they looked like the
same screen twice. A preset should be a video the owner already made and liked, saved so its
settings can be reused.

## Decisions

1. Create video works with zero presets. When no preset is chosen, the run uses built-in defaults:
   9:16 (1080x1920), 30 fps, every standard stage on, no prompts, the first available brand kit and
   voice, music chosen by the director.
2. The built-in defaults are stored as a hidden reserved recipe `padrao`. It is never listed on
   Presets or in the wizard's preset list. The first run without a preset creates it; later runs
   save a new version of it.
3. "Save as preset" exists only on a finished video. It names a new preset from the run's frozen
   recipe definition (`run.json` `recipe.definition`), so the preset is exactly what made that video.
4. Choosing a preset in Create video fills format, stages and pins; the subject stays as typed.
   Run-level inputs (instructions, references) are not part of a preset.
5. Every run keeps its settings snapshot: `run.json` already freezes the full recipe
   (`RunRecipeSchema`). No new storage.
6. "New preset" is removed: the Presets hero and empty-state links and the `/receitas/nova` page go;
   links that pointed there now point to `/criar`. Rename, edit and delete stay.
7. The name "Presets" and the `/receitas` URL stay.

## Rejected alternative

A browser-only default that never stores a recipe: rejected because `CreateRunRequest` requires a
`recipeRef`, and the API validates the recipe on the server.

## Done when

- `/criar` with zero visible presets shows the wizard, and a run starts on the built-in defaults.
- A finished video shows "Save as preset"; saving lists a new preset on `/receitas`.
- `padrao` never shows on `/receitas` or in the wizard list.
- No link leads to `/receitas/nova`.
