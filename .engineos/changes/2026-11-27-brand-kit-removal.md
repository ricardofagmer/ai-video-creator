---
name: 2026-11-27-brand-kit-removal
status: active
owner: Ricardo
spec: docs/specs/2026-11-27-video-first-presets-design.md
domain: frontend
security_review: pending
risk: medium
new_feature: false
release: false
---

## What
Video-first presets follow-up: brand kit dropped entirely, recipe id per video, 90-min local voice timeout, RecipeEditor wizard-mode cleanup.

## Why
The owner no longer uses brand kits; the review step still blocked "Iniciar" with "Scenes is on, but the preset has no brand kit." and the server refused the save for the same reason. Each video must own its recipe, and the local cloned voice needs more than the default step timeout.

## Scope
- packages/shared: composition-rules (scenes brand-kit required slot removed), stage texts.
- packages/core and apps/watcher: director, generator packets, director prompt, scenes executor (brandKitNotBound gone), narration voice timeout (LOCAL_VOICE_MIN_TIMEOUT_MS), stage executor/runner minimumStepTimeoutMs.
- apps/web: builtin-recipe (newVideoRecipeId, no brand kit binding), wizard-start, wizard-data.server (kinds ai-model and music), WizardFlow, WizardStyleStep, WizardReviewStep, WizardResult, wizard-recipe, wizard-pipeline, wizard-draft, RecipeEditor (wizard prop, stepper and step navigation removed), recipes messages (newRecipe and wizard blocks removed).
- Removed: recipe-wizard-steps.ts, RecipeWizardStepper.tsx, RecipeWizardStepper.module.css (moved to the session scratchpad).

## Checklist
- [x] Brand kit removed from wizard, director, scenes and composition rules
- [x] Fresh recipe id per video at "Iniciar"
- [x] Save-as-preset button removed
- [x] 90-min timeout for local voice narration
- [x] RecipeEditor wizard-mode cleanup
- [x] Rebuilt shared, core and watcher dists; restarted API and watcher
- [x] Verified in the app: /criar review shows no brand-kit conflict, Start enabled (not clicked)
- [ ] Final checks (typecheck, tests) — skipped by the owner on 2026-11-27
- [ ] Security review — declined by the owner on 2026-11-27

## What was made
- The brand-kit slot, prompts and scenes checks were removed from shared, core and watcher; the scenes stage no longer requires a brand kit.
- The wizard stores each video's settings under a fresh `video-<time>-<random>` recipe id.
- Local voice narration steps get at least 90 minutes.
- RecipeEditor is a single form again; its stepper files and wizard message blocks were deleted.
- A primary "New video" button sits in the Create video header (WizardNewVideoButton) on every step and on the production/result view; it clears the stored draft and reloads /criar at step 0. Verified in the app 2026-11-27.
- Run 01M8FVG1TTRPY6VSYKVNV0MWKJ resumed on the rebuilt watcher and delivered all 14 stages.

## Not done
- Final typecheck and tests not run (owner chose Skip for now). Seven test files reference brand-kit or wizard areas and may need updates: apps/watcher/src/stages/executors/composition-stage.harness.test.ts, apps/watcher/src/stages/__tests__/stage-executors.test.ts, apps/watcher/src/adapters/__tests__/adapters.test.ts, apps/web/src/features/catalog/catalog-groups.test.ts, packages/core/src/insights/run-history.reader.test.ts, packages/core/src/platforms/run-fixture.harness.test.ts, packages/core/src/seed/__tests__/seed.test.ts.
- Server-side recipe save without a brand kit not exercised (needs a real, paid "Iniciar").
- Security review declined.

## User checklist
- [ ] Run the final typecheck and tests when ready
- [ ] Do one real "Iniciar" to confirm the server saves a recipe without a brand kit
- [ ] Review run 01M8FVG1TTRPY6VSYKVNV0MWKJ (state: review)
- [ ] Click "Start over" in /criar to clear the test topic "Brand kit removal check"

## Verification
- [validation] pending — final-stage user approval required (owner chose Skip for now on 2026-11-27)
- manual: /criar review in the app, no "cannot make one video" or "Could not save" text, Start enabled (2026-11-27)

## Human decisions
- 2026-11-27 | Ricardo | final checks | refused (Skip for now) | typecheck and tests stay pending
- 2026-11-27 | Ricardo | security review | refused (Decline) | security_review stays pending

## Changes registered
Not a git repository; no git status or diff available. Files listed under Scope.

## Notes
API and watcher hold the shared/core dist they loaded at start; rebuild dists and restart both after shared or core changes.
