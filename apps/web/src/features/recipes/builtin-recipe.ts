import { type RecipeDefinitionInput, type RecipeVersionView } from '@studio/shared/api';
import { type WebMessages } from '@/messages';
import { buildRecipeDefinition, emptyRecipeForm, type BindingOption } from './recipe-form-model';

/**
 * The hidden recipe a video uses when the owner picks no preset (docs/specs/2026-11-27-video-first-presets-design.md):
 * built-in defaults, never listed on Presets or in the wizard's preset list.
 */
export const BUILTIN_RECIPE_ID = 'padrao';

/** Ref of the built-in before its first run stores it; "Iniciar" creates the recipe instead of saving a version. */
export const UNSAVED_BUILTIN_REF = `${BUILTIN_RECIPE_ID}@0`;

const UNSAVED_HASH = '0'.repeat(64);
const BUILTIN_OWNER = 'studio';

/**
 * A fresh recipe id for one video: each "Iniciar" stores its settings under its own id, so two
 * videos never share or overwrite a recipe. Kebab case, well under the 64-character id limit.
 */
export function newVideoRecipeId(): string {
  const random = Array.from(crypto.getRandomValues(new Uint8Array(4)), (byte) => byte.toString(36).padStart(2, '0')).join('');
  return `video-${Date.now().toString(36)}-${random}`;
}

export function isBuiltinRecipe(recipeId: string): boolean {
  return recipeId === BUILTIN_RECIPE_ID;
}

export function isUnsavedBuiltin(view: Pick<RecipeVersionView, 'ref'>): boolean {
  return view.ref === UNSAVED_BUILTIN_REF;
}

/**
 * The owner's own ElevenLabs voice ("Minha voz (Ricardo)"), preferred as the built-in narration
 * voice whenever the catalog holds an active version of it.
 */
const PREFERRED_VOICE_ASSET_ID = 'minha-voz-ricardo-elevenlabs';

function isPreferredVoice(option: BindingOption): boolean {
  return option.voice === true && option.ref.startsWith(`${PREFERRED_VOICE_ASSET_ID}@`);
}

/** The owner's own voice, else the first voice that can be heard, else the first voice model; the narration stage needs one. */
function defaultVoiceOf(options: readonly BindingOption[]): string {
  const models = options.filter((option) => option.kind === 'ai-model');
  return (models.find(isPreferredVoice) ?? models.find((option) => option.voice === true) ?? models[0])?.ref ?? '';
}

/**
 * Built-in defaults: the recipe defaults (9:16, 30 fps, every stage on, no prompts), the first
 * voice, no brand kit (the director picks the look), music chosen by the director.
 * null when the defaults do not make a valid recipe (no voice in the catalog yet).
 */
export function builtinDefinition(options: readonly BindingOption[], t: WebMessages): RecipeDefinitionInput | null {
  const voice = defaultVoiceOf(options);
  const bindings: Record<string, string> = voice === '' ? {} : { voice };
  const values = {
    ...emptyRecipeForm(t.recipes.defaults),
    name: t.wizard.recipe.builtinName,
    recipeId: BUILTIN_RECIPE_ID,
    recipeIdEdited: true,
    owner: BUILTIN_OWNER,
    bindings,
    musicChoice: { mode: 'auto' as const, categories: [] },
  };
  const result = buildRecipeDefinition(values, options, true, t.recipes);
  return result.ok ? result.definition : null;
}

/** The built-in as a runnable view before it is stored: version 1 to be, marked by `UNSAVED_BUILTIN_REF`. */
export function unsavedBuiltinView(definition: RecipeDefinitionInput, now: string): RecipeVersionView {
  return {
    ref: UNSAVED_BUILTIN_REF,
    contentHash: UNSAVED_HASH,
    recipe: { ...definition, id: BUILTIN_RECIPE_ID, version: 1, status: 'draft', createdAt: now, updatedAt: now },
    activation: null,
  };
}
