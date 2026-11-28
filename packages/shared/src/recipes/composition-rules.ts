import { z } from 'zod';
import { AssetKindSchema, AssetRefSchema, type AssetKind, type AssetRef, type AssetStatus } from '../catalog/asset-kind';
import { type Recipe } from './recipe';
import { musicChoiceOf } from './recipe-parts';

/**
 * Composition rules (docs/specs/2026-11-23-guided-creation-design.md section 3): choices that
 * cannot make one video together. Pure and browser-safe, so the web screens and core run the same
 * checks. Conflicts carry ids and numbers only; the owner-facing sentences are the web's.
 */

/** Kinds with exactly one slot in a recipe: two of them in a cart cannot both be used. */
export const singleSlotKinds = ['ai-model', 'brand-kit', 'music'] as const satisfies readonly AssetKind[];
export const SingleSlotKindSchema = AssetKindSchema.extract([...singleSlotKinds]);
export type SingleSlotKind = z.infer<typeof SingleSlotKindSchema>;

/** A stage that cannot run without its binding, and the slot it needs. */
export const stageRequiredSlots = [
  // Refused at save time instead of halfway through a run. A brand kit and prompts are optional:
  // every agent reads all the preset binds, and none is also a valid choice. The studio composes the
  // video from the director's look.
  { stageId: 'narration', slot: 'voice' },
  { stageId: 'music', slot: 'music' },
] as const;

export const CompositionConflictSchema = z.discriminatedUnion('rule', [
  z.object({ rule: z.literal('duplicate-kind'), kind: SingleSlotKindSchema, refs: z.array(AssetRefSchema).min(2).max(50) }).strict(),
  z
    .object({
      rule: z.literal('stage-needs-binding'),
      stageId: z.enum(['scenes', 'narration', 'music', 'composition']),
      slot: z.enum(['brand-kit', 'voice', 'music']),
    })
    .strict(),
  /** A song is bound while the music stage is set to pick one itself: only one of the two can win. */
  z.object({ rule: z.literal('music-mode-conflict') }).strict(),
]);
export type CompositionConflict = z.infer<typeof CompositionConflictSchema>;

/** The most conflicts one error body or screen lists. */
export const COMPOSITION_CONFLICTS_MAX = 20;

/** The recipe fields the rules read. */
export type RecipeCompositionFacts = Pick<Recipe, 'graph' | 'bindings' | 'format'>;

export interface CartCompositionItem {
  kind: AssetKind;
  ref: AssetRef;
  status: AssetStatus;
  /** True for an `ai-model` that is a voice; the recipe's one `ai-model` slot is the voice. */
  voice?: boolean;
}

/** An `ai-model` only competes for the voice slot when it is a voice (an avatar model does not). */
function competesForSlot(item: CartCompositionItem): boolean {
  return item.kind !== 'ai-model' || item.voice === true;
}

/**
 * Two or more active items of a single-slot kind. Only active versions can be pinned, so drafts
 * and deprecated rows never compete for the slot.
 */
export function cartConflicts(items: readonly CartCompositionItem[]): CompositionConflict[] {
  const conflicts: CompositionConflict[] = [];
  for (const kind of singleSlotKinds) {
    const refs = items.filter((item) => item.kind === kind && item.status === 'active' && competesForSlot(item)).map((item) => item.ref);
    if (refs.length > 1) conflicts.push({ rule: 'duplicate-kind', kind, refs });
  }
  return conflicts;
}

/** Conflicts of a recipe on its own: a stage without the binding it needs, or competing music choices. */
export function recipeConflicts(recipe: RecipeCompositionFacts): CompositionConflict[] {
  const conflicts: CompositionConflict[] = [];
  const enabled = new Set(recipe.graph.stages.filter((stage) => stage.enabled).map((stage) => stage.stageId));
  const slots = new Set(recipe.bindings.map((binding) => binding.slot));
  const musicStage = recipe.graph.stages.find((stage) => stage.stageId === 'music' && stage.enabled);
  const musicIsAuto = musicStage !== undefined && musicChoiceOf(musicStage.params).mode === 'auto';
  for (const required of stageRequiredSlots) {
    // In `auto` mode the music stage picks its own track, so it needs no bound song.
    if (required.stageId === 'music' && musicIsAuto) continue;
    if (enabled.has(required.stageId) && !slots.has(required.slot)) {
      conflicts.push({ rule: 'stage-needs-binding', stageId: required.stageId, slot: required.slot });
    }
  }
  if (musicIsAuto && slots.has('music')) conflicts.push({ rule: 'music-mode-conflict' });
  return conflicts;
}

/** Conflicts of one run: the recipe's own. */
export function runConflicts(recipe: RecipeCompositionFacts): CompositionConflict[] {
  return recipeConflicts(recipe);
}
