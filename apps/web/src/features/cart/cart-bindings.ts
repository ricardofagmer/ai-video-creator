import { WRITER_SKILLS_MAX } from '@studio/shared/agents';
import { orderCompositionConflicts, routeOrder, type OrderExclusion, type OrderRole } from '@studio/shared/orders';
import { promptSlotOf, type CompositionConflict } from '@studio/shared/recipes';
import { type BindingOption } from '@/features/recipes/recipe-form-model';
import { editorKinds, type SlotSpec } from '@/features/recipes/recipe-slots';
import { type CartItem } from './cart-store';

/*
 * The cart as an order (ADR 0013 phase 2). Which items are in, their role, what is left out and
 * which items conflict all come from `routeOrder`; this file only maps that answer onto the
 * screens that show it and onto a recipe's slots.
 */

/** Choices that cannot make one video together, for the conflict list of the cart and the recipe editor. */
export function cartConflictsOf(cart: readonly CartItem[]): CompositionConflict[] {
  return orderCompositionConflicts(routeOrder(cart).conflicts);
}

/** Where checkout shows one item: a pin of the video, another required item, or left out with the reason. */
export type CartPlacement = { group: 'pin'; role: OrderRole } | { group: 'item'; role: OrderRole } | { group: 'excluded'; reason: OrderExclusion };
export type CartGroup = CartPlacement['group'];

/** The order checkout lists the groups in. */
export const cartGroupOrder: readonly CartGroup[] = ['pin', 'item', 'excluded'];

/** Checkout's view of every item, by the order's one rule. */
export function cartPlacements(cart: readonly CartItem[]): Map<string, CartPlacement> {
  const routing = routeOrder(cart);
  const pinned = new Set(Object.values(routing.pins));
  const placements = new Map<string, CartPlacement>();
  for (const item of routing.included) placements.set(item.ref, { group: pinned.has(item.ref) ? 'pin' : 'item', role: item.role });
  for (const item of routing.excluded) placements.set(item.ref, { group: 'excluded', reason: item.reason });
  return placements;
}

/** Cart items a run can take as references: every included item the recipe does not pin, never a biometric one. */
export function cartRunReferences(cart: readonly CartItem[], pinnedRefs: ReadonlySet<string>): string[] {
  return routeOrder(cart).referenceable.filter((ref) => !pinnedRefs.has(ref));
}

export interface CartFill {
  bindings: Record<string, string>;
  /** `skill:writer` refs after the fill: the current ones, then the cart's skills, at most `WRITER_SKILLS_MAX`. */
  writerSkills: string[];
  /** Cart refs now pinned in a slot or as a writer skill. */
  used: string[];
  /** Cart items of a recipe kind that found no slot: not an active version, stage off, or slots full. */
  skipped: CartItem[];
  /** Single-use roles the cart holds twice: left as they were, for the owner to pick. */
  conflicts: CompositionConflict[];
}

/**
 * Puts cart items into the recipe's slots. The order decides which items are in and which
 * conflict; a kind with one slot (template, voice, brand kit, music) takes the cart item over what
 * is there, unless it conflicts. Prompts fill the empty prompt slots in stage order. Only refs the
 * editor offers (active versions) are pinned, so the saved recipe stays valid.
 */
export function fillSlotsFromCart(
  slots: readonly SlotSpec[],
  cart: readonly CartItem[],
  options: readonly BindingOption[],
  current: Readonly<Record<string, string>>,
  currentSkills: readonly string[],
  scriptEnabled: boolean,
): CartFill {
  const bindings: Record<string, string> = { ...current };
  const routing = routeOrder(cart);
  const conflicts = orderCompositionConflicts(routing.conflicts);
  const conflictRefs = new Set(routing.conflicts.flatMap((conflict) => conflict.refs));
  const includedRefs = new Set(routing.included.map((item) => item.ref));
  const bindable = cart.filter(
    (item) =>
      includedRefs.has(item.ref) && !conflictRefs.has(item.ref) && options.some((option) => option.ref === item.ref && option.kind === item.kind),
  );
  const used: string[] = [];
  // A prompt written for one agent goes to that agent's slot first, so stage order never hands the
  // Scriptwriter's prompt to the Planner.
  for (const spec of slots) {
    if (spec.kind !== 'prompt' || (bindings[spec.slot] ?? '') !== '') continue;
    const own = bindable.find((item) => item.kind === 'prompt' && !used.includes(item.ref) && promptSlotOf(item.ref) === spec.slot);
    if (own === undefined) continue;
    bindings[spec.slot] = own.ref;
    used.push(own.ref);
  }
  for (const spec of slots) {
    const sameKindSlots = slots.filter((candidate) => candidate.kind === spec.kind).length;
    const replace = sameKindSlots === 1;
    if (!replace && (bindings[spec.slot] ?? '') !== '') continue;
    // A prompt that names its agent waits for that agent's slot; only unnamed prompts fill by stage order.
    const next = bindable.find((item) => item.kind === spec.kind && !used.includes(item.ref) && (item.kind !== 'prompt' || promptSlotOf(item.ref) === null));
    if (next === undefined) continue;
    bindings[spec.slot] = next.ref;
    used.push(next.ref);
  }
  const writerSkills = [...currentSkills];
  if (scriptEnabled) {
    for (const item of bindable) {
      if (item.kind !== 'skill' || writerSkills.length >= WRITER_SKILLS_MAX) continue;
      if (!writerSkills.includes(item.ref)) writerSkills.push(item.ref);
      used.push(item.ref);
    }
  }
  // Conflicting items are reported as conflicts, not as "found no slot".
  const skipped = cart.filter((item) => !used.includes(item.ref) && !conflictRefs.has(item.ref) && editorKinds.includes(item.kind));
  return { bindings, writerSkills, used, skipped, conflicts };
}
