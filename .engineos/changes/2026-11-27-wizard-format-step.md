---
name: 2026-11-27-wizard-format-step
status: active
owner: ricardo
spec: n/a — developer chose "Fast change (supervisor)" at the simple-task planning choice
domain: frontend
risk: low
new_feature: true
---

## What
The Criar video wizard gets its own Format step between Preset and Voice and style, carrying every field of the recipe editor's Format card.

## Why
The owner wants the format (size, fps, duration range, loudness, peak, language) decided as a pipeline step of its own, as in the recipe editor's Format card, instead of a few size fields inside Voice and style.

## Scope
apps/web/src/features/wizard (format model, recipe composition, steps, draft schema, review, flow, step list, style step, new format step) and apps/web/src/messages/wizard/{pt-BR,es,en}.ts.

## Checklist
- [x] Add the `format` step after `recipe` in the wizard and draft steps
- [x] Extend the wizard format with duration min/max, LUFS, peak and language, validated per field
- [x] Merge the answer into the recipe format; any difference saves a new recipe version
- [x] Move the format fields out of Voice and style into the new step
- [x] Keep old size-only session drafts loading (they reset to the preset's format)
- [x] Texts in pt-BR, es and en
- [ ] Final checks (typecheck, lint, browser walk of /criar on 4310) — skipped by the developer, pending

## What was made
- `wizard-format.ts`: `WizardFormat` now holds preset, width, height, fps, durationMin, durationMax, integratedLufs, truePeakDbtp and language; `resolveFormat` validates size, fps, aspect, duration range, LUFS (-40..-5) and peak (-12..0); added `withPreset`, `applyFormat` (keeps the base toleranceLu) and `sameRecipeFormat`.
- `wizard-recipe.ts`: `composeRecipe` applies the format answer and marks the recipe changed when any format field differs; the composition key includes duration, loudness and language.
- `wizard-steps.ts`: new `format` step; a duration-outside-template conflict now points to it.
- `wizard-draft.ts`: draft format schema accepts the full format, and turns an old size-only answer into null.
- `WizardFormatFields.tsx` rewritten with all fields and per-field error placement; new `WizardFormatStep.tsx` card with the "will save a new version" notice; `WizardFlow.tsx` renders and gates the step; `WizardStyleStep.tsx` lost its format fields.
- Messages: `steps.format`, `formatStep`, and the new field labels and errors in three languages.

## Not done
- Final checks were not run: the developer answered "Skip for now".

## User checklist
- [ ] Approve and run typecheck and lint for apps/web
- [ ] Walk the Format step on /criar at 4310 (preset change, custom size, invalid duration/LUFS/peak, language, new-version notice)
- [ ] Commit the change when satisfied

## Verification
[validation] pending — final-stage user approval required (developer chose "Skip for now" on 2026-11-27)

## Human decisions
- 2026-11-27 | ricardo | none fired (risk low) | approved | Placement "After Preset", fields "All from screenshot", planning "Fast change (supervisor)", final checks "Skip for now".

## Changes registered
```
 M apps/web/src/features/wizard/components/WizardFlow.tsx
 M apps/web/src/features/wizard/components/WizardFormatFields.tsx
 M apps/web/src/features/wizard/components/WizardStepList.tsx
 M apps/web/src/features/wizard/components/WizardStyleStep.tsx
 M apps/web/src/features/wizard/wizard-draft.ts
 M apps/web/src/features/wizard/wizard-format.ts
 M apps/web/src/features/wizard/wizard-recipe.ts
 M apps/web/src/features/wizard/wizard-review.ts
 M apps/web/src/features/wizard/wizard-steps.ts
 M apps/web/src/messages/wizard/en.ts
 M apps/web/src/messages/wizard/es.ts
 M apps/web/src/messages/wizard/pt-BR.ts
?? apps/web/src/features/wizard/components/WizardFormatStep.tsx

 12 files changed, 260 insertions(+), 66 deletions(-)   (git diff --stat HEAD, tracked files only)
```

## Notes
- Saved composition keys from before this change no longer match; a retry may save one extra recipe version.
