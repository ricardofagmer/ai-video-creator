import { Injectable } from '@nestjs/common';
import { recipeConflicts, runConflicts, type Recipe } from '@studio/shared/recipes';
import { CompositionConflictError } from './recipes.errors';

/**
 * Guided-creation design section 3, on the server: the same pure rules the web screens run, so the
 * browser and core always agree. Runs after `RecipeBindingVerifier`, so every pin is known to exist
 * with its hash.
 */
@Injectable()
export class RecipeCompositionCheck {
  /** `CreateRecipe` and `SaveRecipeVersion`: the recipe on its own. */
  assertRecipe(recipe: Recipe): void {
    const conflicts = recipeConflicts(recipe);
    if (conflicts.length > 0) throw new CompositionConflictError(conflicts);
  }

  /** The run draft: the rules a run of the recipe must satisfy. */
  assertRun(recipe: Recipe): void {
    const conflicts = runConflicts(recipe);
    if (conflicts.length > 0) throw new CompositionConflictError(conflicts);
  }
}
