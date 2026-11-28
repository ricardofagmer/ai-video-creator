import { type Binding } from './recipe-parts';

/**
 * The one slot a preset binds its prompts in: one binding per chosen prompt, and every agent
 * (planner, writer, director, evaluator, composition) reads all of them.
 */
export const PROMPT_SLOT = 'prompt';

/** Most prompts a preset binds; each one is a full delimited block in every agent packet. */
export const PROMPTS_PER_PRESET_MAX = 5;

const AGENT_PROMPT_SLOT_PREFIX = 'prompt:';

/**
 * A prompt binding: the one `prompt` slot, or a per-agent `prompt:<role>` slot that presets saved
 * before the single slot still carry. Both are read the same way, so old presets need no migration.
 */
export function isPromptSlot(slot: string): boolean {
  return slot === PROMPT_SLOT || slot.startsWith(AGENT_PROMPT_SLOT_PREFIX);
}

/** The preset's prompt bindings in binding order, each ref once. */
export function promptBindingsOf(bindings: readonly Binding[]): Binding[] {
  const seen = new Set<string>();
  return bindings.filter((binding) => {
    if (!isPromptSlot(binding.slot) || seen.has(binding.ref)) return false;
    seen.add(binding.ref);
    return true;
  });
}
